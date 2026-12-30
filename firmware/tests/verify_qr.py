"""Run after tools/screen_preview/export.py --out checks/screens."""
from pathlib import Path
import sys
from PIL import Image
import zxingcpp

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / "tools"))
from portal_qr import LOGIN

for scene in ["joined"] + [name + "-" + lang for name in ("pair","transfer","paired") for lang in ("en","zh")]:
    expected = LOGIN if scene.startswith("paired-") else LOGIN + "#pair"
    frame = Image.open(root / "checks/screens" / (scene + ".png"))
    assert frame.size == (240,240)
    for size in (240,180,120):
        decoded = zxingcpp.read_barcode(frame.resize((size,size)))
        assert decoded and decoded.text == expected, (scene,size)
    print(scene, "240/180/120", expected)
