import crypto from 'node:crypto';

const reject = (message, status = 403) => { throw Object.assign(new Error(message), { status }); };
const field = value => typeof value === 'string' && /^[\w:-]{1,100}$/.test(value);
const hex = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export function hardwareSign(text) {
  const key = process.env.HARDWARE_SYNC_SECRET;
  if (!key || key.length < 32 || key.includes('REPLACE_')) reject('Configure the controller signing secret first.', 503);
  return crypto.createHmac('sha256', key).update(text).digest('hex');
}
function authentic(text, signature) {
  return hex(signature) && crypto.timingSafeEqual(Buffer.from(hardwareSign(text), 'hex'), Buffer.from(signature, 'hex'));
}
export function bookingWindow(row) {
  const date = row.booking_date instanceof Date ? row.booking_date.toISOString().slice(0, 10) : String(row.booking_date).slice(0, 10);
  const start = Date.parse(`${date}T${String(row.start_time).slice(0, 8)}+05:30`) / 1000;
  if (!Number.isInteger(start)) reject('Invalid booking time.', 409);
  return { start, deadline: start + 600, end: start + 3600 };
}
export function authorizeStart(user, row, scan, now = Math.floor(Date.now() / 1000)) {
  if (!row || row.user_id !== user.id) reject('Booking not found.', 404);
  const { start, deadline, end } = bookingWindow(row);
  if (row.status !== 'Confirmed' || now < start || now >= deadline) reject('This booking is outside its start window or is no longer confirmed.', 409);
  if (['Maintenance', 'Reserved', 'Running', 'Offline'].includes(row.machine_status)) reject('Machine is unavailable.', 409);
  if (!scan || !field(scan.deviceId) || !field(scan.bookingID) || !hex(scan.revision) || !/^[a-f0-9]{32}$/.test(scan.nonce || '') || !/^(?:[A-F0-9]{8}|[A-F0-9]{14}|[A-F0-9]{20})$/.test(scan.uid || '') || !Number.isInteger(scan.scannedAt)) reject('Invalid controller scan.', 400);
  if (scan.bookingID !== row.id || scan.scannedAt > now + 5 || now - scan.scannedAt > 60 || scan.scannedAt < start || scan.scannedAt >= deadline) reject('Scan expired or belongs to a different booking. Tap your card again.');
  const proof = `scan|${scan.deviceId}|${scan.bookingID}|${scan.revision}|${scan.nonce}|${scan.uid}|${scan.scannedAt}`;
  if (!authentic(proof, scan.proof)) reject('Controller scan could not be authenticated.');
  const key = process.env.NFC_HMAC_SECRET;
  if (!key || key.length < 32 || key.includes('REPLACE_')) reject('Configure the NFC signing secret first.', 503);
  const hash = crypto.createHmac('sha256', key).update(scan.uid).digest('hex');
  if (!hex(user.nfc_uid_hmac) || !crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(user.nfc_uid_hmac, 'hex'))) reject('This card does not belong to your account. Tap your linked card.');
  const expiresAt = Math.min(now + 30, deadline);
  const signature = hardwareSign(`start|${scan.deviceId}|${row.id}|${row.machine_id}|${scan.revision}|${scan.nonce}|${hash}|${end}|${expiresAt}`);
  return { deviceId: scan.deviceId, bookingID: row.id, machineID: row.machine_id, revision: scan.revision, nonce: scan.nonce, nfcHash: hash, end, expiresAt, signature };
}
export function verifyStartReceipt(user, row, receipt, now = Math.floor(Date.now() / 1000)) {
  if (!row || row.user_id !== user.id) reject('Booking not found.', 404);
  if (!receipt || !field(receipt.deviceId) || !/^[a-f0-9]{32}$/.test(receipt.nonce || '') || !Number.isInteger(receipt.startedAt) || receipt.bookingID !== row.id || receipt.machineID !== row.machine_id) reject('Invalid relay receipt.', 400);
  const { start, deadline } = bookingWindow(row);
  if (receipt.startedAt < start || receipt.startedAt >= deadline || receipt.startedAt > now + 5) reject('Invalid relay start time.');
  if (!authentic(`started|${receipt.deviceId}|${row.id}|${row.machine_id}|${receipt.nonce}|${receipt.startedAt}`, receipt.proof)) reject('ESP32 has not authenticated the relay start.');
  return new Date(receipt.startedAt * 1000).toISOString();
}
