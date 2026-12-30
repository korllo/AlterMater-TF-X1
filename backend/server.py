# -*- coding: utf-8 -*-
"""TF-X1 本机后台 v2

  python server.py                 # 监听 0.0.0.0:8080
  python server.py --port 9000

设备: GET /api/v1/device/sync       控制台: http://127.0.0.1:8080/
"""

import argparse
import copy
import collections
from contextlib import ExitStack, contextmanager
import json
import socket
import os
import threading
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import app_db
import auth
import api_auth
import api_mch
import api_portal
import monitor
import ratelimit
import re
import hashlib
from datetime import datetime
from core import agent_hooks, alerts, device_access, firmware_update, geo, i18n, market, market_view, page_layout, reminders, store, voice, weather
from core import desktop_relay, factory_test

PORT = 8080
STARTED = time.time()
_last_touch = {}
_peer_devices = {}
_last_touch_err = 0.0
# Ephemeral playback follows the device audio task, never the persisted active alert.
_delivered_alerts = {}
_playing_alerts = {}
_last_min = {}


def _owner_of(mac):
    if not mac:
        return 0
    row = app_db.one("SELECT account_id FROM devices WHERE mac=?", (mac,))
    return (row or {}).get("account_id") or 0


def _meter(mac, minutes=0, switches=0, api_calls=0):
    aid = _owner_of(mac)
    if aid:
        try:
            app_db.meter(aid, minutes, switches, api_calls)
        except Exception:
            pass
SYNC_LOG = collections.deque(maxlen=80)

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
WEB_DIR = os.path.join(BASE_DIR, "web")

# Only this versioned, public release is immutable. A changed bundle needs a new URL.
_PORTAL_ASSET = re.compile(r"portal/releases/(?:20261215-fast|oss-0420-2|20261230-0421)/[A-Za-z0-9_-][A-Za-z0-9_.-]*\.(?:js|css)")
_PORTAL_CACHE = "public, max-age=31536000, immutable"

LOCK = store.LOCK


def _lan_ip():
    """本机在局域网里的地址 —— 设备就是连这个。"""
    so = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        so.connect(("8.8.8.8", 53))
        return so.getsockname()[0]
    except Exception:
        return "127.0.0.1"
    finally:
        so.close()


FW_DIR = os.path.join(WEB_DIR, "firmware")
_fw_cache = {}
RELEASE_ORIGIN = os.environ.get("ALTERMATER_RELEASE_ORIGIN", "https://altermater.spotairpod.com").rstrip("/")


def _firmware_manifest():
    """Only advertise an immutable, verified release produced by the publisher."""
    try:
        path = os.path.join(FW_DIR, "manifest.json")
        with open(path, encoding="utf-8") as f:
            m = json.load(f)
        digest = m["sha256"]
        if (not re.fullmatch(r"[0-9a-f]{64}", digest)
                or m["url"] != "/firmware/" + digest + ".bin"
                or not re.fullmatch(r"tfx1-\d+\.\d+\.\d+", m["version"])):
            raise ValueError("invalid manifest")
        image = os.path.join(FW_DIR, digest + ".bin")
        stat = os.stat(image)
        if stat.st_size != m["size"] or not 0 < stat.st_size <= 0x330000:
            raise ValueError("invalid release size")
        key = (image, stat.st_mtime_ns, stat.st_size, m["version"])
        if key not in _fw_cache:
            with open(image, "rb") as f:
                data = f.read()
            versions = re.findall(rb"TFX1_RELEASE=(tfx1-\d+\.\d+\.\d+)\x00", data)
            if versions != [m["version"].encode()] or hashlib.sha256(data).hexdigest() != digest:
                raise ValueError("release verification failed")
            _fw_cache.clear()
            _fw_cache[key] = True
        return {"ok": True, "version": m["version"], "size": stat.st_size, "sha256": digest, "url": m["url"]}
    except (OSError, KeyError, ValueError, TypeError):
        return {"ok": False, "error": "No verified firmware release is available."}


def _firmware_response(*, push=False, body=None):
    with LOCK:
        state = store.current()
        release = _firmware_manifest()
        now = store.now_ts()
        if firmware_update.reconcile(state, now, release):
            store.bump("firmware:reconcile")
        view = firmware_update.status(state, release, RELEASE_ORIGIN, now)
        if not push:
            return {"ok": True, "firmware": view}, 200
        if body != {}:
            return {"ok": False, "firmware": view, "error": "Only the currently published firmware can be installed."}, 400
        if view["status"] in firmware_update.ACTIVE:
            return {"ok": True, "firmware": view}, 200
        if not view["can_update"]:
            return {"ok": False, "firmware": view, "error": view["message"]}, 409
        command = firmware_update.command(release, RELEASE_ORIGIN)
        ident = store.enqueue(command)
        firmware_update.start(state, release, ident, now)
        store.bump("firmware:queued")
        return {"ok": True, "firmware": firmware_update.status(state, release, RELEASE_ORIGIN, now)}, 200


def _bootstrap():
    # Only seed the initial demo. An empty list in an existing file is user data.
    if not os.path.exists(store.STATE_FILE):
        s = store.current()
        if app_db.DEMO:
            s["todos"] = [{"id": 1, "text": "Verify the display and touch pins", "done": True},
                          {"id": 2, "text": "Install the development firmware", "done": False}]
            s["alarms"] = [{"id": 1, "time": "08:30", "days": list(range(5)),
                            "enabled": False, "label": "Wake up"}]
        store.save()


def _geo_refresh(silent=True, force=False, ip=None):
    with LOCK:
        original = dict(store.current()["location"])
    if not force and original.get("source") == "manual":
        return False, "manual override"
    info, err = geo.detect(ip)
    if not info:
        return False, err
    with LOCK:
        if store.current()["location"] != original:
            return False, "location changed"
        old_target = alerts.target(store.current())
        store.current()["location"].update(info)
        if alerts.target(store.current()) != old_target:
            _reset_alert(store.current())
        store.bump("geo")
    try:
        weather.refresh()
    except Exception as e:
        print("[weather] 自动刷新失败:", e)
    return True, None


_market_wake = threading.Event()


def _refresh_markets():
    # Fetch each symbol and interval once for all displays sharing that range.
    groups = {}
    with LOCK:
        store.select_device()
        for mac in store.device_ids() or [None]:
            store.select_device(mac)
            state = store.current()
            groups.setdefault(state["market_range"], []).append(
                (mac, state, state["market_symbols"], state["market"]))
            trial = factory_test.display_profile(mac)
            if trial:
                groups.setdefault(trial["market_range"], []).append(
                    (mac, trial, trial["market_symbols"], trial["market"]))
    for rng, devices in groups.items():
        watch, previous = {}, {}
        for _, _, symbols, old in devices:
            for item in market.normalize_watchlist(symbols):
                watch.setdefault(item["id"], {**item, "name": item["id"]})
            if old.get("range") == rng:
                for item in old.get("symbols", ()):
                    current = previous.get(item["id"], {})
                    if (item.get("updated") or 0) >= (current.get("updated") or 0):
                        previous[item["id"]] = dict(item, name=item["id"])
        snap = market.refresh(list(watch.values()), rng, {"range": rng, "symbols": list(previous.values())})
        quotes = {item["id"]: item for item in snap["symbols"]}
        with LOCK:
            for mac, state, symbols, old in devices:
                if state.get("_revoked"):
                    continue
                if symbols != state["market_symbols"] or rng != state["market_range"]:
                    continue
                matched = []
                normalized = market.normalize_watchlist(symbols)
                for item in normalized:
                    quote = quotes.get(item["id"])
                    if quote:
                        name = quote.get("name")
                        matched.append(dict(quote, name=item["name"] if not name or name == item["id"] else name))
                usable = sum(not item.get("stale") for item in matched)
                state["market"] = {**snap, "symbols": matched, "ok": usable, "failed": len(normalized) - usable}
                if matched != old.get("symbols") or rng != old.get("range"):
                    state["market_rev"] = state.get("market_rev", 0) + 1
                    store._notify()


