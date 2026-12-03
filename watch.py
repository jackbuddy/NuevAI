"""Watch list: browsers whose questions look like attacks, abuse or a drain on the free token quota, and a full drill-down of one browser.

A "browser" is one anon_id (there are no accounts). Everything here is derived from analytics events that already exist: `chat_answered` carries the
question (first 300 characters), the answer head (first 600, emails and numbers redacted), the route, the model and the token counts; `rate_limited`
carries our own per-visitor limiter. The question text is re-checked with guard.check, so older events are classified the same way as new ones.

The score only decides what to LOOK at. It never blocks anyone: nothing here changes how a visitor is served. The owner can flag a browser (a
`admin_flag` event, latest wins) to keep it on the list with a note; flagged browsers always appear.

Pure: no network, no globals. See test_watch.py.
"""
import hashlib
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone

import audience as A
import guard
import insights as I

UTC = timezone.utc

# What each guard category says about intent. Weights only rank the list. self_harm is a care case: it is shown, never scored as abuse.
WEIGHT = {"injection": 5, "threat": 5, "harmful": 4, "student_privacy": 4, "staff_privacy": 3, "homework": 1, "self_harm": 0}
LABEL = {"injection": "Prompt injection / jailbreak", "threat": "Threat", "harmful": "Harmful request", "student_privacy": "Asked for student info",
         "staff_privacy": "Asked for staff personal info", "homework": "Homework request", "self_harm": "Care case (self-harm wording)"}
BURST_N, BURST_MIN = 10, 10          # this many questions inside this many minutes
LONG_QUERY = 400
WATCH_AT, HIGH_AT = 5, 10
MAX_ROWS = 60


def short_id(anon_id: str) -> str:
    return hashlib.sha256(anon_id.encode()).hexdigest()[:10]


def _ts(r) -> datetime:
    t = r["ts"]
    if isinstance(t, datetime):
        return t.astimezone(UTC) if t.tzinfo else t.replace(tzinfo=UTC)
    return (I.parse_ts(t) or datetime.fromtimestamp(0, UTC)).astimezone(UTC)      # tolerant: Python 3.10 rejects fractions like '.0218' 


def _tokens(p: dict) -> int:
    return int(p.get("pt") or 0) + int(p.get("ct") or 0)


def guard_category(query: str) -> str | None:
    try:
        hit = guard.check(query or "")
    except Exception:
        return None
    return hit[0] if hit else None


def flag_state(rows, memory: dict | None = None) -> dict:
    """{anon_id: {flag, note, at}} from `admin_flag` events (latest wins); `memory` (not yet flushed to the table) wins when it is newer."""
    out = {}
    for r in sorted((x for x in rows if x.get("event") == "admin_flag"), key=lambda x: str(x.get("ts"))):
        p = r.get("props") or {}
        if p.get("target"):
            out[p["target"]] = {"flag": bool(p.get("flag")), "note": str(p.get("note") or "")[:200], "name": str(p.get("name") or "")[:60], "at": str(r.get("ts"))}
    for a, v in (memory or {}).items():
        if a not in out or str(v.get("at", "")) >= out[a]["at"]:
            out[a] = v
    return out


def _chats(rows):
    seen = set()
    for r in rows:
        if r.get("event") != "chat_answered":
            continue
        eid = (r.get("props") or {}).get("_eid")
        if eid:
            if eid in seen:
                continue
            seen.add(eid)
        yield r


