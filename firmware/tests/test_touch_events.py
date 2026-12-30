"""Run production gestures, queue and event transport with a stalled fake HTTP server.

Set CXX to c++, clang++, g++ or zig and ARDUINOJSON to ArduinoJson/src.
"""
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

TESTS = Path(__file__).resolve().parent
FW = TESTS.parent / "tfx1"


def block(text, start, end):
    i = text.index(start)
    return text[i:text.index(end, i)]


class TouchEvents(unittest.TestCase):
    def test_touch(self):
        compiler = os.getenv("CXX", "c++")
        args = [compiler]
        if Path(compiler).stem.lower() == "zig":
            args.append("c++")
        sketch = (FW / "tfx1.ino").read_text(encoding="utf8")
        net = (FW / "net.h").read_text(encoding="utf8")
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            # Extract the exact sketch and transport code to avoid duplicating
            # their logic in a host simulation of the Arduino framework.
            for name, source in {
                "touch.inc": (
                    block(net, "inline bool selectPage(", "inline void savePageLayout(")
                    + block(net, "inline bool canSendTouch()", "inline bool serviceUpgrade()")
                    + block(net, "inline void queueTouchEvent(", "inline void finishUpgradeReport()")
                    + block(sketch, "void nextPage()", "void handleSerial(")
                ),
                "gesture.inc": block(sketch, "if (millis() - lastTouchSample > 12)", "\n  }\n  if (ota_health::pending()"),
                "pages.inc": block(net, 'JsonObject p = doc["pages"];', "savePageLayout(true);"),
                "clock.inc": block(net, "const int shownFace=", "JsonObject i18n"),
            }.items():
                (root / name).write_text(source, encoding="utf8")
            exe = root / ("touch.exe" if os.name == "nt" else "touch")
            subprocess.run([*args, "-std=c++17", "-I", tmp, "-I", os.environ["ARDUINOJSON"],
                            TESTS / "touch_events_fixture.cpp", "-o", exe], check=True)
            subprocess.run([exe], check=True, timeout=10)


if __name__ == "__main__":
    unittest.main()
