#pragma once

#include <stdint.h>
#include <string.h>
#include <initializer_list>

// Access from the UI, sync and event tasks is serialized by AppGuard. No
// String, allocation, waiting or I/O on the producer path.
namespace touch_events {
static const char *const faces[]={"flip","analog","rings","minimal","modular","pixel"};
constexpr int faceCount=sizeof faces/sizeof faces[0];
inline int faceId(const char *value) {
  if(value) for(int i=0;i<faceCount;++i) if(!strcmp(faces[i],value)) return i;
  return -1;
}

struct Event {
  int rev=-1;
  uint32_t generation=0, epoch=0, created=0;
  uint8_t page=0, index=0;
  int face=-1;
};

struct Outbox {
  // One worker owns the transport. At most one more face and one final
  // page are waiting. A face change also selects clock on the server.
  Event face, page;
  uint32_t epoch=0;
  static constexpr uint32_t maxWaitMs=3000;
  static constexpr uint32_t echoMs=6000;
  uint32_t touchedAt=0, faceAt=0;
  uint8_t sentPages=0, sentFaces=0;
  bool localFace=false;
  int lastRemoteFace=-1;

  void cancel() {
    ++epoch;
    face=Event{};
    page=Event{};
    sentPages=sentFaces=0;
    localFace=false;
  }
  void expire(uint32_t now) {
    if(now-touchedAt>=echoMs) sentPages=0;
    if(now-faceAt>=echoMs) { localFace=false; sentFaces=0; }
  }
  void put(uint32_t now,uint32_t generation,int rev,uint8_t target,uint8_t index,int selected=-1) {
    expire(now);
    Event e;
    e.rev=rev; e.generation=generation; e.epoch=epoch; e.created=now;
    e.page=target; e.index=index; e.face=selected;
    touchedAt=now;
    if(selected>=0) {
      face=e;
      faceAt=now;
      localFace=true;
      page=Event{};
    } else page=e;
  }
  bool valid(const Event &e,uint32_t now,uint32_t generation) const {
    return e.rev>=0 && e.epoch==epoch && e.generation==generation && now-e.created<maxWaitMs;
  }
  bool take(Event &out,uint32_t now,uint32_t generation) {
    for(Event *pending : {&face,&page}) {
      out=*pending;
      *pending=Event{};
      if(!valid(out,now,generation)) continue;
      sentPages |= uint8_t(1u<<out.page);
      if(out.face>=0) sentFaces |= uint8_t(1u<<out.face);
      return true;
    }
    return false;
  }
  // A full sync can echo a previous local tap after a later tap was drawn.
  // Explicit commands and removal of the selected page always take priority.
  bool keepPage(uint32_t now,int incoming,bool stillVisible) {
    expire(now);
    if(stillVisible && incoming>=0 && incoming<8 && (sentPages & (1u<<incoming))) return true;
    cancel();
    return false;
  }
  bool keepFace(uint32_t now,int incoming,int shown) {
    expire(now);
    bool repeated=incoming==lastRemoteFace;
    lastRemoteFace=incoming;
    if(!localFace || incoming<0) return false;
    if(incoming==shown) {
      // Confirmation of the last dispatched selection ends echo protection.
      // A subsequent web selection may deliberately return to an older face.
      if(face.rev<0) {localFace=false;sentFaces=0;}
      return false;
    }
    if(repeated || (sentFaces & (1u<<incoming))) return true;
    cancel();
    return false;
  }
};
} // namespace touch_events
