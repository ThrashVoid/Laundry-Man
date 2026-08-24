import crypto from 'crypto';
import { createOtpToken } from './otp-token.js';
const validEmail = email => /^[^\s@]+@vitapstudent\.ac\.in$/i.test(String(email || ''));
const fromAddress = () => process.env.RESEND_FROM_EMAIL || 'SLWS <onboarding@resend.dev>';
export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({error:'Method not allowed'});
  if (!process.env.RESEND_API_KEY || !process.env.OTP_SECRET) return res.status(503).json({error:'Email verification is not configured yet.'});
  let body;
  try { body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {}); } catch { return res.status(400).json({error:'Invalid request.'}); }
  const {email} = body;
  if (!validEmail(email)) return res.status(400).json({error:'Use your @vitapstudent.ac.in email.'});
  const code = String(crypto.randomInt(100000, 1000000));
  const token = createOtpToken({email:email.toLowerCase(),code,expires:Date.now() + 10 * 60 * 1000,nonce:crypto.randomBytes(12).toString('hex')});
  const response = await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:`Bearer ${process.env.RESEND_API_KEY}`,'Content-Type':'application/json'},body:JSON.stringify({from:fromAddress(),to:[email],subject:'Your SLWS verification code',html:`<p>Your Smart Laundry verification code is <strong>${code}</strong>.</p><p>It expires in 10 minutes. If you did not request it, you can ignore this email.</p>`})});
  if (!response.ok) return res.status(502).json({error:'Could not send the verification email.'});
  return res.status(200).json({token});
}
