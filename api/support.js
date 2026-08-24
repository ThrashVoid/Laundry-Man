const SUPPORT_INBOX = 'slwssupport@gmail.com';
const fromAddress = () => process.env.RESEND_FROM_EMAIL || 'SLWS <onboarding@resend.dev>';

function clean(value, limit) {
  return typeof value === 'string' ? value.trim().slice(0, limit) : '';
}

export default async function handler(request, response) {
  response.setHeader('Cache-Control', 'no-store');
  if (request.method !== 'POST') return response.status(405).json({ error: 'Method not allowed.' });
  if (!process.env.RESEND_API_KEY) return response.status(503).json({ error: 'Support email is not configured yet. Please try again shortly.' });

  try {
    const payload = typeof request.body === 'string' ? JSON.parse(request.body) : request.body || {};
    const name = clean(payload.name, 100);
    const studentID = clean(payload.studentID, 80);
    const email = clean(payload.email, 254);
    const topic = clean(payload.topic, 90);
    const message = clean(payload.message, 1800);

    if (!name || !email || !topic || !message || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return response.status(400).json({ error: 'Please provide a valid reply email, topic, and message.' });
    }

    const escapeHtml = value => value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
    const escapedMessage = escapeHtml(message);
    const mailResponse = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: fromAddress(),
        to: [SUPPORT_INBOX],
        reply_to: email,
        subject: `[SLWS Support] ${topic}`,
        html: `<h2>New SLWS support request</h2><p><strong>Student:</strong> ${escapeHtml(name)}</p><p><strong>Registration number:</strong> ${escapeHtml(studentID || 'Not supplied')}</p><p><strong>Reply-to email:</strong> ${escapeHtml(email)}</p><p><strong>Topic:</strong> ${escapeHtml(topic)}</p><hr><p style="white-space:pre-wrap">${escapedMessage}</p>`
      })
    });

    if (!mailResponse.ok) {
      console.error('Resend rejected the support message:', await mailResponse.text());
      return response.status(502).json({ error: 'Unable to send your message right now. Please try again shortly.' });
    }
    return response.status(200).json({ ok: true });
  } catch (error) {
    console.error('Support request failed:', error);
    return response.status(500).json({ error: 'Unable to send your message right now. Please try again shortly.' });
  }
}
