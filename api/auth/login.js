import { ensureSchema, sql } from '../lib/db.js';
import { createSession, verifyPassword, publicUser } from '../lib/auth.js';
import { body, method, fail } from '../lib/http.js';
export default async function handler(req,res){
  if(!method(req,res,['POST'])) return;
  try { const {studentID,password}=body(req); if(!studentID||!password) throw Object.assign(new Error('Registration number and password are required.'),{status:400});
    await ensureSchema(); const user=(await sql()`SELECT id,email,name,student_id,role,nfc_uid_hmac,nfc_linked_at,photo,nfc_exempt,password_hash FROM users WHERE student_id=${String(studentID).trim()}`)[0];
    if(!user || !verifyPassword(password,user.password_hash)) throw Object.assign(new Error('Invalid registration number or Wi-Fi password.'),{status:401});
    await createSession(res,user); res.status(200).json({user:publicUser(user)});
  } catch(error){ fail(res,error); }
}
