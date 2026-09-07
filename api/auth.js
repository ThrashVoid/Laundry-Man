import crypto from 'crypto';
import { ensureSchema, sql, id } from './lib/db.js';
import { audit, clearSession, createSession, isUniversityEmail, passwordHash, publicUser, requireUser, upsertGoogleUser, verifyPassword } from './lib/auth.js';
import { body, fail, method } from './lib/http.js';

const endpoint = req => String(req.query?.endpoint || '').split('/')[0];
const otpKey = () => crypto.createHash('sha256').update(process.env.OTP_SECRET || '').digest();
const encodeOtp = payload => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', otpKey(), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  return [iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), encrypted.toString('base64url')].join('.');
};
const decodeOtp = token => {
  const [ivValue, tagValue, encryptedValue] = String(token || '').split('.');
  if (!ivValue || !tagValue || !encryptedValue) throw new Error('Malformed token');
  const decipher = crypto.createDecipheriv('aes-256-gcm', otpKey(), Buffer.from(ivValue, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagValue, 'base64url'));
  return JSON.parse(Buffer.concat([decipher.update(Buffer.from(encryptedValue, 'base64url')), decipher.final()]).toString('utf8'));
};

export default async function handler(req, res) {
  const action = endpoint(req);
  if (action === 'config') return res.status(200).json({ googleClientId: process.env.GOOGLE_CLIENT_ID || '' });
  if (action === 'logout') { if (!method(req, res, ['POST'])) return; clearSession(res); return res.status(200).json({ ok: true }); }
  if (action === 'session') { if (!method(req, res, ['GET'])) return; const user = await requireUser(req, res); if (user) return res.status(200).json({ user: publicUser(user) }); return; }
  if (action === 'request-otp') {
    if (!method(req, res, ['POST'])) return;
    try {
      const { email } = body(req);
      if (!isUniversityEmail(email)) throw Object.assign(new Error('Use your @vitapstudent.ac.in email.'), { status: 400 });
      if (!process.env.RESEND_API_KEY || !process.env.OTP_SECRET) throw Object.assign(new Error('Email verification is not configured yet.'), { status: 503 });
      const code = String(crypto.randomInt(100000, 1000000));
      const token = encodeOtp({ email: String(email).toLowerCase(), code, expires: Date.now() + 10 * 60 * 1000, nonce: crypto.randomBytes(12).toString('hex') });
      const response = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ from: process.env.RESEND_FROM_EMAIL || 'SLWS <onboarding@resend.dev>', to: [email], subject: 'Your SLWS verification code', html: `<p>Your Smart Laundry verification code is <strong>${code}</strong>.</p><p>It expires in 10 minutes. If you did not request it, you can ignore this email.</p>` }) });
      if (!response.ok) throw Object.assign(new Error('Could not send the verification email.'), { status: 502 });
      return res.status(200).json({ token });
    } catch (error) { return fail(res, error); }
  }
  if (action === 'verify-otp') {
    if (!method(req, res, ['POST'])) return;
    try { const { token, code } = body(req); const payload = decodeOtp(token); if (Date.now() > payload.expires || String(code) !== payload.code) throw Object.assign(new Error('Invalid or expired verification code.'), { status: 400 }); return res.status(200).json({ verified: true, email: payload.email }); }
    catch { return res.status(400).json({ error: 'Invalid verification request.' }); }
  }
  if (action === 'password') {
    if (!method(req, res, ['POST'])) return; const user = await requireUser(req, res); if (!user) return;
    try { const { token, code, password } = body(req); if (String(password || '').length < 4) throw Object.assign(new Error('Password needs at least 4 characters.'), { status: 400 }); const payload = decodeOtp(token); if (Date.now() > payload.expires || String(code) !== payload.code || payload.email.toLowerCase() !== user.email.toLowerCase()) throw Object.assign(new Error('Invalid or expired verification code.'), { status: 400 }); await ensureSchema(); await sql()`UPDATE users SET password_hash=${passwordHash(password)},updated_at=NOW() WHERE id=${user.id}`; await audit(user.id, 'password.updated'); return res.status(200).json({ ok: true }); }
    catch (error) { return fail(res, error); }
  }
  if (action === 'login') {
    if (!method(req, res, ['POST'])) return;
    try { const { studentID, password } = body(req); if (!studentID || !password) throw Object.assign(new Error('Registration number and password are required.'), { status: 400 }); await ensureSchema(); const user = (await sql()`SELECT id,email,name,student_id,role,nfc_uid_hmac,nfc_linked_at,photo,nfc_exempt,password_hash FROM users WHERE student_id=${String(studentID).trim()}`)[0]; if (!user || !verifyPassword(password, user.password_hash)) throw Object.assign(new Error('Invalid registration number or Wi-Fi password.'), { status: 401 }); await createSession(res, user); return res.status(200).json({ user: publicUser({ ...user, role: 'student' }) }); }
    catch (error) { return fail(res, error); }
  }
  if (action === 'signup') {
    if (!method(req, res, ['POST'])) return;
    try { const { studentID, email, password, name } = body(req); const normalized = String(email || '').trim().toLowerCase(); if (!studentID || !password || !isUniversityEmail(normalized)) throw Object.assign(new Error('Use a registration number, Wi-Fi password, and valid VIT-AP student email.'), { status: 400 }); if (String(password).length < 4) throw Object.assign(new Error('Password must contain at least 4 characters.'), { status: 400 }); await ensureSchema(); const rows = await sql()`INSERT INTO users (id,email,name,student_id,password_hash) VALUES (${id()},${normalized},${String(name || studentID).trim()},${String(studentID).trim()},${passwordHash(password)}) RETURNING id,email,name,student_id,role,nfc_uid_hmac,nfc_linked_at,photo,nfc_exempt`; await createSession(res, rows[0]); return res.status(201).json({ user: publicUser(rows[0]) }); }
    catch (error) { if (String(error.message).includes('duplicate')) error = Object.assign(new Error('That registration number or email is already registered.'), { status: 409 }); return fail(res, error); }
  }
  if (action === 'google') {
    if (!method(req, res, ['POST'])) return;
    try {
      if (!process.env.GOOGLE_CLIENT_ID) throw Object.assign(new Error('Google Sign-In is not configured yet.'), { status: 503 });
      const { credential, accessToken } = body(req); const tokenUrl = accessToken ? `https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(accessToken)}` : `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential || '')}`; const response = await fetch(tokenUrl); if (!response.ok) throw Object.assign(new Error('Google identity could not be verified.'), { status: 401 }); const profile = await response.json(); if (profile.aud !== process.env.GOOGLE_CLIENT_ID || (profile.email_verified !== 'true' && profile.email_verified !== true) || !isUniversityEmail(profile.email)) throw Object.assign(new Error('Use a verified @vitapstudent.ac.in Google account.'), { status: 403 }); let details = {}; if (accessToken) { const userInfo = await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: `Bearer ${accessToken}` } }); if (userInfo.ok) details = await userInfo.json(); } const user = await upsertGoogleUser({ email: profile.email, name: details.name || profile.name || profile.email.split('@')[0], picture: details.picture || profile.picture || '' }); await createSession(res, user, 'google'); return res.status(200).json({ user: publicUser(user) });
    } catch (error) { return fail(res, error); }
  }
  return res.status(404).json({ error: 'Authentication endpoint not found.' });
}
