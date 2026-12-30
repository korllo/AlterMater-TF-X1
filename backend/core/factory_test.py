"""Short-lived, non-owning TF-X1 display checks. No pairing keys or stored test commands."""
import copy
import re
import secrets
from time import monotonic as clock
import app_db as db
from . import store, firmware_update

ROLE = "factory_test"
PATH = "/api/v1/portal/factory"
TTL = 60
_tests = {}


def test_revision(rev):
    return type(rev) is int and 1500000000 <= rev < 2000000000


def _changed(test):
    test["profile"]["rev"] += 1
    test["applied"] = False
    store._notify()


def revoke(mac):
    with store.LOCK:
        test = _tests.pop(mac, None)
        if test:
            test["profile"]["_revoked"] = True
            store._notify()


def logout(sid):
    with store.LOCK:
        for mac, test in list(_tests.items()):
            if test["sid"] == sid:
                revoke(mac)


def _online(state):
    return state is not None and db.display_online(state["device"].get("last_seen"), db.now())


def _available(state):
    return _online(state) and state.get("_firmware_update", {}).get("status") not in firmware_update.ACTIVE


def _active(mac):
    """Called under the same lock as binding, resets and device synchronization."""
    test = _tests.get(mac)
    if not test:
        return None
    state = store._states.get(mac)
    if (test["until"] <= clock() or test["state"] is not state or not _available(state)
            or not db.one("SELECT 1 FROM devices d, sessions s JOIN accounts a ON a.id=s.account_id "
                          "WHERE d.mac=? AND d.account_id=0 AND d.model='TF-X1' AND s.id=? AND s.current=1 "
                          "AND s.started_at>=? AND a.id=? AND a.role=? AND a.status='active'",
                          (mac, test["sid"], db.now()-30*86400, test["account"], ROLE))):
        revoke(mac)
        return None
    # Only live hardware capabilities and signal data cross into the test profile.
    hardware = state["device"]
    dev = test["profile"]["device"]
    dev.pop("market_index", None)
    dev.pop("reported_rev", None)
    for key in ("mac", "fw", "last_seen", "rssi", "page_layout", "page", "market_index", "reported_rev", "reminders",
                "local_reminders", "ack_commands", "speech", "voice16"):
        if key in hardware:
            dev[key] = hardware[key]
    return test


def control_profile(acct, mac, method, endpoint, body):
    """Called under store.LOCK after checking the customer control allowlist."""
    if db.DEMO or not mac or acct.get("role") != ROLE or acct.get("status") != "active":
        return None
    if method == "GET":
        if endpoint not in ("state", "market/preferences", "market/search", "alert/counties"):
            return None
    elif method == "POST":
        if endpoint not in ("page", "pages", "face", "patch", "todos", "timer", "alarm", "locale",
                            "timezone", "location", "geo/search", "geo/suggest", "weather/unit",
                            "weather/refresh", "chime", "quiet", "alert/refresh", "alert/region",
                            "alert/preview", "market/preferences", "command"):
            return None
        if endpoint == "command" and body.get("cmd") != "SELFTEST":
            return None
        if endpoint == "patch" and (body.keys() - {"settings", "time_format", "pages"}
                or not isinstance(body.get("settings", {}), dict)
                or body.get("settings", {}).keys() - {"brightness", "volume", "color_scheme", "night_mode"}):
            return None
    else:
        return None
    trial = _active(mac)
    if not trial or trial["sid"] != acct.get("sid") or trial["account"] != acct["id"]:
        return None
    return trial["profile"]


def display_profile(mac):
    trial = _active(mac)
    return trial["profile"] if trial else None


def _inventory(acct):
    items, active = [], None
    for mac in list(_tests):
        _active(mac)
    for row in db.q("SELECT mac,fw FROM devices WHERE account_id=0 AND model='TF-X1' ORDER BY last_seen DESC,id"):
        mac = row["mac"]
        state = store._states.get(mac)
        if not state or not re.fullmatch(r"(?:[0-9A-F]{2}:){5}[0-9A-F]{2}", mac):
            continue
        test = _tests.get(mac)
        mine = test and test["sid"] == acct["sid"]
        d = state["device"]
        items.append(dict(mac=mac, fw=d.get("fw") or row["fw"], online=_online(state),
                          ready=bool(_available(state) and (not test or mine)), rssi=d.get("rssi"),
                          last_seen=d.get("last_seen") or 0))
        if mine:
            profile = test["profile"]
            active = dict(page="pairing" if test["pairing"] else profile["pages"]["current"],
                          face=profile["face"], brightness=profile["settings"]["brightness"],
                          applied=test.get("reported_rev") == str(profile["rev"]))
            active["mac"] = mac
            active["reported"] = d.get("page")
            active["chime"] = ("waiting" if test.get("sound") and test["sound_until"] > clock()
                               else "sent" if test.get("played") else None)
    return {"ok":True,"active":active,"devices":items,"timeout":TTL}, 200


