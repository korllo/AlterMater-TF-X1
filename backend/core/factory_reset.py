"""TF-X1 maintenance. Code issuance is restricted to the private Unix socket."""
import copy
import hmac
import json
import os
from pathlib import Path
import re
import secrets
import socket
import stat
import struct
import sys
import threading
import time

SOCKET_PATH = ".bench/reset.sock"
LIMIT = 1024
DEVICE = re.compile(r"(?:[0-9A-F]{2}:){5}[0-9A-F]{2}")
DIGEST = re.compile(r"[a-f0-9]{64}")


class Refused(Exception):
    pass


def require(condition, reason):
    if not condition:
        raise Refused(reason)


class Bench:
    """Only used inside the active server. All device mutations take its existing locks."""
    def __init__(self, caches=()):
        from core.reset_codes import Grants
        self.tickets = {}
        self.caches = caches
        self.grants = Grants(self, Refused)

    @staticmethod
    def clean(mac, conn):
        return (not conn.execute("SELECT 1 FROM device_profiles WHERE mac=?", (mac,)).fetchone()
                and not conn.execute(
                    "SELECT 1 FROM devices WHERE mac=? AND (account_id<>0 OR bind_code<>'' OR transfer_id<>'' "
                    "OR bind_deadline<>0 OR bound_at<>0 OR placement_note<>'' OR ip<>'' OR rssi<>0 "
                    "OR last_seen<>0 OR status<>'offline' OR name<>'Unnamed display')", (mac,)).fetchone())

    @staticmethod
    def inspect(mac, conn):
        import app_db
        from core import store, firmware_update
        base = Path(store.STATE_FILE).parent
        device_id = mac.replace(":", "")
        reg = base / "device-keys" / (device_id + ".sha256")
        require(reg.is_file() and not reg.is_symlink(), "not_enrolled")
        digest = reg.read_text("ascii").strip()
        require(DIGEST.fullmatch(digest), "not_enrolled")
        lock = " FOR UPDATE" if app_db.IS_PG else ""
        row = conn.execute("SELECT id,model,account_id,bound_at FROM devices WHERE mac=?" + lock,
                           (mac,)).fetchone()
        require(not row or row["model"] == "TF-X1", "wrong_model")
        state = store._states.get(mac)
        require(not row or state is not None, "missing_state")
        if state is not None:
            require(state["device"]["mac"] == mac, "wrong_state")
            require(state.get("_firmware_update", {}).get("status") not in firmware_update.ACTIVE,
                    "ota_active")
            store._ensure_unmodified(store._path(mac).absolute())
        else:
            require(not store._path(mac).exists(), "wrong_state")
        # The primary device lives in state.json. Do not leave a duplicate shadow file.
        if mac == store._primary:
            require(not (base / "device-states" / (device_id + ".json")).exists(), "duplicate_state")
        identity = (row["id"], row["account_id"], row["bound_at"]) if row else (None, 0, 0)
        return identity, digest, state

    def handle(self, msg):
        import app_db
        from core import store, agent_hooks, desktop_relay, factory_test
        require(not app_db.DEMO and isinstance(msg, dict), "bad_request")
        if msg == {"op": "health"}:
            return {"ok": True, "protocol": 1}
        op, mac = msg.get("op"), msg.get("mac")
        require(isinstance(mac, str) and DEVICE.fullmatch(mac), "bad_mac")
        if op == "issue" and set(msg) == {"op", "mac"}:
            with store.LOCK:
                return self.grants.issue(mac)
        fields = {"plan": {"op", "mac"}, "check": {"op", "mac", "ticket", "fingerprint"},
                  "commit": {"op", "mac", "ticket"}, "status": {"op", "mac"}}
        require(isinstance(op, str) and set(msg) == fields.get(op), "bad_request")
        with store.LOCK:
            now = time.monotonic()
            self.tickets = {k: v for k, v in self.tickets.items() if v["until"] > now}
            swapped = written = False

            def replace(state):
                store._states[mac] = state
                if store._primary == mac:
                    store.STATE = state

            try:
                with app_db.transaction() as conn:
                    identity, digest, before = self.inspect(mac, conn)
                    reply = {"ok": True, "mac": mac, "bound": bool(identity[1])}
                    if op == "status":
                        return dict(reply, clean=self.clean(mac, conn))
                    if op == "plan":
                        require(not self.tickets.get(mac, {}).get("remote"), "busy")
                        self.grants.pending.pop(mac, None)
                        self.grants.receipts.pop(mac, None)
                        ticket = secrets.token_hex(24)
                        self.tickets[mac] = dict(ticket=ticket, until=now + 240,
                                                 identity=identity, digest=digest, checked=False)
                        return dict(reply, ticket=ticket)
                    prep = self.tickets.get(mac)
                    require(prep and isinstance(msg["ticket"], str) and
                            hmac.compare_digest(prep["ticket"], msg["ticket"]), "expired")
                    require(prep["identity"] == identity and prep["digest"] == digest, "changed")
                    if op == "check":
                        require(isinstance(msg["fingerprint"], str) and
                                hmac.compare_digest(digest, msg["fingerprint"]), "wrong_board")
                        prep["checked"] = True
                        return reply
                    require(prep["checked"], "not_checked")
                    del self.tickets[mac]
                    if identity[0] is not None:
                        n = conn.execute("UPDATE devices SET account_id=0,name='Unnamed display',"
                                         "placement_note='',bound_at=0,bind_code='',bind_deadline=0,"
                                         "transfer_id='',status='offline',last_seen=0,ip='',rssi=0 "
                                         "WHERE mac=? AND id=? AND account_id=?",
                                         (mac, identity[0], identity[1])).rowcount
                        require(n == 1, "changed")
                    count = conn.execute("DELETE FROM device_profiles WHERE mac=?", (mac,)).rowcount
                    conn.execute("INSERT INTO audit(actor,action,target,detail,ts,ip) VALUES(?,?,?,?,?,?)",
                                 ("factory:usb", "device.factory_reset", mac,
                                  "profiles cleared: %d" % count, app_db.now(), "local"))
                    if before is not None:
                        store.select_device(mac)
                        clean = copy.deepcopy(store.DEFAULT_STATE)
                        clean["locale"] = "en-US"
                        clean["device"].update(mac=mac, fw=before["device"].get("fw", ""))
                        clean["rev"] = before["rev"] + 1
                        clean["market_rev"] = before.get("market_rev", 0) + 1
                        replace(clean)
                        swapped = True
                        store.save()
                        written = True
                        require(json.loads(store._path(mac).read_bytes()) == clean, "write_failed")
                    require(self.clean(mac, conn), "write_failed")
            except BaseException:
                if swapped:
                    replace(before)
                    if written:
                        store.save()
                raise
            for cache in (*self.caches, agent_hooks._leases):
                cache.pop(mac, None)
            for _, visible, *_ in desktop_relay._presence.values():
                visible.discard(mac)
            factory_test.revoke(mac)
            store._notify()
            return dict(reply, bound=False, reset=True, clean=True, profiles=count)


