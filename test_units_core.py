"""Unit tests for the small shared helpers: cache, qnorm, guard.sanitize, analytics ingestion and trimming, freshness, follow-up grade helpers.
Black-box (inputs -> outputs) plus white-box boundary cases. Pure and idempotent: no network, no database, no files written; the few module
globals touched (qnorm vocabulary, ANALYTICS_DISABLED) are restored. Run: python test_units_core.py"""
import json
import os
import time
from datetime import date, datetime, timedelta, timezone

from testkit import Checker

os.environ.setdefault("ANALYTICS_DISABLED", "1")
T = Checker("core units")
check = T.check

# ------------------------------------------------------------------ cache.TTLCache
from cache import TTLCache

c = TTLCache(max_items=3, ttl=60)
check("cache: miss then hit, stats count both", c.get("a") is None and (c.set("a", 1), c.get("a"))[1] == 1 and c.stats() == {"items": 1, "hits": 1, "misses": 1, "hit_rate": 0.5}, c.stats())
check("cache: stats on an unused cache have no hit rate (no divide by zero)", TTLCache().stats()["hit_rate"] is None)
c = TTLCache(max_items=2, ttl=60)
c.set("a", 1); c.set("b", 2); c.get("a"); c.set("c", 3)           # reading 'a' makes 'b' the least recently used
check("cache: LRU evicts the least recently READ key", c.get("b") is None and c.get("a") == 1 and c.get("c") == 3)
c = TTLCache(ttl=60)
c.set("x", "v", ttl=-1)
check("cache: an already expired entry is a miss and is removed", c.get("x") is None and c.stats()["items"] == 0)
c.set("y", "v", ttl=0.05); time.sleep(0.08)
check("cache: entries expire after their own ttl", c.get("y") is None)
c.set("k", 1); c.set("k", 2)
check("cache: set overwrites and keeps one item", c.get("k") == 2 and c.stats()["items"] == 1)
c.clear()
check("cache: clear empties it", c.stats()["items"] == 0)
big = TTLCache(max_items=1)
for i in range(50):
    big.set(i, i)
check("cache: never exceeds max_items", big.stats()["items"] == 1 and big.get(49) == 49)

# ------------------------------------------------------------------ qnorm
import qnorm

check("qnorm.stem: plural, tense and -ies", qnorm.stem("courses") == "course" and qnorm.stem("qualifies") == "qualify" and qnorm.stem("offered") == "offer", [qnorm.stem(x) for x in ("courses", "qualifies", "offered")])
check("qnorm.stem: short words and non-alphabetic tokens are left alone", qnorm.stem("bus") == "bus" and qnorm.stem("4th") == "4th" and qnorm.stem("a-b") == "a-b")
check("qnorm.stem: is idempotent on its own output for typical words", all(qnorm.stem(qnorm.stem(w)) == qnorm.stem(w) for w in ("courses", "clubs", "advisors", "scheduling", "practices")))
check("qnorm.tokenize: lowercases, keeps inner . ' - (a trailing apostrophe is dropped)", qnorm.tokenize("What's the Q&A for A' Day, 9.1-b?") == ["what's", "the", "q", "a", "for", "a", "day", "9.1-b"], qnorm.tokenize("What's the Q&A for A' Day, 9.1-b?"))
check("qnorm.tokenize: empty and punctuation-only give nothing", qnorm.tokenize("") == [] and qnorm.tokenize("?!...") == [])
check("qnorm._edit_distance: swap costs 1, boundary at the limit", qnorm._edit_distance("lunch", "lucnh", 2) == 1 and qnorm._edit_distance("abc", "abc", 1) == 0 and qnorm._edit_distance("abcdef", "a", 2) == 3)
check("qnorm._edit_distance: stops early above the limit", qnorm._edit_distance("kitten", "sitting", 1) == 2)

