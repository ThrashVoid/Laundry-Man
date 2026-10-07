import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../tracking.js', import.meta.url), 'utf8');
const context = vm.createContext({ Date });
vm.runInContext(source, context);
const tracking = context.SLWSTracking;
const base = { bookingID:'BK1', machineID:'M01', date:'2026-09-16', time:'12:00', status:'Confirmed', nfcRequired:false };

test('maps confirmed, active and complete bookings to lifecycle steps', () => {
  const before = new Date('2026-09-16T05:00:00Z').getTime();
  assert.equal(tracking.trackingFor(base, before).state, 'scheduled');
  assert.equal(tracking.trackingFor({...base,status:'Active'}, before).activeStep, 3);
  assert.equal(tracking.trackingFor({...base,status:'Completed'}, before).activeStep, 4);
});

test('surfaces NFC deadlines and ready-to-scan alerts', () => {
  const needsCard = {...base,nfcRequired:true,nfcDeadline:'2026-09-16T06:20:00Z'};
  assert.equal(tracking.alertsFor([needsCard], 0)[0].title, 'NFC action required');
  const readyAt = new Date('2026-09-16T06:30:00Z').getTime();
  assert.equal(tracking.alertsFor([base], readyAt)[0].title, 'Your slot is ready');
});

test('focuses the active cycle before a newer booking record', () => {
  const active = {...base,bookingID:'ACTIVE',status:'Active'};
  const newer = {...base,bookingID:'NEWER',date:'2026-09-18'};
  assert.equal(tracking.focusBooking([newer,active], new Date('2026-09-16T06:40:00Z').getTime()).bookingID, 'ACTIVE');
});

test('calculates bounded progress for active and completed cycles', () => {
  const active = {...base,status:'Active',activatedAt:'2026-09-16T06:30:00Z',runningUntil:'2026-09-16T07:30:00Z'};
  assert.equal(Math.round(tracking.progressFor(active,new Date('2026-09-16T07:00:00Z').getTime())),50);
  assert.equal(tracking.progressFor({...base,status:'Completed'}),100);
});

test('normalizes database ISO dates and does not report old bookings as ready', () => {
  const databaseBooking = {...base,date:'2026-09-16T00:00:00.000Z'};
  assert.equal(tracking.startTime(databaseBooking),tracking.startTime(base));
  assert.equal(tracking.trackingFor(databaseBooking,new Date('2026-09-16T08:00:00Z').getTime()).state,'stale');
});
