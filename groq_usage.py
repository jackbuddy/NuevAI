"""Groq free-plan tracking: how much of each model's limit is used, what Groq itself reports, and when answers were cut off or degraded.

Three sources, because none is complete on its own:
  1. Our own analytics events (chat_answered carries model, prompt/completion tokens and the failed attempts): a ROLLING 24 hour view per model.
     Groq's daily limits are rolling, not "reset at midnight": a 429 says "try again in 40m", i.e. old tokens age out of a 24 hour window.
     This counts only what this site sent (evals and local runs that share the key are not in it), so it is a floor, labelled as such.
  2. Groq's response headers (x-ratelimit-*): requests per day and tokens per minute REMAINING, per model, straight from Groq. Kept in memory per
     process (a restart clears them) and refreshed by every answer and by the "Check now" button.
  3. Groq's 429 message, which states the limit that was hit, how much was used and when to retry ("on tokens per day (TPD): Limit 200000, Used
     199850, Requested 1200 ... try again in 6m22s"). That is the only place the real organisation-wide daily token count appears, so every
     cut-off is parsed and stored on the answer's attempt record.

Pure functions plus a small in-memory store. See test_groq_usage.py.
"""
import os
import re
import threading
import time
from collections import defaultdict
from datetime import datetime, timedelta, timezone

UTC = timezone.utc


def _env_int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, "") or default)
    except ValueError:
        return default


# Free plan, per model (organisation wide). Tokens per day is not in Groq's headers, so it is a setting: change the env var if Groq changes the plan.
LIMITS = {"tpd": _env_int("GROQ_LIMIT_TPD", 200_000), "tpm": _env_int("GROQ_LIMIT_TPM", 8_000), "rpd": _env_int("GROQ_LIMIT_RPD", 1_000)}

_DUR = re.compile(r"(\d+(?:\.\d+)?)(ms|h|m|s)")
_LIMIT_MSG = re.compile(r"on (?P<what>tokens|requests) per (?P<per>day|minute)\s*\((?P<code>TPD|TPM|RPD|RPM)\)\s*:\s*Limit\s*(?P<limit>\d+)\s*,\s*Used\s*(?P<used>\d+)\s*,\s*Requested\s*(?P<req>\d+)", re.I)
_RETRY = re.compile(r"try again in\s*(?P<d>(?:\d+(?:\.\d+)?(?:ms|h|m|s))+)", re.I)


def parse_duration(text) -> float | None:
    """'1m26.4s' -> 86.4, '547ms' -> 0.547, '2h3m4s' -> 7384. None when it is not a Groq duration."""
    if not isinstance(text, str):
        return None
    t = text.replace(" ", "")
    if not re.fullmatch(r"(?:\d+(?:\.\d+)?(?:ms|h|m|s))+", t):
        return None
    return round(sum(float(num) * {"ms": 0.001, "s": 1, "m": 60, "h": 3600}[unit] for num, unit in _DUR.findall(t)), 3)


def parse_limit_message(message) -> dict | None:
    """The numbers in a Groq 429 body -> {code, limit, used, requested, retry_s}; None when the message has no limit details (an overloaded 429)."""
    text = str(message or "")
    m = _LIMIT_MSG.search(text)
    r = _RETRY.search(text)
    if not m and not r:
        return None
    out = {"code": m.group("code").upper() if m else None, "limit": int(m.group("limit")) if m else None, "used": int(m.group("used")) if m else None,
           "requested": int(m.group("req")) if m else None, "retry_s": parse_duration(r.group("d")) if r else None}
    return out


# ---------------------------------------------------------------- live observations from Groq (in memory, per process)
_lock = threading.Lock()
_state: dict = {"models": {}, "last_429": {}}


def _hdr(headers, name):
    try:
        v = headers.get(name)
    except Exception:
        v = None
    return v if v not in (None, "") else None


def _num(v):
    try:
        return int(float(v))
    except (TypeError, ValueError):
        return None


def note_headers(model: str, headers, now: float | None = None) -> None:
    """Remember Groq's own numbers from a successful response's x-ratelimit-* headers. Never raises."""
    try:
        cur = {"rpd_limit": _num(_hdr(headers, "x-ratelimit-limit-requests")), "rpd_remaining": _num(_hdr(headers, "x-ratelimit-remaining-requests")),
               "tpm_limit": _num(_hdr(headers, "x-ratelimit-limit-tokens")), "tpm_remaining": _num(_hdr(headers, "x-ratelimit-remaining-tokens")),
               "rpd_refill_s": parse_duration(_hdr(headers, "x-ratelimit-reset-requests") or ""), "tpm_refill_s": parse_duration(_hdr(headers, "x-ratelimit-reset-tokens") or ""),
               "at": now if now is not None else time.time()}
        if cur["rpd_remaining"] is None and cur["tpm_remaining"] is None:
            return
        with _lock:
            _state["models"][model] = cur
    except Exception:
        pass


def note_rate_limit(model: str, message, now: float | None = None) -> dict | None:
    """Parse and remember a 429. Returns the parsed details (also stored on the answer's attempt record by the caller)."""
    try:
        d = parse_limit_message(message)
        if d:
            with _lock:
                _state["last_429"][model] = {**d, "at": now if now is not None else time.time()}
        return d
    except Exception:
        return None


def reset_state() -> None:
    with _lock:
        _state["models"].clear()
        _state["last_429"].clear()


def snapshot(now: float | None = None) -> dict:
    """What this server process has seen from Groq since it started: {models: {model: {...headers..., age_s}}, last_429: {model: {..., age_s}}}."""
    t = now if now is not None else time.time()
    with _lock:
        models = {m: {**v, "age_s": round(t - v["at"])} for m, v in _state["models"].items()}
        last = {m: {**v, "age_s": round(t - v["at"])} for m, v in _state["last_429"].items()}
    return {"models": models, "last_429": last, "limits": dict(LIMITS)}