def _update_market_preferences(body):
    with LOCK:
        if not isinstance(body, dict) or not body or body.keys() - {"watchlist", "range", "settings", "expected_watchlist"}:
            return {"ok": False, "error": "Invalid market settings."}, 400
        state = store.current()
        before = store.market_preferences()
        watchlist, rng = before["watchlist"], before["range"]
        if "expected_watchlist" in body and body["expected_watchlist"] != [item["id"] for item in watchlist]:
            return {**before, "ok": False, "error": "The watchlist changed. Reload and try again."}, 409
        try:
            if "watchlist" in body:
                items = body["watchlist"]
                if not isinstance(items, list) or len(items) > 5 or not all(
                    isinstance(item, dict) and isinstance(item.get("id"), str)
                    and 0 < len(item["id"].strip()) <= 32
                    and re.fullmatch(r"[A-Za-z0-9.^=/\-]+", item["id"].strip())
                    and all(isinstance(item.get(key, ""), str) and len(item.get(key, "")) <= 120
                            for key in ("name", "kind")) for item in items
                ):
                    raise ValueError("Choose up to five valid symbols.")
                watchlist = market.normalize_watchlist(items)
                if len({item["id"] for item in watchlist}) != len(items):
                    raise ValueError("Add each symbol only once.")
            if "range" in body:
                rng = body["range"]
                if not isinstance(rng, str) or rng not in market.RANGES:
                    raise ValueError("Choose a valid chart range.")
            patch = body.get("settings", {})
            if not isinstance(patch, dict):
                raise ValueError("Invalid market display settings.")
            settings = {**before["settings"], **patch}
            if "primary_symbol" not in patch and settings["primary_symbol"] not in {item["id"] for item in watchlist}:
                settings["primary_symbol"] = ""
            settings = market_view.validate(settings, watchlist)
        except ValueError as exc:
            return {"ok": False, "error": str(exc)}, 400
        if (watchlist, rng, settings) != (before["watchlist"], before["range"], before["settings"]):
            previous = {key: state[key] for key in ("market_symbols", "market_range", "market_settings", "market_rev", "rev", "cmd")}
            if watchlist != before["watchlist"] or settings["layout"] != "detail":
                state["cmd"] = [c for c in state["cmd"] if not c["command"].startswith("PAGE:market:")]
            state.update(market_symbols=watchlist, market_range=rng, market_settings=settings)
            store.bump_market()
            try:
                store.bump("market:config")
            except Exception:
                state.update(previous)
                raise
            if watchlist != before["watchlist"] or rng != before["range"]:
                _market_wake.set()
        return store.market_preferences(), 200


def _set_alert_item(state, item):
    # An old region or superseded bulletin must not be spoken on reconnection.
    ident = item["id"] if item else None
    state["cmd"][:] = [q for q in state["cmd"] if not q.get("alert_id") or q["alert_id"] == ident]
    state["alert_item"] = item


def _queue_alert(item, *, preview=False):
    with LOCK:
        state = store.current()
        if not state["device"].get("speech") or not item or item != state["alert_item"]:
            return None
        region = alerts.target(state)
        mode = state["chime"].get("mode", "voice")
        wideband = bool(state["device"].get("voice16"))
        if not preview and item["id"] in state["alert_announced"]:
            return None
        if reminders.muted(state, time.time(), item.get("severity", ""), preview):
            state["alert_announced"] = (state["alert_announced"] + [item["id"]])[-128:]
            store.save()
            return None
    deadline = time.time() + (90 if preview else 600)
    for key in ("ends", "expires"):
        if item.get(key):
            try:
                deadline = min(deadline, datetime.fromisoformat(item[key].replace("Z", "+00:00")).timestamp())
            except ValueError:
                pass
    if deadline <= time.time():
        return None
    command = "ALERT:beep"
    if preview or mode == "voice":
        try:
            digest = voice.prepare_alert(item, preview=preview, wideband=wideband)
            command = ("VOICE16:" if wideband else "VOICE:") + digest
        except (RuntimeError, OSError):
            if preview:
                raise
            command = "ALERT:voice"
    with LOCK:
        if (region != alerts.target(state) or item != state["alert_item"] or
                not state["device"].get("speech") or deadline <= time.time()):
            return None
        if not preview:
            if item["id"] in state["alert_announced"] or mode != state["chime"].get("mode", "voice"):
                return None
            state["alert_announced"] = (state["alert_announced"] + [item["id"]])[-128:]
            if reminders.muted(state, time.time(), item.get("severity", "")):
                store.save()
                return None
        ident = store.enqueue(command, expires=deadline, alert_id=item["id"], preview=preview)
        store.bump("alert:preview" if preview else "alert:announce")
        return ident


def _reset_alert(state):
    _set_alert_item(state, None)
    state["alert"] = None
    state["alert_status"] = {"state": "pending" if alerts.target(state) else "outside", "checked": 0}


def _fetch_alert():
    with LOCK:
        state = store.current()
        region = alerts.target(state)
        status = state["alert_status"]
        if region is None and status["state"] == "outside" and state["alert"] is None:
            return {"items": [], "top": None}
    try:
        res = alerts.fetch(region)
    except Exception:
        with LOCK:
            if region == alerts.target(state) and status is state["alert_status"]:
                brief = state["alert"] or {}
                if any(alerts.expired(brief.get(k), time.time()) for k in ("ends", "expires")):
                    state["alert"] = None
                    _set_alert_item(state, None)
                    store.bump("alert:expired")
                state["alert_status"] = {**status, "state": "error"}
                store.save()
        raise
    brief = alerts.summarize(res)
    with LOCK:
        if region != alerts.target(state) or status is not state["alert_status"]:
            return None
        _set_alert_item(state, res["top"])
        state["alert_status"] = {"state": "ready" if region else "outside", "checked": res["updated"] if region else 0}
        if brief != state["alert"]:
            state["alert"] = brief
            store.bump("alert")
        else:
            store.save()
    return res


def _poll_alerts(previous):
    """Keep NWS alerts on the dashboard and device only, independent of mail settings."""
    for mac in store.device_ids() or [None]:
        store.select_device(mac)
        with LOCK:
            pos = (alerts.target(store.current()), bool(store.current()["device"].get("speech")))
            pending = store.current()["alert_status"]["state"] == "pending"
        old_pos, next_check = previous.get(mac, (None, 0))
        if not pending and pos == old_pos and time.monotonic() < next_check:
            continue
        try:
            res = _fetch_alert()
            if res is None:
                continue
            _queue_alert(res.get("top"))
            previous[mac] = (pos, time.monotonic() + 300)
        except Exception as e:
            previous[mac] = (pos, time.monotonic() + 60)
            print("[alert]", mac, e)


