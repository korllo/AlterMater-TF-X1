"""Run with a disposable backend. Receive verification mail in memory, never deliver it."""

from pathlib import Path
import sys, time, json, os

root = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(root / "tests"))
import test_factory as lab
import mailer

codes = []
mailer.configured = lambda: True
mailer.send_code = lambda email, code, *a: codes.append(str(code))
lab.server._lan_ip = lambda: "127.0.0.1"
lab.setUpModule()
lab.server.FW_DIR = str(Path(lab.temp.name) / "empty-ota")
client = lab.Client()


def emit(x):
    print(json.dumps(x), flush=True)


emit(lab.base)
try:
    for line in sys.stdin:
        msg = json.loads(line)
        if msg == "stop":
            break
        if msg == "mail":
            emit(codes[-1])
            continue
        if "age" in msg:
            lab.server._last_touch.pop(lab.MAC, None)
            now = int(time.time()) - msg["age"]
            with lab.server.LOCK:
                lab.store.select_device(lab.MAC)
                lab.store.current()["device"]["last_seen"] = now
                lab.store.save()
                lab.db.ex("UPDATE devices SET last_seen=? WHERE mac=?", (now, lab.MAC))
                lab.db.sweep_devices()
                emit(
                    lab.db.q("SELECT status FROM devices WHERE mac=?", (lab.MAC,))[0][
                        "status"
                    ]
                )
            continue
        st, data = client.call(
            "/api/v1/device/sync?mac="
            + lab.MAC
            + "&fw=tfx1-0.4.21&pairing=1&offline_pairing=2&cap=ack1&page_layout=1&reminders=1&rev="
            + str(msg.get("rev", -1))
            + "&page="
            + msg.get("page", "clock"),
            device=True,
        )
        assert st == 200, st
        emit(
            {
                k: data.get(k)
                for k in ("rev", "pairing_code", "pairing_bound", "cmd", "pages")
            }
        )
finally:
    lab.tearDownModule()
