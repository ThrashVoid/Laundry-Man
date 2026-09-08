import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
const source=await readFile(new URL('../auto-sync.js',import.meta.url),'utf8');
function fixture() {
  const context=vm.createContext({AbortController});vm.runInContext(source,context);
  const states=[],calls=[],timers=new Map();let timerId=0;
  const env={online:true,connected:true};
  const info={protocol:2,deviceId:'SLWS-1',capabilities:['auto_sync_v1'],sdReady:true,rtcReady:true,epoch:100,revision:'old',proof:'proof'};
  const packet={version:2,deviceId:'SLWS-1',revision:'new'};
  let events=[];
  const ble={currentState:()=>({connected:env.connected}),identify:async()=>({...info}),pullHardwareEvents:async()=>events,
    setClock:async()=>calls.push('clock'),acknowledgeEvents:async()=>calls.push('ack'),
    syncSchedule:async()=>{calls.push('install');info.revision=packet.revision;return{revision:packet.revision,proof:'proof'};}};
  const api={hardwareSync:async data=>{calls.push(data.action||'upload');return data.action?{ok:true}:{packet,clock:{epoch:100},acknowledgedEventIds:events.map(e=>e.id),acknowledgement:{ids:events.map(e=>e.id)}};}};
  const bridge=context.createLaundryAutoSync({ble,api,online:()=>env.online,onState:s=>states.push(s),now:()=>1000,
    schedule:(fn,delay)=>{const id=++timerId;timers.set(id,{fn,delay});return id;},unschedule:id=>timers.delete(id)});
  return{bridge,ble,api,states,calls,timers,env,info,packet,setEvents:value=>events=value};
}
test('installs once, confirms SD, and polls without rewriting unchanged schedules',async()=>{
  const f=fixture();await f.bridge.start();await f.bridge.request();
  assert.deepEqual(f.calls,['upload','install','installed','upload']);
  assert.equal(f.states.at(-1).status,'synced');assert.equal([...f.timers.values()][0].delay,15000);
});
test('uploaded logs are acknowledged before schedule installation',async()=>{
  const f=fixture();f.setEvents([{id:'e1'}]);await f.bridge.start();
  assert.deepEqual(f.calls,['upload','ack','install','installed']);
});
test('database failure retains local logs and schedules a bounded retry',async()=>{
  const f=fixture();f.setEvents([{id:'e1'}]);f.api.hardwareSync=async()=>{throw Error('Network failed');};await f.bridge.start();
  assert.deepEqual(f.calls,[]);assert.equal(f.states.at(-1).status,'retrying');assert.equal([...f.timers.values()][0].delay,30000);
});
test('missing acknowledgement never deletes local events',async()=>{
  const f=fixture();f.setEvents([{id:'e1'}]);f.api.hardwareSync=async()=>({packet:f.packet,acknowledgedEventIds:[],clock:{epoch:100}});await f.bridge.start();
  assert.ok(!f.calls.includes('ack'));assert.equal(f.states.at(-1).status,'retrying');
});
test('offline or disconnected state performs no work; reconnect resumes',async()=>{
  const f=fixture();f.env.online=false;await f.bridge.start();assert.deepEqual(f.calls,[]);
  f.env.online=true;await f.bridge.request();assert.equal(f.states.at(-1).status,'synced');
});
test('old firmware is blocked before cloud upload',async()=>{
  const f=fixture();f.info.protocol=1;await f.bridge.start();assert.equal(f.states.at(-1).status,'firmware-required');assert.deepEqual(f.calls,[]);assert.equal(f.bridge.enabled,false);
});
test('server revocation stops retries and requests Google reauthentication',async()=>{
  const f=fixture();f.api.hardwareSync=async()=>{throw Object.assign(Error('Denied'),{status:403});};await f.bridge.start();
  assert.equal(f.bridge.enabled,false);assert.equal(f.states.at(-1).status,'sign-in-required');assert.equal(f.timers.size,0);
});
test('failed SD installation never reports success or sends installation receipt',async()=>{
  const f=fixture();f.ble.syncSchedule=async()=>{throw Error('SD write failure');};await f.bridge.start();
  assert.ok(!f.calls.includes('installed'));assert.equal(f.states.at(-1).lastSuccess,null);
});
test('multiple manual and automatic triggers share a single running cycle',async()=>{
  const f=fixture();let release;const barrier=new Promise(resolve=>release=resolve);const original=f.ble.identify;
  f.ble.identify=async()=>{await barrier;return original();};const first=f.bridge.start(),second=f.bridge.request();release();await Promise.all([first,second]);
  assert.equal(f.calls.filter(x=>x==='upload').length,1);assert.equal([...f.timers.values()][0].delay,1000);
});
test('pause during network request prevents acknowledgement and installation',async()=>{
  const f=fixture();let release,entered;const arrived=new Promise(r=>entered=r),barrier=new Promise(r=>release=r);
  f.api.hardwareSync=async()=>{entered();await barrier;return{packet:f.packet,clock:{epoch:100},acknowledgedEventIds:[]};};
  const task=f.bridge.start();await arrived;f.bridge.stop();release();await task;
  assert.deepEqual(f.calls,[]);assert.equal(f.timers.size,0);
});
test('fresh server clock is applied when the RTC is not validated',async()=>{
  const f=fixture();f.info.rtcReady=false;await f.bridge.start();assert.deepEqual(f.calls,['upload','clock','install','installed']);
});
test('installation receipt failure is retried without rewriting the SD schedule',async()=>{
  const f=fixture();const original=f.api.hardwareSync;let fail=true;
  f.api.hardwareSync=async d=>{if(d.action&&fail){fail=false;throw Error('Lost response');}return original(d);};
  await f.bridge.start();await f.bridge.request();assert.equal(f.calls.filter(x=>x==='install').length,1);assert.equal(f.states.at(-1).status,'synced');
});

test('reconnect during an outstanding BLE exchange schedules a fresh cycle',async()=>{
  const f=fixture();let release;const barrier=new Promise(r=>release=r),original=f.ble.identify;
  f.ble.identify=async()=>{await barrier;return original();};
  const task=f.bridge.start();f.bridge.connectionChanged();
  const pending=[...f.timers.values()][0];pending.fn();
  release();await task;
  assert.deepEqual(f.calls,[]);
  assert.equal([...f.timers.values()].at(-1).delay,1000);
  await f.bridge.request();assert.equal(f.states.at(-1).status,'synced');
});