def request(acct, body=None):
    if (db.DEMO or not acct or acct.get("role") != ROLE or not acct.get("sid")
            or acct.get("status") != "active"):
        return {"ok":False,"error":"Factory access required."}, 403
    with store.LOCK:
        if body is None:
            return _inventory(acct)
        action, mac, value = body.get("action"), body.get("mac"), body.get("value")
        if (not isinstance(mac,str) or not re.fullmatch(r"(?:[0-9A-F]{2}:){5}[0-9A-F]{2}", mac)
                or not isinstance(action,str) or set(body)-{"mac","action","value"}):
            return {"ok":False,"error":"Invalid display test."}, 400
        if not db.one("SELECT 1 FROM devices WHERE mac=? AND account_id=0 AND model='TF-X1'",(mac,)):
            revoke(mac)
            return {"ok":False,"error":"This display is no longer available for testing."}, 403
        test = _active(mac)
        state = store._states.get(mac)
        if action in ("start", "open"):
            if not _available(state) or (test and test["sid"] != acct["sid"]):
                return {"ok":False,"error":"This display is offline or busy."}, 409
            db.ex("INSERT INTO audit(actor,action,target,detail,ts,ip) VALUES(?,?,?,?,?,?)",
                  ("tester:%s" % acct["id"],"device.test",mac,"Temporary display check",db.now(),""))
            logout(acct["sid"])
            profile = copy.deepcopy(store.DEFAULT_STATE)
            profile["rev"] = 1500000000 + secrets.randbelow(490000000)
            profile["market_rev"] = profile["rev"]
            profile["device"].update(mac=mac, name="TF-X1")
            test = _tests[mac] = dict(sid=acct["sid"],account=acct["id"],state=state,
                                      profile=profile,pairing=action=="start")
        elif not test or test["sid"] != acct["sid"]:
            return {"ok":False,"error":"This test has ended. Select an available display."}, 409
        elif action == "end":
            revoke(mac)
            return _inventory(acct)
        elif action == "keep":
            test["until"] = clock()+TTL
            return _inventory(acct)
        elif action in ("pairing", "resume"):
            test["pairing"] = action == "pairing"
        elif action == "face" and value in ("flip","analog","rings","minimal","pixel","modular"):
            test["pairing"] = False
            test["profile"]["face"] = value
            test["profile"]["pages"]["current"] = "clock"
        elif action == "page" and value in ("calendar","clock","weather") and value in test["profile"]["pages"]["display_order"]:
            test["pairing"] = False
            test["profile"]["pages"]["current"] = value
        elif action == "brightness" and type(value) is int and 10 <= value <= 100:
            test["profile"]["settings"]["brightness"] = value
        elif action == "chime":
            if test.get("sound_until",0) > clock():
                return {"ok":False,"error":"Wait a few seconds before testing the chime again."}, 429
            with store.temporary_profile(test["profile"]):
                sound = store.enqueue("CHIME:westminster", expires=store.now_ts()+10)
            test.update(sound=sound, sound_until=clock()+10, played=False)
        else:
            return {"ok":False,"error":"Choose a supported display test."}, 400
        test["until"] = clock()+TTL
        _changed(test)
        return _inventory(acct)


def wait_revision(mac, revision):
    trial = _active(mac)
    if trial:
        return trial["state"]["rev"] if revision == trial["profile"]["rev"] else -1
    return revision


def for_sync(mac, rev, ack):
    trial = _active(mac)
    if trial:
        trial["reported_rev"] = str(rev) if rev is not None else None
        if ack and ack == trial.get("sound"):
            trial.update(sound=None, played=True)
    return trial


def overlay(payload, trial):
    # The caller already deep-copied the wire payload. Never change stored preferences,
    # the actual bind code, pairing eligibility or the owner's command queue.
    # Pairing metadata is sent even on unchanged, compact responses.
    if not trial or payload.get("pairing_bound"):
        return
    if not trial["pairing"]:
        payload["pairing_code"] = ""
