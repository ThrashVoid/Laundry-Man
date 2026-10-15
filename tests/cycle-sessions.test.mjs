import test, {after,before} from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {beginSession,cancelSession,confirmSession,findSession,recoverIdle,verifySession} from '../api/lib/_cycle-sessions.js';
import {hardwareSign} from '../api/lib/_start-authorization.js';
import * as startAuthorization from '../api/lib/_start-authorization.js';

process.env.HARDWARE_SYNC_SECRET='test-hardware-key-'.repeat(3);
process.env.NFC_HMAC_SECRET='test-card-key-'.repeat(3);
const db=new PGlite();
const q=(strings,...params)=>{
  const text=strings.reduce((out,part,i)=>out+(i?'$'+i:'')+part,'');
  return {text,params,then(resolve,reject){return db.query(text,params).then(r=>r.rows).then(resolve,reject);}};
};
q.transaction=queries=>db.transaction(async tx=>{
  const rows=[];
  for(const query of queries) rows.push((await tx.query(query.text,query.params)).rows);
  return rows;
});
const revision='a'.repeat(64),deviceId='SLWS-TEST';
const uid='AABBCCDD',nfcHash=crypto.createHmac('sha256',process.env.NFC_HMAC_SECRET).update(uid).digest('hex');
const user={id:'U1',nfc_uid_hmac:nfcHash};
const controller={deviceId,revision,proof:hardwareSign(`installed|${deviceId}|${revision}`)};
before(async()=>{
  // Execute the real additive migration, replacing only the Neon transport.
  const context=vm.createContext({process:{env:{DATABASE_URL:'isolated-test',SESSION_SECRET:'test-secret'}},Buffer,console:{info(){}}});
  const source=await readFile(new URL('../api/lib/_db.js',import.meta.url),'utf8');
  const module=new vm.SourceTextModule(source,{context});
  await module.link(name=>name==='crypto'?new vm.SyntheticModule(['default'],function(){this.setExport('default',crypto);},{context}):
    new vm.SyntheticModule(['neon'],function(){this.setExport('neon',()=>q);},{context}));
  await module.evaluate();await module.namespace.ensureSchema();
  await q`INSERT INTO users(id,email,name,nfc_uid_hmac) VALUES('U1','test@example.invalid','Test',${nfcHash})`;
  await q`INSERT INTO users(id,email,name,nfc_uid_hmac) VALUES('U2','second@example.invalid','Second',${'f'.repeat(64)})`;
});
after(()=>db.close());
async function fixture() {
  await db.exec('TRUNCATE cycle_sessions,bookings,hardware_sync_state; UPDATE machines SET status=\'Available\',running_until=NULL;');
  const start=new Date(Date.now()-30000),ist=new Date(start.getTime()+19800000).toISOString();
  await q`INSERT INTO bookings(id,user_id,machine_id,booking_date,start_time) VALUES('BK1','U1','M01',${ist.slice(0,10)},${ist.slice(11,19)})`;
  const schedule=[{bookingID:'BK1',machineID:'M01'}];
  await q`INSERT INTO hardware_sync_state(device_id,installed_revision,installed_schedule) VALUES(${deviceId},${revision},${JSON.stringify(schedule)}::jsonb)`;
  const [row]=await q`SELECT b.*,m.status AS machine_status FROM bookings b JOIN machines m ON m.id=b.machine_id WHERE b.id='BK1'`;
  return row;
}
function scan(sessionID,overrides={}) {
  const s={deviceId,revision,bookingID:'BK1',sessionID,nonce:crypto.randomBytes(16).toString('hex'),uid,scannedAt:Math.floor(Date.now()/1000),...overrides};
  s.nfcHash=crypto.createHmac('sha256',process.env.NFC_HMAC_SECRET).update(s.uid).digest('hex');delete s.uid;
  s.proof=hardwareSign(`scan2|${s.deviceId}|${s.bookingID}|${s.sessionID}|${s.revision}|${s.nonce}|${s.nfcHash}|${s.scannedAt}`);return s;
}
function receipt(authorization) {
  const r={deviceId,bookingID:'BK1',machineID:'M01',sessionID:authorization.sessionID,nonce:authorization.nonce,startedAt:Math.floor(Date.now()/1000)};
  r.proof=hardwareSign(`started2|${deviceId}|BK1|M01|${r.sessionID}|${r.nonce}|${r.startedAt}`);return r;
}
test('real database: reserve, verify, ACK, restore running session, and idempotent confirmation',async()=>{
  const row=await fixture(),s=await beginSession(q,user,row,controller);
  assert.equal(s.state,'scanning');
  const authorization=await verifySession(q,user,row,scan(s.sessionID));
  assert.equal((await q`SELECT status FROM bookings WHERE id='BK1'`)[0].status,'Confirmed');
  assert.equal((await q`SELECT status FROM machines WHERE id='M01'`)[0].status,'Available');
  const ack=receipt(authorization);
  assert.equal((await confirmSession(q,user,row,ack)).state,'running');
  assert.equal((await confirmSession(q,user,row,ack)).sessionID,s.sessionID);
  assert.equal((await q`SELECT status FROM bookings WHERE id='BK1'`)[0].status,'Active');
  assert.equal((await q`SELECT status FROM machines WHERE id='M01'`)[0].status,'Running');
  assert.equal((await findSession(q,user,'BK1')).id,s.sessionID);
  const logs=await q`SELECT payload FROM audit_events WHERE payload->>'sessionID'=${s.sessionID}`;
  assert.equal(logs.length,4);assert.ok(!JSON.stringify(logs).includes(uid));
});
test('real database: two concurrent start requests obtain only one machine reservation',async()=>{
  const row=await fixture();
  await q`INSERT INTO bookings(id,user_id,machine_id,booking_date,start_time)
    SELECT 'BK2','U2',machine_id,booking_date,start_time-INTERVAL '1 second' FROM bookings WHERE id='BK1'`;
  const [other]=await q`SELECT b.*,m.status AS machine_status FROM bookings b JOIN machines m ON m.id=b.machine_id WHERE b.id='BK2'`;
  await q`UPDATE hardware_sync_state SET installed_schedule=installed_schedule||'[{"bookingID":"BK2","machineID":"M01"}]'::jsonb`;
  const results=await Promise.allSettled([beginSession(q,user,row,controller),beginSession(q,{id:'U2',nfc_uid_hmac:'f'.repeat(64)},other,controller)]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal((await q`SELECT * FROM cycle_sessions WHERE state='scanning'`).length,1);
  await assert.rejects(async()=>await q`INSERT INTO cycle_sessions(id,booking_id,user_id,machine_id,device_id,revision,state,expires_at)
    VALUES('other','BK2','U1','M01',${deviceId},${revision},'scanning',NOW()+INTERVAL '1 minute')`,/unique|duplicate/i);
});
test('real database: cancellation invalidates old scan and permits a new explicit session',async()=>{
  const row=await fixture(),s=await beginSession(q,user,row,controller),oldScan=scan(s.sessionID);
  await cancelSession(q,user,row,s.sessionID);
  const newer=await beginSession(q,user,row,controller);
  assert.notEqual(newer.sessionID,s.sessionID);
  await assert.rejects(verifySession(q,user,row,oldScan),/no longer current/);
  await assert.rejects(verifySession(q,user,row,scan(newer.sessionID,{uid:'11223344'})),/does not belong/);
});
test('real database: fabricated ACK, wrong device/session, and unsigned scan cannot start a cycle',async()=>{
  const row=await fixture(),s=await beginSession(q,user,row,controller);
  const input=scan(s.sessionID);
  await assert.rejects(verifySession(q,user,row,{...input,proof:'0'.repeat(64)}),/authenticated/);
  const authorization=await verifySession(q,user,row,input),ack=receipt(authorization);
  await assert.rejects(confirmSession(q,user,row,{...ack,sessionID:'other'}),/authenticated/);
  await assert.rejects(confirmSession(q,user,row,{...ack,deviceId:'wrong'}),/authenticated/);
  await assert.rejects(confirmSession(q,user,row,{...ack,proof:'0'.repeat(64)}),/authenticated/);
  await assert.rejects(cancelSession(q,user,row,s.sessionID),/already have been sent/);
  assert.equal((await q`SELECT status FROM machines WHERE id='M01'`)[0].status,'Available');
});
test('real database: signed idle cannot release an unexpired authorization or running session',async()=>{
  const row=await fixture(),s=await beginSession(q,user,row,controller),authorization=await verifySession(q,user,row,scan(s.sessionID));
  const idle={deviceId,bookingID:'BK1',sessionID:s.sessionID,checkedAt:Math.floor(Date.now()/1000)};
  idle.proof=hardwareSign(`idle2|${deviceId}|BK1|${s.sessionID}|${idle.checkedAt}`);
  await assert.rejects(recoverIdle(q,user,row,s.sessionID,idle),/unconfirmed/);
  await q`UPDATE cycle_sessions SET start_approval=jsonb_set(start_approval,'{expiresAt}',to_jsonb(${idle.checkedAt-1}::bigint)) WHERE id=${s.sessionID}`;
  assert.equal((await recoverIdle(q,user,row,s.sessionID,idle)).state,'failed');
  assert.equal(authorization.sessionID,s.sessionID);
});
test('real database: wrong controller, missing binding, occupied machine and unopened slot are rejected',async()=>{
  const row=await fixture();
  await assert.rejects(beginSession(q,user,row,{...controller,deviceId:'wrong'}),/identity/);
  await q`UPDATE hardware_sync_state SET installed_schedule='[]'::jsonb`;
  await assert.rejects(beginSession(q,user,row,controller),/no installed schedule/);
  await fixture();await q`UPDATE machines SET status='Running' WHERE id='M01'`;
  await assert.rejects(beginSession(q,user,row,controller),/currently in use/);
  const future=new Date(Date.now()+19800000+3600000).toISOString();
  await assert.rejects(beginSession(q,user,{...row,booking_date:future.slice(0,10),start_time:future.slice(11,19)},controller),/not started/);
});
test('real database: one card/account cannot run simultaneous sessions on different machines',async()=>{
  const row=await fixture();await beginSession(q,user,row,controller);
  await q`INSERT INTO bookings(id,user_id,machine_id,booking_date,start_time) SELECT 'BK2',user_id,'M02',booking_date,start_time FROM bookings WHERE id='BK1'`;
  await q`UPDATE hardware_sync_state SET installed_schedule=installed_schedule||'[{"bookingID":"BK2","machineID":"M02"}]'::jsonb`;
  const [other]=await q`SELECT b.*,m.status AS machine_status FROM bookings b JOIN machines m ON m.id=b.machine_id WHERE b.id='BK2'`;
  await assert.rejects(beginSession(q,user,other,controller),/one_cycle_per_user/);
});
test('real database: a signed stopped receipt settles the cycle and machine instead of claiming it is running',async()=>{
  const row=await fixture(),s=await beginSession(q,user,row,controller),authorization=await verifySession(q,user,row,scan(s.sessionID));
  const ack=receipt(authorization);await confirmSession(q,user,row,ack);
  ack.completedAt=ack.startedAt;ack.stopProof=hardwareSign(`stopped2|${deviceId}|BK1|M01|${s.sessionID}|${ack.nonce}|${ack.completedAt}`);
  assert.equal((await confirmSession(q,user,row,ack)).state,'completed');
  assert.equal((await q`SELECT status FROM machines WHERE id='M01'`)[0].status,'Available');
  assert.equal((await q`SELECT status FROM bookings WHERE id='BK1'`)[0].status,'Completed');
});
async function sync(events) {
  const context=vm.createContext({process,Buffer,Date,console});
  const values={crypto:{default:crypto},'./_db.js':{ensureSchema:async()=>{},sql:()=>q,cancelExpiredNfcBookings:async()=>{}},
    './_auth.js':{requireUser:async()=>({id:'U1',role:'admin'}),audit:async()=>{}},
    './_http.js':{method:()=>true,body:req=>req.body,fail:(res,error)=>{throw error;}},
    './_start-authorization.js':startAuthorization,'./_cycle-sessions.js':{confirmSession}};
  const source=await readFile(new URL('../api/lib/_sync-handler.js',import.meta.url),'utf8');
  const module=new vm.SourceTextModule(source,{context});
  await module.link(name=>new vm.SyntheticModule(Object.keys(values[name]),function(){for(const[k,v]of Object.entries(values[name]))this.setExport(k,v);},{context}));await module.evaluate();
  const res={setHeader(){},status(code){this.code=code;return this;},json(data){this.data=data;}};
  await module.namespace.default({method:'POST',body:{deviceId,events}},res);return res;
}
function deviceEvent(type,payload,index) {
  const e={id:`${deviceId}:test:${index}`,type,payload,occurredAt:new Date().toISOString()};
  e.proof=hardwareSign(`event2|${deviceId}|${e.id}|${type}|${payload.bookingID}|${payload.machineID}|${payload.sessionID}|${e.occurredAt}`);return e;
}
test('real hardware-sync SQL: signed device events recover a lost ACK and settle completion',async()=>{
  const row=await fixture(),s=await beginSession(q,user,row,controller),authorization=await verifySession(q,user,row,scan(s.sessionID)),ack=receipt(authorization);
  const payload={bookingID:'BK1',machineID:'M01',sessionID:s.sessionID,nonce:ack.nonce,startedAt:ack.startedAt,receiptProof:ack.proof};
  assert.equal((await sync([deviceEvent('booking_activated',payload,1)])).code,200);
  assert.equal((await q`SELECT state FROM cycle_sessions WHERE id=${s.sessionID}`)[0].state,'running');
  const stopped=deviceEvent('relay_stopped',payload,2);
  await sync([stopped]);await sync([stopped]);
  assert.equal((await q`SELECT state FROM cycle_sessions WHERE id=${s.sessionID}`)[0].state,'completed');
  assert.equal((await q`SELECT status FROM bookings WHERE id='BK1'`)[0].status,'Completed');
  assert.equal((await q`SELECT status FROM machines WHERE id='M01'`)[0].status,'Available');
});
test('real hardware-sync SQL: legacy logs are retained but never create an active booking',async()=>{
  await fixture();
  const legacy={id:'legacy:boot:1',type:'booking_activated',occurredAt:new Date().toISOString(),payload:{bookingID:'BK1',machineID:'M01'}};
  await sync([legacy]);await sync([legacy]);
  assert.equal((await q`SELECT * FROM hardware_events WHERE id=${legacy.id}`).length,1);
  assert.equal((await q`SELECT status FROM bookings WHERE id='BK1'`)[0].status,'Confirmed');
  assert.equal((await q`SELECT status FROM machines WHERE id='M01'`)[0].status,'Available');
});
test('real admin SQL: a pending hardware start cannot be cancelled and a running machine cannot be reset by a stale form',async()=>{
  const row=await fixture(),s=await beginSession(q,user,row,controller),authorization=await verifySession(q,user,row,scan(s.sessionID));
  const source=await readFile(new URL('../api/admin/state.js',import.meta.url),'utf8'),context=vm.createContext({});
  const values={'../lib/_db.js':{ensureSchema:async()=>{},sql:()=>q,cancelExpiredNfcBookings:async()=>{}},
    '../lib/_auth.js':{requireUser:async()=>({id:'U1',role:'admin'}),audit:async()=>{},publicUser:u=>u},
    '../lib/_http.js':{body:req=>req.body,method:()=>true,fail:(res,error)=>res.status(error.status||500).json({error:error.message})}};
  const module=new vm.SourceTextModule(source,{context});
  await module.link(name=>new vm.SyntheticModule(Object.keys(values[name]),function(){for(const[k,v]of Object.entries(values[name]))this.setExport(k,v);},{context}));await module.evaluate();
  const res={status(code){this.code=code;return this;},json(data){this.data=data;}};
  await module.namespace.default({method:'POST',body:{action:'booking-status',payload:{bookingID:'BK1',status:'Cancelled'}}},res);
  assert.equal(res.code,409);assert.equal((await q`SELECT status FROM bookings WHERE id='BK1'`)[0].status,'Confirmed');
  await confirmSession(q,user,row,receipt(authorization));
  await module.namespace.default({method:'POST',body:{action:'machines',payload:{machines:['M01','M02','M03'].map(id=>({id,status:'Available'}))}}},res);
  assert.equal(res.code,200);assert.equal((await q`SELECT status FROM machines WHERE id='M01'`)[0].status,'Running');
});
test('real database: concurrent duplicate approvals and ACKs return the same session with one start audit',async()=>{
  const row=await fixture(),s=await beginSession(q,user,row,controller),input=scan(s.sessionID);
  const approvals=await Promise.all([verifySession(q,user,row,input),verifySession(q,user,row,input)]);
  assert.deepEqual(approvals[0],approvals[1]);
  const ack=receipt(approvals[0]);
  const confirmations=await Promise.all([confirmSession(q,user,row,ack),confirmSession(q,user,row,ack)]);
  assert.equal(confirmations[0].sessionID,confirmations[1].sessionID);
  assert.equal((await q`SELECT id FROM audit_events WHERE event_type='cycle.start_acknowledged' AND payload->>'sessionID'=${s.sessionID}`).length,1);
});
test('real booking SQL: create, list, reschedule and cancel future reservations still work',async()=>{
  await fixture();await q`UPDATE app_settings SET sunday_maintenance=FALSE,opening_hour=0,closing_hour=24 WHERE id=1`;
  const source=await readFile(new URL('../api/bookings.js',import.meta.url),'utf8'),context=vm.createContext({crypto,Date});
  const values={'./lib/_db.js':{ensureSchema:async()=>{},sql:()=>q,cancelExpiredNfcBookings:async()=>{}},
    './lib/_auth.js':{requireUser:async()=>user,audit:async()=>{}},
    './lib/_http.js':{body:req=>req.body,method:()=>true,fail:(res,error)=>{throw error;}},
    './lib/_cycle-sessions.js':{sessionView:s=>s}};
  const module=new vm.SourceTextModule(source,{context});
  await module.link(name=>new vm.SyntheticModule(Object.keys(values[name]),function(){for(const[k,v]of Object.entries(values[name]))this.setExport(k,v);},{context}));await module.evaluate();
  const res={status(code){this.code=code;return this;},json(data){this.data=data;}};
  const date=new Date(Date.now()+86400000).toISOString().slice(0,10);
  await module.namespace.default({method:'POST',body:{machineID:'M02',date,time:'08:00',weight:5}},res);
  assert.equal(res.code,201);const bookingID=res.data.booking.bookingID;
  await module.namespace.default({method:'POST',body:{action:'reschedule',bookingID,machineID:'M02',date,time:'09:00'}},res);
  assert.equal(res.data.booking.time,'09:00');
  await module.namespace.default({method:'GET',query:{}},res);assert.ok(res.data.bookings.some(b=>b.bookingID===bookingID));
  await module.namespace.default({method:'POST',body:{action:'cancel',bookingID}},res);assert.equal(res.data.booking.status,'Cancelled');
});
