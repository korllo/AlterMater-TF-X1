// c++ -std=c++11 -Itools/arduino-user/libraries/ArduinoJson/src firmware/tests/page_layout_test.cpp
#include "../tfx1/page_layout.h"
#include <assert.h>
#include <stdio.h>
#include <stdlib.h>
#undef assert
#define assert(expr) do {if(!(expr)){fprintf(stderr,"Assertion failed %s at %d\n",#expr,__LINE__);exit(2);}} while(0)

using page_layout::Navigation;
using page_layout::Order;
static void update(Navigation &nav,const char *json) {
  StaticJsonDocument<1024> doc;
  assert(!deserializeJson(doc,json));
  nav.snapshot(doc.as<JsonObjectConst>());
}
static void page(const Navigation &nav,const char *expected) {
  assert(!strcmp(nav.name(),expected));
  assert(nav.order.position(nav.current)>=0);
}
static void firstBootAndLegacy() {
  Navigation nav;
  page(nav,"agent");assert(nav.order.count==7 && !nav.configured && !nav.dirty);
  update(nav,R"({"current":"calendar"})");page(nav,"calendar");
  assert(nav.advance());page(nav,"weather");
  update(nav,R"({"current":"market"})");page(nav,"market");
  update(nav,R"({"current":"invalid","display_order":["clock","invalid"]})");
  assert(nav.order.count==7 && !nav.configured && !nav.dirty);
  update(nav,R"({"current":"clock","display_order":["timer","clock","weather"]})");
  page(nav,"clock"); assert(nav.configured && nav.dirty);
  nav.dirty=false;assert(nav.advance());page(nav,"weather");
  assert(nav.advance());page(nav,"timer");
  update(nav,R"({"current":"clock","display_order":["timer","clock","weather"]})");
  page(nav,"timer");assert(!nav.dirty);
  update(nav,R"({"current":"weather","display_order":["timer","clock","weather"]})");
  page(nav,"weather");
  assert(!nav.select("agent"));page(nav,"weather");
  // Removing the visible page restores home even if the last server page differs.
  update(nav,R"({"current":"clock","display_order":["timer","clock"]})");
  page(nav,"timer");assert(nav.dirty);
  assert(nav.select("clock"));page(nav,"clock");  // Explicit command wins.
}
static void restoreAndReconfigure() {
  Navigation nav;
  update(nav,R"({"display_order":["todo","calendar","clock"],"current":"weather"})");
  page(nav,"todo");
  assert(nav.select("clock"));
  // Simulate a power cycle: restore only the stored order, never the old page.
  Order saved;memcpy(&saved,&nav.order,sizeof saved);
  Navigation cold;cold.restore(saved);
  assert(cold.configured && !cold.dirty);page(cold,"todo");
  update(cold,R"({"display_order":["todo","calendar","clock"],"current":"clock"})");
  page(cold,"todo");assert(!cold.dirty);
  update(cold,R"({"current":"clock"})");page(cold,"todo");
  update(cold,R"({"current":"calendar"})");page(cold,"calendar");
  update(cold,R"({"current":"agent"})");page(cold,"calendar");
  for(const char *bad:{"null","[]","[0]","[\"todo\",\"todo\"]","[\"clock\",\"agent\",null]",
                        "[\"agent\",\"calendar\",\"todo\",\"weather\",\"clock\",\"timer\",\"market\",\"market\"]"}) {
    char doc[192];snprintf(doc,sizeof doc,"{\"display_order\":%s}",bad);
    update(cold,doc);
    assert(cold.order.count==3 && cold.order.pages[0]==page_layout::id("todo") && !cold.dirty);
    page(cold,"calendar");
  }
  update(cold,R"({"display_order":["weather"],"current":"calendar"})");page(cold,"weather");
  assert(cold.dirty && cold.order.count==1 && !cold.advance());
  cold.dirty=false;
  update(cold,R"({"display_order":["weather"],"current":"weather"})");
  assert(!cold.dirty && !cold.advance());page(cold,"weather");
  assert(!cold.select("clock"));assert(!cold.select("agent"));assert(!cold.select("unknown"));
  page(cold,"weather");
  // Invalid records never override the original seven-page layout at boot.
  for(int bad=0;bad<4;++bad) {
    Order corrupt=saved;
    switch(bad) {
      case 0:corrupt.version=0;break;case 1:corrupt.count=8;break;
      case 2:corrupt.pages[0]=9;break;case 3:corrupt.pages[0]=corrupt.pages[1];break;
    }
    Navigation fallback;fallback.restore(corrupt);
    assert(!fallback.configured && fallback.order.count==7);page(fallback,"agent");
  }
}
static void marketSlots() {
  Navigation nav;
  update(nav,R"({"display_order":["clock","market","weather"],"current":"clock"})");
  assert(nav.visibleCount(5)==7 && nav.visiblePosition(5)==0);
  for(int i=0;i<5;++i) {
    assert(nav.advance(5));page(nav,"market");
    assert(nav.marketIndex==i && nav.visiblePosition(5)==i+1);
  }
  assert(nav.advance(5));page(nav,"weather"); assert(nav.visiblePosition(5)==6);
  assert(nav.advance(5));page(nav,"clock");
  assert(nav.select("market:3"));page(nav,"market");
  update(nav,R"({"display_order":["clock","market","weather"],"current":"market"})");
  assert(nav.marketIndex==3 && nav.visiblePosition(5)==4);
  for(const char *bad:{"market:","market:-1","market:05","market:5","market:X","market:10","clock:0"})
    assert(!nav.select(bad) && nav.marketIndex==3);
  nav.marketUpdated(2);
  assert(nav.marketIndex==1 && nav.visibleCount(2)==4);
  assert(nav.select("market") && nav.marketIndex==0);
  assert(nav.advance(1));page(nav,"weather");
  assert(nav.visibleCount(1)==3 && nav.visiblePosition(1)==2);
  update(nav,R"({"display_order":["market"],"current":"market"})");
  assert(nav.visibleCount(5)==5 && nav.visiblePosition(5)==0);
  for(int i=1;i<=5;++i) assert(nav.advance(5) && nav.marketIndex==i%5);
  assert(!nav.advance(1));
  assert(nav.select("market:4")); nav.marketUpdated(0);
  assert(nav.marketIndex==0 && nav.visibleCount(0)==1 && nav.visiblePosition(0)==0);
  update(nav,R"({"display_order":["weather","clock"],"current":"clock"})");
  assert(!nav.select("market:0"));assert(nav.visibleCount(5)==2 && nav.visiblePosition(5)==0);
  update(nav,R"({"display_order":["weather","agent","clock","market","calendar","todo","timer"],"current":"clock"})");
  assert(nav.visibleCount(5)==11 && nav.visiblePosition(5)==0);
  assert(nav.select("timer") && nav.visiblePosition(5)==10);
}
int main() {
  firstBootAndLegacy();restoreAndReconfigure();marketSlots();
  puts("Page order, homepage, remote selection, hidden pages, single-page mode and cold restore passed.");
}
