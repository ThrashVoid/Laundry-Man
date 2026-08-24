import crypto from 'crypto';

const algorithm = 'aes-256-gcm';

function key() {
  return crypto.createHash('sha256').update(process.env.OTP_SECRET || '').digest();
}

export function createOtpToken(payload) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(algorithm, key(), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  return [iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), encrypted.toString('base64url')].join('.');
}

export function readOtpToken(token) {
  const [ivValue, tagValue, encryptedValue] = String(token || '').split('.');
  if (!ivValue || !tagValue || !encryptedValue) throw new Error('Malformed token');
  const decipher = crypto.createDecipheriv(algorithm, key(), Buffer.from(ivValue, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagValue, 'base64url'));
  return JSON.parse(Buffer.concat([decipher.update(Buffer.from(encryptedValue, 'base64url')), decipher.final()]).toString('utf8'));
}
