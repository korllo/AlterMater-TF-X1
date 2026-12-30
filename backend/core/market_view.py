"""Watchlist presentation, data age, and the verified closed-market clock."""
import math
import time

from . import firmware_update, market_providers

DEFAULT = {"chart": "line", "layout": "list", "clock_on_close": False, "primary_symbol": ""}
_CHOICES = {"chart": ("line", "area", "candles"), "layout": ("list", "detail")}
_STATUS_TTL = 90
REFRESH_INTERVAL = 20
_RECENT_QUOTE = 120
_OPEN_CACHE_AFTER = 30 * 60
_CLOSED_CACHE_AFTER = 7 * 86400


def validate(settings, watchlist):
    if not isinstance(settings, dict) or settings.keys() - DEFAULT.keys():
        raise ValueError("Invalid market display settings.")
    result = {**DEFAULT, **settings}
    if any(result[key] not in choices for key, choices in _CHOICES.items()):
        raise ValueError("Choose a valid chart style and screen layout.")
    if type(result["clock_on_close"]) is not bool or not isinstance(result["primary_symbol"], str):
        raise ValueError("Invalid market clock settings.")
    if result["primary_symbol"] and result["primary_symbol"] not in {row["id"] for row in watchlist}:
        raise ValueError("Choose a primary symbol from the watchlist.")
    return result


def _display_quote(row, quote, now, updated):
    """Recompute age when read, even when the refresh worker has stopped."""
    if not quote or market_providers.number(quote.get("price")) is None:
        return {**row, "ticker": row["id"], "price": None, "state": "UNKNOWN",
                "state_verified": False, "quality": "unknown", "stale": True,
                "freshness": "unavailable", "age_sec": None, "quote_ts": None, "updated": 0}
    item = {**row, **quote}
    stamp = market_providers.epoch(quote.get("quote_ts"), now)
    fetched = market_providers.epoch(quote.get("updated", updated), now) or 0
    age = max(0, now - stamp) if stamp else None
    quality = quote.get("quality", "unknown")
    state = quote.get("state", "UNKNOWN")
    checked = market_providers.epoch(quote.get("state_checked_at", fetched), now) or 0
    verified = bool(quote.get("state_verified") is True and -5 <= now - checked <= _STATUS_TTL)
    closed = state == "CLOSED"
    expiry = _CLOSED_CACHE_AFTER if closed or quality == "eod" else _OPEN_CACHE_AFTER
    if (quote.get("stale") or not fetched or now - fetched > _STATUS_TTL
            or age is not None and age > expiry):
        freshness = "cached"
        verified = False
    elif closed:
        freshness = "closed"
    elif age is None:
        freshness = "unknown"
    elif age > _RECENT_QUOTE or quality in ("delayed", "eod"):
        freshness = "delayed"
    else:
        freshness = "fresh"
    # Old snapshots from pre-timestamp clients carried only a provider quality
    # flag. Keep their v2 wire format while exposing unknown freshness to the UI.
    if quality == "realtime" and quote.get("quote_kind") == "bar":
        quality = "unknown"
    elif quality == "realtime" and freshness != "fresh" and (
            "quote_ts" in quote or freshness != "unknown"):
        quality = "delayed" if freshness == "delayed" else "unknown"
    item.update(quote_ts=stamp, updated=fetched, state_verified=verified,
                quality=quality, stale=freshness == "cached", freshness=freshness, age_sec=age)
    return item


def snapshot(state, watchlist, now=None):
    """Keep chart ranges separate and report poll time independently of quotes."""
    now = int(time.time()) if now is None else now
    market = state["market"]
    if market.get("range") != state["market_range"]:
        market = {"updated": 0, "range": state["market_range"]}
    quotes = {item["id"]: item for item in market.get("symbols", ())
              if item.get("range", state["market_range"]) == state["market_range"]}
    updated = market_providers.epoch(market.get("updated"), now) or 0
    symbols = [_display_quote(item, quotes.get(item["id"]), now, updated) for item in watchlist]
    success = max((row["updated"] for row in symbols), default=0)
    fw = state.get("device", {}).get("fw") or ""
    usable = sum(not row["stale"] for row in symbols)
    return {**market, "updated": updated, "last_success_at": success,
            "server_time": now, "refresh_interval": REFRESH_INTERVAL,
            "firmware": fw, "supports_five": (firmware_update.version(fw) or ()) >= (0, 4, 18),
            "symbols": symbols, "ok": usable, "failed": len(symbols) - usable}


def clock_active(settings, watchlist, market, now):
    updated = market.get("updated") or 0
    if not settings["clock_on_close"] or not watchlist or not 0 <= now - updated <= _STATUS_TTL:
        return False
    primary = settings["primary_symbol"] or watchlist[0]["id"]
    quote = next((item for item in market["symbols"] if item["id"] == primary), None)
    return bool(quote and quote.get("state") == "CLOSED"
                and 0 <= now - (quote.get("updated") or updated) <= _STATUS_TTL
                and quote.get("state_verified") is True and not quote.get("stale"))


def screen_candles(rows, limit=30):
    valid = []
    for row in rows or ():
        if not isinstance(row, (list, tuple)) or len(row) < 5:
            continue
        stamp, opened, high, low, close = row[:5]
        if not all(type(value) in (float, int) and math.isfinite(value)
                   for value in (stamp, opened, high, low, close)):
            continue
        if stamp > 0 and low <= min(opened, close) <= max(opened, close) <= high:
            valid.append([int(stamp), opened, high, low, close])
    if len(valid) <= limit:
        return valid
    # Each reduced candle still covers that entire interval's high and low.
    result = []
    for i in range(limit):
        chunk = valid[i * len(valid) // limit:(i + 1) * len(valid) // limit]
        result.append([chunk[0][0], chunk[0][1], max(row[2] for row in chunk),
                       min(row[3] for row in chunk), chunk[-1][4]])
    return result
