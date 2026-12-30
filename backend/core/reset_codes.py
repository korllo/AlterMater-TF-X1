"""Single-screen grants. Only the private workshop socket can issue a grant."""
import hashlib
import hmac
import re
import secrets
import time

import app_db
import ratelimit
from . import store

ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
CODE = re.compile("[" + ALPHABET + "]{20}")
NONCE = re.compile("[a-f0-9]{64}")
TICKET = re.compile("[a-f0-9]{48}")
MAC = re.compile("(?:[0-9A-F]{2}:){5}[0-9A-F]{2}")
TTL = 900
RECEIPT_TTL = 300
FIELDS = {
    "plan": {"op", "mac", "code", "request"},
    "check": {"op", "mac", "ticket", "proof"},
    "commit": {"op", "mac", "ticket"},
    "status": {"op", "mac", "ticket"},
}


def _hash(value):
    return hashlib.sha256(value.encode("ascii")).digest()


def _valid(pattern, value):
    return isinstance(value, str) and pattern.fullmatch(value) is not None


class Grants:
    def __init__(self, bench, refused):
        self.bench = bench
        self.refused = refused
        self.pending = {}
        self.receipts = {}

    def authorize(self, condition, reason="invalid_code"):
        if not condition:
            raise self.refused(reason)

    def prune(self):
        now = time.monotonic()
        for cache in (self.pending, self.receipts, self.bench.tickets):
            for key in list(cache):
                if cache[key]["until"] <= now:
                    del cache[key]

    def issue(self, mac):
        # Called exclusively from Bench.handle, with store.LOCK held.
        self.prune()
        self.authorize(mac not in self.bench.tickets, "busy")
        with app_db.transaction() as conn:
            identity, digest, _ = self.bench.inspect(mac, conn)
            conn.execute("INSERT INTO audit(actor,action,target,detail,ts,ip) VALUES(?,?,?,?,?,?)",
                         ("factory:usb", "device.reset_code", mac, "single use", app_db.now(), "local"))
        code = "".join(secrets.choice(ALPHABET) for _ in range(20))
        self.pending[mac] = dict(code=_hash(code), identity=identity, digest=digest, until=time.monotonic()+TTL)
        return dict(ok=True, mac=mac, code=code, expires_in=TTL, bound=bool(identity[1]))

    def exchange(self, mac, code, request):
        self.authorize(_valid(CODE, code) and _valid(NONCE, request))
        token = _hash(code)
        attempt = _hash(request)
        active = self.bench.tickets.get(mac)
        if active:
            # Only a retry of this exact request may recover a lost response.
            self.authorize(active.get("remote") == (token, attempt))
            return dict(ok=True, mac=mac, ticket=active["ticket"], bound=bool(active["identity"][1]))
        grant = self.pending.get(mac)
        self.authorize(grant and hmac.compare_digest(grant["code"], token))
        reply = self.bench.handle(dict(op="plan", mac=mac))
        prep = self.bench.tickets[mac]
        if (prep["identity"], prep["digest"]) != (grant["identity"], grant["digest"]):
            del self.bench.tickets[mac]
            raise self.refused("changed")
        prep["remote"] = token, attempt
        return reply

    def dispatch(self, msg):
        op, mac = msg.get("op"), msg.get("mac")
        self.authorize(isinstance(op, str) and FIELDS.get(op) == set(msg) and _valid(MAC, mac), "bad_request")
        self.prune()
        if op == "plan":
            return self.exchange(mac, msg["code"], msg["request"])
        ticket = msg["ticket"]
        self.authorize(_valid(TICKET, ticket), "expired")
        receipt = self.receipts.get(mac)
        if op in ("status", "commit") and receipt and hmac.compare_digest(receipt["token"], _hash(ticket)):
            # A retry after a dropped response can only READ the result. It
            # can never clear the next owner's data or repeat the transaction.
            result = self.bench.handle(dict(op="status", mac=mac))
            self.authorize(not result["bound"] and result.get("clean"), "changed")
            return dict(result, reset=True, profiles=receipt["profiles"])
        prep = self.bench.tickets.get(mac)
        self.authorize(prep and prep.get("remote") and hmac.compare_digest(ticket, prep["ticket"]), "expired")
        if op == "check":
            challenge = ("TF-X1 USB reset v1|" + mac + "|" + ticket).encode("ascii")
            proof = hmac.digest(bytes.fromhex(prep["digest"]), challenge, "sha256").hex()
            if not _valid(NONCE, msg["proof"]) or not hmac.compare_digest(proof, msg["proof"]):
                del self.bench.tickets[mac]
                raise self.refused("wrong_board")
            return self.bench.handle(dict(op="check", mac=mac, ticket=ticket, fingerprint=prep["digest"]))
        self.authorize(op == "commit" and prep["checked"], "not_checked")
        result = self.bench.handle(dict(op="commit", mac=mac, ticket=ticket))
        self.receipts[mac] = dict(token=_hash(ticket), until=time.monotonic()+RECEIPT_TTL,
                                  profiles=result["profiles"])
        return result

    def http(self, msg, peer):
        if app_db.DEMO or not isinstance(msg, dict):
            return {"ok": False, "error": "unavailable"}, 503
        if msg == {"op": "ping"}:
            return {"ok": True, "protocol": "usb-reset-1"}, 200
        limit = "usb-reset:" + peer
        if not ratelimit.hit(limit, 30, 60, 30)[0]:
            return {"ok": False, "error": "rate_limit"}, 429
        try:
            with store.LOCK:
                result = self.dispatch(msg)
        except self.refused as exc:
            return {"ok": False, "error": str(exc)}, 403
        except Exception as exc:
            print("[USB reset]", type(exc).__name__, flush=True)
            return {"ok": False, "error": "server_error"}, 503
        ratelimit.refund(limit)
        return result, 200
