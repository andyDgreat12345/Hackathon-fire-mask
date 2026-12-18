#include <Arduino.h>
#include <ArduinoJson.h>
#include <Wire.h>
#include <WiFi.h>
#include <NetworkClientSecure.h>
#include <HTTPClient.h>
#include <Preferences.h>
#include <LittleFS.h>
#include <mbedtls/md.h>
#include <sys/time.h>
#include <esp_system.h>
#include <esp32-hal-rmt.h>
#include "trust_roots.h"
#include "backend_config.h"
#include "cloud_client.h"
#include "sensor_recovery.h"

static const char* VERSION="firemask-wifi-0.1.0";
static const char* BUILD="ens160-recovery-dns-20261016";
static const char* DEVICE="DEV-3DP-01";
static const char* ENDPOINT=FIREMASK_CLOUD_ENDPOINT;
static constexpr uint8_t SENSOR=0x53, SDA_PIN=21, SCL_PIN=22, LED_PIN=26, BUZZER_PIN=14;
static constexpr uint32_t SAMPLE_MS=FIREMASK_SAMPLE_INTERVAL_MS, REPORT_MS=FIREMASK_REPORT_INTERVAL_MS, QUEUE_LIMIT=128;
static constexpr uint64_t MAX_SEQ=9007199254740991ULL;
struct Sample {bool hasRaw=false,hasStatus=false,hasPart=false,hasMode=false;uint16_t value=0,part=0,eco2=0;uint8_t status=0,mode=0,aqi=0;uint64_t at=0;uint32_t sampledMs=0;const char* state="not_found";};
struct Health {const char* phase="starting";int http=0,dnsResult=0,tlsError=0;bool dnsValid=false;uint32_t dnsMs=0,uploadMs=0,attempts=0,pending=0,dropped=0,sent=0;uint64_t lastSeq=0,lastQueuedSeq=0;};
static FiremaskSensorRecovery sensorRecovery;
static uint32_t sensorInitCount=0,sensorIoFailures=0,sensorInactiveSince=0;
static bool sensorInactive=false;
static uint8_t sensorLastRegister=0;
static int sensorLastIoResult=0;
static const char* sensorInitStage="starting";
static Sample latest;
static Health health;
static portMUX_TYPE stateMux=portMUX_INITIALIZER_UNLOCKED;
static String ssid,password,deviceKey,streamId;
#if FIREMASK_BACKEND == FIREMASK_BACKEND_SITES
static String siteToken;
#endif
static bool configured=false,filesystemReady=false,sequenceReady=false,pixelsReady=false,toneReady=false;
static uint64_t seqNext=1,seqEnd=1;
static uint32_t dropped=0;
static rmt_data_t pixelBits[240];

