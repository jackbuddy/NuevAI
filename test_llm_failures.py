"""Subsystem regression tests for LLM failure modes that must degrade to the retrieved answer, never a 500 (SLOW tier: retrieval reads the
live index read-only, so SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are needed; skipped with a message when they are absent). The LLM is faked.
Found by test_api_contract: a revoked or disabled Groq key (HTTP 401/403) used to surface as 'Something went wrong' (500) instead of a degraded answer.
Run: python test_llm_failures.py"""
import json
import os
import sys

os.environ.setdefault("ANALYTICS_DISABLED", "1")
os.environ.setdefault("WARMUP_DISABLED", "1")
os.environ.setdefault("ANSWER_L2_DISABLED", "1")
os.environ.setdefault("GROQ_API_KEY", "offline-test-key")

if not (os.getenv("SUPABASE_URL") and os.getenv("SUPABASE_SERVICE_ROLE_KEY")) and not os.path.exists(".env"):
    print("SKIP: no Supabase credentials (retrieval needs the live index)")
    sys.exit(0)

import httpx
from fastapi.testclient import TestClient
from groq import APIStatusError

import query_server as qs
from testkit import Checker

T = Checker("llm failures")
client = TestClient(qs.app, raise_server_exceptions=False)


def status_err(code):
    req = httpx.Request("POST", "https://api.groq.com/x")
    return APIStatusError("nope", response=httpx.Response(code, request=req), body=None)


class FakeGroq:
    def __init__(self, code):
        self.code, self.calls, self.chat, self.completions = code, 0, self, self

    def with_options(self, **kw):
        return self

    def create(self, messages, stream, **kw):
        self.calls += 1
        raise status_err(self.code)


real = qs.groq_client
try:
    for code in (401, 403, 400, 404, 500, 503, 529):
        qs._hits.clear()
        qs.groq_client = FakeGroq(code)
        q = "When is the Thanksgiving break and what clubs are about robotics, and who is the head of school?"   # a multi-part question: not answerable without the model
        r = client.post("/api/chat", json={"query": q})
        j = r.json() if r.status_code == 200 else {}
        T.check(f"LLM HTTP {code}: /api/chat degrades to a 200 retrieved answer, not a 500", r.status_code == 200 and j.get("degraded") is True and j.get("answer"), f"{r.status_code} {r.text[:160]}")
        qs._hits.clear()
        r = client.post("/api/chat/stream", json={"query": q})
        T.check(f"LLM HTTP {code}: the stream ends cleanly with a done event", r.status_code == 200 and "event: done" in r.text and "event: error" not in r.text, f"{r.status_code} {r.text[-200:]}")
    qs._hits.clear()
    qs.groq_client = FakeGroq(401)
    qs.groq_client.calls = 0
    client.post("/api/chat", json={"query": "When is the Thanksgiving break and what clubs are about robotics, and who is the head of school?"})
    T.check("a rejected key tries each model once (bounded), not forever", 1 <= qs.groq_client.calls <= 1 + len(qs.FALLBACK_MODELS), qs.groq_client.calls)
finally:
    qs.groq_client = real
    qs._hits.clear()

# ---- the model invents a phone number / email / placeholder: it must never reach the visitor, streamed or not
BAD = "I don't have that information; you can reach the Dean of Students office at (415) 555-1234, or email [email] or dean@nuevaschool.org."
class FakeOk:
    def __init__(self, text):
        self.text, self.chat, self.completions = text, self, self

    def with_options(self, **kw):
        return self

    def create(self, messages, stream, **kw):
        if stream:
            def gen():
                for w in self.text.split(" "):
                    yield type("Ch", (), {"choices": [type("C", (), {"delta": type("X", (), {"content": w + " "})()})()]})()
            return gen()
        return type("R", (), {"choices": [type("C", (), {"message": type("M", (), {"content": self.text})()})()]})()


try:
    qs._hits.clear(); qs.answer_cache.clear(); qs.groq_client = FakeOk(BAD)
    Q = "What is the cell phone policy at the upper school and who do I contact about it?"
    r = client.post("/api/chat", json={"query": Q})
    a = r.json().get("answer", "") if r.status_code == 200 else ""
    T.check("model invents contacts: /api/chat answer has no 555 number, no [email], no invented address", r.status_code == 200 and a and "555" not in a and "[email]" not in a and "dean@nuevaschool.org" not in a, f"{r.status_code} {a[:200]}")
    T.check("... and the sentence around it survives", "Dean of Students office" in a and "school's website" in a, a)
    qs._hits.clear(); qs.answer_cache.clear()
    r = client.post("/api/chat/stream", json={"query": "What is the cell phone policy at the middle school and who do I contact about it?"})
    events = [l[7:] for l in r.text.splitlines() if l.startswith("event: ")]
    T.check("... the stream tells the client to replace the text it already showed", r.status_code == 200 and "replace" in events and events.index("replace") < events.index("done"), events)
    body = r.text.split("event: replace\ndata: ", 1)[1].split("\n\n", 1)[0] if "event: replace" in r.text else "{}"
    T.check("... and the replacement is clean", "555" not in body and "[email]" not in body and "dean@nuevaschool.org" not in body, body[:200])
    qs._hits.clear(); qs.answer_cache.clear(); qs.groq_client = FakeOk("Here is a plain answer with no contact details.")
    r = client.post("/api/chat/stream", json={"query": "What does the handbook say about laptops in class?"})
    T.check("a clean streamed answer sends no replace event", "event: replace" not in r.text and "event: done" in r.text)
finally:
    qs.groq_client = real
    qs._hits.clear(); qs.answer_cache.clear()
T.done()
