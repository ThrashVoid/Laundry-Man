import { cancelExpiredNfcBookings } from '../lib/_db.js';
import { fail } from '../lib/_http.js';

// Reserved for a Vercel Pro (or equivalent external) minute-level scheduler.
// It is deliberately protected so a public visitor cannot cancel reservations.
export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed.' });
  if (!process.env.CRON_SECRET) return res.status(503).json({ error: 'CRON_SECRET is not configured.' });
  if (req.headers.authorization !== `Bearer ${process.env.CRON_SECRET}`) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const cancelled = await cancelExpiredNfcBookings();
    return res.status(200).json({ ok: true, cancelled: cancelled.length, bookingIds: cancelled.map(item => item.id) });
  } catch (error) {
    return fail(res, error);
  }
}
