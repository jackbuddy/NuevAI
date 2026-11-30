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
print(f"{fails} failure(s)")
raise SystemExit(1 if fails else 0)