_saved = qnorm._vocab
try:
    qnorm.set_vocab({"calendar": 500, "schedule": 400, "basketball": 300, "tournament": 120, "lunch": 900, "volleyball": 200})
    check("qnorm.fix_typos: snaps an unknown 5+ letter word to the indexed one", qnorm.fix_typos("calender for tomorow") .startswith("calendar") and "calendar" in qnorm.fix_typos("the calender"), qnorm.fix_typos("the calender"))
    check("qnorm.fix_typos: slang table runs first ('b ball', 'tmrw')", qnorm.fix_typos("b ball tmrw") == "basketball tomorrow", qnorm.fix_typos("b ball tmrw"))
    check("qnorm.fix_typos: a capitalised unknown word mid-sentence (a name) is left alone", qnorm.fix_typos("is Tornament Hall open") == "is Tornament Hall open", qnorm.fix_typos("is Tornament Hall open"))
    check("qnorm.fix_typos: the same word in lower case is snapped to the indexed spelling", qnorm.fix_typos("is tornament hall open") == "is tournament hall open", qnorm.fix_typos("is tornament hall open"))
    check("qnorm.fix_typos: words with digits and short words are left alone", qnorm.fix_typos("room b12 lnch 4th") == "room b12 lnch 4th")
    check("qnorm.fix_typos: known words and extra_known are untouched", qnorm.fix_typos("tournament zorbix", extra_known={"zorbix"}) == "tournament zorbix")
    once = qnorm.fix_typos("when is the volleybal tournement")
    check("qnorm.fix_typos: idempotent (fixing the fixed text changes nothing)", qnorm.fix_typos(once) == once, once)
    check("qnorm.fix_typos: empty string", qnorm.fix_typos("") == "")
    check("qnorm.known / df: indexed, inflected, common and unknown", qnorm.known("calendars") and qnorm.known("the") and not qnorm.known("zzzzz") and qnorm.df("lunch") == 900 and qnorm.df("nope") == 0)
    qnorm.set_vocab({})
    check("qnorm.fix_typos: with no vocabulary only the slang table applies", qnorm.fix_typos("calender tmrw tornament") == "calendar tomorrow tornament", qnorm.fix_typos("calender tmrw tornament"))
finally:
    qnorm.set_vocab(_saved)

# ------------------------------------------------------------------ guard.sanitize
import guard

check("sanitize: zero-width and bidi characters are removed", guard.sanitize("a​b‮c⁦d") == "abcd", repr(guard.sanitize("a​b‮c⁦d")))
check("sanitize: control characters removed, tabs and spaces collapse", guard.sanitize("a\x00b\x07c \t d") == "abc d", repr(guard.sanitize("a\x00b\x07c \t d")))
check("sanitize: fullwidth letters fold to plain ASCII (NFKC)", guard.sanitize("ＬＵＮＣＨ？") == "LUNCH?")
check("sanitize: None and empty are an empty string", guard.sanitize(None) == "" and guard.sanitize("") == "" and guard.sanitize("   ") == "")
check("sanitize: idempotent", all(guard.sanitize(guard.sanitize(s)) == guard.sanitize(s) for s in ("a​b", "ＬＵＮＣＨ", " x  y ", "plain")))
check("sanitize: newlines survive (they carry meaning in pasted text)", "\n" in guard.sanitize("one\ntwo"))

# ------------------------------------------------------------------ analytics: _fit and Analytics.record
import analytics

small = {"query": "q", "n": 1}
check("analytics._fit: small props pass through unchanged", analytics._fit(small) == small)
huge = {"query": "x" * 5000, "attempts": [1, 2, 3, 4, 5], "n_att": 5, "waited_ms": 12, "keep": "me"}
fit = analytics._fit(huge)
check("analytics._fit: oversize props are trimmed under the limit, essentials kept", len(json.dumps(fit, default=str)) <= analytics.MAX_PROPS_BYTES and fit.get("keep") == "me" and len(fit["query"]) <= 120, str(fit)[:200])
hopeless = {"_x": 1, **{f"k{i}": "y" * 200 for i in range(40)}}
fit = analytics._fit(hopeless)
check("analytics._fit: hopeless props collapse to a marker that keeps '_' keys", fit.get("truncated") is True and fit.get("_x") == 1 and len(json.dumps(fit)) < analytics.MAX_PROPS_BYTES)
check("analytics._fit: does not mutate its input", "query" in huge and len(huge["query"]) == 5000 and len(huge["attempts"]) == 5)

