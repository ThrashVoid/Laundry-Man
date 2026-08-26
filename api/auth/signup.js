import { ensureSchema, sql, id } from '../lib/db.js';
import { createSession, passwordHash, isUniversityEmail, publicUser } from '../lib/auth.js';
import { body, method, fail } from '../lib/http.js';
export default async function handler(req,res){
  if(!method(req,res,['POST'])) return;
  try { const {studentID,email,password,name}=body(req); const normalized=String(email||'').trim().toLowerCase();
    if(!studentID||!password||!isUniversityEmail(normalized)) throw Object.assign(new Error('Use a registration number, Wi-Fi password, and valid VIT-AP student email.'),{status:400});
    if(String(password).length<4) throw Object.assign(new Error('Password must contain at least 4 characters.'),{status:400});
    await ensureSchema(); const rows=await sql()`INSERT INTO users (id,email,name,student_id,password_hash) VALUES (${id()},${normalized},${String(name||studentID).trim()},${String(studentID).trim()},${passwordHash(password)}) RETURNING id,email,name,student_id,role,nfc_uid_hmac,nfc_linked_at,photo,nfc_exempt`;
    await createSession(res,rows[0]); res.status(201).json({user:publicUser(rows[0])});
  } catch(error){ if(String(error.message).includes('duplicate')) error=Object.assign(new Error('That registration number or email is already registered.'),{status:409}); fail(res,error); }
}
