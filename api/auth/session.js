import { requireUser, publicUser } from '../lib/auth.js';
import { method } from '../lib/http.js';
export default async function handler(req,res){ if(!method(req,res,['GET'])) return; const user=await requireUser(req,res); if(user) res.status(200).json({user:publicUser(user)}); }
