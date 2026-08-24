import { readOtpToken } from './otp-token.js';
export default function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({error:'Method not allowed'});
  if (!process.env.OTP_SECRET) return res.status(503).json({error:'Email verification is not configured yet.'});
  let body;
  try { body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {}); } catch { return res.status(400).json({error:'Invalid verification request.'}); }
  const {token,code} = body;
  let payload; try { payload = readOtpToken(token); } catch { return res.status(400).json({error:'Invalid verification request.'}); }
  if (Date.now() > payload.expires || String(code) !== payload.code) return res.status(400).json({error:'Invalid or expired verification code.'});
  return res.status(200).json({verified:true,email:payload.email});
}
