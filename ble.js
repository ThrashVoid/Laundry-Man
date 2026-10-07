/* BLE JSON-lines transport. Each write fits the minimum 20-byte ATT payload. */
window.SLWSBluetooth = (() => {
  const SERVICE_UUID = 'f0d70001-0451-4000-b000-000000000001';
  const CHARACTERISTICS = { command:'f0d70003-0451-4000-b000-000000000001', response:'f0d70004-0451-4000-b000-000000000001' };
  const encoder = new TextEncoder();
  let decoder = new TextDecoder(), device, command, response, info = null, buffer = '', serial = Promise.resolve(), nextId = 0;
  const pending = new Map();
  const emit = (name, detail={}) => window.dispatchEvent(new CustomEvent('slws:ble:' + name, {detail}));
  const supported = () => Boolean(navigator.bluetooth);
  const currentState = () => ({
    connected:Boolean(command && device?.gatt?.connected), deviceName:device?.name || '', deviceId:info?.deviceId || '', protocol:info?.protocol || 1,
    readerReady:Boolean(info?.readerReady), sdReady:Boolean(info?.sdReady), rtcReady:Boolean(info?.rtcReady), relaysEnabled:Boolean(info?.relaysEnabled),
    revision:info?.revision || '', capabilities:Array.isArray(info?.capabilities) ? info.capabilities : []
  });
  function failPending(error) { for (const waiter of pending.values()) { clearTimeout(waiter.timer); waiter.reject(error); } pending.clear(); }
  function receive(event) {
    buffer += decoder.decode(event.target.value, {stream:true});
    if (buffer.length > 16384) { buffer=''; failPending(new Error('Controller response exceeds the transfer limit.')); return; }
    // Accept a complete legacy JSON response only for identifying old firmware.
    if (!buffer.includes('\n') && pending.has('identify')) {
      try { const value=JSON.parse(buffer); buffer=''; deliver(value); } catch {}
    }
    let end;
    while ((end=buffer.indexOf('\n')) >= 0) {
      const line=buffer.slice(0,end); buffer=buffer.slice(end+1);
      try { deliver(JSON.parse(line)); } catch { failPending(new Error('Corrupt Bluetooth response. Reconnect the controller.')); }
    }
  }
  function deliver(payload) {
    const key=payload.requestId || (payload.type==='device_info' ? 'identify' : '');
    const waiter=pending.get(key);
    if (waiter) {
      clearTimeout(waiter.timer); pending.delete(key);
      if (payload.type==='error' || payload.type==='nfc_timeout') waiter.reject(new Error(payload.message || 'Controller operation failed.'));
      else if (!(Array.isArray(waiter.type) ? waiter.type : [waiter.type]).includes(payload.type)) waiter.reject(new Error('Unexpected controller response.'));
      else waiter.resolve(payload);
    }
    emit('message',payload);
    if (payload.type==='relay_started' || payload.type==='events_pending') emit('events-pending',payload);
  }
  function handleDisconnect() {
    command=null; response=null; info=null; buffer=''; decoder=new TextDecoder();
    failPending(new Error('Controller disconnected. Pending transfers were not confirmed.'));
    emit('disconnected', currentState());
  }
  async function write(payload) {
    if (!currentState().connected) throw new Error('Connect to the SLWS ESP32 first.');
    const bytes=encoder.encode(JSON.stringify(payload)+'\n');
    for (let i=0;i<bytes.length;i+=20) {
      if (!currentState().connected) throw new Error('Controller disconnected.');
      await command.writeValueWithResponse(bytes.slice(i,i+20));
    }
  }
  function exchange(payload, type, timeout=20000, bootstrap=false) {
    const run=async()=>{
      const key=bootstrap?'identify':String(++nextId);
      if (!bootstrap) payload={...payload,requestId:key};
      return new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>{pending.delete(key);reject(new Error('Controller did not confirm '+type+'. Check firmware and Bluetooth range.'));},timeout);
        pending.set(key,{resolve,reject,timer,type});
        write(payload).catch(error=>{clearTimeout(timer);pending.delete(key);reject(error);});
      });
    };
    const result=serial.then(run,run); serial=result.catch(()=>{}); return result;
  }
  async function connect() {
    if (!supported()) throw new Error('Use a Bluetooth-capable Edge/Chrome browser.');
    if (currentState().connected) return currentState();
    emit('scanning');
    device=await navigator.bluetooth.requestDevice({filters:[{services:[SERVICE_UUID]}]});
    device.addEventListener('gattserverdisconnected',handleDisconnect);
    try {
      const server=await device.gatt.connect(), service=await server.getPrimaryService(SERVICE_UUID);
      command=await service.getCharacteristic(CHARACTERISTICS.command);
      response=await service.getCharacteristic(CHARACTERISTICS.response);
      response.addEventListener('characteristicvaluechanged',receive); await response.startNotifications();
      info=await exchange({type:'identify'},'device_info',12000,true);
      emit('connected',currentState()); return currentState();
    } catch (error) { disconnect(); throw error; }
  }
  async function identify() { info=await exchange({type:'identify'},'device_info'); return info; }
  async function scanNfcCard() {
    if (!currentState().connected) await connect();
    return exchange({type:'nfc_scan'},'nfc_result',20000);
  }
  const setClock=clock=>exchange({type:'clock_set',...clock},'clock_set');
  const scanForBooking=bookingID=>exchange({type:'start_scan',bookingID},'start_scan_result',20000);
  const completeVerification=authorization=>exchange({...authorization,type:'verification_complete'},'relay_started',20000);
  const startStatus=bookingID=>exchange({type:'start_status',bookingID},['relay_started','start_idle']);
  async function syncSchedule(packet) {
    if (packet?.version!==2 || !packet.signature) throw new Error('Protocol 2 signed schedule required.');
    const {signature,...unsigned}=packet, raw=JSON.stringify(unsigned), size=160,total=Math.ceil(raw.length/size);
    const transferId=String(++nextId);
    for(let index=0;index<total;index++) {
      const result=await exchange({type:'schedule_chunk',transferId,index,total,data:raw.slice(index*size,(index+1)*size)},'chunk_saved');
      if(result.index!==index || result.transferId!==transferId) throw new Error('Controller acknowledged a different schedule chunk.');
    }
    return exchange({type:'schedule_commit',transferId,signature},'schedule_saved',30000);
  }
  async function pullHardwareEvents() { return (await exchange({type:'read_events'},'event_batch',30000)).events || []; }
  const acknowledgeEvents=ack=>exchange({type:'ack_events',...ack},'events_acked',30000);
  function disconnect() { if(device?.gatt?.connected)device.gatt.disconnect(); handleDisconnect(); }
  return {SERVICE_UUID,CHARACTERISTICS,supported,currentState,connect,disconnect,identify,scanNfcCard,scanForBooking,completeVerification,startStatus,setClock,syncSchedule,pullHardwareEvents,acknowledgeEvents};
})();
