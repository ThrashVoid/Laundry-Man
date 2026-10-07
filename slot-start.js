/* Booking start coordinator. The server and controller authorize every start. */
(function (root) {
  const startTime = booking => Date.parse(`${String(booking.date).slice(0,10)}T${String(booking.time).slice(0,5)}:00+05:30`);
  const isOpen = (booking, now) => booking.status === 'Confirmed' && !booking.nfcRequired && now >= startTime(booking) && now < startTime(booking) + 600000;
  root.createSlotStart = function ({ ble, api, onState, onStarted = () => {}, now = Date.now }) {
    let bookings = [], selected = null, busy = false, last = null;
    const receipts = new Map(), attempted = new Set(), completed = new Set();
    const publish = (status, message) => { last = { status, message, booking: selected, busy }; onState(last); };
    async function confirm(receipt) {
      receipts.set(receipt.bookingID, receipt);
      try {
        await api.confirmStart(receipt.bookingID, receipt);
        receipts.delete(receipt.bookingID); completed.add(receipt.bookingID);
        publish('started', `${receipt.machineID}: verification complete. ESP32 confirmed the relay started.`);
        await onStarted(receipt);
      } catch {
        publish('sync-pending', `${receipt.machineID}: ESP32 confirmed the relay started, but the website update failed. Tap Retry status update.`);
      }
    }
    async function start() {
      if (busy || !selected) return;
      const booking = selected;
      if (!receipts.has(booking.bookingID) && !attempted.has(booking.bookingID) && !isOpen(booking, now())) { tick(); return; }
      busy = true; attempted.add(booking.bookingID);
      try {
        if (receipts.has(booking.bookingID)) { await confirm(receipts.get(booking.bookingID)); return; }
        publish('connecting', 'Select the SLWS ESP32 in the Bluetooth chooser.');
        // This call must happen before any other await to preserve the button gesture.
        await ble.connect();
        const info = ble.currentState();
        if (!info.capabilities?.includes('verified_start_v1')) throw new Error('Update the ESP32 with the included secure controller firmware first.');
        if (!info.readerReady || !info.sdReady || !info.rtcReady || !info.relaysEnabled) throw new Error('Controller is not ready. Ask the admin to check the reader, SD card, clock, and relay settings.');
        // Recover a lost start response without activating the relay a second time.
        const previous = await ble.startStatus(booking.bookingID);
        let receipt = previous;
        if (previous.type !== 'relay_started') {
          if (!isOpen(booking, now())) throw new Error('The slot start window has closed.');
          publish('scanning', `Tap your linked NFC card on the PN532 reader for ${booking.machineID}. You have 15 seconds.`);
          const scan = await ble.scanForBooking(booking.bookingID);
          publish('verifying', 'Card detected. Verifying your booking…');
          const { authorization } = await api.verifyNfc(booking.bookingID, scan);
          publish('starting', 'Card verified. Waiting for ESP32 to confirm the relay start…');
          receipt = await ble.completeVerification(authorization);
        }
        if (receipt.bookingID !== booking.bookingID || receipt.machineID !== booking.machineID || receipt.deviceId !== info.deviceId) throw new Error('Controller returned a receipt for a different booking or device.');
        await confirm(receipt);
      } catch (error) { publish('error', `${error.message} If the relay may have started, reconnect and retry to check its status.`); }
      finally { busy = false; if (last) onState({ ...last, busy }); }
    }
    function tick() {
      if (busy) return;
      const pending = bookings.find(b => receipts.has(b.bookingID));
      const recovery = last?.status === 'error' && selected && attempted.has(selected.bookingID) && now() < startTime(selected)+3600000 ? selected : null;
      const next = pending || bookings.filter(b => isOpen(b, now()) && !completed.has(b.bookingID)).sort((a,b) => startTime(a)-startTime(b))[0] || recovery;
      if (!next) {
        if (last?.status === 'started' && selected && now() < startTime(selected)+3600000) return;
        selected = null; publish('hidden', ''); return;
      }
      if (selected?.bookingID === next.bookingID) { selected = next; return; }
      selected = next;
      publish('ready', `${next.machineID}: your slot is open. Connect Bluetooth, then tap your linked card on the PN532 reader.`);
      if (ble.currentState().connected && !attempted.has(next.bookingID)) void start();
    }
    return { start, tick, update(items) { bookings = items || []; tick(); } };
  };
})(typeof window === 'undefined' ? globalThis : window);
