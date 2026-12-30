// Built by test_touch_events.py, which supplies the production code excerpts.
#include "../tfx1/page_layout.h"
#include "../tfx1/connection_feedback.h"
static bool g_needRender=false;
#include "../tfx1/touch_events.h"
#include "../tfx1/sync_policy.h"
#include <atomic>
#include <stdio.h>
#include <stdlib.h>
#include <string>
#include <vector>
#define CHECK(expr) do { if(!(expr)){fprintf(stderr,"line %d: %s\n",__LINE__,#expr);exit(1);} } while(0)
using String=std::string;
#define startsWith(s) compare(0,strlen(s),s)==0
static page_layout::Navigation navigation;
static touch_events::Outbox touchOutbox;
static std::atomic<uint32_t> stationNetworkGeneration{9};
static int depth=0, renders=0, signals=0, touchWorker=1;
static bool trial=false, g_portalActive=false, g_updating=false, g_reboot=false;
static String g_otaSpec, g_bootUpgrade;
static uint32_t nowMs=100;
static uint32_t millis(){return nowMs;}
struct AppGuard { AppGuard(){++depth;} ~AppGuard(){--depth;} };
struct {
  bool online=true, marketRefresh=false, alarmActive=false;
  feedback::Confirmation confirmation;
  String pairingCode, page="agent", renderPage, face="flip", timeFormat;
  int rev=17;
  int carouselSlots() const {return 5;}
} app;
struct { String backend="https://example.invalid"; } cfg;
static void render(){CHECK(depth==1);++renders;app.renderPage=app.page;}
struct {void printf(const char *,const char *){} void println(const char *){}} Serial;
namespace ota_health {bool pending(){return trial;} bool validated(){return !trial;}}
static int esp_reset_reason(){return 0;}
struct esp_partition_t { const char *label; };
static const esp_partition_t *esp_ota_get_running_partition(){return nullptr;}
enum {WL_CONNECTED=1,pdTRUE=1,portMAX_DELAY=100,PIN_TOUCH=0,TOUCH_LONG_MS=3000};
static const char *FW_VERSION="mock";
struct {int status(){return WL_CONNECTED;} String macAddress(){return "mock";}} WiFi;
struct WiFiClient {};
struct WiFiClientSecure:WiFiClient {void stop(){CHECK(!depth);}};
static WiFiClientSecure longChannel, eventChannel;
static WiFiClientSecure &tlsClientLong(){return longChannel;}
static WiFiClientSecure &tlsClientEvent(){return eventChannel;}
static void (*duringPost)()=nullptr, (*duringBegin)()=nullptr;
static std::vector<String> sent;
struct HTTPClient {
  void setConnectTimeout(int){} void setTimeout(int){}
  bool begin(WiFiClient &client,const String &url){
    CHECK(!depth && &client==&eventChannel && url==cfg.backend+"/device/event");
    if(duringBegin) {auto callback=duringBegin;duringBegin=nullptr;callback();}
    return true;
  }
  void addHeader(const char *, const char *){}
  int POST(const String &body){
    CHECK(!depth);
    sent.push_back(body);
    if(duringPost){auto callback=duringPost;duringPost=nullptr;callback();}
    return 200;
  }
  void end(){CHECK(!depth);}
};
static void deviceHttpHeaders(HTTPClient &,const String &){}
struct Idle{};
static void xTaskNotifyGive(int worker){CHECK(worker==1 && depth==1);++signals;}
static void ulTaskNotifyTake(int,int){CHECK(!depth);if(!signals)throw Idle{};signals=0;}
#include "touch.inc"

