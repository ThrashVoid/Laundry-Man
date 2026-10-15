/* Shared API client. Server data is authoritative; localStorage remains only for UI/cache compatibility. */
window.SLWSApi = (() => {
  const json = async (url, options = {}) => {
    const controller = new AbortController();
    let timedOut = false;
    const cancel = () => controller.abort();
    if (options.signal?.aborted) cancel();
    options.signal?.addEventListener('abort', cancel, {once:true});
    const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, 30000);
    try {
    const response = await fetch(url,{credentials:'same-origin',cache:'no-store',...options,signal:controller.signal,headers:{'Content-Type':'application/json',...(options.headers||{})}});
    const data=await response.json().catch(()=>null);
    if(!response.ok) throw Object.assign(new Error(data?.error || `Server returned HTTP ${response.status}. Please refresh and retry.`), {status:response.status});
    if(!data) throw new Error('The server returned an invalid response. Please refresh and retry.');
    return data;
    } catch (error) {
      if (timedOut) throw new Error('Server response timed out. Please retry.');
      throw error;
    } finally {
      clearTimeout(timeout);
      options.signal?.removeEventListener('abort', cancel);
    }
  };
  const post=(url,payload,options={})=>json(url,{...options,method:'POST',body:JSON.stringify(payload||{})});
  return {
    startSession:(action,bookingID,payload={},options={})=>post('/api/nfc/verify',{action,bookingID,...payload},options),
    verifyNfc:(bookingID,scan,options={})=>post('/api/nfc/verify',{action:'verify',bookingID,scan},options),
    confirmStart:(bookingID,receipt)=>post('/api/nfc/verify',{action:'confirm',bookingID,receipt}),
    session:()=>json('/api/auth/session'), state:()=>json('/api/state'), login:(studentID,password)=>post('/api/auth/login',{studentID,password}), signup:data=>post('/api/auth/signup',data), logout:()=>post('/api/auth/logout'),
    booking:data=>post('/api/bookings',data), bookingAction:(action,data)=>post('/api/bookings',{action,...data}), bookings:(machine,date)=>json(machine&&date?`/api/bookings?machine=${encodeURIComponent(machine)}&date=${encodeURIComponent(date)}`:'/api/bookings'), nfcLink:uid=>post('/api/nfc/link',{uid}),
    adminState:()=>json('/api/admin/state'), adminAction:(action,payload)=>post('/api/admin/state',{action,payload}), hardwareSync:(data={},options={})=>json('/api/hardware/sync',{...options,method:'POST',body:JSON.stringify(data)})
  };
})();
