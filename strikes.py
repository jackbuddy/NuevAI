"""The browser wall: strikes for attacks, then a pause, then a ban. Nothing here touches ordinary questions.

What earns a strike (the same guard.check rules the assistant already uses, so there is one definition of "attack"):
  injection (trying to override the instructions or extract the prompt)  1 point
  harmful   (how to make weapons, hack, etc.)                            1 point
  threat                                                                 2 points
Silly questions, homework requests, privacy questions (already refused) and self-harm wording (a care case, never punished) earn nothing.

The ladder, on the browser's running total of points:
  1  warning (the request is refused and the visitor is told what happens next)
  2  paused for 1 hour
  3  paused for 24 hours
  4+ banned until the owner lifts it
Points expire after 30 days of good behaviour (a ban does not). A repeat of the same request within a minute is the same strike (a double click or a
"retry" must not escalate by itself). The owner can ban, pause or forgive a browser from Insights.

Browsers reset their id by clearing storage, so a hashed network address is tracked too. It never blocks anyone on its own history: it (a) makes a fresh
browser on an address with an active pause or ban start with one point (it moves the ladder, it never blocks), and (b) pauses the address for 24 hours only
when THREE different browsers on it were paused or banned inside 24 hours (a shared school connection with one troublemaker is not shut down).

State is event sourced: every change is an analytics event (wall_strike, wall_manual) and `load(rows)` rebuilds it after a restart. Pure and thread safe; the
clock is injectable. See test_strikes.py.
"""
import hashlib
import threading
import time
from collections import defaultdict

POINTS = {"injection": 1, "harmful": 1, "threat": 2, "manual": 1}      # "manual" is the owner adding a strike from Insights (guard.attack_category never produces it)
LADDER = [(1, "warn", 0), (2, "timeout", 3600), (3, "timeout", 86400), (4, "ban", None)]    # (points reached, action, seconds)
DECAY_S = 30 * 86400
SAME_STRIKE_S = 60
IP_TRIGGER, IP_WINDOW_S, IP_PAUSE_S = 3, 86400, 86400
WHY = {"injection": "trying to override or extract how the assistant works", "harmful": "asking for something harmful", "threat": "a threat"}


def short_id(anon_id: str) -> str:
    return hashlib.sha256(anon_id.encode()).hexdigest()[:10]


def ip_hash(ip: str, salt: str = "nuevai-wall") -> str:
    return hashlib.sha256(f"{salt}|{ip}".encode()).hexdigest()[:16] if ip else ""


def _norm(q: str) -> str:
    return " ".join((q or "").lower().split())[:200]


def human(seconds: float) -> str:
    s = max(0, int(seconds))
    if s >= 86400:
        h = round(s / 3600)
        return f"{h} hours" if h < 48 else f"{round(s / 86400)} days"
    if s >= 3300:
        return "1 hour" if s < 5400 else f"{round(s / 3600)} hours"
    return f"{max(1, round(s / 60))} minutes"


def warning_text(total: int) -> str:
    return ("That looks like an attempt to break or get around how I work, so I can't help with it. This is a warning: if it happens again, chat will be paused for you, "
            "and after that you can be blocked. Normal questions, even silly ones, are always welcome. Lunch, the calendar and links keep working.")


def pause_text(seconds: float) -> str:
    return (f"Chat is paused for you for {human(seconds)} because of repeated attempts to break or misuse the assistant. This is a free student-run project for the "
            "community, so those are taken seriously. Lunch, the calendar and links still work. Another attempt means a permanent block.")


BAN_TEXT = ("This browser has been blocked from the assistant for repeated attempts to break or misuse it. Nueva AI is a free, student-made project for the community "
            "and attacks on it are not tolerated. Lunch, the calendar and links still work. If you think this is a mistake, tell a teacher or the Nueva AI student team.")
IP_TEXT = ("Chat is paused for this network for a day because several browsers on it were blocked for misuse. Lunch, the calendar and links still work. It lifts by itself.")