# ---------------------------------------------------------------- the dashboard section, from analytics events
def _tokens(p: dict) -> int:
    return int(p.get("pt") or 0) + int(p.get("ct") or 0)


def section(events, now: datetime, limits: dict | None = None) -> dict:
    """Rolling 24 hour Groq picture per model from `chat_answered` events (every audience: tests and warm-ups spend the same quota).
    events: objects with .t (aware datetime), .name, .p (props dict)."""
    L = {**LIMITS, **(limits or {})}
    now = now.astimezone(UTC)
    lo, hour_ago, half_hour_ago = now - timedelta(hours=24), now - timedelta(hours=1), now - timedelta(minutes=30)
    per = defaultdict(lambda: {"tokens": 0, "est": 0, "answers": 0, "req_ok": 0, "last_hour": 0, "free_1h": 0, "free_6h": 0, "cutoffs": 0, "minute": defaultdict(int)})
    hours = {lo + timedelta(hours=i): {"tokens": 0, "answers": 0, "n429": 0, "degraded": 0} for i in range(24)}      # rolling hours: the window [now-24h, now] in 24 slices
    cuts, status_recent = [], {"degraded": 0, "fallback": 0, "limited": 0}
    any_token_event = False
    for e in sorted((x for x in events if x.name == "chat_answered"), key=lambda x: x.t):
        t = e.t.astimezone(UTC)
        if t < lo:
            continue
        p = e.p or {}
        model = p.get("model")
        bucket = hours.get(lo + timedelta(hours=min(23, int((t - lo).total_seconds() // 3600))))
        if model and p.get("pt") is not None:
            any_token_event = True
            tk = _tokens(p)
            d = per[model]
            d["tokens"] += tk
            d["answers"] += 1
            d["req_ok"] += 1
            if p.get("tok_src") == "est":
                d["est"] += tk
            if t >= hour_ago:
                d["last_hour"] += tk
                d["minute"][t.strftime("%Y-%m-%dT%H:%M")] += tk
            if t < lo + timedelta(hours=1):
                d["free_1h"] += tk
            if t < lo + timedelta(hours=6):
                d["free_6h"] += tk
            if bucket is not None:
                bucket["tokens"] += tk
                bucket["answers"] += 1
        is_degraded = bool(p.get("degraded")) or p.get("route") in ("degraded",)
        if is_degraded:
            if bucket is not None:
                bucket["degraded"] += 1
            if t >= half_hour_ago:
                status_recent["degraded"] += 1
        elif p.get("fb") and t >= half_hour_ago:
            status_recent["fallback"] += 1
        for a in (p.get("attempts") or []):
            if a.get("s") == 429 or a.get("k") == "rate_limit":
                per[a.get("m") or "unknown"]["cutoffs"] += 1
                if bucket is not None:
                    bucket["n429"] += 1
                if t >= half_hour_ago:
                    status_recent["limited"] += 1
                cuts.append({"t": t.isoformat(), "model": a.get("m"), "limit": a.get("lim"), "used": a.get("used"), "cap": a.get("cap"), "retry_s": a.get("ra"),
                             "outcome": "degraded" if is_degraded else "fallback" if p.get("fb") else "retried"})
    models = []
    for m, d in per.items():
        remaining = max(0, L["tpd"] - d["tokens"])
        avg = round(d["tokens"] / d["answers"]) if d["answers"] else None
        burn = d["last_hour"] / 60.0                                        # tokens per minute over the last hour
        eta = None
        if burn > 0 and remaining > 0:
            mins = remaining / burn
            if mins <= 24 * 60:
                eta = (now + timedelta(minutes=mins)).isoformat()
        models.append({"model": m, "tokens_24h": d["tokens"], "est_tokens": d["est"], "answers_24h": d["answers"], "cap": L["tpd"], "remaining": remaining,
                       "pct": round(d["tokens"] / L["tpd"], 3) if L["tpd"] else None, "avg_tokens_per_answer": avg,
                       "answers_left": (remaining // avg) if avg else None, "burn_per_min": round(burn), "exhaust_eta": eta,
                       "peak_minute_last_hour": max(d["minute"].values()) if d["minute"] else 0, "tpm_cap": L["tpm"],
                       "frees_in_1h": d["free_1h"], "frees_in_6h": d["free_6h"], "cutoffs_24h": d["cutoffs"]})
    models.sort(key=lambda x: -x["tokens_24h"])
    cuts.sort(key=lambda c: c["t"], reverse=True)
    worst = max((m["pct"] or 0 for m in models), default=0)
    if status_recent["degraded"]:
        level, headline = "degraded", "Answers are falling back to plain retrieved text because the models were limited in the last 30 minutes."
    elif status_recent["fallback"] or status_recent["limited"]:
        level, headline = "fallback", "The first-choice model was limited in the last 30 minutes; answers are coming from backup models."
    elif worst >= 0.8:
        level, headline = "warning", "A model is above 80% of its daily token limit (counting only this site's own traffic)."
    else:
        level, headline = "ok", "No cut-offs in the last 30 minutes."
    return {"level": level, "headline": headline, "limits": L, "models": models, "recent_cutoffs": cuts[:15], "cutoffs_24h": len(cuts),
            "hourly": [{"t": k.isoformat(), **v} for k, v in sorted(hours.items())], "has_data": any_token_event,
            "note": "Groq's daily limits are rolling 24 hour windows (tokens age out), not a midnight reset. This counts only what this site sent: evaluations and "
                    "local runs that use the same key are not included, so real usage can be higher. The 'Groq says' numbers and any cut-off message are Groq's own."}
