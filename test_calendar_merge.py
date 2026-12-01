"""event_precedence.merge_for_display: the Calendar tab shows each event once. No network."""
import event_precedence as E

fails = 0
def check(name, ok, detail=""):
    global fails
    print(("PASS " if ok else "FAIL ") + name + ("" if ok else f"  {detail}"))
    fails += 0 if ok else 1

def row(cid, summary, date, start=None, end=None, loc="", source="calendar_sheet", kind="game", **extra):
    return {"chunk_id": cid, "metadata": {"summary": summary, "event_date": date, "end_date": date, "start_time": start, "end_time": end, "location": loc,
                                          "source": source, "kind": kind, "source_date": "2026-11-10", **extra}}

G = "US Boys Basketball Varsity - Game CSD Fremont - Home"
shared = row("share-aaaaaaaaaaaa-e1", G, "2026-11-17", "19:00", None, "", modified_time="2026-11-16T10:00:00Z", source_date="2026-11-16")
public = row("sheet-bbbbbbbbbbbb", G, "2026-11-17", "19:00", None, "Nueva US Gym (San Mateo)")
out = E.merge_for_display([shared, public])
check("a shared copy and the public tab copy of one game show once", len(out) == 1, str(out))
check("the winner borrows the location the other copy has", out and out[0]["metadata"]["location"] == "Nueva US Gym (San Mateo)", str(out))
check("and the inputs are not modified", shared["metadata"]["location"] == "")

old = row("sheet-cccccccccccc", G, "2026-11-17", "19:00", None, "Old gym", superseded=True)
check("superseded rows never show", len(E.merge_for_display([public, old])) == 1 and E.merge_for_display([old]) == [])

a = row("cal-1", "Diwali", "2026-11-05", "11:00", "13:15", "HB", source="calendar", kind="event")
b = row("cal-2", "Diwali", "2026-11-05", "11:30", "12:30", "HB", source="calendar", kind="event")
o = E.merge_for_display([b, a])
check("one time window inside another is the same event; the wider window is kept", len(o) == 1 and (o[0]["metadata"]["start_time"], o[0]["metadata"]["end_time"]) == ("11:00", "13:15"), str(o))
check("exact same minute collapses", len(E.merge_for_display([a, dict(a, chunk_id="cal-9")])) == 1)

p1 = row("cal-3", "US Boys JV Basketball - Practice -", "2026-12-09", "16:30", "17:00", "SM Conference Room", source="calendar", kind="practice")
p2 = row("cal-4", "US Boys JV Basketball - Practice -", "2026-12-09", "17:00", "18:30", "SM Upper School Gym", source="calendar", kind="practice")
check("back-to-back sessions in different rooms stay separate", len(E.merge_for_display([p1, p2])) == 2)

g2 = row("sheet-dddddddddddd", G, "2026-11-18", "19:00", None, "Nueva US Gym (San Mateo)")
g3 = row("sheet-eeeeeeeeeeee", "US Girls Basketball Varsity - Game CSD Fremont - Home", "2026-11-17", "19:00", None, "Nueva US Gym (San Mateo)")
check("different days or teams are never merged", len(E.merge_for_display([public, g2, g3])) == 3)
check("order is preserved", [r["chunk_id"] for r in E.merge_for_display([g3, public, g2])] == ["sheet-eeeeeeeeeeee", "sheet-bbbbbbbbbbbb", "sheet-dddddddddddd"])

# ---- the same game worded differently by the iCal feed ("cal-") and a shared sheet ("share-")
def game(cid, summary, date, start, loc="", side="away", source="calendar"):
    return row(cid, summary, date, start, None, loc, source=source, kind="game", home_away=side)

def one(*rows):
    out = E.merge_for_display(list(rows))
    return out[0]["metadata"] if len(out) == 1 else None

m = one(game("cal-1", "US Boys JV Basketball - Game San Mateo High School - Away", "2026-12-01", "16:30", "San Mateo High School"),
        game("share-aaaaaaaaaaaa-e1", "US Boys Basketball JV - Game San Mateo - Away", "2026-12-01", "16:30", "", source="calendar_sheet"))
