import { ensureSchema, sql, cancelExpiredNfcBookings } from './lib/_db.js';
import { requireUser, audit } from './lib/_auth.js';
import { body, method, fail } from './lib/_http.js';
import { sessionView } from './lib/_cycle-sessions.js';

const isSunday = value => new Date(`${value}T12:00:00`).getDay() === 0;
const view = b => ({
  bookingID:b.id,machineID:b.machine_id,date:b.booking_date,time:String(b.start_time).slice(0,5),
  status:b.status,nfcRequired:Boolean(b.nfc_deadline),nfcDeadline:b.nfc_deadline,
  activatedAt:b.activated_at,cycleSession:sessionView(b.cycle_session),
  weight:b.laundry_weight===null?null:Number(b.laundry_weight),extraCharge:b.extra_charge,
  emergencyBooking:b.emergency_booking,emergencyFee:b.emergency_fee
});

async function validateSlot(q,machineID,date,time) {
  if (!machineID || !/^\d{4}-\d{2}-\d{2}$/.test(date||'') || !/^\d{2}:00$/.test(time||'')) {
    throw Object.assign(new Error('Invalid booking details.'),{status:400});
  }
  const [settings] = await q`SELECT sunday_maintenance,opening_hour,closing_hour FROM app_settings WHERE id=1`;
  const hour = Number(time.slice(0,2));
  const slotStart = new Date(`${date}T${time}:00+05:30`);
  if ((settings.sunday_maintenance&&isSunday(date)) || hour<settings.opening_hour || hour>=settings.closing_hour || slotStart.getTime()<=Date.now()) {
    throw Object.assign(new Error('That booking time is not available.'),{status:409});
  }
  const machine = (await q`SELECT id,status FROM machines WHERE id=${machineID}`)[0];
  if (!machine || ['Maintenance','Reserved'].includes(machine.status)) throw Object.assign(new Error('That machine is unavailable.'),{status:409});
  return slotStart;
}

async function changeBooking(q,user,payload) {
  const bookingID = String(payload.bookingID || '');
  const current = (await q`SELECT * FROM bookings WHERE id=${bookingID} AND user_id=${user.id}`)[0];
  if (!current) throw Object.assign(new Error('Booking not found.'),{status:404});
  if (current.status !== 'Confirmed') throw Object.assign(new Error('Only confirmed bookings can be changed.'),{status:409});
  if (Date.parse(`${String(current.booking_date).slice(0,10)}T${String(current.start_time).slice(0,8)}+05:30`)<=Date.now()) throw Object.assign(new Error('A slot that has opened cannot be cancelled or rescheduled.'),{status:409});

  if (payload.action === 'cancel') {
    const results=await q.transaction([
      q`SELECT id FROM machines WHERE id=${current.machine_id} FOR UPDATE`,
      q`SELECT id FROM bookings WHERE id=${bookingID} FOR UPDATE`,
      q`UPDATE bookings SET status='Cancelled',updated_at=NOW() WHERE id=${bookingID} AND user_id=${user.id} AND status='Confirmed'
      AND ((booking_date+start_time) AT TIME ZONE 'Asia/Kolkata')>clock_timestamp()
      AND NOT EXISTS(SELECT 1 FROM cycle_sessions s WHERE s.booking_id=bookings.id AND s.state IN ('scanning','authorized','running')) RETURNING *`
    ]);
    const updated=results[2][0];
    if(!updated) throw Object.assign(new Error('Booking changed or its slot has opened. Refresh its status.'),{status:409});
    await audit(user.id,'booking.cancelled',{bookingID});
    return updated;
  }
  if (payload.action !== 'reschedule') throw Object.assign(new Error('Unknown booking action.'),{status:400});
  const slotStart = await validateSlot(q,payload.machineID,payload.date,payload.time);
  const nfcDeadline = !user.nfc_uid_hmac&&!user.nfc_exempt ? new Date(slotStart.getTime()-10*60*1000).toISOString() : null;
  const results=await q.transaction([
    q`SELECT id FROM machines WHERE id IN (${current.machine_id},${payload.machineID}) ORDER BY id FOR UPDATE`,
    q`SELECT id FROM bookings WHERE id=${bookingID} FOR UPDATE`,
    q`UPDATE bookings SET machine_id=${payload.machineID},booking_date=${payload.date},start_time=${payload.time},nfc_deadline=${nfcDeadline},updated_at=NOW() WHERE id=${bookingID} AND user_id=${user.id} AND status='Confirmed'
    AND ((booking_date+start_time) AT TIME ZONE 'Asia/Kolkata')>clock_timestamp()
    AND (${payload.date}::date+${payload.time}::time) AT TIME ZONE 'Asia/Kolkata'>clock_timestamp()
    AND NOT EXISTS(SELECT 1 FROM cycle_sessions s WHERE s.booking_id=bookings.id AND s.state IN ('scanning','authorized','running')) RETURNING *`
  ]);
  const updated=results[2][0];
  if(!updated) throw Object.assign(new Error('Booking changed or its slot has opened. Refresh its status.'),{status:409});
  await audit(user.id,'booking.rescheduled',{bookingID,machineID:payload.machineID,date:payload.date,time:payload.time});
  return updated;
}

