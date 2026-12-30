#include "../tfx1/config.h"
#include "../tfx1/ota_transfer.h"
#include "../tfx1/ota_receipt.h"
#include "../tfx1/sync_policy.h"
#include <fstream>
#include <iostream>
#include <string>

#define CHECK(x) do { if(!(x)) { std::cerr<<"failed "<<#x<<" line "<<__LINE__<<"\n";return 1; } } while(0)
int main(int argc,char** argv) {
  CHECK(argc==2);
  std::string path=argv[1];
  std::ifstream input(path+"/manifest.json",std::ios::binary);
  StaticJsonDocument<1024> doc;
  CHECK(!deserializeJson(doc,input));
  const std::string digest=doc["sha256"].as<const char*>();
  const std::string route="/firmware/"+digest+".bin";
  const std::string url=std::string(OTA_ORIGIN)+route;
  std::ifstream bin(path+"/"+digest+".bin",std::ios::binary);
  const std::string image{std::istreambuf_iterator<char>{bin},std::istreambuf_iterator<char>{}};
  CHECK(image.size()>0 && image.size()<=0x330000);
  CHECK(device_policy::releaseTarget(OTA_ORIGIN,url.c_str(),digest.c_str(),FW_VERSION,"tfx1-0.4.19"));
  CHECK(device_policy::releaseManifest(doc.as<JsonObjectConst>(),FW_VERSION,image.size(),digest.c_str(),route.c_str()));
  uint32_t now=UINT32_MAX-1000;
  device_ota::TransferWindow transfer(now);
  std::string received;
  int attempt=0;
  while(transfer.offset<image.size()) {
    CHECK(!transfer.expired(now));
    const size_t requested=transfer.end(image.size())-transfer.offset+1;
    CHECK(requested && requested<=65536);
    const size_t n=attempt%13==0 ? 0 : attempt%7==0 ? std::min<size_t>(2309,requested) : requested;
    if(n) {
      received.append(image,transfer.offset,n);
      transfer.wrote(n,now);
    }
    transfer.complete(n==requested,n>0);
    now+=125+transfer.backoff();
    ++attempt;
  }
  CHECK(received==image);
  const std::string record=std::string(FW_VERSION)+"#11111111-2222-4eee-8abc-1234567890ab";
  device_ota::Receipt result{};
  CHECK(device_ota::read(record.c_str(),FW_VERSION,result) && result.code==device_ota::Ok);
  CHECK(device_ota::read(record.c_str(),"tfx1-0.4.19",result) && result.code==device_ota::Interrupted);
  std::cout<<"PASS 0.4.19 -> "<<FW_VERSION<<" manifest, "<<attempt<<" partial windows, "<<image.size()<<" bytes, boot receipt and rollback.\n";
}