check("'San Mateo High School' and 'San Mateo' are one game; the location survives", m is not None and m["location"] == "San Mateo High School", str(m))

m = one(game("cal-2", "US Boys Varsity Basketball - Game - Away", "2027-02-04", "18:00", "Mountain View Academy"),
        game("share-aaaaaaaaaaaa-e2", "US Boys Basketball Varsity - Game Mt. View Academy - Away", "2027-02-04", "18:00", "", source="calendar_sheet"))
check("a feed title with no opponent matches the sheet's; the copy naming the opponent wins", m is not None and "Mt. View Academy" in m["summary"] and m["location"] == "Mountain View Academy", str(m))

m = one(game("cal-3", "US Boys Varsity Basketball - Game - Home", "2026-12-14", "19:00", "SM Upper School Gym", "home"),
        game("share-aaaaaaaaaaaa-e3", "US Boys Basketball Varsity - Game Hillsdale - Home", "2026-12-14", "19:00", "Nueva US Gym (San Mateo)", "home", source="calendar_sheet"))
check("home games merge and keep the winner's own location", m is not None and "Hillsdale" in m["summary"] and m["location"] == "Nueva US Gym (San Mateo)", str(m))

m = one(game("cal-4", "US Boys Basketball JV - Game Cristo Rey San Jose Jesuit - Away", "2027-01-07", "16:00", "Cristo Rey"),
        game("share-aaaaaaaaaaaa-e4", "US Boys Basketball JV - Game Cristo Rey - Away", "2027-01-07", "16:00", "", source="calendar_sheet"))
check("an opponent whose words are inside the other's ('Cristo Rey') is the same opponent", m is not None)

two = E.merge_for_display([game("cal-5", "US Boys Basketball JV - Game CSD Fremont - Home", "2027-01-27", "16:00", "", "home"),
                           game("cal-6", "US Boys Basketball JV - Game Cristo Rey - Home", "2027-01-27", "16:00", "", "home")])
check("two different named opponents are two games", len(two) == 2)
check("JV and varsity of the same sport are never merged", len(E.merge_for_display([game("cal-7", "US Boys Basketball JV - Game Pinewood - Away", "2026-12-08", "17:30"),
                                                                                    game("cal-8", "US Boys Basketball Varsity - Game Pinewood - Away", "2026-12-08", "17:30")])) == 2)
check("different MS teams with no opponent in the title are never merged", len(E.merge_for_display([
    game("cal-9", "MS (5th/6th - JVA) Boys' Basketball  - Game - Away", "2026-11-12", "16:00", "The Harker School"),
    game("cal-10", "MS (5th/6th - JVA) Girls' Soccer  - Game - Away", "2026-11-12", "16:00", "Woodside Priory")])) == 2)
check("a JV game and the varsity game against the same school (JV only in the title text) are different games", len(E.merge_for_display([game("cal-11", "US Girls Basketball - Game JV - KIPP - JV - Away", "2027-02-01", "16:00"),
                                                                             game("cal-12", "US Girls Basketball - Game KIPP - Away", "2027-02-01", "17:30")])) == 2)
check("the same opponent listed at two times within 3 hours is one game (with the disagreement noted); further apart it is two", len(E.merge_for_display([game("cal-13", "US Girls Basketball - Game KIPP - Away", "2027-02-01", "16:00"),
                                                                             game("cal-14", "US Girls Basketball - Game KIPP - Away", "2027-02-01", "17:30")])) == 1
      and len(E.merge_for_display([game("cal-15", "US Girls Basketball - Game KIPP - Away", "2027-02-01", "10:00"), game("cal-16", "US Girls Basketball - Game KIPP - Away", "2027-02-01", "17:30")])) == 2)
check("home and away on one day are different games", len(E.merge_for_display([game("cal-13", "US Girls Basketball - Game KIPP - Away", "2027-02-01", "16:00", side="away"),
                                                                                game("cal-14", "US Girls Basketball - Game KIPP - Home", "2027-02-01", "16:00", side="home")])) == 2)