static void phase(const char* p){portENTER_CRITICAL(&stateMux);health.phase=p;portEXIT_CRITICAL(&stateMux);}
static uint64_t epochMs(){struct timeval tv;gettimeofday(&tv,nullptr);return uint64_t(tv.tv_sec)*1000+tv.tv_usec/1000;}
static bool clockReady(){return epochMs()>1700000000000ULL&&epochMs()<4102444800000ULL;}
static String isoTime(uint64_t ms){time_t secs=ms/1000;struct tm tm;gmtime_r(&secs,&tm);char b[32],date[24];strftime(date,sizeof(date),"%Y-%m-%dT%H:%M:%S",&tm);snprintf(b,sizeof(b),"%s.%03uZ",date,unsigned(ms%1000));return String(b);}
static bool readRegister(uint8_t reg,uint8_t* bytes,size_t count){
 sensorLastRegister=reg;Wire.beginTransmission(SENSOR);Wire.write(reg);sensorLastIoResult=Wire.endTransmission(false);
 if(sensorLastIoResult!=0){sensorIoFailures++;return false;}
 size_t received=Wire.requestFrom(SENSOR,count,true);
 if(received!=count){sensorLastIoResult=-int(count-received);sensorIoFailures++;while(Wire.available())Wire.read();return false;}
 for(size_t i=0;i<count;i++){if(!Wire.available()){sensorLastIoResult=-100;sensorIoFailures++;return false;}bytes[i]=Wire.read();}return true;
}
static bool writeRegister(uint8_t reg,const uint8_t* bytes,size_t count){
 sensorLastRegister=reg;Wire.beginTransmission(SENSOR);Wire.write(reg);
 if(Wire.write(bytes,count)!=count){sensorLastIoResult=-101;sensorIoFailures++;return false;}
 sensorLastIoResult=Wire.endTransmission();if(sensorLastIoResult!=0){sensorIoFailures++;return false;}return true;
}
static bool initializeSensor(){
 sensorInitCount++;sensorInitStage="part_id";
 uint8_t id[2];if(!readRegister(0,id,2)||uint16_t(id[0]|(id[1]<<8))!=0x0160)return false;
 // The manufacturer's drivers settle after mode transitions. An I2C ACK alone
 // does not prove the gas-sensing mode started.
 sensorInitStage="reset";uint8_t mode=0xf0;if(!writeRegister(0x10,&mode,1))return false;delay(20);
 sensorInitStage="idle";
 mode=1;if(!writeRegister(0x10,&mode,1))return false;delay(20);
 uint8_t actual;if(!readRegister(0x10,&actual,1)||actual!=1)return false;
 // No firmware-version command is needed to collect measurements.
 // Preserve the factory's FIXED compensation inputs; these are not measured.
 uint16_t temp=uint16_t((25.0+273.15)*64),rh=50*512;
 uint8_t compensation[]={uint8_t(temp),uint8_t(temp>>8),uint8_t(rh),uint8_t(rh>>8)};
 sensorInitStage="compensation";if(!writeRegister(0x13,compensation,4))return false;
 sensorInitStage="standard";
 mode=2;if(!writeRegister(0x10,&mode,1))return false;delay(20);
 if(!readRegister(0x10,&actual,1)||actual!=2)return false;
 // A successful STANDARD readback configures the sensor. Data readiness is
 // observed later, without repeatedly resetting its warm-up/startup period.
 // ScioSense reference: ens16x-arduino, Ens16x_StartStandardMeasure / Update.
 sensorInitStage="configured";return true;
}
static void pixels(uint8_t red,uint8_t green,uint8_t blue){
 if(!pixelsReady)return;
 const uint8_t grb[]={green,red,blue};size_t index=0;
 for(int p=0;p<10;p++)for(uint8_t value:grb)for(int bit=7;bit>=0;bit--){bool one=value&(1<<bit);pixelBits[index].level0=1;pixelBits[index].duration0=one?8:4;pixelBits[index].level1=0;pixelBits[index].duration1=one?4:8;index++;}
 rmtWrite(LED_PIN,pixelBits,index,50);delayMicroseconds(300);
}
static void sensorTick(){
 Sample s;s.sampledMs=millis();s.at=clockReady()?epochMs():0;
 if(sensorRecovery.shouldInitialize(millis())){bool ok=initializeSensor();sensorRecovery.afterInitialize(millis(),ok);}
 bool hardwareFault=false;
 uint8_t id[2];if(readRegister(0,id,2)){s.hasPart=true;s.part=id[0]|(id[1]<<8);}
 uint8_t mode;if(readRegister(0x10,&mode,1)){s.hasMode=true;s.mode=mode;}
 if(!s.hasPart||s.part!=0x0160){s.state="not_found";hardwareFault=true;}
 else{
  uint8_t status;
  if(!readRegister(0x20,&status,1)){s.state="read_error";hardwareFault=true;}
  else{
   s.hasStatus=true;s.status=status;uint8_t validity=(s.status>>2)&3;
   hardwareFault=(s.status&0x40)||!s.hasMode||s.mode!=2;
   if(hardwareFault||!(s.status&0x80)){s.state="read_error";}
   else{
    // A later healthy status can confirm setup after a transient readback
    // failure, without resetting a sensor that is already warming up.
    if(!sensorRecovery.configured){sensorRecovery.confirmConfigured();sensorInitStage="configured_from_status";}
    if(validity==3)s.state="invalid_output";
    else if(validity==1)s.state="warming_up";
    else if(validity==2)s.state="initial_startup";
    else if(!(s.status&2))s.state="no_new_data";
    else{
     // Read the complete AQI/TVOC/eCO2 block only when NEWDAT is set.
     // eCO2 is a VOC-derived estimate, not a direct CO2 measurement.
     uint8_t data[5];
     if(!readRegister(0x21,data,sizeof(data))){s.state="read_error";hardwareFault=true;}
     else if(data[0]<1||data[0]>5){s.state="read_error";hardwareFault=true;}
     else{s.state="normal";s.hasRaw=true;s.aqi=data[0];s.value=data[1]|(data[2]<<8);s.eco2=data[3]|(data[4]<<8);}
    }
   }
  }
 }
 sensorRecovery.observeFault(millis(),hardwareFault);
 if(s.hasStatus&&!(s.status&0x80)){if(!sensorInactive){sensorInactive=true;sensorInactiveSince=millis();}}
 else sensorInactive=false;
 // Prototype thresholds reconstructed from installed code, not validated fire limits.
 if(s.hasRaw&&s.value>10000){pixels(255,0,0);if(toneReady)ledcWriteTone(BUZZER_PIN,587);}
 else if(s.hasRaw&&s.value>7000){pixels(255,255,0);if(toneReady)ledcWriteTone(BUZZER_PIN,0);}
 else if(s.hasRaw){pixels(0,0,0);if(toneReady)ledcWriteTone(BUZZER_PIN,0);}
 else{pixels((millis()/1000)%2?24:0,(millis()/1000)%2?12:0,0);if(toneReady)ledcWriteTone(BUZZER_PIN,0);}
 portENTER_CRITICAL(&stateMux);latest=s;portEXIT_CRITICAL(&stateMux);
}
static String u64(uint64_t value){char b[24];snprintf(b,sizeof(b),"%llu",(unsigned long long)value);return String(b);}
static uint64_t allocateSequence(){
 if(seqNext>=MAX_SEQ-256){phase("sequence_exhausted");return 0;}
 if(seqNext>=seqEnd){Preferences p;if(!p.begin("fmseq",false)){phase("storage_error");return 0;}uint64_t high=seqNext+256;size_t wrote=p.putULong64("high",high);p.end();if(wrote!=8){phase("storage_error");return 0;}seqEnd=high;}
 return seqNext++;
}
static String normalizedName(File& file){String name=file.name();if(!name.startsWith("/"))name="/"+name;return name;}
static String oldestQueued(uint32_t* count=nullptr){
 uint32_t n=0;String oldest;File root=LittleFS.open("/");File file=root.openNextFile();
 while(file){String name=normalizedName(file);if(name.startsWith("/q")&&name.endsWith(".json")&&name.length()==23){n++;if(oldest.isEmpty()||name<oldest)oldest=name;}file.close();file=root.openNextFile();}root.close();if(count)*count=n;return oldest;
}
static void recordDrop(){if(dropped<UINT32_MAX)dropped++;Preferences p;if(p.begin("fmseq",false)){p.putUInt("dropped",dropped);p.end();}portENTER_CRITICAL(&stateMux);health.dropped=dropped;portEXIT_CRITICAL(&stateMux);}
static bool persistReport(){
 uint32_t count;oldestQueued(&count);portENTER_CRITICAL(&stateMux);health.pending=count;portEXIT_CRITICAL(&stateMux);if(count>=QUEUE_LIMIT){recordDrop();return false;}
 Sample s;portENTER_CRITICAL(&stateMux);s=latest;portEXIT_CRITICAL(&stateMux);
 if(s.hasRaw&&(!s.at||uint32_t(millis()-s.sampledMs)>2500)){s.hasRaw=false;s.state="read_error";}
 const uint64_t seq=allocateSequence();if(!seq)return false;
 JsonDocument d;d["device_id"]=DEVICE;d["stream_id"]=streamId;d["seq"]=seq;d["source_mode"]="live_esp32";
 if(s.hasRaw)d["raw_sample"]=String(s.value);else d["raw_sample"]=nullptr;
 d["host_received_at"]=isoTime(s.hasRaw?s.at:epochMs());d["sensor_state"]=s.state;
 if(s.hasStatus)d["sensor_status"]=s.status;else d["sensor_status"]=nullptr;
 if(s.hasPart)d["sensor_part_id"]=s.part;else d["sensor_part_id"]=nullptr;
 d["firmware_version"]=VERSION;d["uptime_ms"]=millis();d["dropped_reports"]=dropped;
 char name[32];snprintf(name,sizeof(name),"/q%016llx.json",(unsigned long long)seq);
 File file=LittleFS.open("/pending.tmp","w");if(!file){recordDrop();phase("storage_error");return false;}
 const size_t expected=measureJson(d),written=serializeJson(d,file);file.flush();file.close();
 if(written!=expected||!LittleFS.rename("/pending.tmp",name)){recordDrop();phase("storage_error");return false;}
 portENTER_CRITICAL(&stateMux);health.pending=count+1;health.lastQueuedSeq=seq;portEXIT_CRITICAL(&stateMux);
 return true;
}
static String field(JsonVariantConst v){if(v.isNull())return "null";if(v.is<const char*>())return String(v.as<const char*>());return u64(v.as<uint64_t>());}
static String canonical(JsonDocument& d){
 const char* keys[]={"device_id","stream_id","seq","source_mode","raw_sample","host_received_at","sensor_state","sensor_status","sensor_part_id","firmware_version","uptime_ms","dropped_reports"};
 String value="firemask-device-report-v1";value.reserve(420);for(const char* key:keys){value+='\n';value+=field(d[key]);}return value;
}
static String sign(const String& value){
 unsigned char out[32];const mbedtls_md_info_t* md=mbedtls_md_info_from_type(MBEDTLS_MD_SHA256);
 if(!md||mbedtls_md_hmac(md,(const unsigned char*)deviceKey.c_str(),deviceKey.length(),(const unsigned char*)value.c_str(),value.length(),out)!=0)return "";
 char hex[65];for(int i=0;i<32;i++)snprintf(hex+i*2,3,"%02x",out[i]);return String(hex);
}
class BoundedBody:public Stream{
 public:String text;size_t write(uint8_t b)override{if(text.length()>=2048)return 0;text+=char(b);return 1;}
 size_t write(const uint8_t* b,size_t n)override{if(text.length()+n>2048)return 0;text.concat((const char*)b,n);return n;}
 int available()override{return 0;}int read()override{return -1;}int peek()override{return -1;}void flush()override{}
};
static bool uploadOldest(){
 if(!firemaskCloudTargetAllowed()){phase("invalid_cloud_target");return false;}
 uint32_t count;String name=oldestQueued(&count);portENTER_CRITICAL(&stateMux);health.pending=count;portEXIT_CRITICAL(&stateMux);if(name.isEmpty())return true;
 File file=LittleFS.open(name,"r");if(!file||file.size()>2048){file.close();phase("queue_corrupt");return false;}
 String body=file.readString();file.close();JsonDocument report;
 if(deserializeJson(report,body)){phase("queue_corrupt");return false;}
 String signature=sign(canonical(report));if(signature.length()!=64){phase("signing_error");return false;}
 FiremaskCloudClient tls;tls.setCACert(FIREMASK_ROOTS);tls.setHandshakeTimeout(8);
 HTTPClient http;http.setConnectTimeout(6000);http.setTimeout(6000);http.setFollowRedirects(HTTPC_DISABLE_FOLLOW_REDIRECTS);
 if(!http.begin(tls,ENDPOINT)){phase("https_setup_error");return false;}
 http.addHeader("Content-Type","application/json");http.addHeader("x-firemask-signature",signature);
#if FIREMASK_BACKEND == FIREMASK_BACKEND_SITES
 http.addHeader("OAI-Sites-Authorization","Bearer "+siteToken);
#endif
 uint32_t started=millis();int code=http.POST(body);char tlsText[96]={};int rawTlsError=tls.lastError(tlsText,sizeof(tlsText));int tlsError=rawTlsError<0?rawTlsError:0;
 portENTER_CRITICAL(&stateMux);health.http=code;health.dnsResult=tls.dnsResult;health.dnsValid=tls.resolvedAddressValid;health.dnsMs=tls.dnsMs;health.tlsError=tlsError;health.uploadMs=millis()-started;health.attempts++;portEXIT_CRITICAL(&stateMux);
 bool accepted=false;
 if(code==202||code==409){
  BoundedBody sink;int read=http.writeToStream(&sink);JsonDocument ack;
  if(read>=0&&!deserializeJson(ack,sink.text)){
   accepted=String(ack["status"]|"")==(code==202?"accepted":"duplicate")&&String(ack["device_id"]|"")==DEVICE&&String(ack["stream_id"]|"")==String(report["stream_id"]|"")&&ack["seq"].is<uint64_t>()&&ack["seq"].as<uint64_t>()==report["seq"].as<uint64_t>();
  }
 }
 http.end();tls.stop();
 if(accepted&&LittleFS.remove(name)){
  portENTER_CRITICAL(&stateMux);health.sent++;health.pending=count?count-1:0;health.lastSeq=report["seq"].as<uint64_t>();portEXIT_CRITICAL(&stateMux);phase("cloud_connected");return true;
 }
 if(code==400||code==413||code==422){
  // Keep at most 16 rejected packets for inspection, with a durable drop count.
  File root=LittleFS.open("/");File item=root.openNextFile();String oldestBad;uint32_t badCount=0;
  while(item){String path=normalizedName(item);if(path.startsWith("/bad")&&path.endsWith(".json")){badCount++;if(oldestBad.isEmpty()||path<oldestBad)oldestBad=path;}item.close();item=root.openNextFile();}root.close();
  if(badCount>=16&&!oldestBad.isEmpty())LittleFS.remove(oldestBad);
  String bad=name;bad.replace("/q","/bad");if(LittleFS.rename(name,bad))recordDrop();phase("report_rejected");return false;
 }
 phase(code==401?"cloud_auth_failed":code==403?"cloud_access_blocked":code<0&&!tls.resolvedAddressValid?"dns_failed":code<0&&tlsError<0?"secure_connection_failed":"cloud_retry");return false;
}
static void networkTask(void*){
 if(!firemaskCloudTargetAllowed()){phase("invalid_cloud_target");vTaskDelete(nullptr);return;}
 if(!filesystemReady||!sequenceReady){phase("storage_error");vTaskDelete(nullptr);return;}
 if(!configured){phase("needs_provisioning");vTaskDelete(nullptr);return;}
 WiFi.persistent(false);WiFi.mode(WIFI_STA);WiFi.setAutoReconnect(true);WiFi.begin(ssid.c_str(),password.c_str());
 uint32_t lastJoin=millis(),lastReport=millis()-REPORT_MS,nextAttempt=0,backoff=1000;bool ntpStarted=false;
 for(;;){
  if(clockReady()&&uint32_t(millis()-lastReport)>=REPORT_MS){persistReport();lastReport=millis();}
  if(WiFi.status()!=WL_CONNECTED){phase("wifi_connecting");if(uint32_t(millis()-lastJoin)>=20000){WiFi.disconnect(false,false);WiFi.begin(ssid.c_str(),password.c_str());lastJoin=millis();}vTaskDelay(pdMS_TO_TICKS(250));continue;}
  if(!ntpStarted){configTime(0,0,"time.cloudflare.com","pool.ntp.org","time.nist.gov");ntpStarted=true;}
  if(!clockReady()){phase("waiting_for_time");vTaskDelay(pdMS_TO_TICKS(250));continue;}
  if(int32_t(millis()-nextAttempt)>=0){bool ok=uploadOldest();if(ok){backoff=1000;nextAttempt=millis()+200;}else{nextAttempt=millis()+backoff;backoff=min(backoff*2,60000UL);}}
  vTaskDelay(pdMS_TO_TICKS(50));
 }
}
static void serialStatus(){
 Sample sample;Health state;portENTER_CRITICAL(&stateMux);sample=latest;state=health;portEXIT_CRITICAL(&stateMux);
 JsonDocument d;d["type"]="firemask_status";d["firmware_version"]=VERSION;d["device_id"]=DEVICE;d["configured"]=configured;d["wifi_connected"]=WiFi.status()==WL_CONNECTED;d["clock_ready"]=clockReady();d["phase"]=state.phase;d["last_http_status"]=state.http;d["reports_acked_this_boot"]=state.sent;d["pending"]=state.pending;d["dropped_reports"]=state.dropped;d["last_acked_seq"]=state.lastSeq;d["sensor_state"]=sample.state;
 if(sample.hasStatus)d["sensor_status"]=sample.status;else d["sensor_status"]=nullptr;if(sample.hasPart)d["sensor_part_id"]=sample.part;else d["sensor_part_id"]=nullptr;if(sample.hasRaw)d["raw_sample"]=String(sample.value);else d["raw_sample"]=nullptr;
 if(sample.hasMode)d["sensor_opmode"]=sample.mode;else d["sensor_opmode"]=nullptr;
 d["uptime_ms"]=millis();d["wifi_status_code"]=int(WiFi.status());d["persistent_stream_id"]=streamId;d["last_queued_seq_this_boot"]=state.lastQueuedSeq;d["filesystem_ready"]=filesystemReady;d["sequence_ready"]=sequenceReady;
 d["cloud_backend"]=FIREMASK_CLOUD_BACKEND;d["cloud_endpoint"]=FIREMASK_CLOUD_ENDPOINT;
 d["firmware_build"]=BUILD;d["sensor_configured"]=sensorRecovery.configured;d["sensor_init_stage"]=sensorInitStage;d["sensor_init_count"]=sensorInitCount;d["sensor_i2c_failures"]=sensorIoFailures;d["sensor_last_register"]=sensorLastRegister;d["sensor_last_io_result"]=sensorLastIoResult;d["sensor_inactive_ms"]=sensorInactive?uint32_t(millis()-sensorInactiveSince):0;
 if(sample.hasRaw){d["sensor_aqi"]=sample.aqi;d["sensor_eco2_estimate_ppm"]=sample.eco2;}else{d["sensor_aqi"]=nullptr;d["sensor_eco2_estimate_ppm"]=nullptr;}
 d["dns_result"]=state.dnsResult;d["dns_address_valid"]=state.dnsValid;d["dns_duration_ms"]=state.dnsMs;d["tls_error"]=state.tlsError;d["upload_duration_ms"]=state.uploadMs;d["upload_attempts"]=state.attempts;d["wifi_rssi_dbm"]=WiFi.status()==WL_CONNECTED?WiFi.RSSI():0;d["free_heap_bytes"]=ESP.getFreeHeap();d["min_free_heap_bytes"]=ESP.getMinFreeHeap();
 serializeJson(d,Serial);Serial.println();
}
static bool validString(JsonVariantConst v,size_t low,size_t high){if(!v.is<const char*>())return false;JsonString s=v.as<JsonString>();return s.size()>=low&&s.size()<=high&&strlen(s.c_str())==s.size();}
static void handleCommand(const String& line){
 JsonDocument d;if(deserializeJson(d,line)){Serial.println("{\"error\":\"invalid_command\"}");return;}
 String command=d["command"]|"";if(command=="status"){serialStatus();return;}
 if(command=="scan_wifi"){
  // Scan only before provisioning, so an active connection is not disturbed.
  if(configured){Serial.println("{\"error\":\"already_configured\"}");return;}
  WiFi.mode(WIFI_STA);int n=WiFi.scanNetworks(false,false,false,300);JsonDocument scan;scan["type"]="wifi_scan";JsonArray networks=scan["networks"].to<JsonArray>();
  for(int i=0;i<n&&i<30;i++){JsonObject network=networks.add<JsonObject>();network["ssid"]=WiFi.SSID(i);network["channel"]=WiFi.channel(i);network["rssi"]=WiFi.RSSI(i);}
  WiFi.scanDelete();serializeJson(scan,Serial);Serial.println();return;
 }
 if(command!="provision"||!firemaskCloudTargetAllowed()||String(d["cloud_backend"]|"")!=FIREMASK_CLOUD_BACKEND||String(d["cloud_endpoint"]|"")!=FIREMASK_CLOUD_ENDPOINT||!validString(d["ssid"],1,32)||!validString(d["password"],8,63)||!validString(d["device_key"],64,64)){Serial.println("{\"error\":\"invalid_provisioning\"}");return;}
#if FIREMASK_BACKEND == FIREMASK_BACKEND_SITES
 if(!validString(d["site_token"],16,256)){Serial.println("{\"error\":\"invalid_provisioning\"}");return;}
#else
 if(!d["site_token"].isUnbound()){Serial.println("{\"error\":\"unexpected_sites_credential\"}");return;}
#endif
 String key=d["device_key"].as<String>();for(char c:key)if(!isxdigit((unsigned char)c)){Serial.println("{\"error\":\"invalid_device_key\"}");return;}
 Preferences p;bool ok=p.begin("fmwifi",false);
 if(ok){
  ok=p.putBool("ready",false)==1;
  ok=(p.putString("ssid",d["ssid"].as<String>())==d["ssid"].as<String>().length())&&ok;
  ok=(p.putString("password",d["password"].as<String>())==d["password"].as<String>().length())&&ok;
#if FIREMASK_BACKEND == FIREMASK_BACKEND_SITES
  ok=(p.putString("token",d["site_token"].as<String>())==d["site_token"].as<String>().length())&&ok;
#endif
  ok=(p.putString("key",key)==key.length())&&ok;if(ok)ok=p.putBool("ready",true)==1;p.end();
 }
 if(!ok){Serial.println("{\"error\":\"configuration_storage_failed\"}");return;}
 if(d["epoch_ms"].is<uint64_t>()){uint64_t ms=d["epoch_ms"];if(ms>1700000000000ULL&&ms<4102444800000ULL){struct timeval tv={(time_t)(ms/1000),(suseconds_t)((ms%1000)*1000)};settimeofday(&tv,nullptr);}}
 Serial.println("{\"provisioned\":true,\"rebooting\":true}");Serial.flush();delay(100);ESP.restart();
}
void setup(){
 Serial.begin(115200);delay(100);Wire.begin(SDA_PIN,SCL_PIN,100000);Wire.setTimeOut(50);
 pinMode(BUZZER_PIN,OUTPUT);digitalWrite(BUZZER_PIN,LOW);toneReady=ledcAttachChannel(BUZZER_PIN,587,8,0);
 pixelsReady=rmtInit(LED_PIN,RMT_TX_MODE,RMT_MEM_NUM_BLOCKS_1,10000000);if(pixelsReady)rmtSetEOT(LED_PIN,0);pixels(0,0,0);
 Preferences cfg;if(cfg.begin("fmwifi",true)){
  configured=cfg.getBool("ready",false);
  if(configured){
   ssid=cfg.getString("ssid");password=cfg.getString("password");deviceKey=cfg.getString("key");
   configured=ssid.length()&&password.length()>=8&&deviceKey.length()==64;
#if FIREMASK_BACKEND == FIREMASK_BACKEND_SITES
   siteToken=cfg.getString("token");configured=configured&&siteToken.length()>=16;
#endif
  }
  cfg.end();
 }
 Preferences seq;if(seq.begin("fmseq",false)){
  streamId=seq.getString("stream","");bool streamPersisted=!streamId.isEmpty();
  if(streamId.isEmpty()){char id[40];snprintf(id,sizeof(id),"esp32-%08lx%08lx%08lx%08lx",(unsigned long)esp_random(),(unsigned long)esp_random(),(unsigned long)esp_random(),(unsigned long)esp_random());streamId=id;streamPersisted=seq.putString("stream",streamId)==streamId.length();}
  seqNext=seq.getULong64("high",1);seqEnd=seqNext;dropped=seq.getUInt("dropped",0);seq.end();
  sequenceReady=streamPersisted&&streamId.length()<=80&&seqNext>=1&&seqNext<MAX_SEQ-256;
 }
 // Format only on the first installation of this filesystem layout. A later
 // mount failure must preserve queued reports instead of silently erasing them.
 Preferences fsConfig;bool previouslyInitialized=false;
 if(fsConfig.begin("fmfs",false)){
  previouslyInitialized=fsConfig.getBool("noota_v1",false);
  filesystemReady=LittleFS.begin(false);
  if(!filesystemReady&&!previouslyInitialized&&LittleFS.format())filesystemReady=LittleFS.begin(false);
  if(filesystemReady&&!previouslyInitialized&&fsConfig.putBool("noota_v1",true)!=1)filesystemReady=false;
  fsConfig.end();
 }
 if(filesystemReady&&LittleFS.exists("/pending.tmp"))LittleFS.remove("/pending.tmp");
 if(filesystemReady)oldestQueued(&health.pending);
 health.dropped=dropped;sensorTick();
 if(xTaskCreatePinnedToCore(networkTask,"firemask-network",16384,nullptr,1,nullptr,0)!=pdPASS)phase("network_task_failed");
 serialStatus();
}
void loop(){
 static uint32_t sampled=millis(),printed=millis();static String line;
 while(Serial.available()){char c=Serial.read();if(c=='\n'){handleCommand(line);line="";}else if(c!='\r'){if(line.length()<2048)line+=c;else{line="";Serial.println("{\"error\":\"command_too_long\"}");}}}
 if(uint32_t(millis()-sampled)>=SAMPLE_MS){sensorTick();sampled=millis();}
 // Nonblocking 200ms prototype chirp per second. Factory enum4 timing unknown.
 if(toneReady&&uint32_t(millis()-sampled)>=200)ledcWriteTone(BUZZER_PIN,0);
 if(uint32_t(millis()-printed)>=15000){serialStatus();printed=millis();}
 delay(5);
}
