/* SLWS secure BLE controller: ESP32 + PN532 + DS3231 + SD + three relays.
   Install: Adafruit PN532, RTClib, ArduinoJson, Adafruit BusIO. Set NFC_HMAC_SECRET
   to the same secret configured in Vercel. This sketch intentionally has no Wi-Fi. */
#include <Wire.h>
#include <SPI.h>
#include <SD.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>
#include <Adafruit_PN532.h>
#include <RTClib.h>
#include <ArduinoJson.h>
#include "mbedtls/md.h"

static const char *DEVICE_NAME="SLWS-ESP32",*SERVICE_UUID="f0d70001-0451-4000-b000-000000000001",*COMMAND_UUID="f0d70003-0451-4000-b000-000000000001",*RESPONSE_UUID="f0d70004-0451-4000-b000-000000000001";
static const char *NFC_HMAC_SECRET="REPLACE_WITH_THE_SAME_NFC_HMAC_SECRET"; // never commit a real production secret
static const char *HARDWARE_SYNC_SECRET="REPLACE_WITH_THE_SAME_HARDWARE_SYNC_SECRET";
constexpr uint8_t PN532_IRQ=26,PN532_RESET=27,SD_CS=5,RELAY_M01=32,RELAY_M02=33,RELAY_M03=25;
#include "auto_sync.h"
