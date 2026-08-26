#include <Wire.h>
#include <SPI.h>
#include <SD.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>
#include <Adafruit_PN532.h>

// Keep these UUIDs in sync with /ble.js.
static const char *DEVICE_NAME = "SLWS-ESP32";
static const char *SERVICE_UUID = "f0d70001-0451-4000-b000-000000000001";
static const char *DEVICE_INFO_UUID = "f0d70002-0451-4000-b000-000000000001";
static const char *COMMAND_UUID = "f0d70003-0451-4000-b000-000000000001";
static const char *RESPONSE_UUID = "f0d70004-0451-4000-b000-000000000001";
static const char *MACHINE_STATUS_UUID = "f0d70005-0451-4000-b000-000000000001";

constexpr uint8_t PN532_IRQ = 26;
constexpr uint8_t PN532_RESET = 27;
constexpr uint8_t SD_CS = 5;

Adafruit_PN532 nfc(PN532_IRQ, PN532_RESET);
BLECharacteristic *responseCharacteristic = nullptr;
bool sdReady = false;
bool readerReady = false;
bool nfcScanRequested = false;
unsigned long lastScanRequestAt = 0;

String escapeCsv(String value) {
  value.replace("\"", "\"\"");
  return "\"" + value + "\"";
}

void appendLine(const char *path, const String &line) {
  if (!sdReady) return;
  File file = SD.open(path, FILE_APPEND);
  if (!file) return;
  file.println(line);
  file.close();
}

void ensureStorageFiles() {
  if (!sdReady) return;
  if (!SD.exists("/machines.csv")) {
    File machines = SD.open("/machines.csv", FILE_WRITE);
    machines.println("machineID,status,note,runningUntil");
    machines.println("M01,Available,Ready to use,");
    machines.println("M02,Available,Ready to use,");
    machines.println("M03,Available,Ready to use,");
    machines.close();
  }
  if (!SD.exists("/events.csv")) {
    File events = SD.open("/events.csv", FILE_WRITE);
    events.println("timestamp,event,uid");
    events.close();
  }
}

void notifyJson(const String &json) {
  if (!responseCharacteristic) return;
  responseCharacteristic->setValue(json.c_str());
  responseCharacteristic->notify();
}

String uidToHex(uint8_t *uid, uint8_t uidLength) {
  String result;
  for (uint8_t i = 0; i < uidLength; i++) {
    if (uid[i] < 0x10) result += "0";
    result += String(uid[i], HEX);
  }
  result.toUpperCase();
  return result;
}

class CommandCallbacks : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic *characteristic) override {
    String payload = characteristic->getValue().c_str();
    if (payload.indexOf("\"type\":\"identify\"") >= 0) {
      notifyJson("{\"type\":\"device_info\",\"name\":\"SLWS-ESP32\",\"readerReady\":" + String(readerReady ? "true" : "false") + "}");
      return;
    }
    if (payload.indexOf("\"type\":\"nfc_scan\"") >= 0) {
      if (!readerReady) {
        notifyJson("{\"type\":\"reader_error\",\"message\":\"PN532 reader is not ready\"}");
        return;
      }
      nfcScanRequested = true;
      lastScanRequestAt = millis();
      notifyJson("{\"type\":\"nfc_waiting\",\"message\":\"Hold card near reader\"}");
      return;
    }
    if (payload.indexOf("\"type\":\"machine_snapshot\"") >= 0) {
      appendLine("/machine_events.log", String(millis()) + " " + payload);
      notifyJson("{\"type\":\"snapshot_received\"}");
      return;
    }
    notifyJson("{\"type\":\"error\",\"message\":\"Unknown SLWS command\"}");
  }
};

void setupBle() {
  BLEDevice::init(DEVICE_NAME);
  BLEServer *server = BLEDevice::createServer();
  BLEService *service = server->createService(SERVICE_UUID);

  BLECharacteristic *deviceInfo = service->createCharacteristic(DEVICE_INFO_UUID, BLECharacteristic::PROPERTY_READ);
  deviceInfo->setValue("SLWS-ESP32 BLE bridge v0.1");

  BLECharacteristic *command = service->createCharacteristic(COMMAND_UUID, BLECharacteristic::PROPERTY_WRITE | BLECharacteristic::PROPERTY_WRITE_NR);
  command->setCallbacks(new CommandCallbacks());

  responseCharacteristic = service->createCharacteristic(RESPONSE_UUID, BLECharacteristic::PROPERTY_NOTIFY | BLECharacteristic::PROPERTY_READ);
  responseCharacteristic->addDescriptor(new BLE2902());

  BLECharacteristic *machineStatus = service->createCharacteristic(MACHINE_STATUS_UUID, BLECharacteristic::PROPERTY_NOTIFY | BLECharacteristic::PROPERTY_READ);
  machineStatus->setValue("{\"type\":\"machine_status\",\"machineID\":\"M01\",\"status\":\"Available\"}");
  machineStatus->addDescriptor(new BLE2902());

  service->start();
  BLEAdvertising *advertising = BLEDevice::getAdvertising();
  advertising->addServiceUUID(SERVICE_UUID);
  advertising->setScanResponse(true);
  advertising->start();
}

void setup() {
  Serial.begin(115200);
  Wire.begin(21, 22);

  sdReady = SD.begin(SD_CS);
  ensureStorageFiles();

  nfc.begin();
  uint32_t version = nfc.getFirmwareVersion();
  if (version) {
    nfc.SAMConfig();
    readerReady = true;
  }

  setupBle();
  Serial.println(readerReady ? "SLWS PN532 ready" : "SLWS PN532 not detected");
}

void loop() {
  if (!nfcScanRequested) return;
  if (millis() - lastScanRequestAt > 15000) {
    nfcScanRequested = false;
    notifyJson("{\"type\":\"nfc_timeout\",\"message\":\"No card detected\"}");
    return;
  }

  uint8_t uid[7] = {0};
  uint8_t uidLength = 0;
  if (nfc.readPassiveTargetID(PN532_MIFARE_ISO14443A, uid, &uidLength, 40)) {
    const String uidHex = uidToHex(uid, uidLength);
    appendLine("/events.csv", String(millis()) + ",nfc_scan," + uidHex);
    notifyJson("{\"type\":\"nfc_result\",\"uid\":\"" + uidHex + "\",\"reader\":\"SLWS-ESP32\"}");
    nfcScanRequested = false;
  }
}
