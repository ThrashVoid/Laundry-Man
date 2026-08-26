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
constexpr int MAX_SCHEDULES=80;
Adafruit_PN532 nfc(PN532_IRQ,PN532_RESET); RTC_DS3231 rtc; BLECharacteristic *response=nullptr;
bool sdReady=false,readerReady=false,rtcReady=false,manualScan=false; unsigned long scanStarted=0;
struct Entry { String bookingId,machineId,date,startTime,nfcHash; bool activated=false,noShowLogged=false,finished=false; } schedules[MAX_SCHEDULES]; int scheduleCount=0;
String incoming; int expectedChunks=0,receivedChunks=0;

void notify(const String &payload){ if(response){response->setValue(payload.c_str());response->notify();} }
String quote(const String &value){String v=value;v.replace("\"","\"\"");return "\""+v+"\"";}
void append(const char *path,const String &line){if(!sdReady)return;File f=SD.open(path,FILE_APPEND);if(f){f.println(line);f.close();}}
String uidHex(uint8_t *uid,uint8_t len){String out;for(int i=0;i<len;i++){if(uid[i]<16)out+="0";out+=String(uid[i],HEX);}out.toUpperCase();return out;}
String hmacFor(const String &value,const char *key){ unsigned char out[32]; mbedtls_md_context_t ctx; mbedtls_md_init(&ctx); const mbedtls_md_info_t *info=mbedtls_md_info_from_type(MBEDTLS_MD_SHA256); mbedtls_md_setup(&ctx,info,1); mbedtls_md_hmac_starts(&ctx,(const unsigned char*)key,strlen(key)); mbedtls_md_hmac_update(&ctx,(const unsigned char*)value.c_str(),value.length()); mbedtls_md_hmac_finish(&ctx,out); mbedtls_md_free(&ctx); String result;for(int i=0;i<32;i++){char b[3];sprintf(b,"%02x",out[i]);result+=b;}return result; }
String hmac(const String &value){return hmacFor(value,NFC_HMAC_SECRET);}
int relayFor(const String &machine){return machine=="M01"?RELAY_M01:machine=="M02"?RELAY_M02:machine=="M03"?RELAY_M03:-1;}
void relayOff(const String &machine){int pin=relayFor(machine);if(pin>=0)digitalWrite(pin,LOW);}
void relayOn(const String &machine){int pin=relayFor(machine);if(pin>=0)digitalWrite(pin,HIGH);}
String dateText(const DateTime &t){char b[11];sprintf(b,"%04d-%02d-%02d",t.year(),t.month(),t.day());return b;}
int minutes(const String &value){return value.substring(0,2).toInt()*60+value.substring(3,5).toInt();}
int minuteNow(const DateTime &t){return t.hour()*60+t.minute();}
void event(const char *type,const Entry &e){String eventId=String("EV")+String(millis())+"_"+e.bookingId;String line="{\"id\":\""+eventId+"\",\"type\":\""+type+"\",\"occurredAt\":\""+String(rtc.now().timestamp())+"\",\"payload\":{\"bookingID\":\""+e.bookingId+"\",\"machineID\":\""+e.machineId+"\"}}";append("/pending-events.ndjson",line);append("/events.csv",String(rtc.now().timestamp())+","+type+","+e.bookingId+","+e.machineId);}
void loadSchedules(){scheduleCount=0;if(!sdReady||!SD.exists("/schedule.csv"))return;File f=SD.open("/schedule.csv");if(!f)return;f.readStringUntil('\n');while(f.available()&&scheduleCount<MAX_SCHEDULES){String line=f.readStringUntil('\n');line.trim();int a=line.indexOf(','),b=line.indexOf(',',a+1),c=line.indexOf(',',b+1),d=line.indexOf(',',c+1);if(a>0&&b>a&&c>b&&d>c){Entry &e=schedules[scheduleCount++];e.bookingId=line.substring(0,a);e.machineId=line.substring(a+1,b);e.date=line.substring(b+1,c);e.startTime=line.substring(c+1,d);e.nfcHash=line.substring(d+1);}}f.close();}
bool saveSchedule(const String &packet){StaticJsonDocument<16384> doc; if(deserializeJson(doc,packet))return false;JsonArray list=doc["schedule"].as<JsonArray>();if(list.isNull())return false;File f=SD.open("/schedule.csv",FILE_WRITE);if(!f)return false;f.println("bookingID,machineID,date,startTime,nfcHash");for(JsonObject item:list){f.println(String((const char*)item["bookingID"])+","+String((const char*)item["machineID"])+","+String((const char*)item["date"])+","+String((const char*)item["startTime"])+","+String((const char*)item["nfcHash"]));}f.close();loadSchedules();return true;}
void sendEvents(){String output="{\"type\":\"event_batch\",\"events\":[";if(sdReady&&SD.exists("/pending-events.ndjson")){File f=SD.open("/pending-events.ndjson");bool first=true;while(f.available()){String line=f.readStringUntil('\n');line.trim();if(!line.length())continue;if(!first)output+=",";output+=line;first=false;}f.close();}output+="]}";notify(output);}
void setClock(const String &iso){if(iso.length()<19){notify("{\"type\":\"error\",\"message\":\"Invalid clock value\"}");return;}rtc.adjust(DateTime(iso.substring(0,4).toInt(),iso.substring(5,7).toInt(),iso.substring(8,10).toInt(),iso.substring(11,13).toInt(),iso.substring(14,16).toInt(),iso.substring(17,19).toInt()));rtcReady=true;notify("{\"type\":\"clock_set\"}");}
void scanCard(bool reportToBrowser){if(!readerReady)return;uint8_t uid[7]={0};uint8_t len=0;if(!nfc.readPassiveTargetID(PN532_MIFARE_ISO14443A,uid,&len,50))return;String raw=uidHex(uid,len);if(reportToBrowser){notify("{\"type\":\"nfc_result\",\"uid\":\""+raw+"\",\"reader\":\"SLWS-ESP32\"}");manualScan=false;return;}DateTime now=rtc.now();for(int i=0;i<scheduleCount;i++){Entry &e=schedules[i];if(e.activated||e.noShowLogged||e.date!=dateText(now))continue;int start=minutes(e.startTime),current=minuteNow(now);if(current<start||current>=start+10)continue;if(hmac(raw)==e.nfcHash){relayOn(e.machineId);e.activated=true;event("booking_activated",e);notify("{\"type\":\"relay_started\",\"bookingID\":\""+e.bookingId+"\",\"machineID\":\""+e.machineId+"\"}");return;}}}
void enforceSchedule(){if(!rtcReady)return;DateTime now=rtc.now();String today=dateText(now);for(int i=0;i<scheduleCount;i++){Entry &e=schedules[i];if(e.date!=today)continue;int start=minutes(e.startTime),current=minuteNow(now);if(e.activated&&current>=start+60){relayOff(e.machineId);e.activated=false;e.finished=true;event("relay_stopped",e);}if(!e.activated&&!e.finished&&!e.noShowLogged&&current>=start+10){e.noShowLogged=true;e.finished=true;event("booking_no_show",e);}}scanCard(false);}
class Commands: public BLECharacteristicCallbacks{void onWrite(BLECharacteristic *c)override{String p=c->getValue().c_str();StaticJsonDocument<512> d;if(deserializeJson(d,p)){notify("{\"type\":\"error\",\"message\":\"Malformed command\"}");return;}String type=d["type"]|"";if(type=="identify"){notify("{\"type\":\"device_info\",\"name\":\"SLWS-ESP32\",\"readerReady\":"+String(readerReady?"true":"false")+",\"rtcReady\":"+String(rtcReady?"true":"false")+"}");}else if(type=="nfc_scan"){manualScan=true;scanStarted=millis();notify("{\"type\":\"nfc_waiting\"}");}else if(type=="clock_set"){setClock(d["iso"]|"");}else if(type=="schedule_chunk"){int index=d["index"]|0,total=d["total"]|0;if(index==0){incoming="";expectedChunks=total;receivedChunks=0;}if(total!=expectedChunks||index!=receivedChunks){notify("{\"type\":\"error\",\"message\":\"Schedule chunks out of order\"}");return;}incoming+=String((const char*)d["data"]);receivedChunks++;}else if(type=="schedule_commit"){String signature=d["signature"]|"";if(receivedChunks!=expectedChunks||signature!=hmacFor(incoming,HARDWARE_SYNC_SECRET)||!saveSchedule(incoming)){notify("{\"type\":\"error\",\"message\":\"Schedule signature or SD save failed\"}");}else notify("{\"type\":\"schedule_saved\",\"count\":"+String(scheduleCount)+"}");}else if(type=="read_events"){sendEvents();}else notify("{\"type\":\"error\",\"message\":\"Unknown command\"}");}};
void setup(){Serial.begin(115200);Wire.begin(21,22);pinMode(RELAY_M01,OUTPUT);pinMode(RELAY_M02,OUTPUT);pinMode(RELAY_M03,OUTPUT);relayOff("M01");relayOff("M02");relayOff("M03");sdReady=SD.begin(SD_CS);if(sdReady){if(!SD.exists("/events.csv")){File f=SD.open("/events.csv",FILE_WRITE);f.println("timestamp,event,bookingID,machineID");f.close();}loadSchedules();}nfc.begin();if(nfc.getFirmwareVersion()){nfc.SAMConfig();readerReady=true;}rtcReady=rtc.begin()&&!rtc.lostPower();BLEDevice::init(DEVICE_NAME);BLEServer *server=BLEDevice::createServer();BLEService *service=server->createService(SERVICE_UUID);BLECharacteristic *command=service->createCharacteristic(COMMAND_UUID,BLECharacteristic::PROPERTY_WRITE|BLECharacteristic::PROPERTY_WRITE_NR);command->setCallbacks(new Commands());response=service->createCharacteristic(RESPONSE_UUID,BLECharacteristic::PROPERTY_NOTIFY|BLECharacteristic::PROPERTY_READ);response->addDescriptor(new BLE2902());service->start();BLEAdvertising *ad=BLEDevice::getAdvertising();ad->addServiceUUID(SERVICE_UUID);ad->start();}
void loop(){if(manualScan){scanCard(true);if(millis()-scanStarted>15000){manualScan=false;notify("{\"type\":\"nfc_timeout\"}");}}enforceSchedule();delay(80);}
