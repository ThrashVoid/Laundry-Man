# NFC-authorized cycle starts

This extends the existing BLE JSON-lines transport and nine API endpoints. It does not add Wi-Fi, MQTT, or another device protocol.

## Student flow

The dashboard uses server-loaded bookings. Before the slot, the panel shows booking details and `SLOT NOT ACTIVE`. During the existing first-ten-minute start window it shows `READY TO START` and enables `START READING NFC`. A connected controller never causes an automatic scan.

Clicking connects to the ESP32, obtains its signed identity, and creates a persisted reading session through `/api/nfc/verify`. The controller must advertise `verified_start_v2` and have an installed schedule containing that booking and machine. The PN532 waits for a physical card for 25 seconds. The user can cancel while connecting or reading; cancellation aborts the browser wait, stops the controller reader, invalidates its challenge, and closes the server reading session.

The browser forwards the controller's signed card hash as evidence; the raw UID stays on the ESP32 during starts. A plain UID cannot authorize a start. The server checks the authenticated account, linked card HMAC, booking, machine, slot window, schedule revision, device, session ID, nonce and scan age. It issues a signed 30-second approval, clipped to the booking start deadline. The ESP32 checks the same booking, machine, card hash, session, nonce and deadline before enabling an output. The existing separate card-enrolment flow is unchanged; UID-only cards are still susceptible to cloning.

Only a signed ESP32 receipt changes the booking to `Active` (displayed as a running cycle) and the machine to `Running`. The session ID, verification time and actual start time are stored. Session and machine locks stop simultaneous requests; unique indexes also prevent concurrent cycles for one machine or user. Used-booking records prevent the controller from starting a booking twice.

## Recovery and failure behavior

- Refresh during reading offers explicit recovery. It stops the interrupted reader request before beginning a new session.
- Refresh during verification fetches the persisted session. An approval that might have reached the device stays reserved; the browser checks controller status before retrying. A running cycle can use **Reconnect live status** after refresh, without another NFC scan or start command.
- A lost start response is recovered by booking/session ID. A repeated successful command returns its original receipt without switching the output again.
- A lost website confirmation retains the receipt for retry. Refresh can retrieve it from the connected controller while its reservation remains loaded.
- An expired approval releases its reservation only after a fresh, signed controller idle response proves it did not start. Uncertain starts remain blocked for reconciliation.
- The device turns outputs off at the existing slot end or on storage/clock failure. While the student's BLE connection remains open, the dashboard checks controller status every 15 seconds and settles completion from a signed stop receipt. If that page is closed or suspended, signed SD events can update completion and availability through the administrator's next BLE sync.
- A controller reboot turns outputs off. If a used-booking record survives but its in-memory receipt does not, the UI requires administrator reconciliation rather than granting a second start.

The database reuses `bookings.status`, `bookings.activated_at`, `machines.status` and `machines.running_until`. `cycle_sessions` stores durable session state and receipts; the existing `hardware_sync_state` additionally stores the requested/installed schedule binding. Schema changes are additive and run through the existing initializer. Audit events record identifiers, decisions, acknowledgements, timestamps and failure reasons without recording raw card UIDs or secrets.

## Firmware upgrade and verification

Flash `firmware/slws_secure_controller/slws_secure_controller.ino` and its updated `auto_sync.h` together. Configure the existing NFC and hardware signing keys privately to match the backend. Never commit live keys. Existing BLE service and characteristic UUIDs are unchanged. The website blocks the earlier `verified_start_v1` capability for this flow.

Reconnect in the administrator view, sync the signed clock and schedule, and wait for its installed acknowledgement before testing a student start. Older unsigned SD events are retained in the backend as archive-only records and acknowledged; they cannot activate a booking or change machine state. Reconcile any older active bookings before commissioning the new session flow.

Run `pnpm install --frozen-lockfile` and `pnpm test` for software checks. Tests include an isolated PostgreSQL engine, authentication and authorization checks, session races, refresh/retry behavior, and fragmented BLE exchanges. They never use the production database or operate a relay.

Compile validation uses the classic `esp32:esp32:esp32` target, ESP32 Arduino core 3.3.0, ArduinoJson 6.21.5, Adafruit PN532 1.3.4, Adafruit BusIO 1.17.4, and RTClib 2.1.4. Compilation checks the sketch, not wiring or physical safety.

Physical acceptance still requires the actual ESP32, PN532, SD card, RTC and safely commissioned relay/load: verify early-slot blocking, the correct and wrong cards, the wrong controller, cancellation, timeouts, lost connections, duplicate clicks, page refresh, and slot-end shutoff. Software/browser fixtures are not evidence that a physical washer or safety interlock works.