def serve(sock, bench):
    with sock:
        while True:
            conn, _ = sock.accept()
            with conn:
                try:
                    conn.settimeout(4)
                    _, uid, _ = struct.unpack("3i", conn.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12))
                    require(uid == os.geteuid(), "forbidden")
                    with conn.makefile("rb") as reader:
                        line = reader.readline(LIMIT + 1)
                    require(len(line) <= LIMIT and line.endswith(b"\n"), "bad_request")
                    out = bench.handle(json.loads(line))
                except Refused as exc:
                    out = {"ok": False, "error": str(exc)}
                except Exception as exc:
                    print("[bench]", type(exc).__name__, flush=True)
                    out = {"ok": False, "error": "server_error"}
                try:
                    conn.sendall(json.dumps(out).encode("ascii") + b"\n")
                except OSError:
                    pass


def start(runtime, *caches):
    path = Path(runtime).resolve() / SOCKET_PATH
    path.parent.mkdir(mode=0o700, exist_ok=True)
    info = path.parent.lstat()
    require(stat.S_ISDIR(info.st_mode) and info.st_uid == os.geteuid() and
            stat.S_IMODE(info.st_mode) == 0o700, "unsafe_directory")
    if path.exists():
        require(path.is_socket() and not path.is_symlink(), "invalid_socket")
        path.unlink()
    sock = socket.socket(socket.AF_UNIX)
    sock.bind(str(path))
    path.chmod(0o600)
    sock.listen(4)
    bench = Bench(caches)
    threading.Thread(target=serve, args=(sock, bench), daemon=True, name="usb-factory").start()
    return bench.grants


def client():
    raw = sys.stdin.buffer.readline(LIMIT + 1)
    if len(raw) > LIMIT or not raw.endswith(b"\n"):
        return 2
    with socket.socket(socket.AF_UNIX) as sock:
        sock.settimeout(12)
        sock.connect(str(Path(__file__).resolve().parent.parent / SOCKET_PATH))
        sock.sendall(raw)
        with sock.makefile("rb") as r:
            print(r.readline(LIMIT).decode("ascii").strip())
    return 0


if __name__ == "__main__":
    sys.exit(client())
