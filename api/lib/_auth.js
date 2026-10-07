import crypto from 'crypto';
import { ensureSchema, sql, id } from './_db.js';

const cookieName = 'slws_session';
const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
const secret = () => process.env.SESSION_SECRET || process.env.OTP_SECRET;
const hash = value => crypto.createHash('sha256').update(`${secret()}:${value}`).digest('hex');
export const passwordHash = password => crypto.scryptSync(String(password), secret() || 'local-development-only', 64).toString('base64');
export const verifyPassword = (password, digest) => Boolean(digest) && crypto.timingSafeEqual(Buffer.from(passwordHash(password)), Buffer.from(digest));
const cookies = header => Object.fromEntries(String(header || '').split(';').map(v => v.trim().split('=').map(decodeURIComponent)).filter(x => x.length === 2));
export const isUniversityEmail = email => /^[^\s@]+@vitapstudent\.ac\.in$/i.test(String(email || ''));

export async function createSession(res, user, authMethod = 'manual') {
  if (!secret()) throw Object.assign(new Error('SESSION_SECRET is not configured.'), { status: 503 });
  await ensureSchema(); const token = crypto.randomBytes(32).toString('base64url'); const expires = new Date(Date.now() + 7 * 86400000).toISOString();
  await sql()`INSERT INTO sessions (token_hash,user_id,expires_at,auth_method) VALUES (${hash(token)},${user.id},${expires},${authMethod})`;
  res.setHeader('Set-Cookie', `${cookieName}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800${secure}`);
}
export function clearSession(res) { res.setHeader('Set-Cookie', `${cookieName}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`); }
export async function requireUser(req, res, admin = false) {
  try {
    await ensureSchema(); const token = cookies(req.headers.cookie)[cookieName]; if (!token) throw Object.assign(new Error('Sign in required.'), { status: 401 });
    // Read current grants, not a stale users.role or browser-cached role.
    // An unverified/manual sign-in must never inherit administrator access.
    const rows = await sql()`SELECT u.id,u.email,u.name,u.student_id,
      CASE WHEN s.auth_method='google' AND EXISTS (
        SELECT 1 FROM admin_allowlist a WHERE LOWER(TRIM(a.email))=LOWER(TRIM(u.email))
      ) THEN 'admin' ELSE 'student' END AS role,
      u.nfc_uid_hmac,u.nfc_linked_at,u.photo,u.nfc_exempt
      FROM sessions s JOIN users u ON u.id=s.user_id
      WHERE s.token_hash=${hash(token)} AND s.expires_at > NOW()`;
    const user = rows[0]; if (!user || (admin && user.role !== 'admin')) throw Object.assign(new Error(admin ? 'Administrator access required.' : 'Sign in required.'), { status: admin ? 403 : 401 });
    return user;
  } catch (error) { res.status(error.status || 500).json({ error: error.message || 'Authentication failed.' }); return null; }
}
export async function upsertGoogleUser(profile) {
  await ensureSchema(); const q = sql(); const email = profile.email.trim().toLowerCase();
  const allowed = (await q`SELECT email FROM admin_allowlist WHERE LOWER(TRIM(email))=${email}`).length > 0;
  const rows = await q`INSERT INTO users (id,email,name,student_id,role,photo) VALUES (${id()},${email},${profile.name || email.split('@')[0]},${email.split('@')[0]},${allowed ? 'admin' : 'student'},${profile.picture || ''}) ON CONFLICT (email) DO UPDATE SET name=EXCLUDED.name,photo=EXCLUDED.photo,role=CASE WHEN ${allowed} THEN 'admin' ELSE 'student' END,updated_at=NOW() RETURNING id,email,name,student_id,role,nfc_uid_hmac,nfc_linked_at,photo,nfc_exempt`;
  return rows[0];
}
export function publicUser(user) { return { id:user.id,email:user.email,name:user.name,studentID:user.student_id,role:user.role,nfcLinked:Boolean(user.nfc_uid_hmac),nfcLinkedAt:user.nfc_linked_at || '',photo:user.photo || '',nfcExempt:Boolean(user.nfc_exempt) }; }
export async function audit(actorId, type, payload = {}) { await ensureSchema(); await sql()`INSERT INTO audit_events (id,actor_id,event_type,payload) VALUES (${id()},${actorId || null},${type},${JSON.stringify(payload)}::jsonb)`; }
