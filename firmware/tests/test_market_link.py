"""Host test of production sync + market transport, without a network or MCU.

Run with CXX=zig (or g++, clang++, c++) and optional TFX1_SRC pointing at tfx1/.
"""
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

TESTS = Path(__file__).resolve().parent
FW = Path(os.environ.get("TFX1_SRC", TESTS.parent / "tfx1")).resolve()
if "TFX1_SRC" not in os.environ and not (FW / "net.h").read_text(encoding="utf8").count("readMarketOnWarmLink"):
    FW = TESTS.parents[2] / "firmware-0419" / "tfx1"


class MarketLink(unittest.TestCase):
    def test_reuse_and_recovery(self):
        compiler = os.getenv("CXX", "c++")
        args = [compiler]
        if Path(compiler).stem.lower() == "zig":
            args.append("c++")
        net = (FW / "net.h").read_text(encoding="utf8")
        with tempfile.TemporaryDirectory(dir=TESTS) as tmp:
            root = Path(tmp)
            code = (
                net[net.index("struct SyncResult {"):net.index("static const char *otaDecision")]
                + net[net.index("struct KaClient {"):net.index("inline String syncUrl(")]
            )
            (root / "client.inc").write_text(code, encoding="utf8")
            exe = root / ("link.exe" if os.name == "nt" else "link")
            subprocess.run([*args, "-std=c++17", "-I", tmp, "-I", FW,
                            TESTS / "market_link_fixture.cpp", "-o", exe], check=True)
            subprocess.run([exe], check=True, timeout=10)


if __name__ == "__main__":
    unittest.main()
