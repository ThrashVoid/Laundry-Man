#pragma once
// Protocol 2 implementation. Secrets and pin assignments are in the sketch.
#include <Preferences.h>
#include <esp_system.h>
#include <freertos/FreeRTOS.h>
#include <freertos/queue.h>

// Commission using a low-voltage load before changing either setting.
constexpr bool RELAY_OUTPUTS_ENABLED = true; // Set false for dry-run; event logging still works.
constexpr bool RELAY_ACTIVE_LOW = true;
constexpr size_t MAX_PACKET_BYTES = 32768;
struct Reservation {
  String id, machine, hash;
  uint32_t start=0, end=0, deadline=0, offAtMillis=0, startedAt=0, completedAt=0;
  String startNonce, sessionId;
  bool active=false, used=false, finished=false;
};
Reservation entries[80]; int entryCount=0;
String installedRevision, deviceId, requestId, rxBuffer, transfer, transferId;
uint32_t expiresAt=0, lastChunkAt=0, sequence=0, lastSignedClock=0;
String bootId;
int expected=0, received=0;
bool sdReady=false, readerReady=false, rtcPresent=false, rtcReady=false, manualScan=false;
uint32_t scanStarted=0;
String scanRequestId;
String startBooking, startNonce, startHash, startRevision, startSession;
volatile bool scanDisconnected=false;
uint32_t challengeAt=0;
bool startScan=false;
Preferences prefs; QueueHandle_t commandQueue;
Adafruit_PN532 nfc(PN532_IRQ,PN532_RESET); RTC_DS3231 rtc;
BLECharacteristic *response=nullptr;

