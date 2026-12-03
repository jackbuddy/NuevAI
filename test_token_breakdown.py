"""Per-question token breakdown: Trace records the prompt split, reasoning and wasted tokens; insights.token_breakdown aggregates them. Offline. Run: python test_token_breakdown.py"""
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace as NS

import chat_trace
import insights as I
from testkit import Checker

T = Checker("token_breakdown")
check = T.check

# --- the trace
t = chat_trace.Trace()
t.parts = {"sys": 3600, "note": 360, "ctx": 7200, "hist": 0, "q": 36}
comp = NS(usage=NS(total_tokens=3000, prompt_tokens=2800, completion_tokens=200, completion_tokens_details=NS(reasoning_tokens=120), prompt_tokens_details=NS(cached_tokens=900)))
t.usage_from(comp)
p = t.props()
check("prompt split adds up to the provider's prompt tokens (rounding aside)", abs(sum(p["tb"].values()) - 2800) <= 3, p.get("tb"))
check("context is the biggest part here", p["tb"]["ctx"] > p["tb"]["sys"] > p["tb"]["q"], p["tb"])
check("reasoning and cached prompt tokens are kept", p.get("rt") == 120 and p.get("cpt") == 900, p)
check("no waste when nothing was discarded", "wt" not in p)
t.add_waste(NS(usage=NS(prompt_tokens=2800, completion_tokens=600)))
check("an empty reply that was retried is counted as waste", t.props()["wt"] == 3400)
e = chat_trace.Trace(); e.parts = {"sys": 36, "q": 36}; e.usage_from(None, [{"content": "x" * 72}], "ok")
check("an estimated answer keeps the raw char/3.6 split", e.props()["tb"] == {"sys": 10, "q": 10}, e.props().get("tb"))

# --- the aggregate
NOW = datetime(2026, 12, 3, 20, 0, tzinfo=timezone.utc)


def ev(i, pt, ct, **p):
    return I.Ev(NOW - timedelta(minutes=i), "a", "s", "chat_answered", {"query": f"q{i}", "model": "openai/gpt-oss-120b", "route": "llm", "tok_src": "api", "pt": pt, "ct": ct,
                                                                    "tb": {"sys": 900, "note": 100, "ctx": pt - 1100, "hist": 0, "q": 100}, **p}, "")


evs = [ev(1, 3000, 400, rt=300), ev(2, 5000, 500, rt=200, wt=3000), ev(3, 2000, 100), I.Ev(NOW, "a", "s", "chat_answered", {"model": "m", "pt": 10, "ct": 1, "tok_src": "est"}, "")]
b = I.token_breakdown(evs)
check("estimated rows are left out", b["answers"] == 3)
check("average prompt and total", b["avg_prompt"] == 3333 and b["avg_total"] == round((10000 + 1000) / 3), b)
check("context is the largest share of the prompt", b["context_share"] and b["context_share"] > 0.5, b["context_share"])
check("reasoning is averaged only when reported", b["completion"]["reasoning_avg"] == round(500 / 3), b["completion"])
check("waste is totalled and attributed", b["wasted"]["tokens"] == 3000 and b["wasted"]["answers"] == 1, b["wasted"])
check("the most expensive question (with its waste) is first", b["top"][0]["q"] == "q2" and b["top"][0]["wasted"] == 3000, b["top"][:1])
check("embedding is documented as zero Groq tokens", b["embedding"]["groq_tokens"] == 0)
check("an empty range gives an empty, well-formed result", I.token_breakdown([])["answers"] == 0)
T.done()
