import { sql, cancelExpiredNfcBookings } from '../lib/_db.js';
import { requireUser } from '../lib/_auth.js';
import { body, method, fail } from '../lib/_http.js';
import { authorizeStart, verifyStartReceipt } from '../lib/_start-authorization.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!method(req, res, ['POST'])) return;
  const user = await requireUser(req, res); if (!user) return;
  try {
    const data = body(req);
    if (!['verify', 'confirm'].includes(data.action) || !/^[\w-]{1,100}$/.test(data.bookingID || '')) throw Object.assign(new Error('Invalid start request.'), { status: 400 });
    await cancelExpiredNfcBookings();
    const q = sql();
    const [row] = await q`SELECT b.*,m.status AS machine_status FROM bookings b JOIN machines m ON m.id=b.machine_id WHERE b.id=${data.bookingID} AND b.user_id=${user.id}`;
    if (data.action === 'verify') return res.status(200).json({ authorization: authorizeStart(user, row, data.scan) });
    const activatedAt = verifyStartReceipt(user, row, data.receipt);
    // An authorization alone never marks a booking Active. Require the ESP32 receipt.
    const [saved] = await q`UPDATE bookings SET status='Active',activated_at=COALESCE(activated_at,${activatedAt}::timestamptz),updated_at=NOW()
      WHERE id=${data.bookingID} AND user_id=${user.id} AND status IN ('Confirmed','Active')
        AND machine_id=${data.receipt.machineID} AND booking_date=${row.booking_date} AND start_time=${row.start_time} RETURNING id`;
    if (!saved) throw Object.assign(new Error('Booking changed; refresh its status. The controller receipt is retained in its event log.'), { status: 409 });
    return res.status(200).json({ ok: true, status: 'Active', activatedAt });
  } catch (error) { fail(res, error); }
}
