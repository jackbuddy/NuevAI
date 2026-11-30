"""Property-style tests for event_precedence.merge_for_display / merge_games / dedupe_events with a FIXED seed (deterministic).
The invariants the Calendar tab and chat rely on: never more rows out than in, nothing invented, inputs untouched, order-independent counts,
idempotent, superseded rows never show, and a merged game always keeps the facts either copy had. Pure; no I/O. Run: python test_event_properties.py"""
import copy
import random

import event_precedence as E
from testkit import Checker

T = Checker("event properties")
check = T.check
rng = random.Random(20261130)

TEAMS = ["US Boys Basketball Varsity", "US Boys Varsity Basketball", "US Boys JV Basketball", "US Boys Basketball JV", "US Girls Soccer", "MS (5th/6th - JVA) Boys' Basketball"]
OPPS = ["", "San Mateo", "San Mateo High School", "Pinewood", "Cristo Rey", "Cristo Rey San Jose Jesuit", "Kehillah", "Kehillah Jewish School"]


def make(i):
    team, opp = rng.choice(TEAMS), rng.choice(OPPS)
    side = rng.choice(["Home", "Away", ""])
    title = f"{team} - Game" + (f" {opp}" if opp else "") + (f" - {side}" if side else "")
    src = rng.choice(["calendar", "calendar_sheet"])
    cid = rng.choice(["cal-", "sheet-", "share-"]) + f"{i:012x}"
    day = f"2026-12-{rng.randint(1, 4):02d}"
    start = rng.choice(["16:00", "17:30", "19:00", None])
    m = {"summary": title, "event_date": day, "end_date": day, "start_time": start, "end_time": None, "location": rng.choice(["", "SM Gym", "Pinewood School"]),
         "source": src, "kind": "game", "home_away": side.lower(), "source_date": f"2026-11-{rng.randint(1, 28):02d}"}
    if rng.random() < 0.1:
        m["superseded"] = True
    return {"chunk_id": cid, "content": f"Title: {title}\nDate: {day}", "metadata": m}


for trial in range(40):
    rows = [make(i) for i in range(rng.randint(0, 25))]
    snap = copy.deepcopy(rows)
    out = E.merge_for_display(rows)
    ok_len = len(out) <= len([r for r in rows if not r["metadata"].get("superseded")])
    ids_in = {r["chunk_id"] for r in rows}
    ok_subset = all(r["chunk_id"] in ids_in for r in out)
    ok_live = not any(r["metadata"].get("superseded") for r in out)
    ok_pure = rows == snap
    shuffled = rows[:]; rng.shuffle(shuffled)
    ok_count = len(E.merge_for_display(shuffled)) == len(out)
    again = E.merge_for_display(out)
    ok_idem = len(again) == len(out) and [r["chunk_id"] for r in again] == [r["chunk_id"] for r in out]
    if not (ok_len and ok_subset and ok_live and ok_pure and ok_count and ok_idem):
        check(f"trial {trial}: invariants hold", False, dict(len=ok_len, subset=ok_subset, live=ok_live, pure=ok_pure, count=ok_count, idem=ok_idem))
        break
else:
    check("40 random schedules: never more rows out than in, nothing invented, superseded never shown, inputs untouched, count independent of order, idempotent", True)

# a merged game never loses a fact either copy had (location / time)
lost = 0
for trial in range(60):
    a, b = make(1), make(2)
    for r in (a, b):
        r["metadata"].pop("superseded", None)
        r["metadata"]["event_date"] = r["metadata"]["end_date"] = "2026-12-01"
        r["metadata"]["start_time"] = "17:30"
        r["metadata"]["summary"] = "US Boys Basketball JV - Game San Mateo - Away"
        r["metadata"]["home_away"] = "away"
    a["metadata"]["location"], b["metadata"]["location"] = rng.choice(["", "A gym"]), rng.choice(["", "B gym"])
    out = E.merge_games([a, b])
    if len(out) != 1:
        lost += 1
        continue
    locs = {a["metadata"]["location"], b["metadata"]["location"]} - {""}
    if locs and out[0]["metadata"]["location"] not in locs:
        lost += 1
check("60 copies of one game merge to one row that keeps a real location whenever any copy had one", lost == 0, lost)

# empty and degenerate input
check("empty input", E.merge_for_display([]) == [] and E.merge_games([]) == [] and E.dedupe_events([]) == [])
check("a row with no metadata does not crash", len(E.merge_for_display([{"chunk_id": "x"}])) == 1 and len(E.merge_games([{"chunk_id": "x"}])) == 1)
check("rows with no date or summary do not crash", len(E.merge_for_display([{"chunk_id": "a", "metadata": {}}, {"chunk_id": "b", "metadata": {}}])) in (1, 2))
check("malformed times do not crash", len(E.merge_for_display([{"chunk_id": "a", "metadata": {"summary": "X", "event_date": "2026-12-01", "start_time": "25:99zz", "end_time": "later"}}])) == 1)
for t in ("", None, "9:5", "09:05", "7pm"):
    E._mins(t)
check("_mins: valid and invalid times", E._mins("09:05") == 545 and E._mins("9:05") == 545 and E._mins("7pm") is None and E._mins(None) is None and E._mins("") is None)
check("_same_slot: touching windows differ, nested windows match, missing times never match unless identical", not E._same_slot({"start_time": "16:30", "end_time": "17:00"}, {"start_time": "17:00", "end_time": "18:30"})
      and E._same_slot({"start_time": "11:00", "end_time": "13:15"}, {"start_time": "11:30", "end_time": "12:30"}) and not E._same_slot({"start_time": "11:00"}, {"start_time": "12:00"}) and E._same_slot({"start_time": None}, {"start_time": None}))
check("_opponent: strips side and noise words, handles a missing opponent", E._opponent("US Boys JV - Game San Mateo High School - Away") == frozenset({"san", "mateo"}) and E._opponent("US Boys JV - Game - Home") == frozenset() and E._opponent("Not a game") == frozenset())
T.done()