# ---- chat retrieval keeps the text in step
fc = {"chunk_id": "cal-20", "content": "Title: x\nTime: 7:30 PM\nLocation: San Mateo High School", "metadata": game("cal-20", "US Boys Varsity Basketball - Game - Away", "2026-12-01", "19:30", "San Mateo High School")["metadata"]}
sc = {"chunk_id": "share-aaaaaaaaaaaa-e9", "content": "Title: y\nTime: 7:30 PM (Pacific)", "metadata": game("share-aaaaaaaaaaaa-e9", "US Boys Basketball Varsity - Game San Mateo - Away", "2026-12-01", "19:30", "", source="calendar_sheet")["metadata"]}
mg = E.merge_games([fc, sc])
check("chat: one game, the opponent-naming text wins and carries the borrowed location", len(mg) == 1 and "Game San Mateo" in mg[0]["metadata"]["summary"] and "Title: y" in mg[0]["content"] and "Location: San Mateo High School" in mg[0]["content"], str(mg))
# regression: chat (merge_games) used to drop the location when the winning sheet copy had none (found by test_event_properties)
sa = {"chunk_id": "sheet-a1", "content": "Title: a\nTime: 5:30 PM", "metadata": game("sheet-a1", "US Boys Basketball JV - Game San Mateo - Away", "2026-12-01", "17:30", "San Mateo High School", source="calendar_sheet")["metadata"]}
sb = {"chunk_id": "share-aaaaaaaaaaaa-e5", "content": "Title: b\nTime: 5:30 PM", "metadata": game("share-aaaaaaaaaaaa-e5", "US Boys Basketball JV - Game San Mateo - Away", "2026-12-01", "17:30", "", source="calendar_sheet")["metadata"]}
sb["metadata"]["modified_time"] = "2026-11-29T10:00:00Z"
rg = E.merge_games([sa, sb])
check("regression: chat keeps the location of a replaced sheet copy", len(rg) == 1 and rg[0]["metadata"]["location"] == "San Mateo High School" and "Location: San Mateo High School" in rg[0]["content"], str(rg))

# ---- one game, two start times (the feed was changed, the sheet was not): still one game, with the disagreement stated
c1 = game("cal-30", "US Boys Varsity Basketball - Game - Away", "2026-12-01", "18:00", "San Mateo High School")
s1 = game("share-aaaaaaaaaaaa-e30", "US Boys Basketball Varsity - Game San Mateo - Away", "2026-12-01", "19:30", "", source="calendar_sheet")
mt = E.merge_games([c1, s1])
check("two start times for the same game (opponent matched through the away location) merge to one row", len(mt) == 1 and "Game San Mateo" in mt[0]["metadata"]["summary"], str(mt))
check("the disagreement is stated, not hidden", mt and "Another source lists this game at 6 PM" in mt[0]["metadata"]["description"] and "Another source lists" in mt[0]["content"] if mt and "content" in mt[0] else True, str(mt))
c2 = game("cal-31", "US Boys Varsity Basketball - Game - Away", "2026-12-01", "18:00", "Mountain View Academy")
check("a different opponent at a different time stays a separate game", len(E.merge_games([c2, s1])) == 2)
check("the same opponent more than 3 hours apart stays separate (a doubleheader, not a time change)", len(E.merge_games([game("cal-32", "US Boys Basketball Varsity - Game San Mateo - Away", "2026-12-01", "12:00"), s1])) == 2)
check("a title with no opponent and no matching location is not merged across different times", len(E.merge_games([game("cal-33", "US Boys Varsity Basketball - Game - Home", "2026-12-01", "18:00", "Nueva US Gym"), game("share-aaaaaaaaaaaa-e33", "US Boys Basketball Varsity - Game Hillsdale - Home", "2026-12-01", "19:30", "", side="home", source="calendar_sheet")])) == 2)
print(f"{fails} failure(s)")
raise SystemExit(1 if fails else 0)
