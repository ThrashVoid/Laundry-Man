import crypto from 'crypto';
import { ensureSchema, sql, id, cancelExpiredNfcBookings } from '../lib/db.js';
import { requireUser, audit } from '../lib/auth.js';
import { body, method, fail } from '../lib/http.js';
const sign = value => crypto.createHmac('sha256',process.env.HARDWARE_SYNC_SECRET || process.env.NFC_HMAC_SECRET || '').update(JSON.stringify(value)).digest('hex');
export default async function handler(req,res){
  const user=await requireUser(req,res,true); if(!user) return;
  try { await ensureSchema(); await cancelExpiredNfcBookings(); const q=sql(); const data=body(req); const deviceId=String(data.deviceId||'SLWS-ESP32').slice(0,80);
    if(req.method==='POST'){ const events=Array.isArray(data.events)?data.events:[]; for(const event of events){ if(!event.id||!event.type||!event.occurredAt) continue; await q`INSERT INTO hardware_events(id,device_id,event_type,payload,occurred_at) VALUES(${String(event.id)},${deviceId},${String(event.type)},${JSON.stringify(event.payload||{})}::jsonb,${event.occurredAt}) ON CONFLICT(id) DO NOTHING`; if(event.type==='booking_activated') await q`UPDATE bookings SET status='Active',activated_at=${event.occurredAt},updated_at=NOW() WHERE id=${event.payload?.bookingID}`; if(event.type==='booking_no_show') await q`UPDATE bookings SET status='NoShow',no_show_at=${event.occurredAt},updated_at=NOW() WHERE id=${event.payload?.bookingID}`; }
      await q`INSERT INTO hardware_sync_state(device_id,last_sync_at,last_result,last_error) VALUES(${deviceId},NOW(),'ok',NULL) ON CONFLICT(device_id) DO UPDATE SET last_sync_at=NOW(),last_result='ok',last_error=NULL,updated_at=NOW()`; await audit(user.id,'hardware.sync_received',{deviceId,eventCount:events.length}); }
    else if(req.method!=='GET') return method(req,res,['GET','POST']);
    const rows=await q`SELECT b.id,b.machine_id,b.booking_date,b.start_time,u.nfc_uid_hmac FROM bookings b JOIN users u ON u.id=b.user_id WHERE b.status='Confirmed' AND b.booking_date >= CURRENT_DATE AND (u.nfc_exempt=TRUE OR u.nfc_uid_hmac IS NOT NULL) ORDER BY b.booking_date,b.start_time`;
    const schedule=rows.map(x=>({bookingID:x.id,machineID:x.machine_id,date:x.booking_date,startTime:String(x.start_time).slice(0,5),nfcHash:x.nfc_uid_hmac})); const packet={version:1,generatedAt:new Date().toISOString(),deviceId,schedule};
    return res.status(200).json({...packet,signature:sign(packet)});
  } catch(error){ fail(res,error); }
}
