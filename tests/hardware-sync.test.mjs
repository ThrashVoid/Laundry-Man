import test from 'node:test';
import assert from 'node:assert/strict';
import { hardwareSign } from '../api/lib/_start-authorization.js';
import { validateEvents, scheduleFromRows } from '../api/lib/_sync-handler.js';
process.env.HARDWARE_SYNC_SECRET='hardware-test-secret-'.repeat(3);
const valid=()=>({id:'SLWS-01:boot:1',type:'booking_activated',occurredAt:'2026-01-01T04:30:00Z',payload:{bookingID:'BK123',machineID:'M01'}});
test('IST booking times convert to UTC epochs',()=>{
  const [entry]=scheduleFromRows([{id:'BK1',machine_id:'M01',booking_date:'2026-09-09',start_time:'13:00:00',nfc_uid_hmac:'a'.repeat(64),status:'Confirmed'}]);
  assert.equal(new Date(entry.start*1000).toISOString(),'2026-09-09T07:30:00.000Z');assert.equal(entry.end-entry.start,3600);assert.equal(entry.activateBefore-entry.start,600);
});
test('rejects unbounded batches, invalid events, and ambiguous clock timestamps',()=>{
  assert.throws(()=>validateEvents(Array(17).fill(valid())));
  assert.throws(()=>validateEvents([{...valid(),occurredAt:'2026-01-01T10:00:00'}]));
  assert.throws(()=>validateEvents([{...valid(),type:'admin_grant'}]));
  assert.throws(()=>validateEvents([{...valid(),payload:{bookingID:'BK123',machineID:'unknown'}}]));
});
test('accepts valid bounded events and omits untrusted extra fields',()=>{
  const input=valid();input.payload.role='admin';input.proof=hardwareSign(`event2|SLWS-01|${input.id}|${input.type}|BK123|M01||${input.occurredAt}`);const events=validateEvents([input],'SLWS-01');
  assert.equal(events.length,1);assert.equal(events[0].payload.role,undefined);
});
test('unsigned legacy logs are archive-only and a forged signed event is rejected',()=>{
  assert.equal(validateEvents([valid()],'SLWS-01')[0].legacy,true);
  assert.throws(()=>validateEvents([{...valid(),proof:'0'.repeat(64)}],'SLWS-01'),/Unauthenticated/);
});
