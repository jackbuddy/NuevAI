"""Reserved capacity for real users, and a ceiling for any one browser, on the Groq free plan.

The plan allows roughly 200,000 tokens per model per rolling 24 hours, shared by everyone. Two rules keep one person from using it all:
  * Per-browser ceiling: a browser that has used BROWSER_CAP tokens in the last 24 hours (about 25 answers) gets no more model answers until some age out.
  * Reserve: once the whole model chain (every fallback model's budget together) is RESERVE_AT full (default 88%, so the last 12% is kept for real users), only browsers in good standing that have used less than HEAVY tokens get model answers. The rest keep
    everything that costs no tokens (cache, lunch, calendar, direct answers, plain retrieved text).
Both only decide whether a model call is allowed; the caller turns a "no" into the normal degraded answer (retrieved text), never an error page.
In-memory rolling ledger, rebuilt from analytics after a restart. Pure and thread safe; the clock is injectable. See test_strikes.py.
"""
import os
import threading
import time
from collections import defaultdict, deque

DAY = 86400


def _env(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, "") or default)
    except ValueError:
        return default


BROWSER_CAP = _env("QUOTA_BROWSER_CAP", 100_000)
HEAVY = _env("QUOTA_HEAVY", 40_000)
RESERVE_AT = _env("QUOTA_RESERVE_PCT", 88) / 100.0
TPD = _env("GROQ_LIMIT_TPD", 200_000)

CAP_TEXT = ("You've used a large share of today's free capacity from this device. To keep the assistant available for everyone, model answers are paused for you until "
            "some of it frees up (it is a rolling 24 hours). Lunch, the calendar, links and saved answers still work.")
RESERVE_TEXT = ("The free daily capacity is nearly used up, so what is left is being saved for people who haven't used much yet. Lunch, the calendar, links and saved "
                "answers still work, and normal answers return as capacity frees up.")


class Quota:
    def __init__(self, clock=time.time):
        self._clock = clock
        self._lock = threading.Lock()
        self._model = defaultdict(deque)       # model -> deque[(t, tokens)]
        self._anon = defaultdict(deque)        # anon -> deque[(t, tokens)]

    def note(self, anon: str, model: str, tokens: int, t: float | None = None) -> None:
        if not model or tokens <= 0:
            return
        t = self._clock() if t is None else t
        with self._lock:
            self._model[model].append((t, tokens))
            if anon:
                self._anon[anon].append((t, tokens))

    def _trim(self, dq, now):
        while dq and now - dq[0][0] >= DAY:
            dq.popleft()

    def own(self, anon: str, now: float | None = None) -> int:
        now = self._clock() if now is None else now
        with self._lock:
            dq = self._anon.get(anon)
            if not dq:
                return 0
            self._trim(dq, now)
            return sum(k for _, k in dq)

    def pool(self, models: list[str], tpd: int = TPD, now: float | None = None) -> float:
        """Fraction of the whole chain's daily tokens used (0..1+)."""
        now = self._clock() if now is None else now
        used = 0
        with self._lock:
            for m in models:
                dq = self._model.get(m)
                if dq:
                    self._trim(dq, now)
                    used += sum(k for _, k in dq)
        return used / (tpd * max(1, len(models)))

    def decide(self, anon: str, in_standing: bool, models: list[str], tpd: int = TPD, now: float | None = None) -> str | None:
        """None = allowed, else 'browser_cap' or 'reserved'."""
        now = self._clock() if now is None else now
        own = self.own(anon, now)
        if own >= BROWSER_CAP:
            return "browser_cap"
        if self.pool(models, tpd, now) >= RESERVE_AT and (not in_standing or own >= HEAVY):
            return "reserved"
        return None

    def load(self, rows, ts_of) -> int:
        n = 0
        with self._lock:
            self._model.clear()
            self._anon.clear()
        for r in sorted((x for x in rows if x.get("event") == "chat_answered"), key=ts_of):
            p = r.get("props") or {}
            if p.get("pt") is None:
                continue
            self.note(r.get("anon_id") or "", p.get("model") or "", int(p.get("pt") or 0) + int(p.get("ct") or 0), ts_of(r))
            n += 1
        return n

    def snapshot(self, models: list[str], tpd: int = TPD, now: float | None = None) -> dict:
        return {"pool_pct": round(self.pool(models, tpd, now), 3), "reserve_at": RESERVE_AT, "browser_cap": BROWSER_CAP, "heavy": HEAVY}