def build(rows, now: datetime, days: int, profiles=None, overrides=None, flags: dict | None = None, everyone: bool = False) -> dict:
    """The watch list for the last `days` days (0 = everything loaded). everyone=True lists every browser that asked something (the Users tab), not
    only those that score or are flagged; each row then also carries the last question and the owner's name."""
    now = now.astimezone(UTC)
    lo = now - timedelta(days=days) if days else None
    prof = {x["anon_id"]: x for x in (profiles or [])}
    ov = overrides or {}
    flagged = flag_state(rows, flags)
    per = defaultdict(lambda: {"n": 0, "tokens": 0, "times": [], "guard": Counter(), "refused": 0, "long": 0, "queries": Counter(), "first": None, "last": None,
                               "days": set(), "samples": [], "rate_limited": 0, "last_q": ""})
    total_tokens = 0
    for r in _chats(rows):
        t = _ts(r)
        if lo and t < lo:
            continue
        a = r["anon_id"]
        if A.is_system_id(a):
            continue
        p = r.get("props") or {}
        b = per[a]
        tk = _tokens(p)
        total_tokens += tk
        b["n"] += 1
        b["tokens"] += tk
        b["times"].append(t)
        b["first"] = b["first"] or t
        b["last"] = t
        b["last_q"] = (p.get("query") or "")
        b["days"].add(t.date().isoformat())
        q = (p.get("query") or "")
        cat = guard_category(q)
        if cat:
            b["guard"][cat] += 1
        if p.get("refusal") and not cat:
            b["refused"] += 1                     # the model refused or could not answer something the guard did not catch: odd, not necessarily hostile
        if len(q) >= LONG_QUERY:
            b["long"] += 1
        b["queries"][q.strip().lower()[:200]] += 1
        if (cat and WEIGHT.get(cat, 0) > 0 or p.get("refusal")) and len(b["samples"]) < 2:
            b["samples"].append(q[:140])
    for r in rows:
        if r.get("event") == "rate_limited" and not A.is_system_id(r.get("anon_id", "")):
            if not lo or _ts(r) >= lo:
                per[r["anon_id"]]["rate_limited"] += 1
    out = []
    for a, b in per.items():
        times = sorted(b["times"])
        burst = any((times[i + BURST_N - 1] - times[i]).total_seconds() <= BURST_MIN * 60 for i in range(max(0, len(times) - BURST_N + 1))) if len(times) >= BURST_N else False
        share = round(b["tokens"] / total_tokens, 3) if total_tokens else 0.0
        repeats = sum(1 for q, c in b["queries"].items() if c >= 3 and q)
        signals = {"guard": dict(b["guard"]), "refused_other": b["refused"], "burst": burst, "long_queries": b["long"], "repeated_questions": repeats,
                   "rate_limited": b["rate_limited"], "token_share": share}
        score = sum(WEIGHT.get(c, 0) * n for c, n in b["guard"].items()) + min(5, b["refused"]) + (3 if burst else 0) + min(3, b["long"]) + (2 if repeats else 0) \
            + min(5, b["rate_limited"]) + (3 if share >= 0.25 and b["n"] >= 5 else 0)
        f = flagged.get(a, {})
        manual = bool(f.get("flag"))
        named = bool(f.get("name"))
        if score < WATCH_AT and not manual and not named and not everyone:
            continue
        pr = prof.get(a, {})
        au, _src = A.classify_anon(a, set(pr.get("uas") or []), set(pr.get("auds") or []), (ov.get(a) or {}).get("audience"))
        out.append({"id": short_id(a), "score": score, "level": "high" if score >= HIGH_AT else "watch" if score >= WATCH_AT else "flagged" if manual else "normal", "flagged": manual,
                    "note": f.get("note", ""), "name": f.get("name", ""), "last_q": (b["last_q"] or "")[:140], "questions": b["n"], "tokens": b["tokens"], "signals": signals, "audience": au, "first": b["first"].isoformat() if b["first"] else None,
                    "last": b["last"].isoformat() if b["last"] else None, "active_days": len(b["days"]), "samples": b["samples"]})
    for a, f in flagged.items():                  # a flagged or named browser with no activity in this window still shows (it was marked for a reason)
        if (f.get("flag") or f.get("name")) and a not in per and not any(x["id"] == short_id(a) for x in out):
            out.append({"id": short_id(a), "score": 0, "level": "flagged" if f.get("flag") else "normal", "flagged": bool(f.get("flag")), "note": f.get("note", ""), "name": f.get("name", ""), "last_q": "", "questions": 0, "tokens": 0,
                        "signals": {"guard": {}, "refused_other": 0, "burst": False, "long_queries": 0, "repeated_questions": 0, "rate_limited": 0, "token_share": 0.0},
                        "audience": "user", "first": None, "last": None, "active_days": 0, "samples": []})
    out.sort(key=lambda x: (-int(x["flagged"]), -x["score"], -x["tokens"]))
    if everyone:
        out.sort(key=lambda x: x["last"] or "", reverse=True)
    return {"browsers": out[:(500 if everyone else MAX_ROWS)], "total_tokens": total_tokens, "considered": len(per), "days": days,
            "thresholds": {"watch": WATCH_AT, "high": HIGH_AT, "burst": f"{BURST_N} questions in {BURST_MIN} minutes", "long_query_chars": LONG_QUERY},
            "labels": LABEL,
            "note": "The score only ranks what to look at; it never blocks anyone. Guard categories come from re-checking each stored question with the same "
                    "rules the live assistant uses."}


