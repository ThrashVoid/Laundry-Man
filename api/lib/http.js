export const body = req => typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
export const method = (req, res, allowed) => { if (!allowed.includes(req.method)) { res.status(405).json({ error: 'Method not allowed.' }); return false; } return true; };
export const fail = (res, error) => res.status(error.status || 500).json({ error: error.message || 'Unexpected server error.' });
