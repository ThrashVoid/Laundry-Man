import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const source=await readFile(new URL('../ble.js',import.meta.url),'utf8');
function fixture(){
  let notify,disconnected,buffer='';const chunks=[],commands=[],events=[];
  const encoder=new TextEncoder(),decoder=new TextDecoder();
  const device={name:'SLWS test',addEventListener:(name,fn)=>disconnected=fn,gatt:{connected:false,
    connect:async()=>{device.gatt.connected=true;return {getPrimaryService:async()=>({getCharacteristic:async uuid=>uuid.includes('0003-')?command:response})};},
    disconnect:()=>{device.gatt.connected=false;disconnected?.();}}};
  const deliver=payload=>{const bytes=encoder.encode(JSON.stringify(payload)+'\n');for(let i=0;i<bytes.length;i+=20){const part=bytes.slice(i,i+20);notify({target:{value:new DataView(part.buffer)}});}};
  let reply=payload=>{
    if(payload.type==='identify')return{type:'device_info',protocol:2,deviceId:'SLWS-test',capabilities:['auto_sync_v1']};
    if(payload.type==='schedule_chunk')return{type:'chunk_saved',index:payload.index,transferId:payload.transferId};
    if(payload.type==='schedule_commit')return{type:'schedule_saved',revision:'new',proof:'signed'};
    if(payload.type==='read_events')return{type:'event_batch',events:[{id:'one',payload:{label:'é'.repeat(30)}}]};
    if(payload.type==='nfc_scan')return{type:'nfc_result',uid:'AABBCCDD'};
    return{type:'error',message:'Rejected command'};
  };
  const command={writeValueWithResponse:async bytes=>{chunks.push(bytes.length);buffer+=decoder.decode(bytes,{stream:true});
    if(buffer.endsWith('\n')){const payload=JSON.parse(buffer);buffer='';commands.push(payload);const result=reply(payload);if(result)deliver({...result,requestId:payload.requestId});}}};
  const response={addEventListener:(name,fn)=>notify=fn,startNotifications:async()=>{}};
  const context=vm.createContext({window:{dispatchEvent:e=>events.push(e)},navigator:{bluetooth:{requestDevice:async()=>device}},
    TextEncoder,TextDecoder,DOMException,setTimeout,clearTimeout,CustomEvent:class{constructor(type,options){this.type=type;this.detail=options.detail;}}});
  vm.runInContext(source,context);
  return{ble:context.window.SLWSBluetooth,chunks,commands,device,deliver,setReply:fn=>reply=fn};
}
test('BLE connects and reassembles fragmented UTF-8 responses',async()=>{
  const f=fixture();await f.ble.connect();const logs=await f.ble.pullHardwareEvents();
  assert.equal(logs[0].payload.label,'é'.repeat(30));assert.equal(f.ble.currentState().protocol,2);f.ble.disconnect();
});
test('schedule transfer preserves signed content and uses minimum ATT payload',async()=>{
  const f=fixture();await f.ble.connect();const packet={version:2,deviceId:'SLWS-test',revision:'new',schedule:Array(8).fill({bookingID:'abc',nfcHash:'a'.repeat(64)}),signature:'sig'};
  const result=await f.ble.syncSchedule(packet);assert.equal(result.revision,'new');
  const parts=f.commands.filter(c=>c.type==='schedule_chunk');const {signature,...unsigned}=packet;
  assert.equal(parts.map(c=>c.data).join(''),JSON.stringify(unsigned));assert.ok(f.chunks.every(n=>n<=20));f.ble.disconnect();
});
test('NFC scan still returns the UID shape expected by existing forms',async()=>{
  const f=fixture();const card=await f.ble.scanNfcCard();assert.equal(card.uid,'AABBCCDD');f.ble.disconnect();
});
test('disconnect rejects an outstanding command',async()=>{
  const f=fixture();await f.ble.connect();let sent;const started=new Promise(r=>sent=r);f.setReply(()=>{sent();return null;});
  const request=f.ble.pullHardwareEvents();await started;f.ble.disconnect();await assert.rejects(request,/disconnected/);
});
test('wrong chunk acknowledgement prevents schedule commit',async()=>{
  const f=fixture();await f.ble.connect();f.setReply(payload=>({type:'chunk_saved',index:99,transferId:payload.transferId}));
  await assert.rejects(f.ble.syncSchedule({version:2,signature:'sig'}),/different schedule chunk/);
  assert.ok(!f.commands.some(c=>c.type==='schedule_commit'));f.ble.disconnect();
});

test('booking scan, signed approval and retry status travel over fragmented BLE',async()=>{
  const f=fixture();await f.ble.connect();
  f.setReply(payload=> payload.type==='start_scan' ? {type:'start_scan_result',bookingID:payload.bookingID,nonce:'b'.repeat(32),proof:'a'.repeat(64)} :
    payload.type==='verification_complete' ? {type:'relay_started',bookingID:payload.bookingID} : {type:'start_idle'});
  const scan=await f.ble.scanForBooking('BK1');assert.equal(scan.bookingID,'BK1');
  const token={bookingID:'BK1',signature:'c'.repeat(64),nonce:scan.nonce};
  assert.equal((await f.ble.completeVerification(token)).type,'relay_started');
  assert.equal((await f.ble.startStatus('BK1')).type,'start_idle');
  const command=f.commands.find(c=>c.type==='verification_complete');assert.equal(command.signature,token.signature);
  assert.ok(f.chunks.every(n=>n<=20));f.ble.disconnect();
});
test('aborting NFC wait frees the transport for an actual cancellation command',async()=>{
  const f=fixture();await f.ble.connect();const controller=new AbortController();let entered;
  const started=new Promise(resolve=>entered=resolve);
  f.setReply(payload=>{if(payload.type==='start_scan'){entered();return null;}if(payload.type==='start_cancel')return{type:'scan_cancelled'};return{type:'start_idle'};});
  const request=f.ble.scanForBooking('BK1','S1',controller.signal);await started;controller.abort();
  await assert.rejects(request,/cancelled/);
  assert.equal((await f.ble.cancelStartScan('BK1','S1')).type,'scan_cancelled');
  assert.equal(f.commands.find(c=>c.type==='start_cancel').sessionID,'S1');f.ble.disconnect();
});
