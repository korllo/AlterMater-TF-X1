"""Exercise the real audio worker with a buffered I2S sink and an in-process queue."""
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
FW = ROOT / "tfx1"


class Feedback(unittest.TestCase):
    def test_worker(self):
        audio = (FW/"audio.h").read_text(encoding="utf8")
        chime = (FW/"audio/chime.h").read_text(encoding="utf8")
        net = (FW/"net.h").read_text(encoding="utf8")
        with tempfile.TemporaryDirectory() as tmp:
            stage = Path(tmp)
            snippets = {
                "chime.inc": chime[chime.index("namespace chime {"):],
                "request.inc": audio[audio.index("enum class AudioKind"):audio.index("inline bool playSpeech")],
                "worker.inc": audio[audio.index("inline bool playSpeech"):audio.index("inline void startAudioWorker")]
                              + audio[audio.index("inline bool queueAudio"):],
                "feedback.inc": net[net.index("inline void connectionTone"):net.index("inline int currentTimer")],
            }
            for name, text in snippets.items():
                (stage/name).write_text(text, encoding="utf8")
            cxx = os.getenv("CXX", "c++")
            args = [cxx] + (["c++"] if Path(cxx).stem == "zig" else [])
            exe = stage / ("check.exe" if os.name=="nt" else "check")
            subprocess.run([*args, "-std=c++17", "-UNDEBUG", "-I", tmp, "-I", FW,
                            ROOT/"tests/connection_fixture.cpp", FW/"speech_assets.cpp", "-o", exe], check=True)
            subprocess.run([exe], check=True, timeout=15)


if __name__ == "__main__":
    unittest.main()
