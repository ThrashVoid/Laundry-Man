/* Shared laundry lifecycle helpers. Pure functions keep status UI testable. */
(function (root) {
  const steps = [
    { key: 'booked', label: 'Booked' },
    { key: 'verified', label: 'Card ready' },
    { key: 'ready', label: 'Ready to start' },
    { key: 'washing', label: 'Washing' },
    { key: 'complete', label: 'Complete' }
  ];

  const dateKey = value => String(value || '').slice(0, 10);
  const startTime = booking => new Date(`${dateKey(booking.date)}T${String(booking.time).slice(0, 5)}:00+05:30`).getTime();
  const endTime = booking => startTime(booking) + 60 * 60 * 1000;
  const displayDate = value => {
    const date = new Date(`${dateKey(value)}T12:00:00+05:30`);
    return Number.isNaN(date.getTime()) ? String(value || '—') : date.toLocaleDateString([], { day:'numeric', month:'short', year:'numeric' });
  };
  const clamp = value => Math.max(0, Math.min(100, value));

  function progressFor(booking, now = Date.now()) {
    if (!booking) return 0;
    if (booking.status === 'Completed') return 100;
    if (booking.status === 'Cancelled' || booking.status === 'NoShow') return 0;
    if (booking.status === 'Active') {
      const began = booking.activatedAt ? new Date(booking.activatedAt).getTime() : startTime(booking);
      const ends = booking.runningUntil ? new Date(booking.runningUntil).getTime() : endTime(booking);
      return clamp(((now - began) / Math.max(1, ends - began)) * 100);
    }
    const begins = startTime(booking);
    if (booking.nfcRequired) return 6;
    return now >= begins - 10 * 60 * 1000 ? 50 : 25;
  }

  function focusBooking(bookings, now = Date.now()) {
    const items = [...(bookings || [])];
    return items.find(item => item.status === 'Active')
      || items.filter(item => item.status === 'Confirmed' && startTime(item) >= now - 10 * 60 * 1000)
        .sort((a, b) => startTime(a) - startTime(b))[0]
      || items.sort((a, b) => startTime(b) - startTime(a))[0]
      || null;
  }

  function trackingFor(booking, now = Date.now()) {
    if (!booking) return { state: 'none', title: 'No active laundry', detail: 'Book a slot to begin tracking.', activeStep: -1, steps };
    if (booking.status === 'Cancelled') return { state: 'cancelled', title: 'Booking cancelled', detail: 'This reservation is no longer active.', activeStep: 0, steps };
    if (booking.status === 'NoShow') return { state: 'no-show', title: 'Slot missed', detail: 'The machine was released because the start window expired.', activeStep: 2, steps };
    if (booking.status === 'Completed') return { state: 'complete', title: 'Laundry complete', detail: 'Your cycle has finished. Please collect your clothes.', activeStep: 4, steps };
    if (booking.status === 'Active') {
      const remaining = Math.max(0, Math.ceil((endTime(booking) - now) / 60000));
      return { state: 'washing', title: 'Wash in progress', detail: remaining ? `${booking.machineID} is running · about ${remaining} minutes remaining.` : `${booking.machineID} is finishing the cycle.`, activeStep: 3, steps };
    }

    const begins = startTime(booking);
    const minutes = Math.round((begins - now) / 60000);
    if (now > endTime(booking) + 10 * 60 * 1000) return { state: 'stale', title: 'Status pending', detail: `Waiting for the latest machine event from ${booking.machineID}.`, activeStep: 2, steps };
    if (booking.nfcRequired) return {
      state: 'needs-card', title: 'Link your card',
      detail: booking.nfcDeadline ? `Link NFC before ${new Date(booking.nfcDeadline).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}.` : 'Link NFC before the reservation deadline.',
      activeStep: 0, steps
    };
    if (now < begins) return { state: 'scheduled', title: 'Booking confirmed', detail: `Starts in about ${Math.max(1, minutes)} minutes on ${booking.machineID}.`, activeStep: 1, steps };
    if (now >= begins + 600000) return { state: 'stale', title: 'Start window closed', detail: 'The 10-minute start window has ended. Refresh for the latest controller status.', activeStep: 2, steps };
    return { state: 'ready', title: 'Ready to start', detail: `Connect Bluetooth and tap your linked card on the PN532 reader for ${booking.machineID}.`, activeStep: 2, steps };
  }

  function alertsFor(bookings, now = Date.now()) {
    const alerts = [];
    for (const booking of bookings || []) {
      const tracking = trackingFor(booking, now);
      if (tracking.state === 'needs-card') alerts.push({ level: 'warning', title: 'NFC action required', message: tracking.detail, bookingID: booking.bookingID });
      if (tracking.state === 'ready') alerts.push({ level: 'urgent', title: 'Your slot is ready', message: tracking.detail, bookingID: booking.bookingID });
      if (tracking.state === 'washing') alerts.push({ level: 'info', title: 'Cycle running', message: tracking.detail, bookingID: booking.bookingID });
      if (tracking.state === 'complete') alerts.push({ level: 'success', title: 'Collect your laundry', message: tracking.detail, bookingID: booking.bookingID });
      if (tracking.state === 'no-show') alerts.push({ level: 'warning', title: 'Booking marked no-show', message: tracking.detail, bookingID: booking.bookingID });
    }
    return alerts.slice(0, 5);
  }

  root.SLWSTracking = { steps, dateKey, displayDate, startTime, endTime, progressFor, focusBooking, trackingFor, alertsFor };
})(typeof window === 'undefined' ? globalThis : window);