String hmacFor(const String &value,const char *key) {
  uint8_t out[32]; mbedtls_md_context_t ctx; mbedtls_md_init(&ctx);
  mbedtls_md_setup(&ctx,mbedtls_md_info_from_type(MBEDTLS_MD_SHA256),1);
  mbedtls_md_hmac_starts(&ctx,(const unsigned char*)key,strlen(key));
  mbedtls_md_hmac_update(&ctx,(const unsigned char*)value.c_str(),value.length());
  mbedtls_md_hmac_finish(&ctx,out); mbedtls_md_free(&ctx);
  String result; for(int i=0;i<32;i++){char b[3];sprintf(b,"%02x",out[i]);result+=b;} return result;
}
bool configured(const char *key){return strlen(key)>=32 && String(key).indexOf("REPLACE_")<0;}
int relayFor(const String &machine){return machine=="M01"?RELAY_M01:machine=="M02"?RELAY_M02:machine=="M03"?RELAY_M03:-1;}
void output(const String &machine,bool on){int pin=relayFor(machine);if(RELAY_OUTPUTS_ENABLED&&pin>=0)digitalWrite(pin,(on!=RELAY_ACTIVE_LOW)?HIGH:LOW);}
void allOff(){output("M01",false);output("M02",false);output("M03",false);}
bool appendLine(const char *path,const String &line) {
  if(!sdReady)return false; File f=SD.open(path,FILE_APPEND); if(!f){sdReady=false;allOff();return false;}
  const bool ok=f.println(line)==line.length()+2; f.flush(); f.close();
  if(!ok){sdReady=false;allOff();} return ok;
}
bool logEvent(const char *type,const Reservation &entry) {
  if(!sdReady||!rtcReady)return false;
  const String occurredAt=String(rtc.now().timestamp())+"Z";
  const String eventId=deviceId+":"+bootId+":"+String(++sequence);
  DynamicJsonDocument doc(1024);
  doc["id"]=eventId;doc["type"]=type;doc["occurredAt"]=occurredAt;
  doc["payload"]["bookingID"]=entry.id;doc["payload"]["machineID"]=entry.machine;
  doc["payload"]["sessionID"]=entry.sessionId;doc["payload"]["nonce"]=entry.startNonce;doc["payload"]["startedAt"]=entry.startedAt;
  doc["payload"]["receiptProof"]=hmacFor("started2|"+deviceId+"|"+entry.id+"|"+entry.machine+"|"+entry.sessionId+"|"+entry.startNonce+"|"+String(entry.startedAt),HARDWARE_SYNC_SECRET);
  doc["proof"]=hmacFor("event2|"+deviceId+"|"+eventId+"|"+String(type)+"|"+entry.id+"|"+entry.machine+"|"+entry.sessionId+"|"+occurredAt,HARDWARE_SYNC_SECRET);
  String line;serializeJson(doc,line);
  if(!appendLine("/pending-events.ndjson",line)||!appendLine("/events.ndjson",line))return false;
  if(!SD.exists("/events.csv"))appendLine("/events.csv","timestamp,event,bookingID,machineID");
  appendLine("/events.csv",occurredAt+","+String(type)+","+entry.id+","+entry.machine);
  return true;
}
void checkRelays() {
  uint32_t now=rtcReady?rtc.now().unixtime():0;
  for(int i=0;i<entryCount;i++) {
    Reservation &e=entries[i];
    if(e.active&&(!sdReady||!rtcReady||now>=e.end||now>=expiresAt||(int32_t)(millis()-e.offAtMillis)>=0)) {
      output(e.machine,false);e.active=false;e.finished=true;e.completedAt=now;
      if(sdReady&&rtcReady)logEvent("relay_stopped",e);
    }
  }
}
void reply(JsonDocument &doc) {
  if(requestId.length())doc["requestId"]=requestId;
  String value;serializeJson(doc,value);value+='\n';
  for(size_t i=0;i<value.length();i+=20) {
    checkRelays();String part=value.substring(i,i+20);response->setValue(part.c_str());response->notify();delay(6);
  }
}
void result(const char *type){StaticJsonDocument<128> d;d["type"]=type;reply(d);}
void error(const char *message){StaticJsonDocument<256>d;d["type"]="error";d["message"]=message;reply(d);}
bool usedBefore(const String &id) {
  if(!SD.exists("/used-bookings.txt"))return false;
  File f=SD.open("/used-bookings.txt");if(!f)return true;
  while(f.available()){String line=f.readStringUntil('\n');line.trim();if(line==id){f.close();return true;}}f.close();return false;
}
bool replaceFile(const char *tmp,const char *path,const char *backup) {
  if(SD.exists(backup)&&!SD.remove(backup))return false;
  if(SD.exists(path)&&!SD.rename(path,backup))return false;
  if(!SD.rename(tmp,path)){if(SD.exists(backup))SD.rename(backup,path);return false;}
  return true;
}
String readFile(const char *path){File f=SD.open(path);if(!f)return "";if(f.size()>MAX_PACKET_BYTES*2){f.close();return "";}String s=f.readString();f.close();return s;}
bool install(const String &raw,const String &signature,bool persist) {
  if(!sdReady||!configured(HARDWARE_SYNC_SECRET)||signature!=hmacFor(raw,HARDWARE_SYNC_SECRET))return false;
  DynamicJsonDocument doc(32768);if(deserializeJson(doc,raw))return false;
  if(doc["version"]!=2||String(doc["deviceId"]|"")!=deviceId)return false;
  JsonArray list=doc["schedule"].as<JsonArray>();if(list.isNull()||list.size()>80)return false;
  String revision=doc["revision"]|"";uint32_t expiry=doc["validUntil"]|0U;
  uint32_t issued=doc["issuedAt"]|0U;
  if(revision.length()!=64||!expiry||issued<prefs.getUInt("installedAt",0))return false;
  if(persist&&(!rtcReady||issued>rtc.now().unixtime()+120||issued+120<rtc.now().unixtime()||expiry<=rtc.now().unixtime()||expiry>rtc.now().unixtime()+86460))return false;
  Reservation *next=new Reservation[80];int count=0;bool valid=true;
  for(JsonObject item:list) {
    Reservation &e=next[count++];e.id=item["bookingID"]|"";e.machine=item["machineID"]|"";e.hash=item["nfcHash"]|"";
    e.start=item["start"]|0U;e.end=item["end"]|0U;e.deadline=item["activateBefore"]|0U;
    if(!e.id.length()||e.id.indexOf('\n')>=0||e.id.indexOf(',')>=0||relayFor(e.machine)<0||e.hash.length()!=64||e.end<=e.start||e.end-e.start>3600||e.deadline<=e.start||e.deadline>e.end){valid=false;break;}
    e.used=usedBefore(e.id)||String(item["status"]|"")=="Active";
    for(int j=0;j<count-1;j++)if(next[j].id==e.id||(next[j].machine==e.machine&&next[j].start<e.end&&e.start<next[j].end))valid=false;
    for(int j=0;j<entryCount;j++)if(entries[j].id==e.id){
      // Never extend or retarget an active relay when a refreshed schedule arrives.
      if(entries[j].active&&(entries[j].machine!=e.machine||entries[j].end!=e.end||entries[j].hash!=e.hash))valid=false;
      e.active=entries[j].active;e.used=e.used||entries[j].used;e.finished=entries[j].finished;e.offAtMillis=entries[j].offAtMillis;e.startedAt=entries[j].startedAt;e.startNonce=entries[j].startNonce;e.sessionId=entries[j].sessionId;e.completedAt=entries[j].completedAt;
    }
  }
  if(!valid){delete[] next;return false;}
  if(persist) {
    DynamicJsonDocument envelope(49152);envelope["raw"]=raw;envelope["signature"]=signature;
    File f=SD.open("/snapshot.tmp",FILE_WRITE);if(!f){delete[]next;return false;}
    size_t bytes=serializeJson(envelope,f);f.flush();f.close();
    String stored=readFile("/snapshot.tmp");
    if(!bytes||stored.length()!=bytes||!replaceFile("/snapshot.tmp","/snapshot.json","/snapshot.bak")){delete[]next;return false;}
    prefs.putUInt("installedAt",issued);
  }
  for(int j=0;j<entryCount;j++)if(entries[j].active){bool kept=false;for(int i=0;i<count;i++)if(next[i].id==entries[j].id)kept=true;if(!kept){output(entries[j].machine,false);logEvent("relay_stopped",entries[j]);}}
  for(int i=0;i<count;i++)entries[i]=next[i];delete[]next;entryCount=count;installedRevision=revision;expiresAt=expiry;
  // CSV is an inspectable derivative; only the verified JSON snapshot authorizes relays.
  if(persist){File csv=SD.open("/schedule.csv",FILE_WRITE);if(csv){csv.println("bookingID,machineID,startUTC,endUTC,activateBeforeUTC,nfcHash");for(int i=0;i<count;i++){Reservation&e=entries[i];csv.println(e.id+","+e.machine+","+String(e.start)+","+String(e.end)+","+String(e.deadline)+","+e.hash);}csv.close();}}
  checkRelays();return true;
}
void loadSnapshot() {
  for(const char *path:{"/snapshot.json","/snapshot.bak"}) {
    String raw=readFile(path);if(!raw.length())continue;DynamicJsonDocument doc(49152);
    if(!deserializeJson(doc,raw)&&install(doc["raw"]|"",doc["signature"]|"",false))return;
  }
}
void info() {
  DynamicJsonDocument d(768);d["type"]="device_info";d["protocol"]=2;d["capabilities"][0]="auto_sync_v1";
  d["capabilities"][1]="verified_start_v2";
  d["deviceId"]=deviceId;d["readerReady"]=readerReady;d["sdReady"]=sdReady;d["rtcReady"]=rtcReady;
  d["epoch"]=rtcReady?rtc.now().unixtime():0;d["revision"]=installedRevision;d["relaysEnabled"]=RELAY_OUTPUTS_ENABLED;
  d["proof"]=hmacFor("installed|"+deviceId+"|"+installedRevision,HARDWARE_SYNC_SECRET);reply(d);
}
void sendEvents() {
  if(!sdReady){error("SD card unavailable");return;}
  DynamicJsonDocument d(24576);d["type"]="event_batch";JsonArray list=d.createNestedArray("events");
  File f=SD.open("/pending-events.ndjson");int count=0;
  if(f){while(f.available()&&count<16){String line=f.readStringUntil('\n');line.trim();if(!line.length())continue;StaticJsonDocument<1024>e;if(deserializeJson(e,line)){f.close();error("Damaged pending event log; recover SD card before syncing");return;}list.add(e.as<JsonObject>());count++;}f.close();}reply(d);
}
void acknowledge(JsonDocument &d) {
  if(!sdReady){error("SD card unavailable");return;}
  if(!configured(HARDWARE_SYNC_SECRET)){error("Controller secret is not configured");return;}
  JsonArray ids=d["ids"].as<JsonArray>();if(ids.isNull()||ids.size()>16){error("Invalid acknowledgement");return;}
  String joined;for(JsonVariant id:ids){if(joined.length())joined+=",";joined+=String(id.as<const char*>());}
  if(String(d["signature"]|"")!=hmacFor("ack|"+deviceId+"|"+joined,HARDWARE_SYNC_SECRET)){error("Invalid server acknowledgement");return;}
  File src=SD.open("/pending-events.ndjson"),dst=SD.open("/pending.tmp",FILE_WRITE);
  if(!dst){if(src)src.close();error("SD write failed");return;}
  bool ok=true;if(src){while(src.available()) {String line=src.readStringUntil('\n');line.trim();if(!line.length())continue;StaticJsonDocument<1024>e;if(deserializeJson(e,line)){ok=false;break;}
    bool remove=false;for(JsonVariant id:ids)if(String(e["id"]|"")==String(id.as<const char*>()))remove=true;
    if(!remove&&dst.println(line)!=line.length()+2){ok=false;break;}
  }src.close();}dst.flush();dst.close();
  if(!ok||!replaceFile("/pending.tmp","/pending-events.ndjson","/pending.bak")){error("Could not acknowledge SD log");return;}
  result("events_acked");
}
Reservation *findBooking(const String &id) {
  for(int i=0;i<entryCount;i++)if(entries[i].id==id)return &entries[i];return nullptr;
}
bool startReady(Reservation *e) {
  if(!e||!RELAY_OUTPUTS_ENABLED||!readerReady||!sdReady||!rtcReady||!configured(HARDWARE_SYNC_SECRET)||!configured(NFC_HMAC_SECRET))return false;
  uint32_t now=rtc.now().unixtime();
  if(e->active||e->used||e->finished||now<e->start||now>=e->deadline||now>=expiresAt)return false;
  for(int i=0;i<entryCount;i++)if(entries[i].active&&entries[i].machine==e->machine)return false;
  return true;
}
void relayReceipt(const Reservation &e) {
  DynamicJsonDocument r(768);r["type"]="relay_started";r["deviceId"]=deviceId;r["bookingID"]=e.id;r["machineID"]=e.machine;
  r["nonce"]=e.startNonce;r["startedAt"]=e.startedAt;r["sessionID"]=e.sessionId;
  if(e.completedAt){r["completedAt"]=e.completedAt;r["stopProof"]=hmacFor("stopped2|"+deviceId+"|"+e.id+"|"+e.machine+"|"+e.sessionId+"|"+e.startNonce+"|"+String(e.completedAt),HARDWARE_SYNC_SECRET);}
  r["proof"]=hmacFor("started2|"+deviceId+"|"+e.id+"|"+e.machine+"|"+e.sessionId+"|"+e.startNonce+"|"+String(e.startedAt),HARDWARE_SYNC_SECRET);reply(r);
}
void verifyAndStart(JsonDocument &d) {
  Reservation *e=findBooking(d["bookingID"]|"");
  String nonce=d["nonce"]|"",hash=d["nfcHash"]|"",revision=d["revision"]|"",session=d["sessionID"]|"";
  uint32_t until=d["expiresAt"]|0U,end=d["end"]|0U;
  String signedValue="start2|"+deviceId+"|"+String(d["bookingID"]|"")+"|"+String(d["machineID"]|"")+"|"+session+"|"+revision+"|"+nonce+"|"+hash+"|"+String(end)+"|"+String(until);
  if(!configured(HARDWARE_SYNC_SECRET)||String(d["deviceId"]|"")!=deviceId||String(d["signature"]|"")!=hmacFor(signedValue,HARDWARE_SYNC_SECRET)){error("Start approval is not authentic");return;}
  // A retry of the same successful command returns its receipt without switching again.
  if(e&&e->startedAt&&e->startNonce==nonce&&nonce.length()&&e->sessionId==session){relayReceipt(*e);return;}
  if(!startReady(e)){error("Slot is closed, already used, or controller is not ready. Ask the admin to sync it.");return;}
  uint32_t now=rtc.now().unixtime();
  if(startBooking!=e->id||session!=startSession||!session.length()||!nonce.length()||nonce!=startNonce||hash!=startHash||hash!=e->hash||revision!=installedRevision||revision!=startRevision||String(d["machineID"]|"")!=e->machine||end!=e->end||now>=until||until>now+30||until>e->deadline||millis()-challengeAt>=60000){error("Start approval expired or does not match the tapped card. Scan again.");return;}
  if(!appendLine("/used-bookings.txt",e->id)){error("Could not save start record; relay remains off");return;}
  e->used=true;
  // Recheck time after SD writes before energizing an output.
  now=rtc.now().unixtime();
  if(now>=until||now>=e->deadline||now>=expiresAt){error("Start approval expired during storage; relay remains off");return;}
  e->startedAt=now;e->startNonce=nonce;e->sessionId=session;e->active=true;e->offAtMillis=millis()+(e->end-now)*1000;
  output(e->machine,true);startNonce="";startBooking="";
  // Log an actual output activation, never a scan or an unexecuted approval.
  if(!logEvent("booking_activated",*e)||!sdReady){output(e->machine,false);e->active=false;e->finished=true;e->completedAt=rtc.now().unixtime();error("Relay stopped because its event could not be saved. Ask the admin to inspect storage.");return;}
  checkRelays();
  if(!e->active){error("The relay has stopped; ask the admin to sync controller events.");return;}
  relayReceipt(*e);
}
void processCommand(const String &raw) {
  DynamicJsonDocument d(4096);if(deserializeJson(d,raw)){requestId="";error("Malformed command");return;}
  requestId=d["requestId"]|"";String type=d["type"]|"";
  if(type=="identify"){info();return;}
  if(type=="start_status") {
    String booking=d["bookingID"]|"",session=d["sessionID"]|"";
    Reservation *e=findBooking(booking);
    if(e&&e->startedAt&&e->sessionId==session&&e->startNonce.length()){relayReceipt(*e);return;}
    if(usedBefore(booking)){error("A previous start is recorded. Ask the administrator to reconcile controller events.");return;}
    if(!sdReady||!rtcReady||!configured(HARDWARE_SYNC_SECRET)){error("Controller storage, clock or signing key is not ready");return;}
    uint32_t checkedAt=rtc.now().unixtime();DynamicJsonDocument r(768);
    r["type"]="start_idle";r["deviceId"]=deviceId;r["bookingID"]=booking;r["sessionID"]=session;r["checkedAt"]=checkedAt;
    r["proof"]=hmacFor("idle2|"+deviceId+"|"+booking+"|"+session+"|"+String(checkedAt),HARDWARE_SYNC_SECRET);reply(r);return;
  }
  if(type=="start_cancel") {
    String booking=d["bookingID"]|"",session=d["sessionID"]|"";
    if(startBooking==booking&&startSession==session) {
      if(startScan){String cancelRequest=requestId;requestId=scanRequestId;error("NFC reading cancelled");requestId=cancelRequest;}
      startScan=false;startNonce="";startHash="";startBooking="";startSession="";
    }
    result("scan_cancelled");return;
  }
  if(type=="verification_complete"){verifyAndStart(d);return;}
  if(type=="start_scan") {
    String session=d["sessionID"]|"";
    if(session.length()<1||session.length()>100||session.indexOf('|')>=0||session.indexOf('\n')>=0){error("Invalid NFC session");return;}
    Reservation *e=findBooking(d["bookingID"]|"");
    if(manualScan||startScan||!startReady(e)){error("Slot is closed or controller is not ready. Ask the admin to sync the schedule and clock.");return;}
    startNonce="";startHash="";startBooking=e->id;startSession=session;startRevision=installedRevision;startScan=true;scanStarted=millis();scanRequestId=requestId;return;
  }
  if(type=="nfc_scan"){if(!readerReady||manualScan||startScan){error("Reader unavailable or busy");return;}manualScan=true;startNonce="";scanStarted=millis();scanRequestId=requestId;return;}
  if(type=="clock_set") {
    uint32_t epoch=d["epoch"]|0U;
    if(!rtcPresent||epoch<1767225600UL||epoch<lastSignedClock||!configured(HARDWARE_SYNC_SECRET)||String(d["signature"]|"")!=hmacFor("clock|"+deviceId+"|"+String(epoch),HARDWARE_SYNC_SECRET)){error("Clock update not authorized");return;}
    rtc.adjust(DateTime(epoch));rtcReady=true;lastSignedClock=epoch;prefs.putUInt("clock",epoch);prefs.putBool("utc",true);checkRelays();result("clock_set");return;
  }
  if(type=="read_events"){sendEvents();return;}
  if(type=="ack_events"){acknowledge(d);return;}
  if(type=="schedule_chunk") {
    int index=d["index"]|-1,total=d["total"]|0;String id=d["transferId"]|"";
    if(index==0){transfer="";transferId=id;expected=total;received=0;}
    if(!id.length()||id!=transferId||total<=0||total>256||total!=expected||index!=received||transfer.length()+strlen(d["data"]|"")>MAX_PACKET_BYTES){error("Invalid schedule chunk");return;}
    transfer+=String(d["data"]|"");received++;lastChunkAt=millis();StaticJsonDocument<192>r;r["type"]="chunk_saved";r["index"]=index;r["transferId"]=id;reply(r);return;
  }
  if(type=="schedule_commit") {
    if(!expected||received!=expected||String(d["transferId"]|"")!=transferId||millis()-lastChunkAt>30000||!install(transfer,d["signature"]|"",true)){error("Schedule signature, clock, or SD installation failed");return;}
    transfer="";expected=received=0;StaticJsonDocument<384>r;r["type"]="schedule_saved";r["revision"]=installedRevision;
    r["proof"]=hmacFor("installed|"+deviceId+"|"+installedRevision,HARDWARE_SYNC_SECRET);reply(r);return;
  }
  error("Unsupported command; update website and firmware together");
}
class Commands:public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic *c)override {
    String chunk=c->getValue().c_str();
    for(size_t i=0;i<chunk.length();i++) {
      char ch=chunk[i];if(ch=='\n') {char *copy=strdup(rxBuffer.c_str());rxBuffer="";if(copy&&xQueueSend(commandQueue,&copy,0)!=pdTRUE)free(copy);}
      else if(rxBuffer.length()<4096)rxBuffer+=ch;else rxBuffer="";
    }
  }
};
class Connections:public BLEServerCallbacks {
  void onDisconnect(BLEServer *server)override {scanDisconnected=true;rxBuffer="";server->getAdvertising()->start();}
};
void scan() {
  if(!readerReady)return;
  if((manualScan||startScan)&&millis()-scanStarted>25000){requestId=scanRequestId;manualScan=false;startScan=false;error("No NFC tag detected. Tap your card and retry.");return;}
  // Card enrolment and booking activation are separate explicit BLE requests.
  if(!manualScan&&!startScan)return;
  uint8_t uid[10],len=0;if(!nfc.readPassiveTargetID(PN532_MIFARE_ISO14443A,uid,&len,25))return;
  if(len!=4&&len!=7&&len!=10){requestId=scanRequestId;manualScan=false;startScan=false;error("Unsupported NFC UID");return;}
  String raw;for(int i=0;i<len;i++){if(uid[i]<16)raw+='0';raw+=String(uid[i],HEX);}raw.toUpperCase();
  if(manualScan){manualScan=false;requestId=scanRequestId;StaticJsonDocument<192>d;d["type"]="nfc_result";d["uid"]=raw;reply(d);return;}
  startScan=false;requestId=scanRequestId;Reservation *e=findBooking(startBooking);
  if(!startReady(e)||startRevision!=installedRevision){error("Slot or schedule changed. Try again.");return;}
  startHash=hmacFor(raw,NFC_HMAC_SECRET);
  // The backend evaluates account ownership. A scan is only evidence; the
  // relay still requires a signed approval matching the scheduled card hash.
  char nonce[33];snprintf(nonce,sizeof(nonce),"%08lx%08lx%08lx%08lx",(unsigned long)esp_random(),(unsigned long)esp_random(),(unsigned long)esp_random(),(unsigned long)esp_random());
  startNonce=nonce;challengeAt=millis();uint32_t scannedAt=rtc.now().unixtime();
  DynamicJsonDocument d(1024);d["type"]="start_scan_result";d["deviceId"]=deviceId;d["bookingID"]=e->id;d["sessionID"]=startSession;d["revision"]=installedRevision;d["nonce"]=startNonce;d["nfcHash"]=startHash;d["scannedAt"]=scannedAt;
  d["proof"]=hmacFor("scan2|"+deviceId+"|"+e->id+"|"+startSession+"|"+installedRevision+"|"+startNonce+"|"+startHash+"|"+String(scannedAt),HARDWARE_SYNC_SECRET);reply(d);
}
void setup() {
  Serial.begin(115200);Wire.begin(21,22);commandQueue=xQueueCreate(4,sizeof(char*));
  if(RELAY_OUTPUTS_ENABLED)for(int pin:{RELAY_M01,RELAY_M02,RELAY_M03}){digitalWrite(pin,RELAY_ACTIVE_LOW?HIGH:LOW);pinMode(pin,OUTPUT);}allOff();
  prefs.begin("slws-sync",false);lastSignedClock=prefs.getUInt("clock",0);
  char identity[32];snprintf(identity,sizeof(identity),"SLWS-%012llX",(unsigned long long)ESP.getEfuseMac());deviceId=identity;
  char boot[17];snprintf(boot,sizeof(boot),"%08lx%08lx",(unsigned long)esp_random(),(unsigned long)esp_random());bootId=boot;
  sdReady=SD.begin(SD_CS);rtcPresent=rtc.begin();rtcReady=rtcPresent&&!rtc.lostPower()&&prefs.getBool("utc",false);
  if(sdReady){if(!SD.exists("/pending-events.ndjson")&&SD.exists("/pending.bak"))SD.rename("/pending.bak","/pending-events.ndjson");loadSnapshot();}
  nfc.begin();readerReady=nfc.getFirmwareVersion()!=0;if(readerReady)nfc.SAMConfig();
  BLEDevice::init(DEVICE_NAME);BLEServer *server=BLEDevice::createServer();server->setCallbacks(new Connections());
  BLEService *service=server->createService(SERVICE_UUID);BLECharacteristic *command=service->createCharacteristic(COMMAND_UUID,BLECharacteristic::PROPERTY_WRITE);command->setCallbacks(new Commands());
  response=service->createCharacteristic(RESPONSE_UUID,BLECharacteristic::PROPERTY_NOTIFY|BLECharacteristic::PROPERTY_READ);response->addDescriptor(new BLE2902());
  service->start();BLEAdvertising *ad=BLEDevice::getAdvertising();ad->addServiceUUID(SERVICE_UUID);ad->start();
  Serial.println(RELAY_OUTPUTS_ENABLED?"SLWS protocol 2: verified NFC start; relay outputs enabled":"SLWS protocol 2: relay outputs disabled");
}
void loop() {
  if(scanDisconnected){scanDisconnected=false;manualScan=false;startScan=false;startNonce="";startBooking="";startSession="";}
  checkRelays();char *raw=nullptr;if(xQueueReceive(commandQueue,&raw,0)==pdTRUE){processCommand(String(raw));free(raw);}
  if(rtcReady&&sdReady){uint32_t now=rtc.now().unixtime();for(int i=0;i<entryCount;i++){Reservation&e=entries[i];if(!e.active&&!e.used&&!e.finished&&now>=e.deadline){e.finished=true;logEvent("booking_no_show",e);}}}
  scan();delay(5);
}
