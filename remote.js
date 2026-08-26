/* Shared API client. Server data is authoritative; localStorage remains only for UI/cache compatibility. */
window.SLWSApi = (() => {
  const json = async (url, options = {}) => { const response = await fetch(url,{credentials:'same-origin',headers:{'Content-Type':'application/json',...(options.headers||{})},...options}); const data=await response.json().catch(()=>({})); if(!response.ok) throw new Error(data.error||'Request failed.'); return data; };
  const post=(url,payload)=>json(url,{method:'POST',body:JSON.stringify(payload||{})});
  return {
    session:()=>json('/api/auth/session'), state:()=>json('/api/state'), login:(studentID,password)=>post('/api/auth/login',{studentID,password}), signup:data=>post('/api/auth/signup',data), logout:()=>post('/api/auth/logout'),
    booking:data=>post('/api/bookings',data), bookings:(machine,date)=>json(machine&&date?`/api/bookings?machine=${encodeURIComponent(machine)}&date=${encodeURIComponent(date)}`:'/api/bookings'), nfcLink:uid=>post('/api/nfc/link',{uid}),
    adminState:()=>json('/api/admin/state'), adminAction:(action,payload)=>post('/api/admin/state',{action,payload}), hardwareSync:(data={})=>json('/api/hardware/sync',{method:'POST',body:JSON.stringify(data)})
  };
})();
