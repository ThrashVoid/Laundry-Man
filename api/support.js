import { ensureSchema, sql } from './lib/db.js';
import { requireUser, audit } from './lib/auth.js';
import { body, method, fail } from './lib/http.js';

const SUPPORT_INBOX = 'slwssupport@gmail.com';
const fromAddress = () => process.env.RESEND_FROM_EMAIL || 'LaundryMan <onboarding@resend.dev>';
const clean = (value, limit) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
const escapeHtml = value => value.replace(/[&<>"']/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));
const ticket = row => ({
  ticketID: row.id, topic: row.topic, status: row.status, deliveryStatus: row.delivery_status,
  createdAt: row.created_at, updatedAt: row.updated_at
});

export default async function handler(request, response) {
  response.setHeader('Cache-Control', 'no-store');
  if (!['GET','POST'].includes(request.method)) return method(request,response,['GET','POST']);
  const user = await requireUser(request,response);
  if (!user) return;
  try {
    await ensureSchema();
    const q = sql();
    if (request.method === 'GET') {
      const rows = await q`SELECT id,topic,status,delivery_status,created_at,updated_at FROM support_tickets WHERE user_id=${user.id} ORDER BY created_at DESC LIMIT 30`;
      return response.status(200).json({tickets:rows.map(ticket)});
    }

    const recent = await q`SELECT COUNT(*)::int AS count FROM support_tickets WHERE user_id=${user.id} AND created_at>NOW()-INTERVAL '10 minutes'`;
    if (Number(recent[0]?.count || 0) >= 3) return response.status(429).json({error:'Please wait a few minutes before creating another support ticket.'});

    const payload = body(request);
    const email = clean(payload.email,254);
    const topic = clean(payload.topic,90);
    const message = clean(payload.message,1800);
    if (!email || !topic || !message || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return response.status(400).json({error:'Please provide a valid reply email, topic, and message.'});
    }

    const ticketID = `SUP-${crypto.randomUUID().replaceAll('-','').slice(0,8).toUpperCase()}`;
    await q`INSERT INTO support_tickets(id,user_id,reply_email,topic,message) VALUES (${ticketID},${user.id},${email},${topic},${message})`;
    let deliveryStatus = 'Queued';
    if (process.env.RESEND_API_KEY) {
      const mailResponse = await fetch('https://api.resend.com/emails',{
        method:'POST',
        headers:{Authorization:`Bearer ${process.env.RESEND_API_KEY}`,'Content-Type':'application/json'},
        body:JSON.stringify({
          from:fromAddress(),to:[SUPPORT_INBOX],reply_to:email,subject:`[LaundryMan Support ${ticketID}] ${topic}`,
          html:`<h2>New LaundryMan support ticket ${ticketID}</h2><p><strong>Student:</strong> ${escapeHtml(user.name || user.student_id || 'Student')}</p><p><strong>Registration number:</strong> ${escapeHtml(user.student_id || 'Not supplied')}</p><p><strong>Reply-to:</strong> ${escapeHtml(email)}</p><p><strong>Topic:</strong> ${escapeHtml(topic)}</p><hr><p style="white-space:pre-wrap">${escapeHtml(message)}</p>`
        })
      });
      deliveryStatus = mailResponse.ok ? 'Delivered' : 'Queued';
      if (!mailResponse.ok) console.error('Resend rejected support ticket',ticketID,await mailResponse.text());
    }
    await q`UPDATE support_tickets SET delivery_status=${deliveryStatus},updated_at=NOW() WHERE id=${ticketID}`;
    await audit(user.id,'support.created',{ticketID,topic,deliveryStatus});
    return response.status(201).json({ok:true,ticketID,status:'Open',deliveryStatus});
  } catch (error) {
    console.error('Support request failed:',error);
    fail(response,error);
  }
}
