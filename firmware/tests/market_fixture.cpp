#include <cassert>
#undef assert
#define assert(expr) do {if(!(expr)){std::fprintf(stderr,"Assertion failed %s at %d\n",#expr,__LINE__);std::exit(2);}} while(0)
struct Stream {
  virtual int available()=0;
  virtual int read()=0;
  virtual int peek()=0;
  virtual void flush()=0;
  virtual size_t write(uint8_t)=0;
  virtual size_t write(const uint8_t*,size_t)=0;
};
#include "device_market.h"
void parse(const char* file) {
  std::ifstream input(file,std::ios::binary);
  std::string payload{std::istreambuf_iterator<char>{input},std::istreambuf_iterator<char>{}};
  assert(!payload.empty());
  char data[MarketBody::limit];
  MarketBody body(data);
  auto bytes=reinterpret_cast<const uint8_t*>(payload.c_str());
  size_t n=payload.size()/2;
  assert(body.write(bytes,n)==n);
  assert(body.write(bytes+n,payload.size()-n)==payload.size()-n);
  assert(body.write(bytes,sizeof data)==0);
  assert(applyMarketBody(data,body.used));
}
void snap(const std::string &name) {
  render(false);
  writeFrame(name+".ppm",spr);
}
int main() {
  tft.setColorDepth(16);
  assert(tft.createSprite(240,240));
  app.online=true;
  app.localeEn=true;
  app.tzOffset=8*3600;
  app.page="market";
  assert(navigation.select("market"));
  uiBegin();
  parse("legacy.json");
  assert(app.marketCount==3 && app.carouselSlots()==1);
  snap("three");
  parse("line.json");
  assert(app.marketCount==5 && app.carouselSlots()==1);
  for(int i=0;i<5;++i) assert(app.market[i].n==60);
  snap("five");
  parse("area.json");
  app.marketCount=4;
  snap("four");
  assert(navigation.select("market:4"));
  parse("full.json");
  assert(app.marketCount==5 && app.carouselSlots()==5 && navigation.marketIndex==4);
  for(int i=0;i<5;++i) {
    assert(app.market[i].candleCount==30);
    assert(navigation.select(("market:"+std::to_string(i)).c_str()));
    snap("detail"+std::to_string(i));
  }
  assert(desktop_pages::marketStatusText(app.market[1],true)=="Closed");
  assert(desktop_pages::marketStatusText(app.market[2],true)=="Delayed Pre");
  assert(desktop_pages::marketStatusText(app.market[3],true)=="Cached");
  assert(desktop_pages::marketStatusText(app.market[4],true)=="Live 24H");
  auto unchanged=[](const char *active) {
    char json[128];
    size_t n=std::snprintf(json,sizeof json,"{\"changed\":false,\"rev\":%d,\"clock_active\":%s}",app.marketRev,active);
    return applyMarketBody(json,n);
  };
  assert(unchanged("true") && app.carouselSlots()==1 && app.showMarketClock());
  assert(unchanged("false") && app.carouselSlots()==5 && !app.showMarketClock());
  char invalid[]="{\"rev\":7,\"changed\":true}";
  assert(applyMarketBody(invalid,sizeof(invalid)-1));
  assert(app.marketFetchFailed && app.marketCount==5);
  assert(unchanged("false") && !app.marketFetchFailed);
  parse("line.json");
  assert(navigation.marketIndex==0 && app.carouselSlots()==1);
  app.localeEn=false;
  snap("chinese");
  app.marketFetchFailed=true;
  app.localeEn=true;
  assert(desktop_pages::marketStatusText(app.market[0],true)=="Offline");
  snap("offline");
  puts("Native 240x240 UI, v2 legacy, five rows, line/area/OHLC, 32 KiB exact and overflow passed.");
}
