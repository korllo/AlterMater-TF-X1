#pragma once
#include <stdint.h>

// Only confirmed snapshots can change binding state. A hidden code during a
// factory trial, a missing field or an expired transfer is not a new binding.
namespace feedback {
struct Events {
  bool sawUnbound = false;
  bool announced = false;
  uint32_t lastOnline = 0;
  int64_t transferUntil = 0;

  bool binding(bool bound, bool transferring, int64_t deadline, int64_t now) {
    const bool completed = bound && !transferring && (sawUnbound || transferUntil > now);
    sawUnbound = !bound;
    transferUntil = bound && transferring ? deadline : 0;
    return completed;
  }

  bool connected(bool wasOnline, uint32_t now) {
    if (wasOnline || (announced && uint32_t(now-lastOnline)<60000)) return false;
    lastOnline=now;
    announced=true;
    return true;
  }
};

struct Confirmation {
  bool visible=false;
  uint32_t since=0;
  void show(uint32_t now) { since=now; visible=true; }
  bool expire(uint32_t now) {
    if(!visible || uint32_t(now-since)<15000) return false;
    visible=false;
    return true;
  }
};
} // namespace feedback