export default async function handler(req,res) {
  if (req.method === 'GET') return list(req,res);
  if (req.method !== 'POST') return method(req,res,['GET','POST']);
  const user = await requireUser(req,res); if (!user) return;
  try {
    await ensureSchema(); await cancelExpiredNfcBookings();
    const q = sql(); const payload = body(req);
    if (payload.action) return res.status(200).json({booking:view(await changeBooking(q,user,payload))});

    const {machineID,date,time,weight:rawWeight,emergencyBooking=false} = payload;
    const slotStart = await validateSlot(q,machineID,date,time);
    const weight = rawWeight==null||rawWeight==='' ? null : Number(rawWeight);
    if (weight!==null&&(!Number.isFinite(weight)||weight<0.1||weight>25)) throw Object.assign(new Error('Laundry weight must be between 0.1 kg and 25 kg.'),{status:400});
    const extraCharge=weight===null?0:Math.ceil(Math.max(0,weight-5))*20, emergencyFee=emergencyBooking?50:0;
    const bookingId=`BK${crypto.randomUUID().replaceAll('-','').slice(0,10).toUpperCase()}`;
    const nfcDeadline=!user.nfc_uid_hmac&&!user.nfc_exempt ? new Date(slotStart.getTime()-10*60*1000).toISOString() : null;
    const [inserted]=await q`INSERT INTO bookings (id,user_id,machine_id,booking_date,start_time,status,nfc_deadline,laundry_weight,extra_charge,emergency_booking,emergency_fee) VALUES (${bookingId},${user.id},${machineID},${date},${time},'Confirmed',${nfcDeadline},${weight},${extraCharge},${Boolean(emergencyBooking)},${emergencyFee}) RETURNING *`;
    await audit(user.id,'booking.created',{bookingId,machineID,date,time,weight,extraCharge,emergencyBooking:Boolean(emergencyBooking),emergencyFee,nfcRequired:Boolean(nfcDeadline),nfcDeadline});
    res.status(201).json({booking:view(inserted)});
  } catch(error) {
    if (String(error.message).includes('one_active_machine_slot')||String(error.message).includes('duplicate key')) error=Object.assign(new Error('This slot was just taken by another student. Choose another time or machine.'),{status:409});
    fail(res,error);
  }
}

async function list(req,res) {
  const user=await requireUser(req,res); if(!user) return;
  try {
    await ensureSchema(); await cancelExpiredNfcBookings();
    const machineID=String(req.query?.machine||''),date=String(req.query?.date||'');
    if(machineID&&date){
      const rows=await sql()`SELECT start_time FROM bookings WHERE machine_id=${machineID} AND booking_date=${date} AND status IN ('Confirmed','Active')`;
      return res.status(200).json({occupied:rows.map(b=>String(b.start_time).slice(0,5))});
    }
    const rows=await sql()`SELECT b.*,row_to_json(cs) AS cycle_session FROM bookings b LEFT JOIN cycle_sessions cs ON cs.booking_id=b.id WHERE b.user_id=${user.id} ORDER BY b.booking_date DESC,b.start_time DESC`;
    const nfcRequired=!user.nfc_uid_hmac&&!user.nfc_exempt;
    res.status(200).json({bookings:rows.map(b=>({...view(b),nfcRequired:Boolean(b.nfc_deadline)&&nfcRequired}))});
  } catch(error){ fail(res,error); }
}
