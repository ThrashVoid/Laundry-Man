export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({error:'Method not allowed'});
  if (!process.env.GOOGLE_CLIENT_ID) return res.status(503).json({error:'Google Sign-In is not configured yet.'});
  const {credential, accessToken} = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
  const tokenUrl = accessToken
    ? `https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(accessToken)}`
    : `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential || '')}`;
  const response = await fetch(tokenUrl);
  if (!response.ok) return res.status(401).json({error:'Google identity could not be verified.'});
  const profile = await response.json();
  if (profile.aud !== process.env.GOOGLE_CLIENT_ID || (profile.email_verified !== 'true' && profile.email_verified !== true) || !/@vitapstudent\.ac\.in$/i.test(profile.email || '')) return res.status(403).json({error:'Use a verified @vitapstudent.ac.in Google account.'});
  let details = {};
  if (accessToken) {
    const userInfo = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {headers:{Authorization:`Bearer ${accessToken}`}});
    if (userInfo.ok) details = await userInfo.json();
  }
  return res.status(200).json({email:profile.email,name:details.name || profile.name || profile.email.split('@')[0],picture:details.picture || profile.picture || ''});
}
