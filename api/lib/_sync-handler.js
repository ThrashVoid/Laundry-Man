import crypto from 'crypto';
import { ensureSchema, sql, cancelExpiredNfcBookings } from './_db.js';
import { requireUser, audit } from './_auth.js';
import { body, method, fail } from './_http.js';
import { authentic } from './_start-authorization.js';
import { confirmSession } from './_cycle-sessions.js';

const signingKey = () => {
  const key = process.env.HARDWARE_SYNC_SECRET;
  if (!key) throw Object.assign(new Error('HARDWARE_SYNC_SECRET is not configured.'), { status: 503 });
  return key;
};
const sign = text => crypto.createHmac('sha256', signingKey()).update(text).digest('hex');
const bad = message => Object.assign(new Error(message), { status: 400 });
const eventTypes = new Set(['booking_activated', 'booking_no_show', 'relay_stopped']);

export function validateEvents(events, deviceId) {
  if (!Array.isArray(events) || events.length > 16) throw bad('Upload at most 16 controller events at a time.');
  return events.map(event => {
    if (!event || !/^[\w:-]{1,160}$/.test(event.id || '') || !eventTypes.has(event.type) ||
        !/^M\d{2,}$/.test(event.payload?.machineID || '') || !/^[\w-]{1,100}$/.test(event.payload?.bookingID || '') ||
        typeof event.occurredAt !== 'string' || !/(Z|[+-]\d\d:\d\d)$/.test(event.occurredAt) ||
        !Number.isFinite(Date.parse(event.occurredAt)) || Date.parse(event.occurredAt) > Date.now() + 120000) {
      throw bad('Invalid controller event. Check controller time and firmware.');
    }
    const sessionID=String(event.payload.sessionID || '');
    const legacy=event.proof===undefined && !sessionID;
    if (!/^[\w-]{0,100}$/.test(sessionID) || (!legacy&&!authentic(`event2|${deviceId}|${event.id}|${event.type}|${event.payload.bookingID}|${event.payload.machineID}|${sessionID}|${event.occurredAt}`,event.proof))) throw bad('Unauthenticated controller event. Update firmware and reconcile controller logs with the administrator.');
    return { id:event.id,type:event.type,occurredAt:event.occurredAt,proof:event.proof,legacy,
      payload:legacy?{bookingID:event.payload.bookingID,machineID:event.payload.machineID}:{bookingID:event.payload.bookingID,machineID:event.payload.machineID,sessionID,
        nonce:event.payload.nonce,startedAt:event.payload.startedAt,receiptProof:event.payload.receiptProof} };
  });
}

