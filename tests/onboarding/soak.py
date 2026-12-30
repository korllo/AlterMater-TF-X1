"""Loopback-only soak with a deliberate sync gap. Synthetic device and buyer."""

from pathlib import Path
from time import monotonic, sleep
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import test_factory as lab

lab.server._lan_ip = lambda: "127.0.0.1"
lab.setUpModule()
try:
    buyer = lab.Client(lab.USER)
    display = lab.Client()
    path = (
        "/api/v1/device/sync?mac="
        + lab.MAC
        + "&fw=tfx1-0.4.20&pairing=1&offline_pairing=2&cap=ack1&page_layout=1"
    )
    status, first = display.call(path, device=True)
    assert status == 200
    assert buyer.call("/api/v1/portal/bind", {"code": first["pairing_code"]})[0] == 200
    latencies, changes = [], []
    rev, page = -1, "clock"
    target = "calendar"
    start = monotonic()
    for tick in range(155):
        sleep(max(0, start + tick - monotonic()))
        if tick == 60:
            st, data = buyer.call("/api/v1/admin/page?mac=" + lab.MAC, {"page": target})
            assert st == 200
        if not 25 <= tick < 125:
            before = monotonic()
            status, data = display.call(path + f"&rev={rev}&page={page}", device=True)
            latencies.append((monotonic() - before) * 1000)
            assert status == 200 and data["pairing_bound"]
            page = data.get("pages", {}).get("current", page)
            rev = data["rev"]
            if tick >= 125:
                assert page == target
        status, state = buyer.call("/api/v1/admin/state?mac=" + lab.MAC)
        assert status == 200
        phase = (
            "offline"
            if not state["device_online"]
            else "delayed"
            if state["sync_delayed"]
            else "online"
        )
        if not changes or changes[-1] != phase:
            print("t=%ds" % tick, phase, flush=True)
            changes.append(phase)
        if tick >= 126:
            assert state["device"]["page"] == target
    assert changes == ["online", "delayed", "offline", "online"]
    print(
        "PASS",
        len(latencies),
        "device syncs; 155 reads; one 100s gap; calendar restored; p95 %.1f ms; max %.1f ms"
        % (sorted(latencies)[int(0.95 * len(latencies))], max(latencies)),
    )
finally:
    lab.tearDownModule()