os.environ.pop("ANALYTICS_DISABLED", None)
try:
    A = analytics.Analytics(lambda: None, start_thread=False)
    ok_id = "anon-12345678"
    check("analytics.record: a valid event is accepted and buffered", A.record("page_view", ok_id, "sess1234", {"p": 1}, "/", "Mozilla/5.0") is True and len(A._buf) == 1)
    A.record("clicked", ok_id, "sess1234", {"a": 1, "_b": 2})
    pr = A._buf[-1]["props"]
    check("analytics.record: audience is stamped server-side and a client-sent '_'-prefixed prop is dropped", pr.get("a") == 1 and "_b" not in pr and pr.get("_aud") == "user" and pr.get("_eid"), str(pr))
    for bad_event in ("", "Page", "9x", "a", "x" * 41, "has space", None):
        before = A.counters["rejected"]
        r = A.record(bad_event, ok_id)
        check(f"analytics.record: rejects event name {bad_event!r}", r is False and A.counters["rejected"] == before + 1)
    for bad_id in ("", "short", "bad id!!!", "x" * 65, None):
        check(f"analytics.record: rejects anon id {bad_id!r}", A.record("page_view", bad_id) is False)
    check("analytics.record: duplicate event ids are dropped (replayed batch)", A.record("clicked", ok_id, eid="evt-000001") is True and A.record("clicked", ok_id, eid="evt-000001") is False and A.counters["duplicates"] == 1)
    check("analytics.record: a malformed eid is replaced, not trusted", A.record("clicked", ok_id, eid="bad id") is True and A.record("clicked", ok_id, eid="bad id") is True)
    check("analytics.record: non-dict props are ignored, not an error", A.record("clicked", ok_id, props="oops") is True)  # type: ignore[arg-type]
    skewed = (datetime.now(timezone.utc) + timedelta(days=3)).isoformat()
    A.record("clicked", ok_id, ts=skewed)
    got = datetime.fromisoformat(A._buf[-1]["ts"])
    check("analytics.record: a client clock more than a day off is replaced by the server's", abs((got - datetime.now(timezone.utc)).total_seconds()) < 60, A._buf[-1]["ts"])
    near = (datetime.now(timezone.utc) - timedelta(hours=2)).isoformat()
    A.record("clicked", ok_id, ts=near)
    check("analytics.record: a client time within a day is kept", A._buf[-1]["ts"] == datetime.fromisoformat(near).isoformat(), A._buf[-1]["ts"])
    check("analytics.record: garbage timestamps do not raise", A.record("clicked", ok_id, ts="not-a-date") is True)
    os.environ["ANALYTICS_DISABLED"] = "1"
    check("analytics.record: ANALYTICS_DISABLED keeps test runs out of the metrics", A.record("page_view", ok_id) is False)
finally:
    os.environ["ANALYTICS_DISABLED"] = "1"

# ------------------------------------------------------------------ freshness
import freshness

check("freshness.current_start: August is the first month of the school year", freshness.current_start(date(2026, 8, 1)) == 2026 and freshness.current_start(date(2026, 7, 31)) == 2025 and freshness.current_start(date(2027, 1, 15)) == 2026)
os.environ["SCHOOL_YEAR_START"] = "2030"
check("freshness.current_start: SCHOOL_YEAR_START overrides", freshness.current_start(date(2026, 9, 1)) == 2030)
os.environ["SCHOOL_YEAR_START"] = "abc"
check("freshness.current_start: a non-numeric override is ignored", freshness.current_start(date(2026, 9, 1)) == 2026)
del os.environ["SCHOOL_YEAR_START"]
check("freshness.label", freshness.label(2026) == "2026-27" and freshness.label(2099) == "2099-00")
check("freshness.school_years_in: full and short ranges, only consecutive years", freshness.school_years_in("2026-27 and 25-26, not 2026-29") == {2026, 2025}, freshness.school_years_in("2026-27 and 25-26, not 2026-29"))
check("freshness.full_dates_in: month names and numeric, invalid dates skipped", freshness.full_dates_in("Oct 5, 2026 and 10/6/2026 but Feb 30, 2026") == [date(2026, 10, 5), date(2026, 10, 6)], freshness.full_dates_in("Oct 5, 2026 and 10/6/2026 but Feb 30, 2026"))
check("freshness.parse_day: ISO with Z, date-only, junk, empty", freshness.parse_day("2026-11-10T08:00:00Z") == "2026-11-10" and freshness.parse_day("2026-11-10") == "2026-11-10" and freshness.parse_day("nope") is None and freshness.parse_day(None) is None and freshness.parse_day("") is None)
check("freshness.email_age_days: never negative, None for junk", freshness.email_age_days("2026-11-20", date(2026, 11, 10)) == 0 and freshness.email_age_days("2026-11-01", date(2026, 11, 10)) == 9 and freshness.email_age_days("x") is None)
check("freshness.day_label", freshness.day_label("2026-10-28") == "Oct 28, 2026" and freshness.day_label("junk") == "")
check("freshness.title_key: strips years and punctuation so renamed copies match", freshness.title_key("Course Catalog 2025-26!") == freshness.title_key("course catalog 2026-27"))
check("freshness row kinds from chunk ids", freshness.is_email_row("email-abc") and freshness.is_share_row("share-abc-e1") and not freshness.is_email_row("sheet-abc") and freshness.is_ingested_row("email-x") and freshness.is_ingested_row("share-x") and not freshness.is_ingested_row("cal-x"))

# ------------------------------------------------------------------ followup grade helpers
import followup

