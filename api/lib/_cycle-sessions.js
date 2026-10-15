import crypto from 'node:crypto';
import { authentic, authorizeStart, bookingWindow, verifyStartReceipt } from './_start-authorization.js';

const deny = (message, status = 409) => { throw Object.assign(new Error(message), { status }); };
export const sessionView = s => s ? {
  sessionID:s.id, bookingID:s.booking_id, machineID:s.machine_id, deviceId:s.device_id,
  state:s.state, expiresAt:s.expires_at, nfcVerifiedAt:s.nfc_verified_at,
  startedAt:s.started_at, completedAt:s.completed_at, failureReason:s.failure_reason
} : null;
export async function findSession(q, user, bookingID) {
  return (await q`SELECT * FROM cycle_sessions WHERE booking_id=${bookingID} AND user_id=${user.id}`)[0];
}
async function event(q, user, row, session, type, reason = '') {
  const payload = { userID:user.id, bookingID:row.id, machineID:row.machine_id,
    sessionID:session?.id, deviceId:session?.device_id, result:type, reason };
  await q`INSERT INTO audit_events(id,actor_id,event_type,payload)
    VALUES(${crypto.randomUUID()},${user.id},${type},${JSON.stringify(payload)}::jsonb)`;
}
export async function boundController(q, row, controller) {
  if (!controller || !/^[\w:-]{1,80}$/.test(controller.deviceId || '') ||
      !/^[a-f0-9]{64}$/.test(controller.revision || '') ||
      !authentic(`installed|${controller.deviceId}|${controller.revision}`, controller.proof)) {
    deny('The controller identity could not be verified. Reconnect the correct machine.', 403);
  }
  const [binding] = await q`SELECT device_id FROM hardware_sync_state
    WHERE device_id=${controller.deviceId} AND installed_revision=${controller.revision}
      AND EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(installed_schedule,'[]'::jsonb)) e
        WHERE e->>'bookingID'=${row.id} AND e->>'machineID'=${row.machine_id})`;
  if (!binding) deny('This controller has no installed schedule for your machine. Ask the administrator to sync it.');
}
export async function beginSession(q, user, row, controller) {
  if (!row || row.user_id !== user.id) deny('No active booking found.', 404);
  const { start, deadline } = bookingWindow(row), now = Date.now()/1000;
  if (now < start) deny('Your slot has not started yet.');
  if (now >= deadline || row.status !== 'Confirmed') deny('Your slot start window has closed or this booking has already started.');
  if (!user.nfc_uid_hmac) deny('Link your NFC card before starting a machine.', 403);
  await boundController(q, row, controller);
  const sessionID = crypto.randomUUID();
  // Separate statements in one transaction: every start on a machine takes the
  // same row lock before evaluating occupancy. The partial unique index is a
  // second guard against concurrent requests, including different bookings.
  const results = await q.transaction([
    q`SELECT id FROM machines WHERE id=${row.machine_id} FOR UPDATE`,
    q`SELECT id FROM bookings WHERE id=${row.id} AND user_id=${user.id} FOR UPDATE`,
    q`UPDATE cycle_sessions SET state='expired',failure_reason='NFC reading timed out',updated_at=NOW()
      WHERE machine_id=${row.machine_id} AND state='scanning' AND expires_at<=NOW()`,
    q`INSERT INTO cycle_sessions(id,booking_id,user_id,machine_id,device_id,revision,state,expires_at)
      SELECT ${sessionID},b.id,b.user_id,b.machine_id,${controller.deviceId},${controller.revision},'scanning',LEAST(NOW()+INTERVAL '45 seconds',((b.booking_date+b.start_time) AT TIME ZONE 'Asia/Kolkata')+INTERVAL '10 minutes')
      FROM bookings b JOIN machines m ON m.id=b.machine_id JOIN users u ON u.id=b.user_id
      WHERE b.id=${row.id} AND b.user_id=${user.id} AND b.status='Confirmed' AND u.nfc_uid_hmac IS NOT NULL
        AND m.status='Available'
        AND NOW()>=((b.booking_date+b.start_time) AT TIME ZONE 'Asia/Kolkata')
        AND NOW()<((b.booking_date+b.start_time) AT TIME ZONE 'Asia/Kolkata')+INTERVAL '10 minutes'
        AND NOT EXISTS(SELECT 1 FROM bookings other WHERE other.machine_id=b.machine_id AND other.status='Active')
        AND NOT EXISTS(SELECT 1 FROM cycle_sessions busy WHERE busy.machine_id=b.machine_id AND busy.state IN ('scanning','authorized','running'))
      ON CONFLICT(booking_id) DO UPDATE SET id=EXCLUDED.id,device_id=EXCLUDED.device_id,revision=EXCLUDED.revision,state='scanning',
        machine_id=EXCLUDED.machine_id,nonce=NULL,start_approval=NULL,receipt=NULL,nfc_verified_at=NULL,
        started_at=NULL,completed_at=NULL,expires_at=EXCLUDED.expires_at,failure_reason=NULL,updated_at=NOW()
      WHERE cycle_sessions.state IN ('cancelled','failed','expired') RETURNING *`
  ]);
  const session = results[3][0];
  if (!session) deny('This machine is currently in use or an NFC start is already pending. Recover its status first.');
  await event(q,user,row,session,'cycle.reader_requested');
  return sessionView(session);
}
export async function cancelSession(q,user,row,sessionID,reason='NFC reading cancelled') {
  const [session] = await q`UPDATE cycle_sessions SET state='cancelled',failure_reason=${reason},updated_at=NOW()
    WHERE id=${sessionID} AND booking_id=${row.id} AND user_id=${user.id} AND state='scanning' RETURNING *`;
  if (!session) deny('Start authorization may already have been sent. Reconnect to recover machine status.');
  await event(q,user,row,session,'cycle.reader_cancelled',reason);
  return sessionView(session);
}
export async function verifySession(q,user,row,scan) {
  const authorization = authorizeStart(user,row,scan);
  const current = await findSession(q,user,row.id);
  if (!current || current.id!==scan.sessionID || current.device_id!==scan.deviceId || current.revision!==scan.revision) deny('This NFC reading session is no longer current. Scan again.');
  if (current.state==='authorized' && current.nonce===scan.nonce) return current.start_approval;
  const results = await q.transaction([
    q`SELECT id FROM machines WHERE id=${row.machine_id} FOR UPDATE`,
    q`SELECT id FROM bookings WHERE id=${row.id} FOR UPDATE`,
    q`UPDATE cycle_sessions s SET state='authorized',nonce=${scan.nonce},start_approval=${JSON.stringify(authorization)}::jsonb,
        expires_at=to_timestamp(${authorization.expiresAt}),nfc_verified_at=NOW(),updated_at=NOW()
      FROM bookings b JOIN machines m ON m.id=b.machine_id
      WHERE s.id=${scan.sessionID} AND s.user_id=${user.id} AND s.booking_id=b.id AND s.device_id=${scan.deviceId}
        AND s.machine_id=b.machine_id AND s.state='scanning' AND s.expires_at>NOW()
        AND b.status='Confirmed' AND b.id=${row.id} AND m.status='Available'
        AND EXISTS(SELECT 1 FROM users u WHERE u.id=b.user_id AND u.nfc_uid_hmac=${authorization.nfcHash})
        AND NOW()>=((b.booking_date+b.start_time) AT TIME ZONE 'Asia/Kolkata')
        AND NOW()<((b.booking_date+b.start_time) AT TIME ZONE 'Asia/Kolkata')+INTERVAL '10 minutes'
        AND NOT EXISTS(SELECT 1 FROM bookings other WHERE other.machine_id=b.machine_id AND other.status='Active')
      RETURNING s.*`
  ]);
  const saved = results[2][0];
  if (!saved) {
    const latest=await findSession(q,user,row.id);
    if(latest?.id===scan.sessionID && latest.state==='authorized' && latest.nonce===scan.nonce) return latest.start_approval;
    deny('The slot, machine or NFC session changed. No start command was authorized.');
  }
  await event(q,user,row,saved,'cycle.nfc_verified');
  await event(q,user,row,saved,'cycle.start_authorized');
  return authorization;
}
export async function confirmSession(q,user,row,receipt) {
  const startedAt = verifyStartReceipt(user,row,receipt);
  const session = await findSession(q,user,row.id);
  if (!session || session.id!==receipt.sessionID || session.device_id!==receipt.deviceId || session.nonce!==receipt.nonce ||
      !['authorized','running','completed'].includes(session.state)) deny('No matching authorized cycle session.');
  if (session.state==='completed' || (session.state==='running' && receipt.completedAt===undefined)) return sessionView(session);
  if (receipt.startedAt>=session.start_approval.expiresAt) deny('The start acknowledgement is outside its authorized window.',403);
  const stopped=receipt.completedAt!==undefined;
  if(stopped && (!Number.isInteger(receipt.completedAt) || receipt.completedAt<receipt.startedAt || receipt.completedAt>Date.now()/1000+5 ||
    !authentic(`stopped2|${receipt.deviceId}|${row.id}|${row.machine_id}|${receipt.sessionID}|${receipt.nonce}|${receipt.completedAt}`,receipt.stopProof))) deny('Controller stop acknowledgement is invalid.',403);
  const completedAt=stopped?new Date(receipt.completedAt*1000).toISOString():null;
  const results=await q.transaction([
    q`SELECT id FROM machines WHERE id=${row.machine_id} FOR UPDATE`,
    q`SELECT id FROM bookings WHERE id=${row.id} FOR UPDATE`,
    q`WITH confirmed AS (
        UPDATE cycle_sessions s SET state=${stopped?'completed':'running'},started_at=${startedAt}::timestamptz,completed_at=${completedAt}::timestamptz,
          receipt=${JSON.stringify(receipt)}::jsonb,failure_reason=NULL,updated_at=NOW()
        FROM bookings b WHERE s.id=${session.id} AND s.user_id=${user.id} AND s.booking_id=b.id
          AND (s.state='authorized' OR (s.state='running' AND ${stopped})) AND b.status IN ('Confirmed','Active')
          AND b.machine_id=s.machine_id AND b.machine_id=${receipt.machineID}
          AND b.booking_date=${row.booking_date} AND b.start_time=${row.start_time} RETURNING s.*
      ), activated AS (
        UPDATE bookings SET status=${stopped?'Completed':'Active'},activated_at=COALESCE(activated_at,${startedAt}::timestamptz),updated_at=NOW()
        WHERE id=${row.id} AND EXISTS(SELECT 1 FROM confirmed) RETURNING id
      ), machine AS (
        UPDATE machines SET status=${stopped?'Available':'Running'},note=${stopped?'Ready to use':'Cycle in progress'},running_until=${stopped?null:new Date(session.start_approval.end*1000).toISOString()}::timestamptz,updated_at=NOW()
        WHERE id=${row.machine_id} AND EXISTS(SELECT 1 FROM activated) RETURNING id
      ), logged AS (
        INSERT INTO audit_events(id,actor_id,event_type,payload)
        SELECT ${crypto.randomUUID()},${user.id},${stopped?'cycle.completed':'cycle.start_acknowledged'},
          ${JSON.stringify({userID:user.id,bookingID:row.id,machineID:row.machine_id,sessionID:session.id,deviceId:receipt.deviceId,startedAt,completedAt})}::jsonb
        FROM confirmed RETURNING id
      ) SELECT * FROM confirmed`
  ]);
  const saved=results[2][0];
  if (!saved) {
    const latest=await findSession(q,user,row.id);
    if(latest?.id===receipt.sessionID && latest.nonce===receipt.nonce && ['running','completed'].includes(latest.state)) return sessionView(latest);
    deny('Booking changed. Reconnect to recover the signed controller receipt.');
  }
  return sessionView(saved);
}
export async function recoverIdle(q,user,row,sessionID,idle) {
  const s=await findSession(q,user,row.id);
  if (!s || s.id!==sessionID || s.state!=='authorized' || idle?.deviceId!==s.device_id || idle?.bookingID!==row.id || idle?.sessionID!==s.id ||
      !Number.isInteger(idle.checkedAt) || idle.checkedAt<=s.start_approval.expiresAt || Math.abs(Date.now()/1000-idle.checkedAt)>30 ||
      !authentic(`idle2|${idle.deviceId}|${row.id}|${s.id}|${idle.checkedAt}`,idle.proof)) {
    deny('Machine start is unconfirmed. Reconnect after the approval expires; do not start another cycle.');
  }
  const [saved]=await q`UPDATE cycle_sessions SET state='failed',failure_reason='Controller confirmed no cycle started',updated_at=NOW()
    WHERE id=${s.id} AND state='authorized' RETURNING *`;
  await event(q,user,row,s,'cycle.start_not_acknowledged','Controller confirmed idle after approval expired');
  return sessionView(saved || await findSession(q,user,row.id));
}