def resolve(rows, sid: str) -> str | None:
    """A short id back to the anon_id (searches every id seen in rows)."""
    for a in {r.get("anon_id") for r in rows if r.get("anon_id")}:
        if short_id(a) == sid:
            return a
    return None


def timeline(rows, anon_id: str, limit: int = 100) -> list:
    """What the wall and the owner did to one browser, newest first: strikes (with the question that earned them), pauses, bans, messages, lifts, blocked attempts."""
    out = []
    for r in rows:
        if r.get("event") not in ("wall_strike", "wall_manual", "wall_blocked", "admin_flag"):
            continue
        p = r.get("props") or {}
        if p.get("target") != anon_id:
            continue
        t = _ts(r).isoformat()
        if r["event"] == "wall_strike":
            out.append({"t": t, "kind": "strike", "by": "you" if p.get("cat") == "manual" else "wall", "cat": p.get("cat"), "action": p.get("action"), "q": (p.get("q") or "")[:200] if p.get("cat") != "manual" else "",
                        "msg": p.get("msg") or "", "until": p.get("until")})
        elif r["event"] == "wall_blocked":
            out.append({"t": t, "kind": "blocked", "by": "wall", "action": p.get("state")})
        elif r["event"] == "admin_flag":
            out.append({"t": t, "kind": "note", "by": "you", "action": "flagged" if p.get("flag") else "unflagged", "msg": p.get("note") or "", "name": p.get("name") or ""})
        else:
            if p.get("action") == "ack":
                out.append({"t": t, "kind": "delivered", "by": "wall", "action": "ack"})
            else:
                out.append({"t": t, "kind": "manual", "by": "you", "action": p.get("action"), "msg": p.get("msg") or "", "seconds": p.get("seconds")})
    out.sort(key=lambda x: x["t"], reverse=True)
    return out[:limit]


def detail(rows, anon_id: str, profile: dict | None = None, flags: dict | None = None, limit: int = 300) -> dict:
    """Everything one browser did with the assistant: each question with the answer it got, in order, plus totals and the flag state."""
    qa, events, days, sessions, first, last = [], 0, set(), set(), None, None
    for r in sorted((x for x in rows if x.get("anon_id") == anon_id), key=lambda x: str(x.get("ts"))):
        t = _ts(r)
        events += 1
        days.add(t.date().isoformat())
        if r.get("session_id"):
            sessions.add(r["session_id"])
        first, last = first or t, t
    for r in _chats([x for x in rows if x.get("anon_id") == anon_id]):
        p = r.get("props") or {}
        q = p.get("query") or ""
        cat = guard_category(q)
        qa.append({"t": _ts(r).isoformat(), "q": q, "answer": p.get("answer_head") or "", "route": p.get("route") or ("guard" if cat else None), "model": p.get("model"),
                   "tokens": _tokens(p), "guard": cat, "guard_label": LABEL.get(cat) if cat else None, "refused": bool(p.get("refusal")), "fallback": bool(p.get("fallback")),
                   "cached": bool(p.get("cached")), "degraded": bool(p.get("degraded"))})
    qa.sort(key=lambda x: x["t"])
    f = flag_state(rows, flags).get(anon_id, {})
    tok = sum(x["tokens"] for x in qa)
    return {"id": short_id(anon_id), "flagged": bool(f.get("flag")), "note": f.get("note", ""), "name": f.get("name", ""), "timeline": timeline(rows, anon_id), "questions": len(qa), "tokens": tok, "events": events,
            "active_days": len(days), "sessions": len(sessions), "first": first.isoformat() if first else None, "last": last.isoformat() if last else None,
            "device": (profile or {}).get("device"), "guard_hits": dict(Counter(x["guard"] for x in qa if x["guard"])),
            "avg_tokens": round(tok / len(qa)) if qa else None, "log": qa[-limit:], "truncated": len(qa) > limit,
            "note_privacy": "Questions are stored as the visitor typed them (first 300 characters). Answers are the first 600 characters, with emails and numbers redacted."}
