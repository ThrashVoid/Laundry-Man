import { readOtpToken } from './otp-token.js';
import { requireUser, passwordHash, audit } from '../lib/auth.js';
import { ensureSchema, sql } from '../lib/db.js';
import { body, method, fail } from '../lib/http.js';
export default async function handler(req,res){
  if(!method(req,res,['POST'])) return; const user=await requireUser(req,res); if(!user)return;
  try { const {token,code,password}=body(req); if(String(password||'').length<4) throw Object.assign(new Error('Password needs at least 4 characters.'),{status:400}); const payload=readOtpToken(token); if(Date.now()>payload.expires||String(code)!==payload.code||payload.email.toLowerCase()!==user.email.toLowerCase()) throw Object.assign(new Error('Invalid or expired verification code.'),{status:400}); await ensureSchema(); await sql()`UPDATE users SET password_hash=${passwordHash(password)},updated_at=NOW() WHERE id=${user.id}`; await audit(user.id,'password.updated'); res.status(200).json({ok:true});
  } catch(error){fail(res,error);}
}
