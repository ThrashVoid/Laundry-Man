(function () {
  const panel = document.getElementById('slotStartPanel');
  const message = document.getElementById('slotStartMessage');
  const button = document.getElementById('slotStartButton');
  const flow = createSlotStart({
    ble: SLWSBluetooth, api: SLWSApi,
    onState(state) {
      panel.hidden = state.status === 'hidden';
      message.textContent = state.message;
      button.disabled = state.busy || state.status === 'started';
      button.textContent = state.busy ? 'Please wait…' : state.status === 'started' ? 'Relay started' : state.status === 'sync-pending' ? 'Retry status update' : state.status === 'error' ? 'Reconnect / retry' : 'Connect Bluetooth & scan card';
    },
    onStarted: () => window.dispatchEvent(new Event('slws:booking-started'))
  });
  button.addEventListener('click', () => void flow.start());
  window.addEventListener('slws:bookings-loaded', event => flow.update(event.detail));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) flow.tick(); });
  setInterval(() => flow.tick(), 1000);
})();
