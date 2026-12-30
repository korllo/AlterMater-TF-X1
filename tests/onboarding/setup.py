"""Export phone pages using sendSetupPage() from the sketch with a fake WebServer."""

from pathlib import Path
import subprocess, os, sys, tempfile

fw = Path(__file__).resolve().parents[2] / "firmware"
src = (fw / "tfx1/net.h").read_text(encoding="utf8")
out = Path(sys.argv[1] if len(sys.argv) > 1 else "checks/wifi").resolve()
out.mkdir(exist_ok=True, parents=True)
stub = r"""
#include "Arduino.h"
#include "portal_qr.h"
#include <fstream>
#define FPSTR(x) x
enum class SetupPhase {Ready, Failed, Testing, Joined, Cancel};
SetupPhase setupPhase=SetupPhase::Ready;
String setupToken="sim",setupMessage="",setupSsid="";
bool moveAccount=false;
std::string html;
struct Portal { void send(int, const char*, const String& page){ html=page; } } portal;
"""
exercise = r"""
void save(const char* name) { sendSetupPage(); std::ofstream(name)<<html; }
int main(){
  save("ready.html");
  setupPhase=SetupPhase::Testing;
  setupMessage=CHECKING;
  save("checking.html");
  setupPhase=SetupPhase::Failed;
  setupSsid="Kitchen & \"Desk\"";
  setupMessage=WRONG;
  save("retry.html");
  setupPhase=SetupPhase::Joined;
  setupMessage=SUCCESS;
  save("joined.html");
  moveAccount=true;
  save("transfer.html");
}
"""
for key, prefix in [
    ("CHECKING", "Checking Wi-Fi and waiting"),
    ("WRONG", "Could not connect or obtain"),
    ("SUCCESS", "Connected. Wi-Fi settings saved"),
]:
    start = src.index('"' + prefix)
    exercise = exercise.replace(key, src[start : src.index('"', start + 1) + 1])
with tempfile.TemporaryDirectory() as td:
    cpp = Path(td) / "setup.cpp"
    cpp.write_text(
        stub
        + src[
            src.index("inline String htmlValue") : src.index("inline bool setupRequest")
        ]
        + exercise,
        encoding="utf8",
    )
    exe = cpp.with_suffix(".exe" if os.name == "nt" else "")
    compiler = os.environ.get("CXX", "c++")
    args = [compiler] + (["c++"] if Path(compiler).stem.lower() == "zig" else [])
    subprocess.run(
        [
            *args,
            "-std=c++17",
            "-I",
            fw / "tools/screen_preview/host",
            "-I",
            fw / "tfx1",
            cpp,
            "-o",
            exe,
        ],
        check=True,
    )
    subprocess.run([exe], cwd=out, check=True)
