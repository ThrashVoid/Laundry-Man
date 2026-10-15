# Slot opening → Bluetooth → PN532 card → relay

This update adds the student start flow. The card is tapped on the **PN532 attached to the ESP32**, not on the phone.

## Student flow

1. Keep the student dashboard open. At the booked start time, a “Your slot is ready” panel appears (checked every second while the page is active).
2. Tap **START READING NFC**, then select SLWS-ESP32. Turn on the device's Bluetooth if needed. A browser requires this tap to open its device chooser.
3. When prompted, tap the previously linked card on the PN532 within 25 seconds, or use **Cancel NFC reading**.
4. The server checks the logged-in student, NFC card, booking status and start window. It sends a short-lived signed `verification_complete` command through the browser to the ESP32.
5. The ESP32 checks the signature, device, card, booking, schedule revision, nonce and time, then activates the booked machine's relay. Only its signed receipt marks the booking Active on the server.

The start window remains the project's existing first **10 minutes** of the slot. The relay stops at the original slot end. Wrong cards, expired approvals, unavailable controllers and unsigned commands cannot authorize a start. Duplicate successful commands return the same receipt instead of switching again. If the server update fails after the relay starts, use **Retry status update**. If the BLE response is lost, use **Reconnect / retry**; the controller is asked for its existing start receipt first.

## Setup required

1. Deploy this complete project, including `api/nfc/verify.js`. Use HTTPS and a browser supporting Web Bluetooth, such as Chrome on Android or supported desktop Chrome/Edge. The phone needs Bluetooth; its own NFC is not used. The page must stay open and awake; browsers can suspend background timers.
2. Configure existing database/session settings and both `HARDWARE_SYNC_SECRET` and `NFC_HMAC_SECRET`. Each secret must be at least 32 characters. Privately put the matching values in `firmware/slws_secure_controller/slws_secure_controller.ino`. Never put secrets in browser JavaScript.
3. Compile and flash **firmware/slws_secure_controller/slws_secure_controller.ino**, including its updated `auto_sync.h`. Do not flash the older `slws_ble_pn532` bridge for this flow. Use the ESP32 Arduino core, ArduinoJson 6, Adafruit PN532, RTClib and Adafruit BusIO.
4. Connect PN532, SD card and DS3231 using `firmware/README.md`. Existing relay pins are M01=32, M02=33, M03=25; the existing configuration is active-low with outputs enabled. Verify polarity and behavior with a low-voltage test load before using a machine.
5. Link the student's card using the existing enrolment flow. Make the booking. On the admin page, connect and sync the latest signed schedule and UTC clock to the controller. Repeat after booking/card changes. Then disconnect the admin BLE session before the student connects.
6. Open the student dashboard and follow the flow at slot start. A controller with missing clock, SD card, booking schedule or updated firmware is rejected with a setup message.

## Behavior changes and limits

- This firmware requires the website's signed approval for a new relay start. An unprompted card tap no longer starts a wash from the cached schedule alone. Internet is required on the browser during verification; the ESP32 itself remains BLE-only.
- Existing admin sync, schedule signatures, event upload, card enrolment and relay shutoff remain in use. The new capability is `verified_start_v2` on protocol 2.
- The existing card-enrolment endpoint still accepts a UID from the browser. This update authenticates the **start scan**, but does not redesign enrolment or make UID cards resistant to cloning.
- A signed approval is valid for at most 30 seconds. Online changes made after approval are not pushed immediately to the BLE-only controller.
- The relay receipt confirms firmware output activation, not that the physical washer is running; this project has no current or motor sensor.
- Start-receipt recovery works while the controller retains the running booking in RAM. After a controller reset, used-booking records prevent another start; the admin can sync retained event logs for reconciliation.

## Validation

Run `pnpm install --frozen-lockfile` and `pnpm test`.

The automated tests cover approval signatures and expiry, wrong user/card, slot boundaries, server confirmation gates, BLE fragmentation, duplicate clicks, delayed server confirmation and lost-response recovery. These are host-side tests, not hardware tests.

The updated secure sketch compiles for the classic ESP32 with Arduino core 3.3.0 and ArduinoJson 6.21.5. Actual browser pairing, PN532 reads and relay operation must still be validated on your hardware. Try a wrong card, retry after a disconnect, and confirm shutdown at slot end before the demo.

Browser gesture requirement: https://developer.chrome.com/docs/capabilities/bluetooth
PN532 library interface: https://github.com/adafruit/Adafruit-PN532

# Updated NFC session flow

See [NFC start flow](docs/NFC-START-FLOW.md) for the current explicit read button, durable cycle sessions, cancellation, signed acknowledgements, and upgrade steps. Flash the `verified_start_v2` secure controller and run an administrator sync before student hardware tests.
