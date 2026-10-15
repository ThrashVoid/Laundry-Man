(function () {
  const panel=document.getElementById('slotStartPanel');
  const message=document.getElementById('slotStartMessage');
  const button=document.getElementById('slotStartButton');
  const cancel=document.getElementById('slotStartCancel');
  const monitor=document.getElementById('slotStartMonitor');
  const details=document.getElementById('slotStartDetails');
  const heading=document.getElementById('slotStartHeading');
  const flow=createSlotStart({
    ble:SLWSBluetooth,api:SLWSApi,
    onState(state) {
      panel.hidden=state.status==='hidden'; panel.dataset.state=state.status;
      heading.textContent=state.status==='started'?'Machine started successfully.':state.status==='ready'?'READY TO START':state.status==='scheduled'?'Your booked slot':'Start your wash';
      message.textContent=state.message;
      document.getElementById('slotStartHint').textContent=['started','complete'].includes(state.status)?'Your cycle status is saved. You can return to this booking ticket at any time.':'Keep this page open. Tap your card on the machine’s PN532 reader when prompted.';
      const labels={scheduled:'SLOT NOT ACTIVE',ready:'START READING NFC',scanning:'WAITING FOR NFC...',verifying:'VERIFYING NFC...',starting:'WAITING FOR START ACK...',started:'CYCLE STARTED',complete:'CYCLE COMPLETE','sync-pending':'Retry status update',recovery:'Recover machine status',recovering:'Recovering status…',error:'Reconnect / retry',cancelled:'START READING NFC',connecting:'Connecting…','monitor-connecting':'Connecting live status…'};
      button.textContent=labels[state.status]||'START READING NFC';
      button.disabled=state.busy||['scheduled','started','complete','hidden'].includes(state.status);
      cancel.hidden=!state.cancellable;
      const connection=SLWSBluetooth.currentState();
      monitor.hidden=state.status!=='started' || state.session?.state!=='running' || (connection.connected&&connection.deviceId===state.session.deviceId);
      monitor.disabled=state.busy;
      details.replaceChildren();
      const values=[['Machine',state.booking?.machineID],['Booking',state.booking?.bookingID],
        ['Slot',state.booking?`${String(state.booking.date).slice(0,10)} · ${state.booking.time}`:''],
        ['Session ID',state.session?.sessionID],['Started at',state.session?.startedAt?new Date(state.session.startedAt).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}):'']];
      for(const [label,value] of values) if(value) {
        const item=document.createElement('div'),dt=document.createElement('dt'),dd=document.createElement('dd');
        dt.textContent=label;dd.textContent=value;item.append(dt,dd);details.append(item);
      }
    },
    onStarted:()=>window.dispatchEvent(new Event('slws:booking-started'))
  });
  button.addEventListener('click',()=>void flow.start());
  cancel.addEventListener('click',()=>void flow.cancel());
  monitor.addEventListener('click',()=>void flow.reconnect());
  window.addEventListener('slws:bookings-loaded',event=>flow.update(event.detail));
  window.addEventListener('slws:state-unavailable',()=>flow.update([]));
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)flow.tick();});
  setInterval(()=>flow.tick(),1000);
})();
