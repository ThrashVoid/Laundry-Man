# Nearby admin automatic sync — protocol 2

**Student start update:** See `../../START-HERE.md`. Admin sync still installs the schedule and clock; the updated firmware now waits for a student-requested PN532 scan and a signed server approval before starting a relay. New starts require browser internet access. Signed start-scan proofs are implemented; the separate NFC enrolment flow retains its existing limitations.

## What this implementation does

After a server-verified admin opens the admin page and pairs the controller, the browser checks every 15 seconds. It uploads up to 16 pending hardware events, receives a signed schedule, acknowledges saved events, and writes changed schedules to SD. The server records an installation only after a signed controller receipt. Unchanged schedules are not rewritten. Failed operations retry after 30–120 seconds; Pause stops further operations. Expired admin sessions require signing in again.

The laptop needs internet, an open admin tab, Bluetooth range, and must remain awake. Browser suspension can delay polling; this is not an always-on service. After disconnection, pair again if the browser requires it. Vercel cannot directly contact a BLE-only controller.

## Before running

1. Deploy the website/API changes together. Existing firmware is incompatible; the browser refuses automatic syncing with protocol 1.
2. Configure `DATABASE_URL`, the server session settings, `HARDWARE_SYNC_SECRET`, and `NFC_HMAC_SECRET`. Provision matching hardware/NFC secrets into the sketch privately; never commit real values. Database initialization adds sync tracking columns.
3. Compile and flash the sketch with the ESP32 Arduino core and its BLE/SD/Preferences libraries, ArduinoJson 6, Adafruit PN532, and RTClib (plus their dependencies). Compilation and physical validation are still required; they have not been completed for this revision.
4. Fit the SD card and DS3231. The first signed browser sync establishes UTC time. An invalid RTC prevents relay authorization.
5. Keep relay loads disconnected. This fixed build enables `RELAY_OUTPUTS_ENABLED`. Verify the actual module polarity and safe boot behavior using a low-voltage test load before commissioning. Software cannot guarantee inactive floating relay inputs: use appropriate electrical pull resistors/interlocks. Do not connect mains appliances during prototype testing.
6. Sign in as an admin, pair, and inspect the automatic-sync status and confirmed installation time. Check SD contents and database events before any relay demonstration.

## Local storage

- `snapshot.json` plus backup: signed schedule and its validity window; hardware authorization uses this file.
- `schedule.csv`: inspectable derivative containing booking ID, machine, UTC window, and card hash.
- `pending-events.ndjson`: events awaiting server acknowledgement.
- `events.ndjson`: retained local event history.
- `used-bookings.txt`: persistent activation guard.

The cloud remains the booking authority. This revision does not replicate the entire users/machines database to CSV. It sends the next 24 hours of eligible linked-card reservations (maximum 80). Firmware currently maps M01–M03 to physical relays. More machines require a commissioned mapping. Local event/history files need an eventual retention/rotation policy.

## Important offline limitation

A disconnected controller knows only its last signed schedule until that snapshot expires. Cancellations, account/card changes, and maintenance changes made online are not immediately known offline. Do not reassign a cancelled cached slot or rely on a cloud maintenance switch as an emergency stop until the controller confirms the update. A physical emergency stop remains necessary.

## Remaining work before the complete demonstration

Six-digit authenticated BLE pairing/OLED display, signed NFC-link scan proofs, short demo booking mode, full CSV mirroring, firmware compilation, real database concurrency tests, browser/device testing, and electrical commissioning remain separate work. Current manual NFC linking still uses the existing UID flow; this is not a production-grade credential system.

## Checks

Run `node --experimental-vm-modules --test tests/*.test.mjs` for host-side unit tests. On hardware, test disconnect/reconnect, SD failure, invalid RTC, event acknowledgement retry, duplicate scan, wrong card, no-show, and relay shutdown at slot end. Host-side tests do not establish that those physical behaviors work.
