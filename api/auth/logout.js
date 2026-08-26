import { clearSession } from '../lib/auth.js';
import { method } from '../lib/http.js';
export default async function handler(req,res){ if(!method(req,res,['POST'])) return; clearSession(res); res.status(200).json({ok:true}); }
