"""Offline TF-X1 market protocol tests with in-memory profiles and a loopback fixture."""
import copy
import json
from pathlib import Path
import subprocess
import sys
import time
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
from core import store


SYMBOLS = ("MSFT", "AAPL", "NVDA", "BTC-USD", "EURUSD=X")


def seed(profile, now):
    profile["device"].update(fw="tfx1-0.4.18", page_layout=True, ack_commands=True)
    profile["pages"]["display_order"] = ["clock", "market", "calendar"]
    profile["market_symbols"] = [{"id": symbol} for symbol in SYMBOLS]
    profile["market_settings"].update(layout="detail", chart="candles")
    profile["market_rev"] = 75
    quotes = []
    for i, symbol in enumerate(SYMBOLS):
        candles = [[now-(90-j)*60, 182.12345678910234+i, 198.43561234567892+i,
                    166.46512789012345+i, 184.04321235679901+i, 300] for j in range(90)]
        quotes.append({"id": symbol, "ticker": symbol, "price": candles[-1][4],
                       "name": "公" * 120, "quote_ts": now - 1, "updated": now,
                       "source": "fixture", "quality": "realtime", "state": "REGULAR",
                       "candles": candles, "series": [bar[4] for bar in candles]})
    profile["market"] = {"range": "1D", "symbols": quotes, "updated": now}


class MarketWire(unittest.TestCase):
    def setUp(self):
        self.now = int(time.time())
        self.state = copy.deepcopy(store.DEFAULT_STATE)
        seed(self.state, self.now)
        self.enterContext(store.temporary_profile(self.state))

    def test_detail_and_list_five_quotes_fit_buffer(self):
        for layout, pages in (("detail", 5), ("list", 1)):
            with self.subTest(layout=layout):
                self.state["market_settings"]["layout"] = layout
                sync = store.snapshot(acknowledged=True)
                self.assertEqual(sync["market_slots"], pages)
                payload = store.market_payload(v2=True, five=True)
                self.assertEqual(sync["market_rev"], payload["rev"])
                self.assertEqual([s["id"] for s in payload["symbols"]], list(SYMBOLS))
                self.assertEqual(payload["layout"], layout)
                self.assertTrue(all(len(s["candles"]) == 30 and not s["series"] for s in payload["symbols"]))
                self.assertLess(len(json.dumps(payload, allow_nan=False).encode()), 32768)
                self.assertFalse(store.market_payload(payload["rev"], v2=True, five=True)["changed"])
        self.state["market_settings"].update(chart="line", layout="detail")
        self.assertTrue(all(len(s["series"]) == 60 for s in store.market_payload(v2=True, five=True)["symbols"]))
        self.state["market_symbols"] = self.state["market_symbols"][:2]
        self.assertEqual(store.snapshot()["market_slots"], 2)
        self.state["market_symbols"].clear()
        self.assertEqual(store.snapshot()["market_slots"], 1)
        self.assertEqual(store.market_payload(v2=True, five=True)["symbols"], [])

    def test_old_client_keeps_original_revision_and_capacity(self):
        self.state["device"]["fw"] = "tfx1-0.4.17"
        sync = store.snapshot()
        self.assertNotIn("market_slots", sync)
        self.assertEqual(sync["market_rev"], self.state["market_rev"])
        self.assertEqual(len(store.market_payload(v2=True)["symbols"]), 1)
        self.state["market_settings"]["layout"] = "list"
        legacy = store.market_payload(v2=True)
        self.assertEqual(len(legacy["symbols"]), 3)
        self.assertNotIn("candles", legacy["symbols"][1])
        self.assertNotIn("clock_active", store.market_payload(five=True))

    def test_dynamic_revision_even_when_provider_stops(self):
        self.state["market_settings"]["clock_on_close"] = True
        self.state["market"]["symbols"][0].update(state="CLOSED", state_verified=True)
        self.assertEqual(store.snapshot()["market_slots"], 1)
        first = store.market_payload(v2=True, five=True)
        self.assertTrue(first["clock_active"])
        with patch.object(time, "time", return_value=self.now + 91):
            later = store.market_payload(first["rev"], v2=True, five=True)
            self.assertTrue(later["changed"])
            self.assertFalse(later["clock_active"])
            self.assertEqual(store.snapshot()["market_slots"], 5)
            self.assertTrue(all(s["stale"] and s["freshness"] == "cached" for s in later["symbols"]))
            self.assertTrue(all(s["quality"] != "realtime" for s in later["symbols"]))
            self.assertFalse(store.market_payload(later["rev"], v2=True, five=True)["changed"])

    def test_indexed_command_ack_and_supersession(self):
        store.set_pages({"current": "market"}, market_index=2)
        first = store.snapshot(acknowledged=True)
        self.assertEqual(first["cmd"], ["PAGE:market:2"])
        self.assertEqual(store.snapshot(acknowledged=True)["cmd_id"], first["cmd_id"])
        self.assertEqual(store.snapshot(acknowledged=True, ack=first["cmd_id"])["cmd"], [])
        store.set_pages({"current": "market"}, market_index=4)
        store.set_pages({"current": "calendar"})
        self.assertEqual(store.snapshot()["cmd"], ["PAGE:calendar"])

    def test_queued_index_invalidated_by_watchlist_change(self):
        store.set_pages({"current": "market"}, market_index=4)
        self.state["market_symbols"].pop()
        self.assertNotIn("PAGE:market:4", store.snapshot()["cmd"])

    def test_loopback_customer_and_device(self):
        # test_factory owns a process-wide temporary DB. Isolate it from discovery.
        run = subprocess.run([sys.executable, "-B", str(Path(__file__).resolve()), "--loopback"],
                             cwd=ROOT, capture_output=True, text=True, timeout=30)
        self.assertEqual(run.returncode, 0, run.stderr[-1300:])


