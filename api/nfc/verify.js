import crypto from 'node:crypto';
import { sql, cancelExpiredNfcBookings } from '../lib/_db.js';
import { requireUser } from '../lib/_auth.js';
import { body, method, fail } from '../lib/_http.js';
import { beginSession, cancelSession, confirmSession, findSession, recoverIdle, sessionView, verifySession } from '../lib/_cycle-sessions.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!method(req, res, ['POST'])) return;
  const user = await requireUser(req, res); if (!user) return;
  let data, row;
  try {
    data = body(req);
    if (!data || typeof data!=='object' || !['status','begin','cancel','verify','confirm','recover'].includes(data.action) || !/^[\w-]{1,100}$/.test(data.bookingID || '')) throw Object.assign(new Error('Invalid start request.'), { status: 400 });
    await cancelExpiredNfcBookings();
    const q = sql();
    [row] = await q`SELECT b.*,m.status AS machine_status FROM bookings b JOIN machines m ON m.id=b.machine_id WHERE b.id=${data.bookingID} AND b.user_id=${user.id}`;
    if (!row) throw Object.assign(new Error('No active booking found.'), {status:404});
    if (data.action==='status') {
      const session=await findSession(q,user,row.id);
      return res.status(200).json({session:sessionView(session),authorization:session?.state==='authorized'?session.start_approval:null});
    }
    if (data.action==='begin') return res.status(200).json({session:await beginSession(q,user,row,data.controller)});
    if (data.action==='cancel') return res.status(200).json({session:await cancelSession(q,user,row,data.sessionID)});
    if (data.action==='verify') return res.status(200).json({authorization:await verifySession(q,user,row,data.scan)});
    if (data.action==='recover') return res.status(200).json({session:await recoverIdle(q,user,row,data.sessionID,data.idle)});
    const session=await confirmSession(q,user,row,data.receipt);
    return res.status(200).json({ok:true,status:session.state==='completed'?'Completed':'Active',session});
  } catch (error) {
    if (row) {
      // Never log a UID, signature, token, or secret. A failed/ambiguous ACK
      // leaves authorization locked for signed controller recovery.
      const sessionID=data?.sessionID || data?.scan?.sessionID || data?.receipt?.sessionID;
      if (typeof sessionID==='string' && /^[\w-]{1,100}$/.test(sessionID)) {
        const q=sql();
        await q`INSERT INTO audit_events(id,actor_id,event_type,payload)
          VALUES(${crypto.randomUUID()},${user.id},'cycle.request_failed',${JSON.stringify({userID:user.id,bookingID:row.id,machineID:row.machine_id,sessionID,action:data.action,reason:error.message})}::jsonb)`.catch(()=>{});
      }
    }
    if (error.code==='23505') error=Object.assign(new Error('This machine or NFC session is already in use. Recover its status before retrying.'),{status:409});
    fail(res,error);
  }
}
