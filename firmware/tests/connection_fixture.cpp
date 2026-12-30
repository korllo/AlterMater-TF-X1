#include <cassert>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <deque>
#include <string>
#include <vector>
#include <algorithm>
#include "connection_feedback.h"
#include "audio/audio_config.h"
#include "audio/speech_assets.h"
using std::min;
struct String : std::string {
  using std::string::string;
  void toCharArray(char *out,size_t n) const {snprintf(out,n,"%s",c_str());}
};
constexpr float PI=3.14159265f;
constexpr int HIGH=1, LOW=0, pdTRUE=1, portMAX_DELAY=100;
using QueueHandle_t=void*;
using SemaphoreHandle_t=void*;
bool amp=false,locked=false,g_updating=false, audioReady=true;
const char *audioError="";
static bool audioBegin(){return true;}
struct AppGuard {};
struct { bool online=true,pairingBound=true; int volume=51; } app;
static std::vector<std::vector<int16_t>> buffers;
static std::vector<int> levels;
static void delay(int){}
static void digitalWrite(int pin,int high){
  assert(pin==PIN_PA_EN && locked && amp!=bool(high));
  amp=high;
  if(amp) buffers.emplace_back();
}
namespace weather_playback {
  struct Card {char event[32],severity[32];bool preview;};
  void firstOutput(const Card*){}
  void finished(){}
}
namespace local_reminders {
  bool quiet=false;
  bool allowed(bool=false,bool=false){return !quiet;}
}
namespace aud {bool g_holdActive=false;}
namespace es8311 {
  bool volume(int v){levels.push_back(v);return true;}
  bool mute(bool muted){assert(!muted);return true;}
}
namespace i2s_bus {
  bool g_ready=true;
  void stop(){}
  bool writeMono(const int16_t *p,int n){
    assert(amp && locked);
    buffers.back().insert(buffers.back().end(),p,p+n);
    return true;
  }
}
#include "chime.inc"
#include "request.inc"
static std::deque<AudioRequest> pending;
struct Idle {};
int xQueueSend(void*,AudioRequest *j,int) {pending.push_back(*j);return pdTRUE;}
int xQueueReceive(void*,AudioRequest *j,int){
  if(pending.empty())throw Idle{};
  *j=pending.front();pending.pop_front();return pdTRUE;
}
void xSemaphoreTake(void*,int){assert(!locked);locked=true;}
void xSemaphoreGive(void*){assert(locked && !amp);locked=false;}
bool fetchSpeechClip(const char*,speech::Format,uint8_t*&,size_t&){return false;}
bool chimePlayPreset(int hour,const String &name,int volume,const weather_playback::Card *alert){
  return chime::play(hour,name,volume,alert);
}
void finishAudioRequest(const AudioRequest&,const char*,bool ok){assert(ok);}
#include "worker.inc"
#include "feedback.inc"
void drain(){try{audioTask(nullptr);}catch(Idle&){}assert(!locked && !amp);}
int main(){
  feedback::Events e;
  assert(!e.binding(true,false,0,1)); // Already paired on power-up
  assert(!e.binding(false,false,0,2));
  assert(!e.binding(false,false,0,3));
  assert(e.binding(true,false,0,4));
  assert(!e.binding(true,false,0,5));
  assert(!e.binding(true,true,100,6));
  assert(!e.binding(true,false,0,100)); // Timeout
  assert(!e.binding(true,true,200,110));
  assert(e.binding(true,false,0,150));
  assert(!e.binding(true,false,0,151));
  uint32_t start=UINT32_MAX-1000;
  assert(e.connected(false,start));
  assert(!e.connected(true,start+1));
  assert(!e.connected(false,start+59999));
  assert(e.connected(false,start+60000));
  feedback::Confirmation card;
  card.show(start); assert(!card.expire(start+14999) && card.visible);
  assert(card.expire(start+15000) && !card.visible);
  audioQueue=&pending;
  assert(queueAudio(AudioKind::Preview,0,60));
  for(auto id:{"wifi_saved","online","paired"}) connectionTone(id);
  app.volume=32; drain();
  assert(buffers.size()==4 && levels==std::vector<int>({60,32,32,32}));
  assert(buffers[0].size()==speech::embedded[speech::Preview].bytes);
  assert(buffers[1].size()==5360 && buffers[2].size()==5120 && buffers[3].size()==8320);
  for(auto &b:buffers) assert(*std::max_element(b.begin(),b.end())>1000);
  connectionTone("online"); app.volume=0; drain(); connectionTone("paired");
  assert(pending.empty()); app.volume=50;
  connectionTone("paired"); local_reminders::quiet=true; drain(); connectionTone("online");
  assert(pending.empty()); local_reminders::quiet=false;
  connectionTone("online"); app.online=false; drain();
  connectionTone("paired"); app.pairingBound=false; drain();
  assert(buffers.size()==4);
  puts("PASS: binding, transfer, cooldown, rollover, serialized voice + three PCM cues, volume, quiet, stale jobs");
}