static bool down=false, awaitingSecond=false, touchDown=false;
static unsigned long lastTapAt=0,downAt=0,lastTouchSample=0,selfTestAt=0;
static long touchBase=0;
static long touchThreshold(){return 50;}
static long touchRead(int){return down ? 100 : 0;}
static void startPortal(){g_portalActive=true;touchOutbox.cancel();}
namespace reminders {enum class Kind{None,Alarm};}
namespace local_reminders {
  reminders::Kind noticeKind=reminders::Kind::None;
  int focus=0;
  void dismiss(){noticeKind=reminders::Kind::None;}
  void touchFocus(){++focus;}
}
static void sample(bool pressed,int elapsed){
  AppGuard lk;
  nowMs+=elapsed;down=pressed;
  #include "gesture.inc"
}
static void tap(){sample(true,25);sample(false,55);}
static void pump(){try{touchEventTask(nullptr);}catch(Idle &){}CHECK(!depth);}
static void update(const char *value) {
  AppGuard lk;
  StaticJsonDocument<1024> doc;
  CHECK(!deserializeJson(doc,value));
  #include "clock.inc"
  #include "pages.inc"
}
static void reset(){
  navigation={};touchOutbox={};app={};signals=renders=0;sent.clear();
  trial=g_portalActive=g_updating=g_reboot=awaitingSecond=touchDown=false;
  touchWorker=1;g_bootUpgrade.clear();g_otaSpec.clear();
  update(R"({"face":"flip","pages":{"current":"agent","display_order":["agent","clock","calendar","weather","market","todo","timer"]}})");
}
static void gestures(){
  reset(); app.confirmation.show(nowMs); app.renderPage="paired"; tap(); sample(false,421);
  CHECK(g_needRender && !app.confirmation.visible && app.page=="agent" && renders==0);
  reset();tap();sample(false,421);
  CHECK(renders==1 && app.page=="clock" && sent.empty());
  tap();tap();CHECK(renders==2 && app.face=="analog");
  pump();CHECK(sent.size()==1 && sent[0].find("\"face\":\"analog\"")!=String::npos);
  tap();CHECK(selectPage("market:3"));sample(false,430);
  CHECK(app.page=="market" && navigation.marketIndex==3);
  tap();sample(false,430);pump();
  CHECK(navigation.marketIndex==4 && sent.size()==1);
  app.pairingCode="ABCD";app.renderPage="pairing";tap();tap();sample(false,430);
  CHECK(renders==3 && !signals);
  sample(true,20);app.pairingCode.clear();app.renderPage="market";sample(false,60);sample(false,430);
  CHECK(renders==3 && !signals);
  CHECK(selectPage("timer"));sample(true,20);sample(false,650);CHECK(local_reminders::focus==1);
  app.pairingCode="ABCD";sample(true,20);sample(false,650);CHECK(local_reminders::focus==1);
  local_reminders::noticeKind=reminders::Kind::Alarm;tap();
  CHECK(local_reminders::noticeKind==reminders::Kind::None);
  sample(true,20);sample(true,3050);CHECK(g_portalActive);
}
static void blockedNetwork(){
  reset();{AppGuard lk;nextFace();}
  duringPost=[](){
    // TLS is still outstanding. The UI and cloud sync can both proceed.
    {AppGuard lk;app.rev=23;nextFace();nextPage();}
    update(R"({"face":"analog","pages":{"current":"clock"}})");
    CHECK(app.face=="rings" && app.page=="calendar" && renders==3);
    {AppGuard lk;app.rev=24;nextPage();nextPage();nextPage();}
    CHECK(app.page=="market" && navigation.marketIndex==1);
    app.rev=30;
  };
  pump();
  CHECK(sent.size()==3 && renders==6);
  CHECK(sent[0].find("\"rev\":17")!=String::npos && sent[0].find("analog")!=String::npos);
  CHECK(sent[1].find("\"rev\":23")!=String::npos && sent[1].find("rings")!=String::npos);
  CHECK(sent[2].find("\"rev\":24")!=String::npos && sent[2].find("\"market_index\":0")!=String::npos);
  update(R"({"face":"rings","pages":{"current":"market"}})");
  CHECK(app.page=="market" && navigation.marketIndex==1 && app.face=="rings");
  update(R"({"face":"analog","pages":{"current":"market"}})");
  CHECK(app.face=="analog");
  {AppGuard lk;for(int i=0;i<1000;++i)nextPage();}
  CHECK(renders==1006);pump();CHECK(sent.size()==4);
}
static void staleOrUnavailable(){
  reset();
  trial=true;{AppGuard lk;nextPage();}trial=false;
  app.online=false;{AppGuard lk;nextPage();}app.online=true;
  g_bootUpgrade="pending";{AppGuard lk;nextPage();}g_bootUpgrade.clear();
  touchWorker=0;{AppGuard lk;nextPage();}touchWorker=1;
  CHECK(!signals && renders==4);
  {AppGuard lk;nextFace();}++stationNetworkGeneration;pump();
  {AppGuard lk;nextFace();}nowMs+=3100;pump();
  {AppGuard lk;nextFace();}app.pairingCode="ABCD";pump();app.pairingCode.clear();
  {AppGuard lk;nextFace();}g_updating=true;pump();g_updating=false;
  {AppGuard lk;nextFace();}g_portalActive=true;pump();g_portalActive=false;
  {AppGuard lk;nextFace();}CHECK(selectPage("market:4"));pump();
  {AppGuard lk;nextFace();}duringBegin=[](){CHECK(selectPage("timer"));};pump();
  CHECK(sent.empty() && app.page=="timer");
  {AppGuard lk;nextPage();}update(R"({"pages":{"display_order":["market","todo"],"current":"market"}})");
  pump();CHECK(sent.empty() && app.page=="market");
  reset();nowMs=UINT32_MAX-25;{AppGuard lk;nextFace();}nowMs+=50;pump();
  CHECK(sent.size()==1);
}
int main(){
  gestures();blockedNetwork();staleOrUnavailable();
  puts("PASS: gestures, pairing, serial/remote supersession, blocked POST, coalescing, stale and trial guards");
}