class Handler(BaseHTTPRequestHandler):
    server_version = "TFX1Backend/2.0"
    # 必须 HTTP/1.1 才能 keep-alive：设备长轮询要复用同一条 TLS 连接
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        if "/device/sync" in (self.path or ""):
            return
        print("[%s] %s" % (time.strftime("%H:%M:%S"), fmt % args))

    # ---------- 工具 ----------
    def _client_ip(self):
        """线上真实访客 IP：Cloudflare → nginx 透传；仅本机回环才信任代理头。"""
        peer = (self.client_address or ("",))[0]
        if peer not in ("127.0.0.1", "::1", "::ffff:127.0.0.1"):
            return peer
        h = self.headers
        for k in ("CF-Connecting-IP", "X-Real-IP", "X-Forwarded-For"):
            v = (h.get(k) or "").split(",")[0].strip()
            if v:
                return v
        return peer

    def _json(self, obj, code=200, cookies=None, allow=None):
        body = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cache-Control", "no-store")
        if allow:
            self.send_header("Allow", allow)
        for c in (cookies or []):
            self.send_header("Set-Cookie", c)
        self.end_headers()
        self.wfile.write(body)

    @contextmanager
    def _locked_reply(self):
        """Detach mutable results under LOCK, then encode and write after release."""
        pending = None

        def reply(payload, status=200):
            nonlocal pending
            if pending is not None:
                raise RuntimeError("Duplicate response")
            pending = copy.deepcopy(payload), status

        with LOCK:
            yield reply
        if pending is not None:
            self._json(*pending)

    def _principal(self):
        if app_db.DEMO:
            return {"role": "owner", "email": "demo"}
        acct = api_auth.current(self.headers)
        if not acct:
            self._json({"ok": False, "error": "Please sign in."}, 401)
        return acct

    def _select_control_device(self, acct, qs, reply=None):
        reply = reply or self._json
        requested = (qs.get("mac") or [None])[0]
        account_id = acct["id"] if acct.get("role") == "customer" else None
        rows = app_db.control_devices(account_id, requested)
        if not rows:
            reply({"ok": False, "error": "No accessible device was found."}, 403)
            return None
        if len(rows) != 1:
            reply({"ok": False, "error": "Select one device."}, 400)
            return None
        mac = rows[0]["mac"]
        store.select_device(mac)
        return mac

    def _merchant(self, path, qs, body=None):
        acct = self._principal()
        if not acct:
            return
        endpoint = path[len("/api/v1/mch/"):]
        if not api_auth.merchant_allowed(acct["role"], self.command, endpoint):
            self._json({"ok": False, "error": "You don't have permission to do that."}, 403)
            return
        if self.command == "POST":
            if endpoint == "firmware/push":
                if not self._select_control_device(acct, qs):
                    return
                obj, code = _firmware_response(push=True, body=body)
            else:
                obj, code = api_mch.handle_post(path, body, acct["email"])
        else:
            obj, code = api_mch.handle_get(path, qs, acct["role"])
        self._json(obj, code)

    def _authorize_control(self, path, qs, body=None):
        acct = self._principal()
        if not acct:
            return False
        endpoint = path[len("/api/v1/admin/"):]
        if acct.get("role") == factory_test.ROLE:
            with LOCK:
                targets = qs.get("mac") or []
                if len(targets) == 1 and api_auth.device_allowed("customer", self.command, endpoint, body or {}):
                    profile = factory_test.control_profile(acct, targets[0], self.command, endpoint, body or {})
                    if profile is not None:
                        self._scope.enter_context(store.temporary_profile(profile))
                        return True
            self._json({"ok": False, "error": "Select an available display or end the current test."}, 403)
            return False
        if not api_auth.device_allowed(acct["role"], self.command, endpoint, body or {}):
            self._json({"ok": False, "error": "You don't have permission to do that."}, 403)
            return False
        with self._locked_reply() as reply:
            if not self._select_control_device(acct, qs, reply):
                return False
            if acct.get("role") == "customer":
                store.guard_control()
            return True

    def _secure_cookie(self):
        return self.client_address[0] in ("127.0.0.1", "::1", "::ffff:127.0.0.1") and self.headers.get("X-Forwarded-Proto", "").lower() == "https"

    def _bootstrap_local(self):
        host = self.headers.get("Host", "").lower()
        if not re.fullmatch(r"(localhost|127\.0\.0\.1|\[::1\])(:[0-9]+)?", host):
            return False
        origin = self.headers.get("Origin")
        if origin and origin.lower() not in ("http://" + host, "https://" + host):
            return False
        return self.client_address[0] in ("127.0.0.1", "::1", "::ffff:127.0.0.1") and not any(
            name.lower().startswith(("x-forwarded-", "cf-")) or name.lower() in ("forwarded", "x-real-ip")
            for name in self.headers)

    def _body(self):
        sizes = self.headers.get_all("Content-Length", [])
        if self.headers.get("Transfer-Encoding") or len(sizes) > 1 or (sizes and not re.fullmatch("[0-9]{1,12}", sizes[0])):
            self.close_connection = True
            self._json({"ok": False, "error": "Invalid request length."}, 400)
            return None
        size = int(sizes[0]) if sizes else 0
        if size > 65536:
            self.close_connection = True
            self._json({"ok": False, "error": "The request is too large."}, 413)
            return None
        if not size:
            return {}
        try:
            raw = self.rfile.read(size)
            if len(raw) != size:
                raise ValueError("incomplete request")
            content = raw.decode("utf-8")
            if self.headers.get_content_type() == "application/x-www-form-urlencoded":
                return {k: v[0] for k, v in urllib.parse.parse_qs(content, max_num_fields=128).items()}
            body = json.loads(content)
            if not isinstance(body, dict):
                raise ValueError("expected JSON object")
            return body
        except (ValueError, RecursionError):
            self._json({"ok": False, "error": "The request format is invalid."}, 400)
            return None

    def _not_found(self, path=""):
        """浏览器给页面，接口给 JSON。"""
        accept = self.headers.get("Accept") or ""
        page = os.path.join(WEB_DIR, "404.html")
        if "text/html" in accept and os.path.isfile(page):
            with open(page, "rb") as f:
                body = f.read()
            self.send_response(404)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()
            self.wfile.write(body)
        else:
            self._json({"error": "not found", "path": path}, 404)

    def _static(self, path):
        rel = "portal/index.html" if path in ("/", "", "/index.html") else path.lstrip("/")
        if rel.endswith("/"):
            rel += "index.html"
        full = os.path.realpath(os.path.join(WEB_DIR, rel))
        if os.path.isdir(full):
            full = os.path.realpath(os.path.join(full, "index.html"))
        web_root = os.path.realpath(WEB_DIR)
        if os.path.commonpath([web_root, full]) != web_root or not os.path.isfile(full):
            self._not_found(path)
            return
        if os.path.relpath(full, web_root).split(os.sep, 1)[0].lower() == "dev" and not app_db.DEMO:
            acct = api_auth.current(self.headers)
            if not acct:
                self.send_response(302)
                self.send_header("Location", "/admin/login.html?next=/dev/")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            if acct["role"] != "owner":
                self._json({"ok": False, "error": "The developer console requires an administrator account."}, 403)
                return
        ext = os.path.splitext(full)[1].lower()
        ctype = {".html": "text/html; charset=utf-8",
                 ".css": "text/css; charset=utf-8",
                 ".js": "application/javascript; charset=utf-8",
                 ".json": "application/json; charset=utf-8",
                 ".svg": "image/svg+xml", ".png": "image/png",
                 ".ico": "image/x-icon"}.get(ext, "application/octet-stream")
        with open(full, "rb") as f:
            size = os.fstat(f.fileno()).st_size
            etag = None
            if (_PORTAL_ASSET.fullmatch(rel)
                    and os.path.relpath(full, web_root).replace(os.sep, "/") == rel):
                etag = '"' + hashlib.sha256(f.read()).hexdigest() + '"'
                if any(tag.strip() in ("*", etag, "W/" + etag)
                       for header in self.headers.get_all("If-None-Match", [])
                       for tag in header.split(",")):
                    self.send_response(304)
                    self.send_header("Cache-Control", _PORTAL_CACHE)
                    self.send_header("ETag", etag)
                    self.end_headers()
                    return
            # Range 支持：固件 OTA 分块下载，断了能续传
            status, start, end = 200, 0, size - 1
            rng = self.headers.get("Range") or ""
            # 兼容 ?r=start-end：ESP32 的 HTTPClient 加请求头不稳，URL 参数更可靠
            if not rng and "r=" in (self.path or ""):
                try:
                    q = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
                    v = (q.get("r") or [""])[0]
                    if v:
                        rng = "bytes=" + v
                except Exception:
                    pass
            if etag and self.headers.get("If-Range", etag) != etag:
                rng = ""
            if rng.startswith("bytes=") and size > 0:
                spec = rng[6:].split(",")[0].strip()
                a, _, b = spec.partition("-")
                try:
                    if a == "" and b:
                        start = max(0, size - int(b))
                    elif a:
                        start = int(a)
                        if b:
                            end = min(int(b), size - 1)
                    if 0 <= start <= end < size:
                        status = 206
                    else:
                        start, end, status = 0, size - 1, 200
                except ValueError:
                    start, end, status = 0, size - 1, 200

            self.send_response(status)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(end - start + 1))
            self.send_header("Accept-Ranges", "bytes")
            if etag:
                self.send_header("Cache-Control", _PORTAL_CACHE)
                self.send_header("ETag", etag)
            else:
                self.send_header("Cache-Control", "no-cache, no-transform" if rel.startswith("firmware/") else "no-cache")
            if status == 206:
                self.send_header("Content-Range", "bytes %d-%d/%d" % (start, end, size))
            self.end_headers()
            f.seek(start)
            remaining = end - start + 1
            while remaining > 0:
                block = f.read(min(65536, remaining))
                if not block:
                    raise OSError("static file was truncated during transfer")
                self.wfile.write(block)
                remaining -= len(block)

    # ---------- 设备同步（拆成两步，长轮询要复用） ----------
    def _device_touch(self, qs):
        """登记心跳台账：谁在线、IP、信号、用量。调用方需持有 LOCK。"""
        mac = store.current()["device"]["mac"]
        fw = (qs.get("fw") or [""])[0]
        if not mac:
            return mac, fw
        state = store.current()
        state["device"].update(mac=mac, last_seen=store.now_ts())
        if fw:
            state["device"]["fw"] = fw
        attempt = state.get("_firmware_update", {})
        active = attempt.get("status") in firmware_update.ACTIVE
        late_receipt = attempt.get("status") == "failed" and (attempt.get("unconfirmed") or
                       (attempt.get("timed_out") and fw == attempt.get("target")))
        if active or late_receipt or firmware_update.unverified_success(attempt):
            capable = (qs.get("cap") or [""])[0] == "ack1"
            now = store.now_ts()
            release = _firmware_manifest()
            changed = firmware_update.reconcile(state, now, release, fw, capable)
            if capable and firmware_update.acknowledge(state, (qs.get("ack") or [""])[0], now):
                changed = True
            if firmware_update.recover_old_delivery(state, now, release, RELEASE_ORIGIN, fw, capable):
                changed = True
            phase = attempt.get("status")
            if firmware_update.observe_legacy_sync(state, now, fw, capable, (qs.get("rev") or [None])[0]):
                if phase != attempt["status"]:
                    changed = True
                elif not changed:
                    store.save()
            if changed:
                store.bump("firmware:sync")
        if time.time() - _last_touch.get(mac, 0) > 20:
            try:
                _rssi = (qs.get("rssi") or [""])[0]
                app_db.touch_device(
                    mac, fw, True, ip=self._client_ip(),
                    rssi=int(_rssi) if _rssi.lstrip("-").isdigit() else 0)
                rows = app_db.control_devices(mac=mac)
                if rows:
                    store.set_device_name(rows[0]["name"] or "")
                _last_touch[mac] = time.time()
            except Exception as e:
                # 以前这里是 pass。写库悄悄失败会让后台一直显示"离线"，
                # 而设备其实每 2 秒都在同步 —— 至少让它出声，30 秒一条。
                global _last_touch_err
                if time.time() - _last_touch_err > 30:
                    _last_touch_err = time.time()
                    print("[device] 心跳写库失败:", type(e).__name__, e)
        key = time.strftime("%Y-%m-%d %H:%M")
        if _last_min.get(mac) != key:
            _last_min[mac] = key
            _meter(mac, minutes=1)
        return mac, fw

    def _device_snapshot(self, qs, *, force_full=False):
        agent_hooks.expire()
        """组装一次同步载荷。调用方需持有 LOCK。"""
        mac = (qs.get("mac") or [""])[0]
        rev = (qs.get("rev") or [None])[0]
        dev_page = (qs.get("page") or [""])[0]
        g = lambda k: (qs.get(k) or [""])[0]
        diag = {k: g(k) for k in ("rc", "rp", "rd", "sd", "ra", "rssi", "heap", "speech_result", "speech_id", "speech_sha") if g(k)}
        acknowledged = g("cap") == "ack1"
        state = store.current()
        # A release can be replaced after an existing long poll went to sleep.
        if state.get("_firmware_update", {}).get("status") == "queued":
            if firmware_update.reconcile(state, store.now_ts(), _firmware_manifest()):
                store.bump("firmware:release")
        layout_changed = store.negotiate_page_layout(g("page_layout") == "1")
        if store.negotiate_reminders(acknowledged and g("reminders") == "1") or layout_changed:
            force_full = True
        device = store.current()["device"]
        if device.get("reminders") and g("focus_state") in ("idle", "running", "paused", "done"):
            remain, due = g("focus_remain"), g("focus_due")
            if re.fullmatch(r"[0-9]{1,8}", remain) and re.fullmatch(r"[0-9]{1,10}", due):
                device["focus"] = {"state": g("focus_state"), "remain": int(remain),
                                   "due": int(due), "reported_at": store.now_ts()}
        elif not device.get("reminders"):
            device.pop("focus", None)
        store.check_alarms()
        store.current()["device"]["ack_commands"] = acknowledged
        store.current()["device"]["speech"] = acknowledged and g("speech") == "1"
        store.current()["device"]["voice16"] = store.current()["device"]["speech"] and g("voice16") == "1"
        # Only the device's actual report confirms receipt, never the revision
        # in the response being sent. Clear absent or malformed telemetry.
        device.pop("reported_rev", None)
        if (len(qs.get("rev", ())) == 1 and re.fullmatch(r"(?:0|[1-9][0-9]{0,9})", rev or "")
                and int(rev) <= 0x7fffffff):
            device["reported_rev"] = int(rev)
        elif rev is not None:
            # A cold boot (-1) differs from an omitted rev for legacy OTA.
            # A malformed report likewise cannot acknowledge any revision.
            rev = "-1"
        trial = factory_test.for_sync(device["mac"], device.get("reported_rev"), g("ack"))
        # A trial owns its own revision and queue. Unchanged polls can use
        # the same compact response as buyer devices, including command ACKs.
        with store.temporary_profile(trial["profile"] if trial else None):
            if trial:
                store.check_alarms()
            payload = store.snapshot(rev, i18n.device_payload(store.current()["locale"]),
                                     acknowledged=acknowledged, ack=g("ack"), reported_firmware=g("fw"), force_full=force_full)
        device_key = store.current()["device"]["mac"]
        if payload.get("cmd_alert") and payload.get("cmd_id"):
            recent = _delivered_alerts.setdefault(device_key, {})
            recent[payload["cmd_id"]] = payload["cmd_alert"]
            if len(recent) > 4:
                del recent[next(iter(recent))]
        report = _delivered_alerts.get(device_key, {}).get(g("alert_playing"))
        if report and g("alert_elapsed").isascii() and g("alert_elapsed").isdigit() and len(g("alert_elapsed")) <= 5:
            _playing_alerts[device_key] = (time.monotonic(), int(g("alert_elapsed")), report)
        else:
            _playing_alerts.pop(device_key, None)
        if payload.get("cmd") and not acknowledged:
            store.log_event({"type": "cmd_sent", "cmd": payload["cmd"]})
        if dev_page in page_layout.ALL:
            store.current()["device"]["page"] = dev_page
            if dev_page == "market" and re.fullmatch(r"[0-4]", g("market_index")):
                device["market_index"] = int(g("market_index"))
            else:
                device.pop("market_index", None)
        if diag:
            store.current()["device"]["diag"] = diag
        if diag.get("rssi"):
            store.current()["device"]["rssi"] = int(diag["rssi"])
        SYNC_LOG.append({
            "t": time.time(), "mac": mac, "ip": self._client_ip(),
            "ua": (self.headers.get("User-Agent") or "")[:60],
            "rev_in": rev if "reported_rev" in device else None, "rev_srv": payload.get("rev"),
            "changed": bool(payload.get("changed")), "page": dev_page,
            "server_page": store.current()["pages"]["current"], "diag": diag,
        })
        payload = copy.deepcopy(payload)
        i18n.localize_device_data(payload)
        credential = self.headers.get("X-TFX-Device-Key")
        if g("pairing") == "1" and credential and not app_db.DEMO:
            pairing_mode = g("offline_pairing")
            setup_code = (device_access.setup_pairing_code(credential, short=pairing_mode == "2")
                          if pairing_mode in ("1", "2") else None)
            pairing = app_db.transfer_code(device_key, g("transfer")) if g("transfer") else None
            if pairing:
                payload["pairing_transfer"] = True
            else:
                pairing = app_db.ensure_bind_code(device_key, short=True, setup_code=setup_code) or {}
            payload["pairing_code"] = pairing.get("code", "")
            payload["pairing_expires"] = pairing.get("expires", 0)
            payload["pairing_bound"] = bool(pairing.get("bound"))
        factory_test.overlay(payload, trial)
        return payload

    def _device_sync(self, qs):
        """一次完整同步。调用方需持有 LOCK。"""
        self._device_touch(qs)
        return self._device_snapshot(qs)

    # ---------- GET ----------
    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.end_headers()

    def do_GET(self):
        store.select_device()
        try:
            with ExitStack() as self._scope:
                self._do_get()
        except store.OwnershipChanged:
            self._json({"ok": False, "error": "Device ownership changed."}, 403)
        except Exception:
            import traceback
            traceback.print_exc()
            try:
                self._json({"ok": False, "error": "Something went wrong on the server. Please try again."}, 500)
            except Exception:
                pass

    _next_identity_log = 0.0

    def _select_hardware(self, mac, allow_legacy_market=False):
        with self._locked_reply() as reply:
            peer = self._client_ip()
            if not mac and allow_legacy_market:
                known = _peer_devices.get(peer, set())
                if len(known) == 1:
                    mac = next(iter(known))
            try:
                mac = store.normalize_mac(mac)
            except ValueError:
                reply({"ok": False, "error": "A device MAC address is required."}, 400)
                return False
            keys = self.headers.get_all("X-TFX-Device-Key", [])
            registry = os.path.join(os.path.dirname(store.STATE_FILE), "device-keys")
            if not app_db.DEMO and (len(keys) > 1 or not device_access.authorized(registry, mac, keys[0] if keys else None)):
                now = time.monotonic()
                if now >= Handler._next_identity_log:
                    Handler._next_identity_log = now + 30
                    print("[device] authentication refused; header count:", len(keys), flush=True)
                reply({"ok": False, "error": "Device authentication failed."}, 401)
                return False
            store.select_device(mac)
            if not allow_legacy_market and not keys:
                _peer_devices.setdefault(peer, set()).add(mac)
        return True

    def _admin_state(self):
        """Freeze one authorized device revision. Render the view after unlocking."""
        with LOCK:
            agent_hooks.expire()
            store.tick_timers()
            store.check_alarms()
            private = ("cmd", "legacy_unconfirmed", "alert_announced", "alert_item",
                       "_quiet_active", "_page_revision", "_firmware_update", "_agent_link")
            fields = {key: value for key, value in store.current().items() if key not in private}
            prefs = store.market_preferences()
            observed = time.time()
            t = store.local_struct(observed)
            fields.update(market=prefs["market"], market_symbols=prefs["watchlist"],
                          market_settings=prefs["settings"], market_clock_active=prefs["clock_active"],
                          server_time=int(observed))
            s = copy.deepcopy(fields)
            playing = copy.deepcopy(_playing_alerts.get(s["device"]["mac"]))

        s["local"] = {"year": t.tm_year, "month": t.tm_mon, "day": t.tm_mday,
                      "hour": t.tm_hour, "minute": t.tm_min, "second": t.tm_sec,
                      "weekday": t.tm_wday}
        s["calendar"] = store.calendar_grid(t)
        s["device"].setdefault("reminders", False)
        s["device"].setdefault("local_reminders", False)
        s["next_reminder"] = reminders.next_item(s, s["server_time"])
        s["quiet_active"] = reminders.quiet_now(s, s["server_time"])
        if s["quiet"]["meeting_until"] <= s["server_time"]:
            s["quiet"]["meeting_until"] = 0
        if playing:
            age = time.monotonic() - playing[0]
            if age < 6:
                s["alert_playback"] = {**playing[2], "elapsed_ms": playing[1] + int(age*1000)}
        seen = s["device"].get("last_seen")
        s["device_online"] = app_db.display_online(seen, observed)
        s["sync_delayed"] = s["device_online"] and observed - seen >= 15
        s["weather"] = store.display_weather(s)
        preview = {k: copy.deepcopy(s.get(k)) for k in ("locale", "weather", "timers", "next_reminder")}
        i18n.localize_device_data(preview)
        s["preview"] = preview
        s["locales"] = [{"id": k, "name": i18n.T[k]["name"]} for k in i18n.LOCALES]
        s["zones"] = i18n.COMMON_ZONES
        s["offset_label"] = geo.offset_label(s["location"].get("utc_offset", 0))
        s["face"] = s.get("face", "flip")
        s["faces"] = i18n.faces_payload(s["locale"])
        s["backend_url"] = "http://%s:%d/api/v1" % (_lan_ip(), PORT)
        return s

    def _do_get(self):
        parsed = urllib.parse.urlparse(self.path)
        path, qs = parsed.path, urllib.parse.parse_qs(parsed.query)
        if path.startswith("/api/"):
            path = path.rstrip("/")

        if path in ("/api/v1/device/wait", "/api/v1/device/sync", "/api/v1/device/market"):
            if not self._select_hardware((qs.get("mac") or [""])[0], path.endswith("/market")):
                return

        if path.startswith("/api/v1/auth/"):
            obj, code = api_auth.handle_get(path, qs, self.headers)
            self._json(obj, code)
            return

        if path.startswith("/api/v1/device/voice/"):
            try:
                offset = int((qs.get("offset") or ["0"])[0])
                chunk, total = voice.read_chunk(path.rsplit("/", 1)[-1], offset)
            except ValueError:
                self._json({"error": "invalid clip or offset"}, 400)
                return
            except FileNotFoundError:
                self._json({"error": "clip unavailable"}, 404)
                return
            self.send_response(200)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Length", str(len(chunk)))
            self.send_header("X-Voice-Size", str(total))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(chunk)
            return

        if path == "/api/v1/device/bindcode":
            acct = self._principal()
            if acct and acct["role"] != "owner":
                self._json({"ok": False, "error": "Administrator access is required."}, 403)
            elif acct:
                mac = self._select_control_device(acct, qs)
                if mac:
                    self._json({"ok": True, "mac": mac, "bind": app_db.ensure_bind_code(mac)})
            return

        if path.startswith("/api/v1/mch/"):
            self._merchant(path, qs)
            return

        if path == "/api/v1/portal/accounts":
            if not app_db.DEMO:
                self._json({"ok": False, "error": "The demo endpoint is disabled."}, 403)
                return

        if path == "/api/v1/portal/bind":
            self._json({"ok": False, "error": "Use POST to pair a device."}, 405, allow="POST")
            return

        if path.startswith("/api/v1/portal/"):
            acct = None
            if not app_db.DEMO:
                acct = api_auth.current(self.headers)
                if not acct:
                    self._json({"ok": False, "error": "Please sign in."}, 401)
                    return
            obj, code = api_portal.handle_get(path, qs, acct)
            if path == "/api/v1/portal/me" and qs.get("bootstrap") == ["1"] and code == 200:
                # Demo selects a sample account independently of any signed-in identity.
                who = api_auth.current(self.headers) if app_db.DEMO else acct
                obj = {**obj, "who": api_auth.identity_payload(who)}
            self._json(obj, code)
            return

        if path == "/api/v1/health":
            self._json({"ok": True, "service": "altermater", "version": "2.0",
                        "mode": "demo" if app_db.DEMO else "prod",
                        "uptime": int(time.time() - STARTED),
                        "locale": store.current()["locale"],
                        "device_last_seen": store.current()["device"].get("last_seen")})
            return

        if path == "/api/v1/i18n":
            loc = (qs.get("locale") or [store.current()["locale"]])[0]
            self._json({
                "locale": loc,
                "locales": [{"id": k, "name": i18n.T[k]["name"]} for k in i18n.LOCALES],
                "web": i18n.get(loc, "web"),
                "device": i18n.device_payload(loc),
                "zones": i18n.COMMON_ZONES,
                "faces": i18n.faces_payload(loc),
            })
            return

        if path.startswith("/api/v1/admin/") and not self._authorize_control(path, qs):
            return

        # 长轮询：请求挂住最多 28 秒，rev 一变立刻回；期间连接不空闲，Cloudflare 不会断
        if path == "/api/v1/device/wait":
            try:
                rev0 = int((qs.get("rev") or ["0"])[0])
            except Exception:
                rev0 = 0
            try:
                tmo = float((qs.get("t") or ["25"])[0])
            except Exception:
                tmo = 25.0
            tmo = max(1.0, min(28.0, tmo))
            with LOCK:
                self._device_touch(qs)
                capable = qs.get("cap") == ["ack1"] and qs.get("reminders") == ["1"]
                layout_capable = qs.get("page_layout") == ["1"]
                changed = store.negotiate_page_layout(layout_capable)
                changed = store.negotiate_reminders(capable) or changed
                rev0 = factory_test.wait_revision(store.current()["device"]["mac"], rev0)
            if not changed:
                store.wait_change(rev0, tmo)
            with LOCK:
                device = store.current()["device"]
                if bool(device.get("reminders")) != capable or bool(device.get("page_layout")) != layout_capable:
                    # A request from the previous firmware may still be waiting
                    # when its replacement starts syncing. Never undo that handoff.
                    payload = {"changed": False, "rev": store.current()["rev"], "server_time": store.now_ts()}
                else:
                    payload = self._device_snapshot(qs, force_full=changed)
            self._json(payload)
            return

        if path == "/api/v1/admin/alert/counties":
            try:
                state_code = (qs.get("state") or [""])[0]
                result = {"counties": alerts.counties(state_code)} if state_code else {"states": alerts.STATES}
            except ValueError as exc:
                self._json({"ok": False, "error": str(exc)}, 400)
                return
            except Exception:
                self._json({"ok": False, "error": "The NWS county directory is temporarily unavailable."}, 502)
                return
            self._json({"ok": True, **result})
            return

        if path == "/api/v1/admin/market/probe":
            self._json({"ok": True, "probe": market.probe()})
            return

        if path == "/api/v1/admin/market/search":
            q = (qs.get("q") or [""])[0].strip()
            if len(q) > 80:
                self._json({"ok": False, "error": "Search text is too long."}, 400)
                return
            try:
                items = market.search_stock(q) if q else []
            except Exception:
                self._json({"ok": False, "error": "Symbol search is temporarily unavailable."}, 502)
                return
            self._json({"ok": True, "items": items})
            return

        if path == "/api/v1/device/sync":
            with LOCK:
                payload = self._device_sync(qs)
            self._json(payload)
            return
        if path == "/api/v1/device/market":
            with LOCK:
                profile = factory_test.display_profile(store.current()["device"]["mac"])
                with store.temporary_profile(profile):
                    payload = store.market_payload((qs.get("rev") or [None])[0], v2=qs.get("v") == ["2"],
                                                   five=qs.get("slots") == ["5"])
            self._json(payload)
            return

        if path == "/api/v1/admin/state":
            self._json(self._admin_state())
            return

        with self._locked_reply() as reply:
            if path == "/api/v1/admin/market/preferences":
                reply(store.market_preferences())
                return

            if path == "/api/v1/admin/firmware":
                reply(*_firmware_response())
                return

            if path == "/api/v1/admin/debug/sync":
                mac = store.current()["device"]["mac"]
                reply({"ok": True, "log": [row for row in SYNC_LOG if row["mac"] == mac][-40:]})
                return

            if path == "/api/v1/admin/events":
                events = collections.deque(maxlen=80)
                mac = store.current()["device"]["mac"]
                if os.path.exists(store.EVENT_LOG):
                    with open(store.EVENT_LOG, encoding="utf-8") as f:
                        for line in f:
                            try:
                                event = json.loads(line)
                            except ValueError:
                                continue
                            if event.get("mac") == mac:
                                events.append(event)
                reply(list(reversed(events)))
                return

        if path == "/api/v1/device/fw":
            self._json(_firmware_manifest())
            return

        if path == "/api/v1/public/status":
            s = store.current()
            d = s.get("device") or {}
            # 内存里的 last_seen 重启即丢，门户用库里的，免得一重启就显示离线
            row = app_db.one("SELECT fw, last_seen FROM devices ORDER BY last_seen DESC LIMIT 1") or {}
            seen = max(d.get("last_seen") or 0, row.get("last_seen") or 0)
            self._json({
                "ok": True,
                "device_online": app_db.display_online(seen, time.time()),
                "last_seen": int(seen or 0),
                # 库里更权威（服务重启后内存是空的）
                "fw": (row.get("fw") or d.get("fw") or "").replace("tfx1-", "v"),
                "faces": len(i18n.faces_payload(s["locale"]) or []),
                "uptime": int(time.time() - STARTED),
            })
            return

        # Skip downloading the dashboard for signed-out visitors. A cookie is
        # only a hint here: portal APIs always authenticate the actual session.
        if path in ("/", "/index.html", "/portal/") and not app_db.DEMO and not auth.session_token(self.headers):
            self.send_response(302)
            # A fixed same-origin target, without a fragment, preserves the browser's hash.
            self.send_header("Location", "/portal/login.html" + ("?" + parsed.query if parsed.query else ""))
            self.send_header("Cache-Control", "private, no-store")
            self.send_header("Vary", "Cookie")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return

        if path in ("/portal", "/admin", "/dev"):
            self.send_response(308)
            self.send_header("Location", path + "/" + ("?" + parsed.query if parsed.query else ""))
            self.send_header("Content-Length", "0")
            self.end_headers()
            return

        self._static(path)

    # ---------- POST ----------
    def do_POST(self):
        store.select_device()
        try:
            with ExitStack() as self._scope:
                self._do_post()
        except store.OwnershipChanged:
            self._json({"ok": False, "error": "Device ownership changed."}, 403)
        except Exception:
            import traceback
            traceback.print_exc()
            try:
                self._json({"ok": False, "error": "Something went wrong on the server. Please try again."}, 500)
            except Exception:
                pass

    def _do_post(self):
        parsed = urllib.parse.urlparse(self.path)
        path, qs = parsed.path.rstrip("/"), urllib.parse.parse_qs(parsed.query)
        if path == "/api/v1/device/usb-reset":
            grants = getattr(self.server, "usb_reset", None)
            if (not grants or app_db.DEMO or not self._secure_cookie() or self.path != path
                    or self.headers.get("Origin") or self.headers.get_content_type() != "application/json"
                    or not re.fullmatch(r"[0-9]{1,4}", self.headers.get("Content-Length", ""))
                    or int(self.headers["Content-Length"]) > 1024):
                self.close_connection = True
                self._json({"ok": False, "error": "unavailable"}, 403)
                return
            request = self._body()
            if request is not None:
                self._json(*grants.http(request, self._client_ip()))
            return
        body = self._body()
        if body is None:
            return

        if path == "/api/v1/agent/status":
            keys = self.headers.get_all("Authorization", [])
            self._json(*agent_hooks.report(keys[0] if len(keys) == 1 else None, body))
            return

        if path in ("/api/v1/agent/desktop/start", "/api/v1/agent/desktop/exchange", "/api/v1/agent/desktop/status"):
            if app_db.DEMO:
                self._json({"ok": False, "error": "Pairing is unavailable in demo mode."}, 403)
                return
            keys = self.headers.get_all("Authorization", [])
            key = keys[0] if len(keys) == 1 else None
            if path.endswith("/status"):
                result = desktop_relay.report(key, body)
            else:
                handler = desktop_relay.start if path.endswith("/start") else desktop_relay.exchange
                result = handler(key, body, self._client_ip())
            self._json(*result)
            return

        if path in ("/api/v1/device/event", "/api/v1/device/heartbeat"):
            if not self._select_hardware(body.get("mac")):
                return

        if path.startswith("/api/v1/auth/"):
            r = api_auth.handle_post(path, body, self.headers, client_ip=self._client_ip(), bootstrap_local=self._bootstrap_local(), secure_cookie=self._secure_cookie())
            obj, code = r[0], r[1]
            self._json(obj, code, r[2] if len(r) > 2 else None)
            return

        if path == "/api/v1/device/bindcode":
            self._json({"ok": False, "error": "Use GET to look up a pairing code."}, 405, allow="GET")
            return

        if path.startswith("/api/v1/mch/"):
            self._merchant(path, qs, body)
            return

        if path == "/api/v1/portal/bind":
            with LOCK:
                r = api_auth.handle_post(path, body, self.headers, client_ip=self._client_ip(), secure_cookie=self._secure_cookie())
                if r[0].get("device"):
                    mac = r[0]["device"]["mac"]
                    factory_test.revoke(mac)
                    _playing_alerts.pop(mac, None)
                    _delivered_alerts.pop(mac, None)
            self._json(r[0], r[1], r[2] if len(r) > 2 else None)
            return

        if path.startswith("/api/v1/portal/"):
            acct = None
            if not app_db.DEMO:
                acct = api_auth.current(self.headers)
                if not acct:
                    self._json({"ok": False, "error": "Please sign in."}, 401)
                    return
            obj, code = api_portal.handle_post(path, body, acct, qs)
            self._json(obj, code)
            return

        if path.startswith("/api/v1/admin/") and not self._authorize_control(path, qs, body):
            return

        with self._locked_reply() as reply:
            s = store.current()

            if path == "/api/v1/admin/firmware":
                reply(*_firmware_response(push=True, body=body))
                return

            if path == "/api/v1/device/event":
                store.log_event(body)
                if isinstance(body.get("type"), str) and body["type"].startswith("ota_"):
                    if firmware_update.event(s, body, store.now_ts()):
                        store.bump("firmware:event")
                kind = body.get("type")
                if kind in ("face_change", "page_change"):
                    face = body.get("face")
                    rev = body.get("rev")
                    if factory_test.test_revision(rev):
                        reply({"ok": True})
                        return
                    stale = rev is not None and (type(rev) is not int or rev < s.get("_page_revision", 0))
                    target = "clock" if kind == "face_change" else body.get("page")
                    pending = any(q["command"].startswith("PAGE:") and q["command"].split(":", 2)[1] != target
                                  for q in s["cmd"])
                    face_valid = kind != "face_change" or face in ("flip","analog","rings","minimal","modular","pixel")
                    if not stale and not pending and face_valid and target in s["pages"]["display_order"]:
                        changed = s["pages"]["current"] != target
                        s["pages"]["current"] = target
                        if kind == "face_change":
                            changed = changed or s["face"] != face
                            s["face"] = face
                        if changed:
                            store.bump(kind + ":device")
                # 注意：命令队列只由 /device/sync 与 /device/wait 消费。
                # 这里若也清空，设备随手上报一个事件就会把待执行命令吃掉。
                reply({"ok": True})
                return

            if path == "/api/v1/device/heartbeat":
                s["device"]["last_seen"] = store.now_ts()
                s["device"]["rssi"] = body.get("rssi", 0)
                reply({"ok": True})
                return

            if path == "/api/v1/admin/locale":
                loc = body.get("locale")
                if not isinstance(loc, str) or loc not in i18n.LOCALES:
                    reply({"ok": False, "error": "Unknown language."}, 400)
                    return
                if s["locale"] != loc:
                    s["locale"] = loc
                    store.bump("locale:" + loc)
                reply({"ok": True, "rev": s["rev"], "locale": s["locale"]})
                return

            if path == "/api/v1/admin/face":
                f = body.get("face")
                if f not in ("flip", "analog", "rings", "minimal", "modular", "pixel"):
                    reply({"ok": False, "error": "Unknown watch face."}, 400)
                    return
                # As for an explicit page request, a re-selection can supersede
                # a touch still in transit, even if our stored face is unchanged.
                changed = s["face"] != f
                s["face"] = f
                s["_page_revision"] = s["rev"] + 1
                store.bump("face:" + f)
                if changed:
                    _meter(store.current()["device"].get("mac", ""), switches=1, api_calls=1)
                reply({"ok": True, "rev": s["rev"], "face": s["face"]})
                return

            if path == "/api/v1/admin/agent":
                s["agent"].update({k: body[k] for k in
                                   ("state", "title", "detail", "slot", "elapsed_sec") if k in body})
                store.bump("agent")
                reply({"ok": True, "rev": s["rev"]})
                return

            if path in ("/api/v1/admin/page", "/api/v1/admin/pages"):
                try:
                    if not isinstance(body, dict):
                        raise ValueError("Invalid page settings.")
                    if path.endswith("/pages"):
                        if "display_order" not in body or set(body) - {"display_order", "expected_order"}:
                            raise ValueError("Provide the device's display page order.")
                        order = page_layout.validated_order(body["display_order"])
                        if "expected_order" in body:
                            expected = page_layout.validated_order(body["expected_order"])
                            current = s["pages"]["display_order"]
                            if current != expected and current != order:
                                reply({"ok": False, "error": "The display order changed elsewhere. Refresh and try again.",
                                            "rev": s["rev"], "pages": s["pages"]}, 409)
                                return
                        changed = store.set_pages({"display_order": order})
                    else:
                        index = body.get("market_index")
                        if "market_index" in body and (
                                type(index) is not int or body.get("page") != "market"
                                or s["market_settings"]["layout"] != "detail"
                                or (firmware_update.version(s["device"].get("fw")) or ()) < (0,4,18)
                                or not 0 <= index < min(5, len(market.normalize_watchlist(s["market_symbols"])))):
                            raise ValueError("Select a saved market page on a display running 0.4.18 or later.")
                        changed = store.set_pages({"current": body.get("page")}, market_index=index)
                except ValueError as e:
                    reply({"ok": False, "error": str(e)}, 400)
                    return
                if changed:
                    store.bump("pages" if path.endswith("/pages") else "page:" + body["page"])
                    _meter(s["device"].get("mac", ""), switches=1, api_calls=1)
                reply({"ok": True, "rev": s["rev"], "pages": s["pages"]})
                return

            if path == "/api/v1/admin/patch":
                settings = body.get("settings", {})
                if (not isinstance(settings, dict)
                        or any(type(settings[k]) is not int or not 0 <= settings[k] <= 100
                               for k in ("brightness", "volume") if k in settings)
                        or ("color_scheme" in settings and settings["color_scheme"] not in ("cn", "us"))
                        or ("night_mode" in settings and type(settings["night_mode"]) is not bool)):
                    reply({"ok": False, "error": "Invalid device settings."}, 400)
                    return
                if "pages" in body:
                    try:
                        store.set_pages(body["pages"])
                    except ValueError as e:
                        reply({"ok": False, "error": str(e)}, 400)
                        return
                for key in ("settings", "clock", "weather", "agent"):
                    if isinstance(body.get(key), dict):
                        s.setdefault(key, {}).update(body[key])
                if body.get("time_format") in ("12h", "24h"):
                    s["time_format"] = body["time_format"]
                store.bump("patch")
                _meter(store.current()["device"].get("mac", ""), switches=1, api_calls=1)
                reply({"ok": True, "rev": s["rev"]})
                return

            if path == "/api/v1/admin/todos":
                if "expected" in body and body["expected"] != s["todos"]:
                    reply({"ok": False, "error": "The list changed elsewhere. Reload before editing."},409)
                    return
                rows = body.get("todos")
                if not isinstance(rows, list) or len(rows) > 100 or any(
                    not isinstance(row, dict) or not isinstance(row.get("text"), str)
                    or not row["text"].strip() or len(row["text"]) > 160 or type(row.get("done", False)) is not bool
                    for row in rows
                ):
                    reply({"ok": False, "error": "Save up to 100 tasks, each 1–160 characters long."}, 400)
                    return
                if len(json.dumps(rows, ensure_ascii=False).encode("utf-8")) > 8192:
                    reply({"ok": False, "error": "The task list is too large for the display. Shorten the task text."}, 400)
                    return
                s["todos"] = rows
                store.bump("todos")
                reply({"ok": True, "rev": s["rev"], "todos": s["todos"]})
                return

            if path == "/api/v1/admin/quiet":
                try:
                    s["quiet"] = reminders.quiet_update(s["quiet"], body, store.now_ts())
                except ValueError as e:
                    reply({"ok": False, "error": str(e)}, 400)
                    return
                store.bump("quiet")
                reply({"ok": True, "rev": s["rev"], "quiet": s["quiet"]})
                return

            if path == "/api/v1/admin/alarm":
                act = body.get("action")
                if act == "add":
                    if len(s["alarms"]) >= reminders.MAX_ALARMS:
                        reply({"ok": False, "error": "You can add up to 16 alarms."}, 400)
                        return
                    try:
                        alarm = reminders.new_alarm(body, s["alarms"])
                    except ValueError as e:
                        reply({"ok": False, "error": str(e)}, 400)
                        return
                    s["alarms"].append(alarm)
                elif act in ("delete", "toggle"):
                    alarm = next((a for a in s["alarms"] if a.get("id") == body.get("id")), None)
                    if not alarm:
                        reply({"ok": False, "error": "Alarm not found."}, 404)
                        return
                    if act == "delete":
                        store.cancel_reminders("alarm", alarm["id"])
                        s["alarms"].remove(alarm)
                    else:
                        enabled = body.get("enabled")
                        if type(enabled) is not bool:
                            reply({"ok": False, "error": "Specify whether the alarm is enabled."}, 400)
                            return
                        if enabled and not alarm.get("enabled") and sum(bool(a.get("enabled")) for a in s["alarms"]) >= reminders.MAX_ALARMS:
                            reply({"ok": False, "error": "You can enable up to 16 alarms."}, 400)
                            return
                        if not enabled:
                            store.cancel_reminders("alarm", alarm["id"])
                        alarm["enabled"] = enabled
                elif act == "stop":
                    store.cancel_reminders("alarm")
                    s["alarm_active"] = None
                else:
                    reply({"ok": False, "error": "Unknown alarm action."}, 400)
                    return
                store.bump("alarm:" + act)
                reply({"ok": True, "rev": s["rev"], "alarms": s["alarms"],
                            "alarm": s.get("alarm_active")})
                return

            if path == "/api/v1/admin/timer":
                action = body.get("action", "start")
                timers = s["timers"]
                store.tick_timers()
                active = sum(bool(t.get("running")) for t in timers)
                if action == "start":
                    total = body.get("total_sec", 1500)
                    if (isinstance(total, bool) or not re.fullmatch(r"[0-9]{1,9}", str(total))
                            or int(total) < 1 or not isinstance(body.get("label", ""), str)):
                        reply({"ok": False, "error": "Enter a valid countdown duration and name."}, 400)
                        return
                    if active >= reminders.MAX_RUNNING:
                        reply({"ok": False, "error": "You can run up to 8 timers at once."}, 400)
                        return
                    timers.append({"id": reminders.new_id(timers), "label": body.get("label", "Focus"),
                                   "total_sec": int(total), "remain_sec": int(total), "running": True,
                                   "started_at": store.now_ts()})
                elif action in ("pause", "resume", "reset", "remove") and timers:
                    t = next((item for item in timers if item["id"] == body["id"]),None) if "id" in body else timers[-1]
                    if t is None:
                        reply({"ok":False,"error":"This timer is no longer available."},409)
                        return
                    if action in ("reset", "pause", "remove"):
                        store.cancel_reminders("timer", t["id"])
                    if action == "remove":
                        timers.remove(t)
                    elif action == "pause":
                        t["remain_sec"] = t.get("live_remain", t["remain_sec"])
                        t["running"] = False
                        t.pop("started_at", None)
                        t.pop("completed_deadline", None)
                    elif action == "resume":
                        if not t["running"] and t["remain_sec"] > 0:
                            if active >= reminders.MAX_RUNNING:
                                reply({"ok": False, "error": "You can run up to 8 timers at once."}, 400)
                                return
                            t["started_at"] = store.now_ts()
                            t["running"] = True
                            t.pop("completed_deadline", None)
                    else:
                        t["remain_sec"] = t["live_remain"] = t["total_sec"]
                        t["running"] = False
                        t.pop("started_at", None)
                        t.pop("completed_deadline", None)
                elif action == "clear":
                    store.cancel_reminders("timer")
                    s["timers"] = []
                else:
                    reply({"ok": False, "error": "Timer not found or action unavailable."}, 400)
                    return
                store.bump("timer:" + action)
                reply({"ok": True, "rev": s["rev"], "timers": s["timers"]})
                return

            if path == "/api/v1/admin/timezone":
                off, city = body.get("utc_offset"), body.get("city")
                zone = body.get("tz_id")
                if "tz_id" in body:
                    try:
                        if off is not None or city is not None:
                            raise ValueError("Choose a region or a fixed offset.")
                        off = geo.named_offset(zone)
                    except ValueError as exc:
                        reply({"ok": False, "error": str(exc)},400)
                        return
                if city is not None and (not isinstance(city, str) or not city.strip() or len(city) > 128):
                    reply({"ok": False, "error": "Enter a valid city name."}, 400)
                    return
                if off is not None:
                    try:
                        s["location"]["utc_offset"] = reminders.utc_offset(off)
                    except ValueError as e:
                        reply({"ok": False, "error": str(e)}, 400)
                        return
                    s["location"].update(tz_id=zone or "",tz_abbr="",tz_manual=True)
                if city is not None:
                    s["location"]["city"] = city.strip()
                if off is not None or city is not None:
                    store.bump("tz:manual")
                reply({"ok": True, "rev": s["rev"], "location": s["location"],
                            "offset_label": geo.offset_label(s["location"]["utc_offset"])})
                return

            if path == "/api/v1/admin/weather/unit":
                unit = body.get("unit")
                if unit not in ("F", "C"):
                    reply({"ok": False, "error": "Choose °C or °F."}, 400)
                    return
                if s.get("temperature_unit") != unit:
                    s["temperature_unit"] = unit
                    store.bump("weather:unit")
                reply({"ok": True, "weather": store.display_weather(s)})
                return

            if path == "/api/v1/admin/chime":
                ch = dict(s.get("chime") or {"enabled": False, "volume": 60,
                                             "preset": "westminster"})
                if "mode" in body:
                    if body["mode"] not in ("voice", "tone"):
                        reply({"error": "Invalid playback mode."}, 400)
                        return
                    ch["mode"] = body["mode"]
                if body.get("enabled") is not None:
                    ch["enabled"] = bool(body["enabled"])
                if body.get("volume") is not None:
                    try:
                        ch["volume"] = max(0, min(100, int(body["volume"])))
                    except (ValueError, TypeError, OverflowError):
                        reply({"ok": False, "error": "Invalid volume."}, 400)
                        return
                if body.get("preset") in ("westminster", "bigben", "school",
                                          "digital", "marimba"):
                    ch["preset"] = body["preset"]
                s["chime"] = ch
                if body.get("test"):
                    store.enqueue("CHIME:" + ch["preset"], expires=time.time()+90)
                store.bump("chime:test" if body.get("test") else "chime")
                reply({"ok": True, "chime": ch})
                return

            if path == "/api/v1/admin/command":
                cmd = body.get("cmd")
                if cmd not in ("SELFTEST", "REBOOT"):
                    reply({"ok": False, "error": "This device doesn't support that command."}, 400)
                    return
                ident = store.enqueue(cmd)
                store.bump("cmd:" + cmd)
                reply({"ok": True, "queued": True, "id": ident})
                return

        if path == "/api/v1/admin/alert/preview":
            with self._locked_reply() as reply:
                if not s["device"].get("speech") or not app_db.display_online(s["device"].get("last_seen"), time.time()):
                    reply({"error": "Connect a device running firmware with English speech support."}, 409)
                    return
                item = s["alert_item"]
            try:
                ident = _queue_alert(item, preview=True)
            except (RuntimeError, OSError):
                self._json({"error": "Speech synthesis is temporarily unavailable. Please try again later."}, 503)
                return
            if not ident:
                self._json({"error": "There is no active alert to play. Refresh and try again."}, 409)
                return
            self._json({"ok": True, "id": ident})
            return

        if path == "/api/v1/admin/alert/region":
            try:
                pref = alerts.preference(body)
            except ValueError as exc:
                self._json({"ok": False, "error": str(exc)}, 400)
                return
            except Exception:
                self._json({"ok": False, "error": "The NWS county directory could not be verified. Please try again later."}, 502)
                return
            with LOCK:
                if pref != s["alert_region"]:
                    s["alert_region"] = pref
                    _reset_alert(s)
                    store.bump("alert:region")
            self._json({"ok": True, "alert_region": pref})
            return

        if path == "/api/v1/admin/alert/refresh":
            try:
                res = _fetch_alert()
            except Exception:
                self._json({"ok": False, "error": "Could not retrieve alerts from the NWS."}, 502)
                return
            if res is None:
                self._json({"ok": False, "error": "The region or alert data changed. Check the current status."}, 409)
                return
            self._json({"ok": True, "alert": alerts.summarize(res), "count": len(res["items"])})
            return

        if path == "/api/v1/admin/market/preferences":
            self._json(*_update_market_preferences(body))
            return

        if path in ("/api/v1/admin/market/range", "/api/v1/admin/market/watchlist"):
            patch = {"range": body.get("range")} if path.endswith("/range") else {"watchlist": body.get("symbols")}
            payload, status = _update_market_preferences(patch)
            if status == 200:
                payload = {"ok": True, "market": payload["market"], "range": payload["range"], "symbols": payload["watchlist"]}
            self._json(payload, status)
            return

        if path in ("/api/v1/admin/geo/search", "/api/v1/admin/geo/suggest"):
            limit = 6 if path.endswith("/suggest") else 60
            allowed, wait = ratelimit.hit(path + ":" + s["device"]["mac"], limit, 60, 30)
            if not allowed:
                self._json({"ok": False, "error": "Please wait before searching again.", "retry_after": wait}, 429)
                return
            try:
                if path.endswith("/suggest"):
                    address = self._client_ip()
                    if "ip" in body:
                        address = geo._public_ip(body["ip"]) if isinstance(body["ip"], str) else ""
                        if not address:
                            self._json({"ok":False,"error":"Enter a public IPv4 or IPv6 address."},400)
                            return
                    rows = geo.suggest(address)
                else:
                    rows = geo.search(body.get("query"), body.get("mode", "city"))
                self._json({"ok": True, "results": geo.choices(s["device"]["mac"], rows)})
            except (ValueError, TypeError):
                self._json({"ok": False, "error": "Check your city or postal code."}, 400)
            except Exception:
                self._json({"ok": False, "error": "Location service unavailable. Try again shortly."}, 502)
            return

        if path == "/api/v1/admin/location":
            if "choice" in body:
                info = geo.selected(s["device"]["mac"], body["choice"])
                if not info:
                    self._json({"ok": False, "error": "This result expired. Search again."}, 409)
                    return
            else:
                name = body.get("city")
                name = name.strip() if isinstance(name, str) else ""
                if not name or len(name) > 128:
                    self._json({"ok": False, "error": "empty city"}, 400)
                    return
                info = geo.geocode(name)
            if not info:
                self._json({"ok": False, "error": "not found"}, 404)
                return
            with self._locked_reply() as reply:
                if s is not store.current():
                    reply({"ok": False, "error": "Device ownership changed."}, 403)
                    return
                old_target = alerts.target(s)
                if body.get("keep_timezone") is True:
                    info.update({k: s["location"].get(k) for k in ("tz_id", "utc_offset", "tz_abbr")})
                    info.update(tz_manual=True)
                s["location"] = {**store.DEFAULT_STATE["location"], **info}
                s["weather"] = dict(store.DEFAULT_STATE["weather"])
                if alerts.target(store.current()) != old_target:
                    _reset_alert(store.current())
                store.bump("location:manual")
            try:
                weather.refresh()
            except Exception as e:
                print("[weather] 刷新失败:", e)
            with self._locked_reply() as reply:
                if s is not store.current():
                    reply({"ok": False, "error": "Device ownership changed."}, 403)
                    return
                reply({"ok": True, "location": s["location"], "weather": store.display_weather(s)})
            return

        if path == "/api/v1/admin/geo/detect":
            ok, err = _geo_refresh(silent=False, force=True, ip=self._client_ip())
            self._json({"ok": ok, "error": err, "location": store.current()["location"]})
            return

        if path == "/api/v1/admin/weather/refresh":
            try:
                w = weather.refresh(body.get("city_code"))
                self._json({"ok": True, "weather": w})
            except Exception as e:
                self._json({"ok": False, "error": str(e)}, 502)
            return

        self._json({"error": "unknown endpoint"}, 404)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--host", default="0.0.0.0")
    ap.add_argument("--port", type=int, default=8080)
    ap.add_argument("--no-geo", action="store_true", help="启动时不自动识别 IP 位置")
    ap.add_argument("--demo", action="store_true", help="演示模式：灌种子数据并关闭登录")
    args = ap.parse_args()
    global PORT
    PORT = args.port
    app_db.set_demo(args.demo)
    runtime = os.environ.get("ALTERMATER_STATE_DIR") or BASE_DIR
    store.configure(os.path.join(runtime, "demo-state") if args.demo else runtime)

    _bootstrap()

    def weather_loop():
        last_attempt = {}
        while True:
            for mac in store.online_device_ids():
                try:
                    store.select_device(mac)
                    with LOCK:
                        if geo.refresh_offset(store.current()["location"]):
                            store.bump("timezone:dst")
                    if time.monotonic() < last_attempt.get(mac, 0) or not weather.refresh_due():
                        continue
                    last_attempt[mac] = time.monotonic() + 300
                    weather.refresh()
                except Exception as exc:
                    print("[weather]", mac, type(exc).__name__)
            time.sleep(60)

    def market_loop():
        while True:
            _market_wake.clear()
            started = time.monotonic()
            try:
                _refresh_markets()
            except Exception as exc:
                print("[market]", type(exc).__name__)
            _market_wake.wait(max(3, market_view.REFRESH_INTERVAL - (time.monotonic() - started)))

    def alert_loop():
        previous = {}
        while True:
            _poll_alerts(previous)
            time.sleep(15)

    threading.Thread(target=weather_loop, daemon=True).start()
    threading.Thread(target=market_loop, daemon=True).start()
    threading.Thread(target=alert_loop, daemon=True).start()
    monitor.start()

    if args.demo and not args.no_geo:
        threading.Thread(target=_geo_refresh, args=(True,), daemon=True).start()

    srv = ThreadingHTTPServer((args.host, args.port), Handler)
    if not args.demo and os.name == "posix" and hasattr(socket, "SO_PEERCRED"):
        try:
            from core import factory_reset
            srv.usb_reset = factory_reset.start(runtime, _last_touch, _last_min, _playing_alerts, _delivered_alerts)
        except Exception as exc:
            print("[factory reset disabled]", type(exc).__name__, flush=True)
    s = store.current()
    print("TF-X1 后台 v2 已启动（%s）" % ("演示模式 · 已灌种子数据、免登录" if args.demo else "正式模式 · 需登录"))
    print("  控制台    http://127.0.0.1:%d/" % args.port)
    print("  设备接口  http://%s:%d/api/v1/device/sync" % (args.host, args.port))
    print("  语言      %s" % s["locale"])
    print("  时区      %s (%s)" % (geo.offset_label(s["location"].get("utc_offset", 0)),
                                   s["location"].get("city") or "未定位"))
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止")
        srv.server_close()


if __name__ == "__main__":
    main()
