"""groq_usage: parsing Groq's durations, headers and 429 messages, and the rolling 24 hour dashboard section. Pure; no network. Run: python test_groq_usage.py"""
from datetime import datetime, timedelta, timezone

import groq_usage as G
from testkit import Checker

T = Checker("groq usage")
check = T.check
NOW = datetime(2026, 12, 3, 20, 0, tzinfo=timezone.utc)

# ---- durations
for text, want in (("1m26.4s", 86.4), ("547ms", 0.547), ("2h3m4s", 7384), ("6m22.464s", 382.464), ("30s", 30), ("0s", 0)):
    check(f"duration {text!r} -> {want}", G.parse_duration(text) == want, G.parse_duration(text))
for bad in ("", None, "soon", "5", "1 minute", 12):
    check(f"not a duration: {bad!r}", G.parse_duration(bad) is None)

# ---- the 429 message (real wording from Groq)
MSG = ("Error code: 429 - {'error': {'message': 'Rate limit reached for model `openai/gpt-oss-120b` in organization `org_x` service tier `on_demand` on tokens per day (TPD): "
       "Limit 200000, Used 199850, Requested 2300. Please try again in 6m22.464s. Need more tokens? Upgrade to Dev Tier today at https://console.groq.com/settings/billing'}}")
d = G.parse_limit_message(MSG)
check("429 message: code, limit, used, requested, retry", d == {"code": "TPD", "limit": 200000, "used": 199850, "requested": 2300, "retry_s": 382.464}, d)
d = G.parse_limit_message("Rate limit reached ... on tokens per minute (TPM): Limit 8000, Used 7900, Requested 1200. Please try again in 2.5s.")
check("per-minute limit", d["code"] == "TPM" and d["limit"] == 8000 and d["retry_s"] == 2.5, d)
d = G.parse_limit_message("Rate limit reached ... on requests per day (RPD): Limit 1000, Used 1000, Requested 1. Please try again in 1m26.4s.")
check("requests per day", d["code"] == "RPD" and d["used"] == 1000, d)
check("an overloaded 429 with only a wait still gives the wait", G.parse_limit_message("Please try again in 40m1.6s")["retry_s"] == 2401.6 and G.parse_limit_message("Please try again in 40m1.6s")["code"] is None)
check("no details -> None; junk and None are safe", G.parse_limit_message("Internal server error") is None and G.parse_limit_message(None) is None and G.parse_limit_message(12345) is None)

# ---- headers (real names and values from a live call)
G.reset_state()
H = {"x-ratelimit-limit-requests": "1000", "x-ratelimit-limit-tokens": "8000", "x-ratelimit-remaining-requests": "999", "x-ratelimit-remaining-tokens": "7927",
     "x-ratelimit-reset-requests": "1m26.4s", "x-ratelimit-reset-tokens": "547ms"}
G.note_headers("openai/gpt-oss-120b", H, now=1000.0)
snap = G.snapshot(now=1030.0)
m = snap["models"]["openai/gpt-oss-120b"]
check("headers: remaining requests per day and tokens per minute are stored with their age", m["rpd_remaining"] == 999 and m["rpd_limit"] == 1000 and m["tpm_remaining"] == 7927 and m["age_s"] == 30 and m["rpd_refill_s"] == 86.4, m)
G.note_headers("m2", {}, now=1.0); G.note_headers("m3", None); G.note_headers("m4", {"x-ratelimit-remaining-tokens": "oops"})
check("headers: missing, None or garbage headers are ignored without error", set(G.snapshot()["models"]) == {"openai/gpt-oss-120b"})
G.note_rate_limit("openai/gpt-oss-120b", MSG, now=2000.0)
check("429: remembered with its age; a message with no details is not", G.snapshot(now=2060.0)["last_429"]["openai/gpt-oss-120b"]["used"] == 199850 and G.note_rate_limit("x", "boom") is None)
G.reset_state()
check("reset clears everything", G.snapshot()["models"] == {} and G.snapshot()["last_429"] == {})


# ---- the dashboard section
class Ev:
    def __init__(self, t, p, name="chat_answered"):
        self.t, self.p, self.name = t, p, name


def ans(minutes_ago, model="openai/gpt-oss-120b", pt=2500, ct=500, **extra):
    return Ev(NOW - timedelta(minutes=minutes_ago), {"model": model, "pt": pt, "ct": ct, "tok_src": "api", **extra})


S = G.section([], NOW)
check("empty: ok, no models, no crash", S["level"] == "ok" and S["models"] == [] and S["has_data"] is False and len(S["hourly"]) == 24)

