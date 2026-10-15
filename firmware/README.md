# SLWS ESP32 + PN532 BLE bridge

For the new student slot-start flow, follow **../START-HERE.md** and flash the updated **slws_secure_controller** sketch. Its `verified_start_v2` capability adds signed PN532 scan proofs and requires a server-approved `verification_complete` command before relay activation. The legacy bridge described below does not implement relay verification.

This is the BLE-first hardware foundation for Smart Laundry. The ESP32 advertises as `SLWS-ESP32`; a nearby Android/Windows Chromium browser can connect through the deployed SLWS site and request a physical NFC scan.

For the complete relay controller use `slws_secure_controller/slws_secure_controller.ino`. It keeps the reservation schedule on the SD card, requires a DS3231 clock, validates NFC-card HMACs during the first 10 minutes of a booked slot, and switches the relay off at slot end.

## What it does now

- exposes the same BLE service/characteristics used by `ble.js`
- reads PN532 UID cards over I²C when the browser sends `{"type":"nfc_scan"}`
- returns a real `nfc_result` notification to the browser
- writes reader events and incoming machine snapshots to the SD card when a card is fitted
- keeps working as a local hardware bridge without Wi-Fi

## Required Arduino libraries

- **Adafruit PN532**
- **Adafruit BusIO**
- **RTClib** (DS3231)
- **ArduinoJson**
- ESP32 board support package (`BLEDevice.h`, `SD.h`, and `Wire.h` are included with it)

## Suggested wiring

| Part | ESP32 GPIO |
|---|---:|
| PN532 SDA | 21 |
| PN532 SCL | 22 |
| PN532 IRQ | 26 |
| PN532 RSTO/RESET | 27 |
| PN532 VCC | 3.3V |
| PN532 GND | GND |
| MicroSD CS | 5 |
| MicroSD SCK / MISO / MOSI | 18 / 19 / 23 |
| DS3231 SDA / SCL | 21 / 22 |
| Relay M01 / M02 / M03 IN | 32 / 33 / 25 |

Set the PN532 board to **I²C mode** before powering it. Use 3.3V logic.

## SD-card files

- `/schedule.csv` — signed reservation schedule cached by the secure controller
- `/events.csv` — UID scan events
- `/pending-events.ndjson` — relay / no-show event batch awaiting BLE upload

The SD card is a local cache/audit record; Neon remains the global booking authority. An administrator uses BLE sync to upload local events and deliver the newest signed reservation schedule.

## Important security note

The sketch currently returns a physical card UID. Before enforcing real account verification in production, add the planned server challenge + ESP32 HMAC signature. This prevents a modified browser from pretending a card was scanned.
