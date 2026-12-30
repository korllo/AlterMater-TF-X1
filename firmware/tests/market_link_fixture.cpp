// test_market_link.py inserts the actual firmware GET and connection management.
#include "sync_http.h"
#include <algorithm>
#include <atomic>
#include <cstdio>
#include <cstdlib>
#include <string>
#define CHECK(expr) do { if(!(expr)){fprintf(stderr,"line %d: %s\n",__LINE__,#expr);exit(1);} } while(0)
#define FW_VERSION "mock"
using std::min;
struct String:std::string {
  using std::string::string;
  String(const std::string &s):std::string(s){}
  explicit String(int n):std::string(std::to_string(n)){}
  bool startsWith(const char *s) const {return find(s)==0;}
  int indexOf(char c,size_t i=0)const {return int(find(c,i));}
  int indexOf(const char *s)const {return int(find(s));}
  String substring(int i)const {return substr(i);}
  String substring(int i,int end)const {return substr(i,end-i);}
  int toInt() const {return atoi(c_str());}
};
struct MarketBody {static constexpr size_t limit=32768;};
static String trustedDeviceKey(const String &){return "";}
static uint32_t nowMs=0;
static uint32_t millis(){return nowMs;}
static void delay(uint32_t ms){nowMs+=ms;}
static bool certificateTime(){return true;}
struct WiFiClient {
  int connects=0,writes=0,step=0;
  size_t pos=0,fragment=513;
  bool up=false,drop=false,writeFail=false,readFail=false;
  String wire,request;
  void setTimeout(int){}
  bool connected()const {return up && (!drop || pos<wire.size());}
  bool connect(const char *host,uint16_t port){
    CHECK(!strcmp(host,"example.invalid") && port==443);
    ++connects;up=true;return true;
  }
  void stop(){up=false;}
  size_t print(const String &s){++writes;request=s;return writeFail ? 0 : s.size();}
  int available(){return int(min(fragment,wire.size()-pos));}
  int read(uint8_t *dest,size_t n){
    if(readFail)return -1;
    CHECK(pos+n<=wire.size());memcpy(dest,wire.data()+pos,n);pos+=n;nowMs+=step;return int(n);
  }
  void prepare(const String &response){
    wire=response;pos=0;drop=writeFail=readFail=false;step=0;fragment=513;
  }
};
static WiFiClient link;
static WiFiClient &tlsClientLong(){return link;}
#include "client.inc"

static constexpr const char *syncUrl="https://example.invalid/api/v1/device/sync";
static constexpr const char *marketUrl="https://example.invalid/api/v1/device/market?v=2&slots=5";
static char body[32770];
static String fixed(const String &s){
  return "HTTP/1.1 200 OK\r\nContent-Length: "+String(int(s.size()))+"\r\n\r\n"+s;
}
static void sync(){
  link.prepare(fixed("sync"));
  SyncResult result;
  CHECK(kaGet(syncUrl,body,result,12000));
  CHECK(result.status==200 && result.bytes==4 && !memcmp(body,"sync",4));
  CHECK(link.request.startsWith("GET /api/v1/device/sync HTTP/1.1\r\n"));
}
static void market(const String &expected){
  size_t n=99;int writes=link.writes;
  body[32768]='!';
  CHECK(readMarketOnWarmLink(marketUrl,body,n));
  CHECK(n==expected.size() && !memcmp(body,expected.data(),n) && body[32768]=='!');
  CHECK(link.writes==writes+1 && link.request.startsWith("GET /api/v1/device/market?v=2&slots=5 HTTP/1.1\r\n"));
  CHECK(!strcmp(syncPhase.load(),"idle"));
}
static void recover(){
  int count=link.connects;
  market("");CHECK(!ka.c && !ka.uses && !link.up);
  sync();CHECK(link.connects==count+1);
}
int main(){
  size_t n=0;
  CHECK(!readMarketOnWarmLink(marketUrl,body,n));
  sync();
  CHECK(!readMarketOnWarmLink("http://example.invalid/device/market",body,n));
  CHECK(!readMarketOnWarmLink("https://example.invalid:444/device/market",body,n));
  CHECK(!readMarketOnWarmLink("https://elsewhere.invalid/device/market",body,n));
  CHECK(link.writes==1 && link.connects==1);
  for(int i=0;i<25;++i){
    link.prepare("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n3\r\nsto\r\n3\r\ncks\r\n0\r\n\r\n");
    link.fragment=1;market("stocks");sync();
    String large(32768,'s');link.prepare(fixed(large));market(large);sync();
  }
  CHECK(link.connects==1 && ka.uses==101);
  link.prepare("HTTP/1.1 503 Unavailable\r\nContent-Length: 0\r\n\r\n");recover();
  link.prepare(fixed("write"));link.writeFail=true;recover();
  link.prepare(fixed("read"));link.readFail=true;recover();
  link.prepare(fixed(String(32769,'z')));recover();
  link.prepare("HTTP/1.1 200 OK\r\nContent-Length: 6\r\n\r\nbad");link.drop=true;recover();
  nowMs=UINT32_MAX-100;
  link.prepare("");uint32_t start=nowMs;recover();CHECK(nowMs-start==3000);
  link.prepare(fixed("slow"));link.fragment=1;link.step=2000;start=nowMs;recover();CHECK(nowMs-start==6000);
  link.prepare("HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: 2\r\n\r\nok");
  market("ok");CHECK(!ka.c);sync();
  ka.uses=199;link.prepare(fixed("ok"));market("ok");CHECK(ka.uses==200);
  CHECK(!readMarketOnWarmLink(marketUrl,body,n));
  sync();CHECK(ka.uses==1);
  CHECK(sync_http::nextDelay(0,true,false)==400 && sync_http::nextDelay(500,true,false)==200);
  CHECK(sync_http::nextDelay(10,true,true)==100 && sync_http::nextDelay(3000,false,false)==400);
  puts("PASS: 101 alternating GETs, one connection, boundary, rollover, timeouts, close, error reconnects");
}
