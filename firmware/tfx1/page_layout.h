#pragma once
#include <ArduinoJson.h>
#include <stdint.h>
#include <string.h>

namespace page_layout {
// IDs are stored as indices in NVS; preserve the order of this table.
constexpr uint8_t pageCount=7;
constexpr uint8_t maxMarkets=5;
static const char *const names[pageCount]={"agent","clock","calendar","weather","market","todo","timer"};

inline int id(const char *name) {
  if(name) for(int i=0;i<pageCount;++i) if(!strcmp(name,names[i])) return i;
  return -1;
}
struct Order {
  uint8_t version=1, count=0, pages[pageCount]{};
  bool valid() const {
    if(version!=1 || !count || count>pageCount) return false;
    unsigned mask=0;
    for(int i=0;i<count;++i) {
      if(pages[i]>=pageCount || (mask&(1u<<pages[i]))) return false;
      mask|=1u<<pages[i];
    }
    return true;
  }
  int position(int page) const {
    for(int i=0;i<count;++i) if(pages[i]==page) return i;
    return -1;
  }
};

struct Navigation {
  Order order{};
  bool configured=false, dirty=false;
  uint8_t current=0;
  uint8_t marketIndex=0;
  int lastRemote=-1;
  bool baseline=false;

  Navigation() {
    order.count=pageCount;
    for(int i=0;i<pageCount;++i) order.pages[i]=i;
  }
  const char *name() const {return names[current];}
  // A market is one saved item. Only the live carousel expands to N symbols.
  // Keeping Order unchanged makes existing NVS layouts forward compatible.
  static int slots(int n) {return n > 0 && n <= maxMarkets ? n : 1;}
  int marketPosition() const {return order.position(id("market"));}
  int visibleCount(int n) const {
    return order.count+(marketPosition()<0 ? 0 : slots(n)-1);
  }
  int marketPositionInGroup(int n) const {
    return marketIndex<slots(n) ? marketIndex : slots(n)-1;
  }
  int visiblePosition(int n) const {
    int pos=order.position(current), group=marketPosition();
    if(group<0 || pos<group) return pos;
    return pos+(pos==group ? marketPositionInGroup(n) : slots(n)-1);
  }
  void marketUpdated(int n) {marketIndex=marketPositionInGroup(n);}
  bool select(const char *requested) {
    uint8_t index=0;
    if(requested && !strncmp(requested,"market:",7)) {
      if(requested[7]<'0' || requested[7]>='0'+maxMarkets || requested[8]) return false;
      index=requested[7]-'0';
      requested="market";
    }
    int target=id(requested);
    if(order.position(target)<0) return false;
    current=target;
    marketIndex=index;
    return true;
  }
  bool advance(int marketSlots=1) {
    if(current==id("market") && slots(marketSlots)>1) {
      if(marketIndex+1<slots(marketSlots)) { ++marketIndex; return true; }
      if(order.count==1) { marketIndex=0; return true; }
    }
    if(order.count==1) return false;
    int i=order.position(current);
    current=order.pages[(i+1)%order.count];
    marketIndex=0;
    return true;
  }
  void restore(const Order &record) {
    if(!record.valid()) return;
    order=record;
    current=order.pages[0];
    marketIndex=0;
    configured=true;
    baseline=false;
    dirty=false;
  }
  void snapshot(JsonObjectConst pages) {
    if(pages.isNull()) return;
    int previous=current;
    Order proposed{};
    JsonArrayConst values=pages["display_order"];
    if(values.size() && values.size()<=pageCount) {
      for(JsonVariantConst entry:values) {
        int target=id(entry.as<const char *>());
        if(target<0) break;
        proposed.pages[proposed.count++]=target;
      }
    }
    bool valid=proposed.count==values.size() && proposed.valid();
    bool first=valid && !configured;
    if(valid && (first || memcmp(&proposed,&order,sizeof order))) {
      order=proposed;
      configured=true;
      dirty=true;
    }
    int remote=id(pages["current"] | "");
    bool removed=order.position(current)<0;
    // The first snapshot after a reboot acknowledges the server's last viewed
    // page without replacing the home screen. An explicit PAGE command wins.
    if(first || !configured || (!removed && baseline && remote!=lastRemote)) {
      if(order.position(remote)>=0) current=remote;
      else if(first || removed) current=order.pages[0];
    } else if(removed) current=order.pages[0];
    if(previous!=current) marketIndex=0;
    lastRemote=remote;
    baseline=true;
  }
};
} // namespace page_layout