def check_loopback():
    import test_factory as lab
    lab.setUpModule()
    try:
        buyer, device = lab.Client(lab.USER), lab.Client()
        mac = lab.BUSY  # Disposable device already owned by this fixture's buyer.
        with store.LOCK:
            seed(store.for_device(mac), int(time.time()))
        def show(**body):
            return buyer.call("/api/v1/admin/page?mac="+mac, {"page": "market", **body})[0]
        def sync(version, extra=""):
            url = "/api/v1/device/sync?mac="+mac+"&fw=tfx1-"+version+"&cap=ack1&page_layout=1"+extra
            status, data = device.call(url, device=True)
            assert status == 200
            return data
        def quote_count(args):
            status, data = device.call("/api/v1/device/market?mac="+mac+"&v=2"+args,device=True)
            assert status == 200
            return len(data["symbols"])
        assert "market_slots" not in sync("0.4.17")
        assert show(market_index=2) == 400
        assert quote_count("") == 1
        assert sync("0.4.18")["market_slots"] == 5
        assert quote_count("&slots=5") == 5
        for invalid in (-1, 5, "2", True, None):
            assert show(market_index=invalid) == 400
        assert show(page="clock", market_index=2) == 400
        assert show(market_index=2) == 200
        frame = sync("0.4.18")
        assert frame["cmd"] == ["PAGE:market:2"]
        sync("0.4.18","&page=market&market_index=2&ack="+frame["cmd_id"])
        assert buyer.call("/api/v1/admin/state?mac="+mac)[1]["device"]["market_index"] == 2
        status, _ = buyer.call("/api/v1/admin/market/preferences?mac="+mac, {"settings":{"layout":"list"}})
        assert status == 200
        assert show(market_index=2) == 400
        assert show() == 200
        frame = sync("0.4.18")
        assert frame["market_slots"] == 1 and frame["cmd"] == ["PAGE:market"]
        assert quote_count("") == 3
        assert quote_count("&slots=5") == 5
    finally:
        lab.tearDownModule()


if __name__ == "__main__":
    if "--loopback" in sys.argv:
        check_loopback()
    else:
        unittest.main(verbosity=2)