export function scheduleFromRows(rows) {
  return rows.map(row => {
    const date = row.booking_date instanceof Date ? row.booking_date.toISOString().slice(0, 10) : String(row.booking_date).slice(0, 10);
    const start = Math.floor(Date.parse(`${date}T${String(row.start_time).slice(0, 8)}+05:30`) / 1000);
    if (!Number.isFinite(start)) throw bad('Invalid booking timestamp.');
    return { bookingID: row.id, machineID: row.machine_id, start, end: start + 3600,
      activateBefore: start + 600, nfcHash: row.nfc_uid_hmac, status: row.status };
  });
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!method(req, res, ['GET', 'POST'])) return;
  const user = await requireUser(req, res, true); if (!user) return;
  try {
    signingKey(); await ensureSchema(); const q = sql();
    const data = req.method === 'POST' ? body(req) : req.query || {};
    const deviceId = String(data.deviceId || 'SLWS-ESP32');
    if (!/^[\w:-]{1,80}$/.test(deviceId)) throw bad('Invalid controller identity.');
    if (data.action === 'installed') {
      if (!/^[a-f0-9]{64}$/.test(data.revision || '') || !/^[a-f0-9]{64}$/.test(data.proof || '') ||
          !crypto.timingSafeEqual(Buffer.from(sign(`installed|${deviceId}|${data.revision}`), 'hex'), Buffer.from(data.proof, 'hex'))) {
        throw bad('Invalid controller installation receipt.');
      }
      const saved = await q`UPDATE hardware_sync_state SET installed_revision=${data.revision},installed_schedule=requested_schedule,last_sync_at=NOW(),last_result='installed',last_error=NULL,updated_at=NOW()
        WHERE device_id=${deviceId} AND requested_revision=${data.revision} RETURNING device_id`;
      if (!saved.length) throw Object.assign(new Error('A newer schedule is pending. Sync again.'), { status: 409 });
      await audit(user.id, 'hardware.schedule_installed', { deviceId, revision: data.revision });
      return res.status(200).json({ ok: true });
    }
    const events = validateEvents(data.events || [],deviceId);
    const acknowledgedEventIds = [];
    for (const event of events) {
      if(event.type==='booking_activated'&&!event.legacy) {
        const [row]=await q`SELECT * FROM bookings WHERE id=${event.payload.bookingID} AND machine_id=${event.payload.machineID}`;
        if(!row) throw bad('Controller event has no matching booking.');
        await confirmSession(q,{id:row.user_id},row,{type:'relay_started',deviceId,bookingID:row.id,machineID:row.machine_id,
          sessionID:event.payload.sessionID,nonce:event.payload.nonce,startedAt:event.payload.startedAt,proof:event.payload.receiptProof});
      }
      // Replay-safe: insertion and state transition happen in one statement.
      const stored = await q`WITH inserted AS (
        INSERT INTO hardware_events(id,device_id,event_type,payload,occurred_at)
        VALUES(${event.id},${deviceId},${event.type},${JSON.stringify(event.payload)}::jsonb,${event.occurredAt})
        ON CONFLICT(id) DO NOTHING RETURNING id
      ), transitioned AS (
        UPDATE bookings SET status=CASE ${event.type} WHEN 'booking_activated' THEN 'Active' WHEN 'booking_no_show' THEN 'NoShow' ELSE 'Completed' END,
          activated_at=CASE WHEN ${event.type}='booking_activated' THEN ${event.occurredAt}::timestamptz ELSE activated_at END,
          no_show_at=CASE WHEN ${event.type}='booking_no_show' THEN ${event.occurredAt}::timestamptz ELSE no_show_at END,updated_at=NOW()
        WHERE id=${event.payload.bookingID} AND machine_id=${event.payload.machineID} AND EXISTS(SELECT 1 FROM inserted) AND ${!event.legacy}
          AND ((status='Confirmed' AND ${event.type}='booking_no_show') OR (status='Active' AND ${event.type}='relay_stopped'))
          AND (${event.type}<>'relay_stopped' OR EXISTS(SELECT 1 FROM cycle_sessions s WHERE s.id=${event.payload.sessionID || ''} AND s.booking_id=bookings.id AND s.device_id=${deviceId} AND s.state='running'))
        RETURNING id
      ) SELECT id FROM inserted UNION ALL SELECT id FROM hardware_events
        WHERE id=${event.id} AND device_id=${deviceId} AND event_type=${event.type}
          AND payload=${JSON.stringify(event.payload)}::jsonb AND occurred_at=${event.occurredAt}::timestamptz`;
      if (!stored.length) throw bad('Controller event ID conflict.');
      if(event.type==='relay_stopped'&&!event.legacy) {
        await q.transaction([
          q`SELECT id FROM machines WHERE id=${event.payload.machineID} FOR UPDATE`,
          q`WITH finished AS (UPDATE cycle_sessions SET state='completed',completed_at=${event.occurredAt}::timestamptz,updated_at=NOW()
            WHERE id=${event.payload.sessionID} AND booking_id=${event.payload.bookingID} AND device_id=${deviceId} AND state='running' RETURNING machine_id)
            UPDATE machines SET status='Available',note='Ready to use',running_until=NULL,updated_at=NOW()
            WHERE id IN (SELECT machine_id FROM finished) AND NOT EXISTS(SELECT 1 FROM bookings b WHERE b.machine_id=machines.id AND b.status='Active')`
        ]);
      }
      acknowledgedEventIds.push(event.id);
    }
    await cancelExpiredNfcBookings();
    const rows = await q`SELECT b.id,b.machine_id,b.booking_date,b.start_time,b.status,u.nfc_uid_hmac
      FROM bookings b JOIN users u ON u.id=b.user_id JOIN machines m ON m.id=b.machine_id
      WHERE b.status IN ('Confirmed','Active') AND u.nfc_uid_hmac IS NOT NULL
        AND m.status NOT IN ('Maintenance','Reserved')
        AND ((b.booking_date+b.start_time) AT TIME ZONE 'Asia/Kolkata')+INTERVAL '1 hour'>NOW()
        AND ((b.booking_date+b.start_time) AT TIME ZONE 'Asia/Kolkata')<NOW()+INTERVAL '24 hours'
      ORDER BY b.booking_date,b.start_time,b.machine_id,b.id`;
    if (rows.length > 80) throw Object.assign(new Error('Controller schedule exceeds 80 entries.'), { status: 409 });
    const schedule = scheduleFromRows(rows);
    const validUntil = (Math.floor(Date.now() / 3600000) + 24) * 3600;
    const revision = crypto.createHash('sha256').update(JSON.stringify({ deviceId, schedule, validUntil })).digest('hex');
    const packet = { version: 2, deviceId, revision, issuedAt: Math.floor(Date.now() / 1000), validUntil, schedule };
    await q`INSERT INTO hardware_sync_state(device_id,requested_revision,requested_schedule,last_upload_at,last_result,updated_at)
      VALUES(${deviceId},${revision},${JSON.stringify(schedule)}::jsonb,NOW(),'uploaded',NOW()) ON CONFLICT(device_id) DO UPDATE
      SET requested_revision=EXCLUDED.requested_revision,requested_schedule=EXCLUDED.requested_schedule,last_upload_at=NOW(),updated_at=NOW()`;
    if (events.length) await audit(user.id, 'hardware.events_received', { deviceId, count: events.length });
    if (events.some(e=>e.legacy)) await audit(user.id,'hardware.legacy_events_archived',{deviceId,ids:events.filter(e=>e.legacy).map(e=>e.id),reason:'Unsigned legacy logs archived without changing booking or machine state'});
    const serverEpoch = Math.floor(Date.now() / 1000);
    return res.status(200).json({ packet: { ...packet, signature: sign(JSON.stringify(packet)) }, acknowledgedEventIds,
      acknowledgement: { ids: acknowledgedEventIds, signature: sign(`ack|${deviceId}|${acknowledgedEventIds.join(',')}`) },
      clock: { epoch: serverEpoch, signature: sign(`clock|${deviceId}|${serverEpoch}`) } });
  } catch (error) { fail(res, error); }
}
