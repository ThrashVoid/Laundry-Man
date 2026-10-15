import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const source=await readFile(new URL('../slot-start.js',import.meta.url),'utf8');
const start=Date.parse('2026-10-15T06:30:00Z');
const booking={bookingID:'BK1',machineID:'M01',date:'2026-10-15',time:'12:00',status:'Confirmed',nfcRequired:false};
function fixture(initial=null) {
  let now=start,connected=false,saved=initial;const states=[],calls=[];
  const info={deviceId:'SLWS-1',capabilities:['verified_start_v2'],readerReady:true,sdReady:true,rtcReady:true,relaysEnabled:true};
  const receipt={type:'relay_started',deviceId:'SLWS-1',bookingID:'BK1',machineID:'M01',sessionID:'S1'};
  const authorization={sessionID:'S1',expiresAt:start/1000+30,signature:'signed'};
  const ble={currentState:()=>({connected,...info}),connect:async()=>{calls.push('connect');connected=true;},identify:async()=>info,
    startStatus:async()=>{calls.push('status');return{type:'start_idle'};},cancelStartScan:async()=>calls.push('cancel-reader'),
    scanForBooking:async()=>{calls.push('scan');return{uid:'AABBCCDD',sessionID:'S1'};},completeVerification:async()=>{calls.push('start');return receipt;}};
  const api={startSession:async(action)=>{
    calls.push(action);
    if(action==='begin') saved={sessionID:'S1',state:'scanning'};
    if(action==='cancel') saved={...saved,state:'cancelled'};
    if(action==='recover') saved={...saved,state:'failed'};
    return{session:saved,authorization:saved?.state==='authorized'?authorization:null};
  },verifyNfc:async()=>{calls.push('verify');saved={...saved,state:'authorized'};return{authorization};},
    confirmStart:async()=>{calls.push('confirm');saved={...saved,state:'running'};return{session:saved};}};
  const context=vm.createContext({Date,AbortController});vm.runInContext(source,context);
  const flow=context.createSlotStart({ble,api,now:()=>now,onState:s=>states.push(s),onStarted:()=>calls.push('refresh')});
  return{flow,ble,api,states,calls,receipt,authorization,setTime:t=>now=t,setConnected:()=>connected=true};
}
test('before slot the button stays inactive; opening a slot never auto-scans even when connected',async()=>{
  const f=fixture();f.setConnected();f.setTime(start-1);f.flow.update([booking]);assert.equal(f.states.at(-1).status,'scheduled');
  await f.flow.start();assert.equal(f.calls.length,0);
  f.setTime(start);f.flow.tick();assert.equal(f.states.at(-1).status,'ready');assert.equal(f.calls.length,0);
  await f.flow.start();assert.deepEqual(f.calls,['connect','status','begin','scan','verify','start','confirm','refresh']);
  assert.equal(f.states.at(-1).status,'started');
});
test('wrong card, backend timeout or rejection never sends START',async()=>{
  const f=fixture();f.api.verifyNfc=async()=>{throw new Error('Wrong card');};f.flow.update([booking]);await f.flow.start();
  assert.ok(!f.calls.includes('start'));assert.equal(f.states.at(-1).status,'error');
});
test('signed receipt retry never scans or energizes twice',async()=>{
  const f=fixture();f.api.confirmStart=async()=>{throw new Error('Offline');};f.flow.update([booking]);await f.flow.start();assert.equal(f.states.at(-1).status,'sync-pending');
  f.api.confirmStart=async()=>({session:{state:'running',sessionID:'S1'}});f.setTime(start+601000);await f.flow.start();
  assert.equal(f.calls.filter(c=>c==='start').length,1);assert.equal(f.states.at(-1).status,'started');
});
test('refresh with authorized session recovers signed ACK after deadline without another scan',async()=>{
  const saved={sessionID:'S1',state:'authorized'},f=fixture(saved);
  f.setTime(start+601000);f.flow.update([{...booking,cycleSession:saved}]);assert.equal(f.states.at(-1).status,'recovery');
  f.ble.startStatus=async()=>f.receipt;await f.flow.start();
  assert.ok(!f.calls.includes('scan'));assert.ok(!f.calls.includes('start'));assert.equal(f.states.at(-1).status,'started');
});
test('refresh while reading explicitly cancels old reader session before starting a new one',async()=>{
  const saved={sessionID:'old',state:'scanning'},f=fixture(saved);
  f.flow.update([{...booking,cycleSession:saved}]);await f.flow.start();
  assert.ok(f.calls.indexOf('cancel-reader')<f.calls.indexOf('begin'));
  assert.ok(f.calls.indexOf('cancel')<f.calls.indexOf('begin'));
});
test('duplicate clicks issue only one NFC scan',async()=>{
  const f=fixture();f.flow.update([booking]);await Promise.all([f.flow.start(),f.flow.start()]);assert.equal(f.calls.filter(c=>c==='scan').length,1);
});
test('reader cancellation aborts the wait and tells the ESP32 and backend',async()=>{
  const f=fixture();let entered;
  const waiting=new Promise(resolve=>entered=resolve);
  f.ble.scanForBooking=async(id,sid,signal)=>{entered();return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(Object.assign(new Error('Cancelled'),{name:'AbortError'}))));};
  f.flow.update([booking]);const running=f.flow.start();await waiting;await f.flow.cancel();await running;
  assert.ok(f.calls.includes('cancel-reader'));assert.ok(f.calls.includes('cancel'));assert.ok(!f.calls.includes('start'));
  assert.equal(f.states.at(-1).status,'cancelled');
});
test('running state restores from backend on page load and never offers another start',()=>{
  const f=fixture();f.flow.update([{...booking,status:'Active',cycleSession:{sessionID:'saved',state:'running',startedAt:'2026-10-15T06:30:05Z'}}]);
  assert.equal(f.states.at(-1).status,'started');assert.equal(f.states.at(-1).session.sessionID,'saved');
});
test('completed/cancelled/no-show and closed slots never offer NFC',()=>{
  for(const status of ['Completed','Cancelled','NoShow']){const f=fixture();f.flow.update([{...booking,status}]);assert.equal(f.states.at(-1).status,'hidden');}
  const f=fixture();f.setTime(start+600000);f.flow.update([booking]);assert.equal(f.states.at(-1).status,'hidden');
});
test('old firmware and wrong-machine acknowledgements fail closed',async()=>{
  const f=fixture();f.ble.identify=async()=>({capabilities:['verified_start_v1']});f.flow.update([booking]);await f.flow.start();assert.ok(!f.calls.includes('begin'));
  const g=fixture();g.ble.completeVerification=async()=>({...g.receipt,machineID:'M02'});g.flow.update([booking]);await g.flow.start();
  assert.ok(!g.calls.includes('confirm'));assert.equal(g.states.at(-1).status,'error');
});
test('connected running cycle polls only status and settles a signed stop without scanning or restarting',async()=>{
  const f=fixture(),saved={sessionID:'S1',deviceId:'SLWS-1',state:'running'};f.setConnected();
  f.ble.startStatus=async()=>{f.calls.push('status');return{...f.receipt,completedAt:start/1000+3600};};
  f.api.confirmStart=async()=>{f.calls.push('confirm');return{session:{...saved,state:'completed'}};};
  f.flow.update([{...booking,status:'Active',cycleSession:saved}]);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.states.at(-1).status,'complete');assert.ok(f.calls.includes('confirm'));
  assert.ok(!f.calls.includes('scan'));assert.ok(!f.calls.includes('start'));assert.ok(!f.calls.includes('connect'));
});
test('refresh can reconnect a running monitor without rescanning or sending START',async()=>{
  const f=fixture();f.flow.update([{...booking,status:'Active',cycleSession:{sessionID:'S1',deviceId:'SLWS-1',state:'running'}}]);
  await f.flow.reconnect();assert.ok(f.calls.includes('connect'));assert.ok(f.calls.includes('status'));
  assert.ok(!f.calls.includes('scan'));assert.ok(!f.calls.includes('start'));
  assert.equal(f.states.at(-1).status,'started');
});
