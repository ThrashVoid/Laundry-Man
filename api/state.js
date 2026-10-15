import { ensureSchema, sql, cancelExpiredNfcBookings } from './lib/_db.js';
import { requireUser, publicUser } from './lib/_auth.js';
import { sessionView } from './lib/_cycle-sessions.js';
import { method, fail } from './lib/_http.js';
export default async function handler(req,res){
  if(!method(req,res,['GET'])) return; const user=await requireUser(req,res); if(!user) return;
  try { await ensureSchema(); await cancelExpiredNfcBookings(); const q=sql(); const [machines,settings,bookings]=await Promise.all([
    q`SELECT id,name,status,note,running_until FROM machines ORDER BY id`, q`SELECT sunday_maintenance,opening_hour,closing_hour FROM app_settings WHERE id=1`,
    q`SELECT b.id,b.machine_id,b.booking_date,b.start_time,b.status,b.nfc_deadline,b.activated_at,b.no_show_at,b.laundry_weight,b.extra_charge,b.emergency_booking,b.emergency_fee,u.student_id,u.name,row_to_json(cs) AS cycle_session FROM bookings b JOIN users u ON u.id=b.user_id LEFT JOIN cycle_sessions cs ON cs.booking_id=b.id WHERE b.user_id=${user.id} ORDER BY b.booking_date DESC,b.start_time DESC`
  ]);
  const nfcRequired=!user.nfc_uid_hmac&&!user.nfc_exempt;
  res.status(200).json({user:publicUser(user),machines:machines.map(x=>({id:x.id,name:x.name,status:x.status,note:x.note,runningUntil:x.running_until})),settings:{sundayMaintenance:settings[0].sunday_maintenance,openingHour:settings[0].opening_hour,closingHour:settings[0].closing_hour},bookings:bookings.map(x=>({bookingID:x.id,machineID:x.machine_id,date:x.booking_date,time:String(x.start_time).slice(0,5),status:x.status,nfcRequired:Boolean(x.nfc_deadline)&&nfcRequired,nfcDeadline:x.nfc_deadline,activatedAt:x.activated_at,cycleSession:sessionView(x.cycle_session),noShowAt:x.no_show_at,weight:x.laundry_weight===null?null:Number(x.laundry_weight),extraCharge:x.extra_charge,emergencyBooking:x.emergency_booking,emergencyFee:x.emergency_fee,studentID:x.student_id,studentName:x.name}))});
  } catch(error){ fail(res,error); }
}