check("valid_grade: boundaries 9 and 12, strings, junk", followup.valid_grade(9) == 9 and followup.valid_grade("12") == 12 and followup.valid_grade(8) is None and followup.valid_grade(13) is None and followup.valid_grade("x") is None and followup.valid_grade(None) is None and followup.valid_grade(10.7) == 10)
check("apply_grade: no grade or a grade-insensitive question changes nothing", followup.apply_grade("what's for lunch", 11) == "what's for lunch" and followup.apply_grade("which advisory am I in", None) == "which advisory am I in")
check("apply_grade: grade-sensitive questions get the grade (and never twice)", (lambda q: followup.apply_grade(q, 11) == followup.apply_grade(q, 11))("which advisory am I in"))

# ------------------------------------------------------------------ index tombstones (rows deleted on purpose stay deleted)
import tempfile
from pathlib import Path
from pipeline import index as pindex

with tempfile.TemporaryDirectory() as d:
    f = Path(d) / "t.txt"
    f.write_text("# header comment\nabc-0001  # a duplicate\n\n   \ndef-0002\n#ghi-0003\n", encoding="utf-8")
    check("tombstones: ids are read, comments and blank lines ignored", pindex.load_tombstones(f) == {"abc-0001", "def-0002"}, pindex.load_tombstones(f))
    check("tombstones: a missing file means none (never an error)", pindex.load_tombstones(Path(d) / "nope.txt") == set())
chunks = [{"chunk_id": "abc-0001"}, {"chunk_id": "keep-1"}, {"chunk_id": "def-0002"}]
check("tombstones: tombstoned chunks are dropped from the plan, the rest kept in order", [c["chunk_id"] for c in pindex.apply_tombstones(chunks, {"abc-0001", "def-0002"})] == ["keep-1"])
check("tombstones: an empty list keeps everything and the input list is not modified", len(pindex.apply_tombstones(chunks, set())) == 3 and len(chunks) == 3)
real = pindex.load_tombstones()
check("tombstones: the committed list is non-empty, has only plausible chunk ids and no duplicates", len(real) > 100 and all(len(x) >= 8 and " " not in x for x in real) and len(real) == len([l for l in pindex.TOMBSTONES_FILE.read_text().splitlines() if l and not l.startswith("#")]))

# ------------------------------------------------------------------ follow-up: time phrases and existential "there" are not back-references
H_LUNCH = [{"role": "user", "content": "What's for lunch today?"}, {"role": "assistant", "content": "San Mateo (Upper School): the menu."}]
for q in ("what athletic events are happening this week", "what clubs meet this week", "is there a game this weekend", "are there any games that week", "is there a home game tonight",
          "what's happening this semester", "when is the next game this season", "is there school this friday"):
    check(f"followup: a new question that says 'this/that <period>' or 'is there' is left alone ({q!r})", followup.resolve(q, H_LUNCH) == (q, None), followup.resolve(q, H_LUNCH))
check("followup: a real pronoun is still resolved ('who teaches it?')", followup.resolve("who teaches it?", [{"role": "user", "content": "Tell me about Physics"}])[1] == "pronoun")
check("followup: 'this class' is still a back-reference", followup.resolve("who teaches this class", [{"role": "user", "content": "Tell me about Physics"}])[1] == "pronoun")
check("followup: 'what about this week?' is still a date follow-up", followup.resolve("what about this week?", [{"role": "user", "content": "when are the varsity basketball games"}])[1] == "date")
check("followup.has_pronoun: unit cases", followup.has_pronoun("what room is that in") and followup.has_pronoun("when do they meet") and not followup.has_pronoun("what's on this week")
      and not followup.has_pronoun("is there a game") and not followup.has_pronoun("there are games that weekend") and followup.has_pronoun("is that on this week"))

for q in ("what clubs are there that involve coding", "which clubs meet that involve robotics", "who is the teacher that teaches physics", "is there a club that meets on friday",
          "tell me about the one that meets at lunch"):
    check(f"followup: a relative 'that' is not a reference to the previous question ({q!r})", followup.resolve(q, H_LUNCH) == (q, None), followup.resolve(q, H_LUNCH))
H_SE = [{"role": "user", "content": "Who teaches Software Engineering?"}, {"role": "assistant", "content": "x"}]
for q, want in (("what room is that in", "what room is Software Engineering in"), ("who teaches that", "who teaches Software Engineering"), ("when does that meet", "when does Software Engineering meet"),
                ("is that offered in spring", "is Software Engineering offered in spring")):
    check(f"followup: a demonstrative 'that' still resolves to the subject ({q!r})", followup.resolve(q, H_SE) == (want, "pronoun"), followup.resolve(q, H_SE))
check("followup: when the previous question has no noun phrase to substitute, it is appended, never spliced into the middle of the sentence",
      followup.resolve("what do they serve on friday", H_LUNCH) == ("what do they serve on friday (What's for lunch today)", "pronoun"), followup.resolve("what do they serve on friday", H_LUNCH))

T.done()
