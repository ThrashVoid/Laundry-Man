import crypto from 'crypto';
import { ensureSchema, sql, cancelExpiredNfcBookings } from '../lib/_db.js';
import { requireUser, audit } from '../lib/_auth.js';
import { body, method, fail } from '../lib/_http.js';
const hmac = uid => crypto.createHmac('sha256',process.env.NFC_HMAC_SECRET || process.env.SESSION_SECRET || '').update(String(uid).trim().toUpperCase()).digest('hex');
export default async function handler(req,res){
  if(!method(req,res,['POST'])) return; const user=await requireUser(req,res); if(!user) return;
  try { const {uid}=body(req); if(!uid||!/^[0-9A-Fa-f: -]{4,80}$/.test(uid)) throw Object.assign(new Error('Invalid NFC card response.'),{status:400}); if(!process.env.NFC_HMAC_SECRET) throw Object.assign(new Error('NFC_HMAC_SECRET is not configured.'),{status:503});
    await ensureSchema(); await cancelExpiredNfcBookings(); const digest=hmac(uid); await sql()`UPDATE users SET nfc_uid_hmac=${digest},nfc_linked_at=NOW(),updated_at=NOW() WHERE id=${user.id}`; await audit(user.id,'nfc.linked',{uidHashPrefix:digest.slice(0,10)}); res.status(200).json({ok:true,nfcLinked:true});
  } catch(error){ if(String(error.message).includes('duplicate')) error=Object.assign(new Error('This NFC card is already linked to another account.'),{status:409}); fail(res,error); }
}
