import { ensureSchema, sql, id } from './lib/db.js';
import { requireUser, audit } from './lib/auth.js';
import { body, method, fail } from './lib/http.js';
const isSunday = value => new Date(`${value}T12:00:00`).getDay()===0;
export default async function handler(req,res){
  if(req.method==='GET') return list(req,res); if(req.method!=='POST') return method(req,res,['GET','POST']); const user=await requireUser(req,res); if(!user) return;
  try { const {machineID,date,time}=body(req); if(!machineID||!/^\d{4}-\d{2}-\d{2}$/.test(date||'')||!/^\d{2}:00$/.test(time||'')) throw Object.assign(new Error('Invalid booking details.'),{status:400});
    await ensureSchema(); const q=sql(); const [settings]=await q`SELECT sunday_maintenance,opening_hour,closing_hour FROM app_settings WHERE id=1`;
    const hour=Number(time.slice(0,2)); if((settings.sunday_maintenance&&isSunday(date)) || hour<settings.opening_hour || hour>=settings.closing_hour || new Date(`${date}T${time}:00`).getTime()<=Date.now()) throw Object.assign(new Error('That booking time is not available.'),{status:409});
    if(!user.nfc_uid_hmac&&!user.nfc_exempt) throw Object.assign(new Error('Link your NFC card before booking.'),{status:403});
    const machine=(await q`SELECT id,status FROM machines WHERE id=${machineID}`)[0]; if(!machine||['Maintenance','Reserved'].includes(machine.status)) throw Object.assign(new Error('That machine is unavailable.'),{status:409});
    const bookingId=`BK${crypto.randomUUID().replaceAll('-','').slice(0,10).toUpperCase()}`;
    const inserted=await q`INSERT INTO bookings (id,user_id,machine_id,booking_date,start_time,status) VALUES (${bookingId},${user.id},${machineID},${date},${time},'Confirmed') RETURNING id,machine_id,booking_date,start_time,status`;
    await audit(user.id,'booking.created',{bookingId,machineID,date,time}); const b=inserted[0]; res.status(201).json({booking:{bookingID:b.id,machineID:b.machine_id,date:b.booking_date,time:String(b.start_time).slice(0,5),status:b.status}});
  } catch(error) { if(String(error.message).includes('one_active_machine_slot')||String(error.message).includes('duplicate key')) error=Object.assign(new Error('This slot was just taken by another student. Choose another time or machine.'),{status:409}); fail(res,error); }
}
async function list(req,res){ const user=await requireUser(req,res); if(!user) return; try { await ensureSchema(); const machineID=String(req.query?.machine||''),date=String(req.query?.date||''); if(machineID&&date){ const rows=await sql()`SELECT start_time FROM bookings WHERE machine_id=${machineID} AND booking_date=${date} AND status IN ('Confirmed','Active')`; return res.status(200).json({occupied:rows.map(b=>String(b.start_time).slice(0,5))}); } const rows=await sql()`SELECT id,machine_id,booking_date,start_time,status FROM bookings WHERE user_id=${user.id} ORDER BY booking_date DESC,start_time DESC`; res.status(200).json({bookings:rows.map(b=>({bookingID:b.id,machineID:b.machine_id,date:b.booking_date,time:String(b.start_time).slice(0,5),status:b.status}))}); } catch(error){ fail(res,error); } }