evs = [ans(10), ans(20), ans(30, pt=1000, ct=200), ans(60 * 23 + 30), ans(60 * 25)]            # the last one is outside 24 hours
S = G.section(evs, NOW)
mo = S["models"][0]
check("rolling 24h: counts the last 24 hours only", mo["tokens_24h"] == 3000 + 3000 + 1200 + 3000 and mo["answers_24h"] == 4, mo)
check("remaining, percent and answers left against the daily cap", mo["remaining"] == 200_000 - 10_200 and mo["pct"] == round(10_200 / 200_000, 3) and mo["answers_left"] == (200_000 - 10_200) // round(10_200 / 4), mo)
check("burn rate is tokens per minute over the last hour", mo["burn_per_min"] == round((3000 + 3000 + 1200) / 60), mo["burn_per_min"])
check("tokens that age out of the window soon are reported (the one 23.5 hours old frees up within the hour)", mo["frees_in_1h"] == 3000, mo)
check("the exhaustion time is only given when it falls inside 24 hours", mo["exhaust_eta"] is None or datetime.fromisoformat(mo["exhaust_eta"]) <= NOW + timedelta(hours=24))
heavy = [ans(i, pt=7000, ct=1000) for i in range(1, 51)]                                     # 400k tokens in the last 50 minutes
S = G.section(heavy, NOW)
check("a model far over the cap: remaining 0, 100%+ and warning-or-worse", S["models"][0]["remaining"] == 0 and S["models"][0]["pct"] > 1 and S["level"] in ("warning", "fallback", "degraded"), S["models"][0])
check("peak minute is the heaviest single minute of the last hour", S["models"][0]["peak_minute_last_hour"] == 8000)
S = G.section([ans(5, model="a"), ans(6, model="b", pt=100, ct=0)], NOW)
check("models are separated and sorted by use", [x["model"] for x in S["models"]] == ["a", "b"] and S["models"][1]["tokens_24h"] == 100)
est = G.section([ans(5, tok_src="est")], NOW)["models"][0]
check("estimated tokens are labelled", est["est_tokens"] == 3000)

# status levels and cut-offs
limited = ans(10, fb=True, attempts=[{"m": "openai/gpt-oss-120b", "o": "error", "s": 429, "k": "rate_limit", "ra": 382.5, "lim": "TPD", "used": 199850, "cap": 200000}], model="openai/gpt-oss-20b")
S = G.section([limited], NOW)
c = S["recent_cutoffs"][0]
check("a 429 followed by a backup model: level fallback, the cut-off lists model, limit, used and outcome", S["level"] == "fallback" and c["model"] == "openai/gpt-oss-120b" and c["limit"] == "TPD" and c["used"] == 199850 and c["cap"] == 200000 and c["retry_s"] == 382.5 and c["outcome"] == "fallback", (S["level"], c))
deg = Ev(NOW - timedelta(minutes=5), {"degraded": True, "route": "degraded", "attempts": [{"m": "openai/gpt-oss-120b", "o": "error", "s": 429, "k": "rate_limit"}]})
S = G.section([deg], NOW)
check("a degraded answer in the last 30 minutes: level degraded", S["level"] == "degraded" and S["recent_cutoffs"][0]["outcome"] == "degraded" and S["cutoffs_24h"] == 1, S["level"])
old = Ev(NOW - timedelta(hours=3), {"degraded": True, "route": "degraded"})
S = G.section([old], NOW)
check("an old degradation does not change the current status but is in the hourly series", S["level"] == "ok" and sum(h["degraded"] for h in S["hourly"]) == 1)
check("hourly series: 24 buckets, oldest first, tokens add up", len(G.section(evs, NOW)["hourly"]) == 24 and sum(h["tokens"] for h in G.section(evs, NOW)["hourly"]) == 3000 + 3000 + 1200 + 3000)
check("events without a model or tokens are ignored; other event names too", G.section([Ev(NOW, {"model": None}), Ev(NOW, {"pt": 5}), Ev(NOW, {"model": "a", "pt": 1}, name="page_view")], NOW)["models"] == [])
check("the limits can be overridden and are reported", G.section([ans(5)], NOW, limits={"tpd": 100_000})["models"][0]["cap"] == 100_000 and G.section([], NOW)["limits"]["tpd"] == G.LIMITS["tpd"])
check("input is not mutated and the result is deterministic", G.section(evs, NOW) == G.section(list(reversed(evs)), NOW))
T.done()
