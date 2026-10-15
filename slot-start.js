/* Explicit, recoverable NFC start coordinator. Backend state owns the session. */
(function (root) {
  const starts = b => Date.parse(`${String(b.date).slice(0,10)}T${String(b.time).slice(0,5)}:00+05:30`);
  const open = (b,t) => b.status==='Confirmed' && !b.nfcRequired && t>=starts(b) && t<starts(b)+600000;
  root.createSlotStart = function ({ble,api,onState,onStarted=()=>{},now=Date.now}) {
    let bookings=[],selected=null,busy=false,last=null,session=null,abort=null,cancelled=false;
    let receipt=null,cancelTask=null,cyclePollRunning=false,lastCyclePoll=0,monitorError='';
    function publish(status,message) {
      last={status,message,booking:selected,session,busy,cancellable:busy&&['connecting','scanning'].includes(status)};
      onState(last);
    }
    async function confirm(value) {
      receipt=value;
      try {
        const result=await api.confirmStart(selected.bookingID,value);
        session=result.session; selected={...selected,status:session?.state==='completed'?'Completed':'Active',cycleSession:session}; receipt=null;
        publish(session?.state==='completed'?'complete':'started',session?.state==='completed'?'The controller confirmed the cycle has stopped.':'NFC VERIFIED ✓ · MACHINE UNLOCKED ✓ · CYCLE STARTED ✓');
        await onStarted(value);
      } catch(error) { publish('sync-pending','The ESP32 acknowledged the start, but the website update is pending. Retry status update. '+error.message); }
    }
    async function cancelReader() {
      if(cancelTask) return cancelTask;
      cancelled=true; abort?.abort();
      if (!session || !selected) return;
      cancelTask=(async()=>{
      try {
        await ble.cancelStartScan(selected.bookingID,session.sessionID);
        const result=await api.startSession('cancel',selected.bookingID,{sessionID:session.sessionID});
        session=result.session;
        publish('cancelled','NFC reading cancelled. The machine has not been authorized to start.');
      } catch(error) { publish('recovery','Reader cancellation could not be confirmed. Recover machine status. '+error.message); }
      })();
      try { await cancelTask; } finally {cancelTask=null;}
    }
    async function start() {
      if (busy || !selected) return;
      const booking=selected;
      if (!session && !receipt && !open(booking,now())) { tick(); return; }
      busy=true; cancelled=false; abort=new AbortController();
      try {
        if (receipt) { await confirm(receipt); return; }
        publish('connecting','Connect to the ESP32 for '+booking.machineID+'.');
        // Keep the chooser directly within the user's click gesture.
        await ble.connect();
        if (cancelled) return;
        const info=await ble.identify();
        if (!info.capabilities?.includes('verified_start_v2')) throw new Error('Update and sync the ESP32 firmware for secure NFC sessions first.');
        if (!info.readerReady || !info.sdReady || !info.rtcReady || !info.relaysEnabled) throw new Error('Controller is not ready. Ask the administrator to check its reader, storage, clock and relay configuration.');
        const saved=await api.startSession('status',booking.bookingID);
        session=saved.session;
        if (cancelled) { if(session?.state==='scanning') await cancelReader(); return; }
        if (session && ['running','completed'].includes(session.state)) {
          publish(session.state==='running'?'started':'complete',session.state==='running'?'NFC VERIFIED ✓ · Washing cycle started':'Cycle completed.');
          await onStarted(session); return;
        }
        if (session?.state==='authorized') {
          publish('recovering','Recovering the controller acknowledgement. No new NFC scan will start.');
          const previous=await ble.startStatus(booking.bookingID,session.sessionID);
          if (previous.type==='relay_started') { await confirm(previous); return; }
          if (saved.authorization?.expiresAt*1000>now()) {
            publish('starting','NFC VERIFIED ✓ · Waiting for machine start acknowledgement…');
            await confirm(await ble.completeVerification(saved.authorization)); return;
          }
          const recovered=await api.startSession('recover',booking.bookingID,{sessionID:session.sessionID,idle:previous});
          session=recovered.session;
          publish('error','Unable to start machine. The controller confirmed it is idle. Please try again.'); return;
        }
        if (session?.state==='scanning') {
          await ble.cancelStartScan(booking.bookingID,session.sessionID);
          await api.startSession('cancel',booking.bookingID,{sessionID:session.sessionID});
        }
        if (!open(booking,now())) throw new Error('Your slot start window is closed.');
        const begun=await api.startSession('begin',booking.bookingID,{controller:info});
        session=begun.session;
        if (cancelled) { await cancelReader(); return; }
        publish('scanning','Waiting for NFC card... Tap your NFC card on the machine. Reading times out after 25 seconds.');
        const scan=await ble.scanForBooking(booking.bookingID,session.sessionID,abort.signal);
        if (cancelled) return;
        publish('verifying','VERIFYING NFC... Checking your account, booking and machine.');
        const verified=await api.verifyNfc(booking.bookingID,scan);
        session={...session,state:'authorized'};
        publish('starting','NFC VERIFIED ✓ · Waiting for machine start acknowledgement…');
        const value=await ble.completeVerification(verified.authorization);
        if (value.bookingID!==booking.bookingID || value.machineID!==booking.machineID || value.sessionID!==session.sessionID || value.deviceId!==info.deviceId) throw new Error('Start acknowledgement belongs to a different machine or session.');
        await confirm(value);
      } catch(error) {
        if (cancelled || error.name==='AbortError') return;
        // A timeout during verification might have committed authorization.
        // Keep the session for backend/controller recovery; never scan blindly.
        publish('error','NFC VERIFICATION FAILED · '+error.message+' Reconnect to recover the latest status before retrying.');
      } finally {
        if(cancelTask) await cancelTask;
        busy=false; abort=null;
        if (last) onState({...last,busy:false,cancellable:false});
        if(cancelled && last?.status==='connecting') publish('cancelled','NFC reading cancelled.');
      }
    }
    async function pollCycle(booking,current) {
      const connection=ble.currentState();
      if(cyclePollRunning || !connection.connected || connection.deviceId!==current.deviceId || now()-lastCyclePoll<15000) return;
      cyclePollRunning=true;lastCyclePoll=now();
      try {
        // Status reads need no chooser and never scan a card or send START.
        const value=await ble.startStatus(booking.bookingID,current.sessionID);
        if(value.type!=='relay_started' || value.completedAt===undefined) return;
        const result=await api.confirmStart(booking.bookingID,value);
        if(result.session?.state==='completed') {
          bookings=bookings.map(item=>item.bookingID===booking.bookingID?{...item,status:'Completed',cycleSession:result.session}:item);
          if(selected?.bookingID===booking.bookingID) {
            session=result.session;selected={...selected,status:'Completed',cycleSession:session};
            publish('complete','The controller confirmed the cycle has stopped.');
          }
          await onStarted(value);
        }
      } catch {
        // A failed status poll cannot declare completion. The backend keeps
        // its last acknowledged state; signed SD events can recover it later.
      } finally {cyclePollRunning=false;}
    }
    async function reconnect() {
      if(busy || !selected || session?.state!=='running') return;
      busy=true;monitorError='';
      try {
        publish('monitor-connecting','Reconnect to '+selected.machineID+' to resume live status. This will not start a cycle.');
        const current=ble.currentState();
        if(current.connected && current.deviceId!==session.deviceId) ble.disconnect();
        await ble.connect();
        const info=await ble.identify();
        if(info.deviceId!==session.deviceId) throw new Error('Choose the controller assigned to this cycle.');
        lastCyclePoll=0;await pollCycle(selected,session);
      } catch(error) {monitorError=error.message;}
      finally {
        busy=false;
        if(session?.state==='running') publish('started','NFC VERIFIED ✓ · CYCLE STARTED ✓'+(monitorError?' · Live status unavailable: '+monitorError:''));
        else if(last) onState({...last,busy:false,cancellable:false});
      }
    }
    function tick() {
      if (busy) return;
      const recoverable=b=>b.cycleSession&&['scanning','authorized','running'].includes(b.cycleSession.state);
      const next=(receipt&&bookings.find(b=>b.bookingID===receipt.bookingID)) || bookings.find(b=>b.status==='Active') || bookings.find(recoverable) ||
        bookings.filter(b=>b.status==='Confirmed' && starts(b)+600000>now()).sort((a,b)=>starts(a)-starts(b))[0];
      if(!next) { selected=null;session=null;publish('hidden','');return; }
      const changed=selected?.bookingID!==next.bookingID;
      selected=next;
      if(changed || next.cycleSession?.state==='running' || next.status==='Active') {
        session=next.cycleSession||null;
        if(next.status==='Active'||session?.state==='running') {
          publish('started','NFC VERIFIED ✓ · MACHINE UNLOCKED ✓ · CYCLE STARTED ✓'+(monitorError?' · Live status unavailable: '+monitorError:''));
          if(session?.state==='running') void pollCycle(next,session);
          return;
        }
        if(session&&['scanning','authorized'].includes(session.state)) {publish('recovery','A previous NFC start session is pending. Reconnect to recover its status.');return;}
      }
      if(!open(next,now())) {publish('scheduled',next.nfcRequired?'Link your NFC card before the reservation deadline.':`SLOT NOT ACTIVE · Starts in ${Math.max(0,Math.ceil((starts(next)-now())/1000))} seconds.`);return;}
      if(changed || !last || ['scheduled','hidden'].includes(last.status)) publish('ready','READY TO START · Your slot is open. Press START READING NFC, then tap your card.');
    }
    return {start,cancel:cancelReader,reconnect,tick,update(items){bookings=items||[];tick();}};
  };
})(typeof window==='undefined'?globalThis:window);
