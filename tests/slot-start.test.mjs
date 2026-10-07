import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
const source=await readFile(new URL('../slot-start.js',import.meta.url),'utf8');
const start=Date.parse('2026-10-07T06:30:00Z');
const booking={bookingID:'BK1',machineID:'M01',date:'2026-10-07',time:'12:00',status:'Confirmed',nfcRequired:false};
function fixture() {
  let now=start,connected=false;const states=[],calls=[];
  const receipt={type:'relay_started',deviceId:'SLWS-1',bookingID:'BK1',machineID:'M01'};
  const ble={currentState:()=>({connected,deviceId:'SLWS-1',capabilities:['verified_start_v1'],readerReady:true,sdReady:true,rtcReady:true,relaysEnabled:true}),
    connect:async()=>{calls.push('connect');connected=true;},startStatus:async()=>{calls.push('status');return{type:'start_idle'};},
    scanForBooking:async()=>{calls.push('scan');return{uid:'AABBCCDD'};},completeVerification:async()=>{calls.push('start');return receipt;}};
  const api={verifyNfc:async()=>{calls.push('verify');return{authorization:{signature:'signed'}};},confirmStart:async()=>{calls.push('confirm');}};
  const context=vm.createContext({Date});vm.runInContext(source,context);
  const flow=context.createSlotStart({ble,api,now:()=>now,onState:s=>states.push(s),onStarted:()=>calls.push('refresh')});
  return{flow,ble,api,states,calls,receipt,setTime:t=>now=t,setConnected:()=>connected=true};
}
test('shows prompt at slot opening but never opens device chooser from timer',async()=>{
  const f=fixture();f.setTime(start-1);f.flow.update([booking]);assert.equal(f.states.at(-1).status,'hidden');
  f.setTime(start);f.flow.tick();assert.equal(f.states.at(-1).status,'ready');assert.equal(f.calls.length,0);
  await f.flow.start();assert.deepEqual(f.calls,['connect','status','scan','verify','start','confirm','refresh']);assert.equal(f.states.at(-1).status,'started');
});
test('rejects wrong card and never sends a start command after verification fails',async()=>{
  const f=fixture();f.api.verifyNfc=async()=>{throw new Error('Wrong card');};f.flow.update([booking]);await f.flow.start();
  assert.ok(!f.calls.includes('start'));assert.equal(f.states.at(-1).status,'error');
});
test('confirmation retry never scans or energizes relay twice',async()=>{
  const f=fixture();f.api.confirmStart=async()=>{throw new Error('Offline');};f.flow.update([booking]);await f.flow.start();assert.equal(f.states.at(-1).status,'sync-pending');
  f.api.confirmStart=async()=>f.calls.push('confirmed');f.setTime(start+601000);await f.flow.start();
  assert.equal(f.calls.filter(c=>c==='start').length,1);assert.equal(f.states.at(-1).status,'started');
});
test('lost start response is recovered from controller status after deadline',async()=>{
  const f=fixture();f.ble.completeVerification=async()=>{throw new Error('Disconnected');};f.flow.update([booking]);await f.flow.start();
  f.setTime(start+601000);f.flow.tick();f.ble.startStatus=async()=>f.receipt;await f.flow.start();
  assert.equal(f.calls.filter(c=>c==='scan').length,1);assert.equal(f.states.at(-1).status,'started');
});
test('duplicate clicks cannot start concurrent NFC scans',async()=>{
  const f=fixture();f.flow.update([booking]);await Promise.all([f.flow.start(),f.flow.start()]);assert.equal(f.calls.filter(c=>c==='scan').length,1);
});
test('completed and cancelled bookings never offer start',()=>{
  for(const status of ['Active','Completed','Cancelled','NoShow']){const f=fixture();f.flow.update([{...booking,status}]);assert.equal(f.states.at(-1).status,'hidden');}
  const f=fixture();f.setTime(start+600000);f.flow.update([booking]);assert.equal(f.states.at(-1).status,'hidden');
});
test('already-connected browser starts scanning automatically once at opening',async()=>{
  const f=fixture();f.setConnected();f.flow.update([booking]);await new Promise(r=>setImmediate(r));
  f.flow.tick();assert.equal(f.calls.filter(c=>c==='scan').length,1);
});