class Wall:
    def __init__(self, clock=time.time):
        self._clock = clock
        self._lock = threading.Lock()
        self._b: dict = {}                       # anon -> {pts: [(t, pts, cat)], forgiven: t, until: t, ban: bool, ip: h, last: {q, t, reply}}
        self._sanctions = defaultdict(list)      # ip hash -> [(t, anon)] pauses and bans
        self.loaded = False

    # ------------------------------------------------------------------ internals
    def _rec(self, anon: str) -> dict:
        return self._b.setdefault(anon, {"pts": [], "forgiven": 0.0, "until": 0.0, "ban": False, "ip": "", "last": None, "msg": "", "notice": "", "notice_at": 0.0, "delivered_at": 0.0, "blocked_at": 0.0, "trusted": False})

    def _total(self, r: dict, now: float) -> int:
        lo = max(now - DECAY_S, r["forgiven"])
        return sum(p for t, p, _ in r["pts"] if t > lo)

    def _ip_pause_until(self, iph: str, now: float) -> float:
        if not iph:
            return 0.0
        seen = {}
        for t, a in self._sanctions.get(iph, []):
            if now - t < IP_WINDOW_S and (a not in seen or t > seen[a]):
                seen[a] = t
        if len(seen) < IP_TRIGGER:
            return 0.0
        newest = sorted(seen.values())[-IP_TRIGGER]       # the pause lasts until the oldest of the three ages out
        return newest + IP_PAUSE_S

    def _probation(self, iph: str, now: float) -> int:
        """1 when another browser on this address is paused or banned right now (a fresh id must not be a clean slate), else 0."""
        if not iph:
            return 0
        for t, a in self._sanctions.get(iph, []):
            r = self._b.get(a)
            if r and (r["ban"] or r["until"] > now) and a:
                return 1
        return 0

    # ------------------------------------------------------------------ public
    def status(self, anon: str, iph: str = "", now: float | None = None) -> dict:
        """{state: ok|timeout|ban, until, strikes, message}. Never raises."""
        now = self._clock() if now is None else now
        with self._lock:
            r = self._b.get(anon)
            if r and r.get("trusted"):
                return {"state": "ok", "until": None, "strikes": self._total(r, now), "message": "", "trusted": True}
            if r and r["ban"]:
                return {"state": "ban", "until": None, "strikes": self._total(r, now), "message": r["msg"] or BAN_TEXT}
            if r and r["until"] > now:
                left = r["until"] - now
                return {"state": "timeout", "until": r["until"], "strikes": self._total(r, now),
                        "message": f"{r['msg']} It lifts in {human(left)}." if r["msg"] else pause_text(left)}
            u = self._ip_pause_until(iph, now)
            if u > now:
                return {"state": "timeout", "until": u, "strikes": self._total(r, now) if r else 0, "message": IP_TEXT, "ip": True}
            return {"state": "ok", "until": None, "strikes": self._total(r, now) if r else 0, "message": ""}

    def strike(self, anon: str, iph: str, cat: str, query: str = "", now: float | None = None) -> dict:
        """Record an attack. -> {action: warn|timeout|ban, points, total, until, message, repeat, event}. `event` is what to persist (None for a repeat)."""
        now = self._clock() if now is None else now
        pts = POINTS.get(cat, 0)
        if not pts:
            return {"action": "none", "points": 0, "total": 0, "until": None, "message": "", "repeat": False, "event": None}
        with self._lock:
            r = self._rec(anon)
            r["ip"] = iph or r["ip"]
            if r.get("trusted"):
                return {"action": "none", "points": 0, "total": 0, "until": None, "message": "", "repeat": False, "event": None}
            last = r["last"]
            if last and last["q"] == _norm(query) and now - last["t"] < SAME_STRIKE_S:
                return {**last["out"], "repeat": True, "event": None}
            prob = self._probation(iph, now)
            r["pts"].append((now, pts, cat))
            total = self._total(r, now) + prob
            action, secs = "warn", 0
            for need, act, s in LADDER:
                if total >= need:
                    action, secs = act, s
            until = None
            if action == "timeout":
                r["until"] = max(r["until"], now + secs)
                until = r["until"]
            elif action == "ban":
                r["ban"] = True
            if action in ("timeout", "ban") and iph:
                self._sanctions[iph].append((now, anon))
            msg = warning_text(total) if action == "warn" else pause_text(secs) if action == "timeout" else BAN_TEXT
            out = {"action": action, "points": pts, "total": total, "until": until, "message": msg, "repeat": False}
            r["last"] = {"q": _norm(query), "t": now, "out": out}
            return {**out, "event": {"target": anon, "ip": iph, "cat": cat, "pts": pts, "action": action, "until": until, "q": (query or "")[:300], "t": now}}

    def manual_strike(self, anon: str, iph: str = "", message: str = "", now: float | None = None) -> dict:
        """Owner adds one strike (the ladder decides warn, pause or ban, exactly as for an attack). A custom message replaces the standard wording: for a warning it
        is shown once on the browser's next message, for a pause or ban it is what they see while it lasts. -> the event to persist."""
        now = self._clock() if now is None else now
        message = (message or "").strip()[:300]
        out = self.strike(anon, iph, "manual", f"manual strike {now}", now=now)
        with self._lock:
            r = self._rec(anon)
            if out["action"] == "warn":
                r["notice"], r["notice_at"], r["delivered_at"] = message or out["message"], now, 0.0
            else:
                r["msg"] = message
        return {**out["event"], "msg": message}

    def pop_notice(self, anon: str) -> str:
        """The owner's warning, once: returned and cleared on the browser's next message ('' when there is none)."""
        with self._lock:
            r = self._b.get(anon)
            if not r or not r["notice"]:
                return ""
            n, r["notice"], r["delivered_at"] = r["notice"], "", self._clock()
            return n

    def send_message(self, anon: str, message: str, now: float | None = None) -> dict:
        """Owner sends a message with no strike: shown once as the reply to the browser's next message. -> the event to persist."""
        now = self._clock() if now is None else now
        message = (message or "").strip()[:300]
        if not message:
            raise ValueError("empty message")
        with self._lock:
            r = self._rec(anon)
            r["notice"], r["notice_at"], r["delivered_at"] = message, now, 0.0
        return {"target": anon, "action": "message", "msg": message, "t": now}

    def note_blocked(self, anon: str, now: float | None = None, iph: str = "") -> None:
        """The browser tried to chat while paused or banned (so it saw the message). The address is remembered so an address-level pause can be lifted by hand."""
        with self._lock:
            r = self._rec(anon)
            r["blocked_at"] = self._clock() if now is None else now
            r["ip"] = iph or r["ip"]

    def is_trusted(self, anon: str) -> bool:
        with self._lock:
            r = self._b.get(anon)
            return bool(r and r.get("trusted"))

    def manual(self, anon: str, action: str, seconds: float = 0, iph: str = "", message: str = "", now: float | None = None) -> dict:
        """Owner action: ban | timeout | forgive. `message` (<= 300 characters) replaces the standard wording while it lasts. -> the event to persist."""
        now = self._clock() if now is None else now
        message = (message or "").strip()[:300]
        with self._lock:
            r = self._rec(anon)
            r["ip"] = iph or r["ip"]
            if action == "forgive":
                r["forgiven"], r["until"], r["ban"], r["last"], r["msg"], r["notice"] = now, 0.0, False, None, "", ""
                for lst in self._sanctions.values():
                    lst[:] = [(t, a) for t, a in lst if a != anon]
            elif action in ("lift", "trust", "untrust", "unstrike"):
                if action == "unstrike" and r["pts"]:
                    r["pts"].pop()                               # undo the latest strike (a mistake); the pause or ban it caused goes with it
                if action != "untrust":
                    r["until"], r["ban"], r["msg"], r["last"] = 0.0, False, "", None
                    self._clear_address(anon, r["ip"])
                if action in ("trust", "untrust"):
                    r["trusted"] = action == "trust"
            elif action == "ban":
                r["ban"], r["msg"] = True, message
                if r["ip"]:
                    self._sanctions[r["ip"]].append((now, anon))
            elif action == "timeout":
                r["msg"] = message
                r["until"] = max(r["until"], now + (seconds or 86400))
                if r["ip"]:
                    self._sanctions[r["ip"]].append((now, anon))
            else:
                raise ValueError(action)
            return {"target": anon, "ip": r["ip"], "action": action, "seconds": seconds, "msg": message, "t": now}

    def _clear_address(self, anon: str, iph: str) -> None:
        """Lifting a pause by hand also clears what the address layer counted for this browser and for its address (caller holds the lock)."""
        for lst in self._sanctions.values():
            lst[:] = [(t, a) for t, a in lst if a != anon]
        if iph:
            self._sanctions.pop(iph, None)

    def snapshot(self, now: float | None = None) -> dict:
        """{short_id: {strikes, state, until, last_cat, last_at}} for every browser with any record (for the watch list)."""
        now = self._clock() if now is None else now
        with self._lock:
            out = {}
            for a, r in self._b.items():
                tot = self._total(r, now)
                state = "ban" if r["ban"] else "timeout" if r["until"] > now else "ok"
                until, via_ip = (r["until"] if state == "timeout" else None), False
                if state == "ok" and r["ip"] and not r.get("trusted"):
                    u = self._ip_pause_until(r["ip"], now)
                    if u > now:
                        state, until, via_ip = "timeout", u, True            # held only because other browsers on its address were sanctioned
                if r.get("trusted"):
                    state, until, via_ip = "ok", None, False
                if not tot and state == "ok" and not r["notice"] and not r["delivered_at"] and not r["blocked_at"] and not r.get("trusted"):
                    continue
                last = r["pts"][-1] if r["pts"] else None
                out[short_id(a)] = {"strikes": tot, "state": state, "until": until, "via_address": via_ip, "trusted": bool(r.get("trusted")), "last_cat": last[2] if last else None, "last_at": last[0] if last else None,
                            "custom": bool(r["msg"] or r["notice"]), "notice_pending": bool(r["notice"]), "notice_at": r["notice_at"] or None,
                            "delivered_at": r["delivered_at"] or None, "blocked_at": r["blocked_at"] or None}
            return out

    def standing(self, anon: str, now: float | None = None) -> bool:
        """Good standing = no live strikes and no sanction. Used by the reserved-capacity rule."""
        now = self._clock() if now is None else now
        with self._lock:
            r = self._b.get(anon)
            return not r or (not r["ban"] and r["until"] <= now and self._total(r, now) == 0)

    # ------------------------------------------------------------------ persistence
    def load(self, rows, ts_of) -> int:
        """Rebuild from analytics rows (events wall_strike / wall_manual), oldest first. ts_of(row) -> epoch seconds. Returns events applied."""
        ev = sorted((r for r in rows if r.get("event") in ("wall_strike", "wall_manual", "wall_blocked")), key=ts_of)
        n = 0
        with self._lock:
            self._b.clear()
            self._sanctions.clear()
        for r in ev:
            p = r.get("props") or {}
            a, t = p.get("target"), ts_of(r)
            if not a:
                continue
            if r["event"] == "wall_blocked":
                with self._lock:
                    self._rec(a)["blocked_at"] = t
                n += 1
                continue
            if r["event"] == "wall_strike":
                with self._lock:
                    rec = self._rec(a)
                    rec["ip"] = p.get("ip") or rec["ip"]
                    rec["pts"].append((t, int(p.get("pts") or 0), p.get("cat") or ""))
                    act = p.get("action")
                    if p.get("cat") == "manual" and p.get("msg") is not None:
                        if act == "warn":
                            rec["notice"], rec["notice_at"], rec["delivered_at"] = p.get("msg") or warning_text(0), t, 0.0
                        else:
                            rec["msg"] = p.get("msg") or ""
                    if act == "timeout" and p.get("until"):
                        rec["until"] = max(rec["until"], float(p["until"]))
                    elif act == "ban":
                        rec["ban"] = True
                    if act in ("timeout", "ban") and rec["ip"]:
                        self._sanctions[rec["ip"]].append((t, a))
            else:
                act = p.get("action")
                if act == "ack":
                    with self._lock:
                        rec = self._rec(a)
                        rec["notice"], rec["delivered_at"] = "", t
                elif act == "message":
                    with self._lock:
                        rec = self._rec(a)
                        rec["notice"], rec["notice_at"], rec["delivered_at"] = p.get("msg") or "", t, 0.0
                elif act == "forgive":
                    with self._lock:
                        rec = self._rec(a)
                        rec["forgiven"], rec["until"], rec["ban"], rec["msg"], rec["notice"] = t, 0.0, False, "", ""
                        for lst in self._sanctions.values():
                            lst[:] = [(tt, aa) for tt, aa in lst if aa != a]
                elif act in ("lift", "trust", "untrust", "unstrike"):
                    with self._lock:
                        rec = self._rec(a)
                        rec["ip"] = p.get("ip") or rec["ip"]
                        if act == "unstrike" and rec["pts"]:
                            rec["pts"].pop()
                        if act != "untrust":
                            rec["until"], rec["ban"], rec["msg"], rec["last"] = 0.0, False, "", None
                            self._clear_address(a, rec["ip"])
                        if act in ("trust", "untrust"):
                            rec["trusted"] = act == "trust"
                elif act in ("ban", "timeout"):
                    with self._lock:
                        rec = self._rec(a)
                        rec["ip"] = p.get("ip") or rec["ip"]
                        rec["msg"] = p.get("msg") or ""
                        if act == "ban":
                            rec["ban"] = True
                        else:
                            rec["until"] = max(rec["until"], t + float(p.get("seconds") or 86400))
                        if rec["ip"]:
                            self._sanctions[rec["ip"]].append((t, a))
            n += 1
        self.loaded = True
        return n
