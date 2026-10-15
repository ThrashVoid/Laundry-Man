import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { authorizeStart, hardwareSign, verifyStartReceipt } from '../api/lib/_start-authorization.js';
process.env.HARDWARE_SYNC_SECRET = 'hardware-test-secret-'.repeat(3);
process.env.NFC_HMAC_SECRET = 'nfc-test-secret-'.repeat(3);
const start = Date.parse('2026-10-07T06:30:00Z')/1000;
const hash = uid => crypto.createHmac('sha256', process.env.NFC_HMAC_SECRET).update(uid).digest('hex');
const user = { id: 'user1', nfc_uid_hmac: hash('AABBCCDD') };
const row = { id: 'BK1', user_id:'user1', machine_id:'M01', booking_date:'2026-10-07', start_time:'12:00:00', status:'Confirmed', machine_status:'Available' };
function scan(overrides = {}) {
  const s = { deviceId:'SLWS-1', bookingID:'BK1', sessionID:'S1', revision:'a'.repeat(64), nonce:'b'.repeat(32), uid:'AABBCCDD', scannedAt:start, ...overrides };
  s.nfcHash=hash(s.uid);delete s.uid;
  s.proof = hardwareSign(`scan2|${s.deviceId}|${s.bookingID}|${s.sessionID}|${s.revision}|${s.nonce}|${s.nfcHash}|${s.scannedAt}`);
  return s;
}
test('approval binds device, booking, card, nonce and end time for only 30 seconds', () => {
  const token = authorizeStart(user,row,scan(),start);
  assert.equal(token.expiresAt,start+30); assert.equal(token.end,start+3600);
  assert.equal(token.signature,hardwareSign(`start2|SLWS-1|BK1|M01|S1|${'a'.repeat(64)}|${'b'.repeat(32)}|${user.nfc_uid_hmac}|${start+3600}|${start+30}`));
});
test('rejects wrong user/card, fabricated proof and missing linked card', () => {
  assert.throws(()=>authorizeStart({...user,id:'other'},row,scan(),start),/not found/);
  assert.throws(()=>authorizeStart(user,row,scan({uid:'11223344'}),start),/does not belong/);
  assert.throws(()=>authorizeStart(user,row,{...scan(),nfcHash:hash('11223344')},start),/authenticated/);
  assert.throws(()=>authorizeStart({...user,nfc_uid_hmac:null},row,scan(),start),/does not belong/);
});
test('rejects closed slot, cancelled or active booking, blocked machine and stale scan', () => {
  for (const now of [start-1,start+600]) assert.throws(()=>authorizeStart(user,row,scan(),now),/window/);
  for (const status of ['Active','Cancelled','Completed','NoShow']) assert.throws(()=>authorizeStart(user,{...row,status},scan(),start),/window/);
  assert.throws(()=>authorizeStart(user,{...row,machine_status:'Maintenance'},scan(),start),/unavailable/);
  assert.throws(()=>authorizeStart(user,row,scan(),start+61),/expired/);
  assert.throws(()=>authorizeStart(user,row,scan({bookingID:'BK2'}),start),/different booking/);
});
test('approval cannot extend beyond the start deadline', () => {
  assert.equal(authorizeStart(user,row,scan({scannedAt:start+599}),start+599).expiresAt,start+600);
});
test('only an authentic relay receipt can confirm a start', () => {
  const r={deviceId:'SLWS-1',bookingID:'BK1',machineID:'M01',sessionID:'S1',nonce:'b'.repeat(32),startedAt:start+5};
  r.proof=hardwareSign(`started2|SLWS-1|BK1|M01|S1|${r.nonce}|${r.startedAt}`);
  assert.equal(verifyStartReceipt(user,row,r,start+10),'2026-10-07T06:30:05.000Z');
  assert.throws(()=>verifyStartReceipt(user,row,{...r,startedAt:start+6},start+10),/authenticated/);
  assert.throws(()=>verifyStartReceipt(user,row,{...r,machineID:'M02'},start+10),/Invalid/);
});
