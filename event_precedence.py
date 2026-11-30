"""Which copy of a team event wins when the same game / practice is listed more than once.

Team schedules reach the index from several places: the daily pipeline's public team tabs (rows `sheet-*`, `source_date` = the day the tab was
last downloaded), Google Sheets shared with the ingest account (`share-*`, `modified_time` = Drive's last-modified time) and school emails
(`email-*`, `source_date` = the day it was sent). The same game can appear in more than one of them.

Rule (documented in README > Auto-ingestion): events are the same when they have the same team (the words of the team label without division /
season / 'schedule' noise), the same date, the same kind and the same opponent (or note). Of a group the NEWEST source wins, compared by day:
  * shared sheet:  its Drive last-modified day
  * email:         the day it was sent
  * public tab:    the day the pipeline last downloaded it
On a tie the shared sheet or email wins over the public tab (it was handed over deliberately); between two shared files the later full
modifiedTime wins. Rows flagged superseded (a thread that was updated, a file that is no longer shared) never show.

Used at read time by rag.py so no row of another feature is ever modified or deleted to resolve a duplicate.
"""
import re

_DROP = {"us", "ms", "ls", "nueva", "school", "upper", "middle", "lower", "schedule", "schedules", "season", "team", "the", "game", "games",
         "practice", "practices", "vs", "at", "and", "of", "co", "ed", "tab", "sheet", "copy"}


def team_tokens(summary: str) -> frozenset:
    team = re.split(r"\s+-\s+(?:Game|Practice)\b", summary or "", maxsplit=1)[0]
    team = team.split(" - ")[0]
    return frozenset(t for t in re.findall(r"[a-z0-9]+", team.lower()) if t not in _DROP and not t.isdigit())


def what(summary: str, kind: str) -> str:
    s = summary or ""
    if kind == "game":
        m = re.search(r"-\s+Game\s+(.*?)(?:\s+-\s+(?:Home|Away))?\s*$", s)
        s = m.group(1) if m else s
    elif kind == "practice":
        return "practice"
    else:
        s = s.split(" - ", 1)[1] if " - " in s else s
    return re.sub(r"[^a-z0-9]+", "", s.lower())


def _origin(row: dict) -> str:
    cid = str(row.get("chunk_id") or "")
    return "share" if cid.startswith("share-") else "email" if cid.startswith("email-") else "other"


def _stamp(row: dict) -> tuple:
    m = row.get("metadata") or {}
    o = _origin(row)
    full = str(m.get("modified_time") or m.get("source_date") or "")
    return (str(m.get("source_date") or full[:10])[:10], 1 if o in ("share", "email") else 0, full)


def dedupe_events(rows: list[dict]) -> list[dict]:
    """Drop superseded rows and, among calendar_sheet rows that describe the same event, every copy but the winner. Order is preserved."""
    rows = [r for r in rows if not (r.get("metadata") or {}).get("superseded")]
    best: dict[tuple, dict] = {}
    for r in rows:
        m = r.get("metadata") or {}
        if m.get("source") != "calendar_sheet" or not m.get("event_date"):
            continue
        toks = team_tokens(m.get("summary", ""))
        if not toks:
            continue
        k = (toks, m["event_date"], m.get("kind", ""), what(m.get("summary", ""), m.get("kind", "")))
        cur = best.get(k)
        if cur is None or _stamp(r) > _stamp(cur):
            best[k] = r
    out = []
    for r in rows:
        m = r.get("metadata") or {}
        if m.get("source") == "calendar_sheet" and m.get("event_date"):
            toks = team_tokens(m.get("summary", ""))
            if toks and best.get((toks, m["event_date"], m.get("kind", ""), what(m.get("summary", ""), m.get("kind", "")))) is not r:
                continue
        out.append(r)
    return out


_FILL = ("location", "description", "end_time", "start_time", "home_away", "division")


def merge_for_display(rows: list[dict]) -> list[dict]:
    """The Calendar tab's one-row-per-event view. Superseded rows never show; copies of the same team event from the public tab, a shared sheet
    and/or an email collapse to the winner of dedupe_events, which then borrows any detail it lacks (the shared copy often has no location,
    the public tab does) from the copies it replaced; and any other rows that are the same event to the minute (same date, title, start and
    end) collapse to one. Two different practices on one day at different times stay separate. Order is preserved; rows are not modified."""
    live = [r for r in rows if not (r.get("metadata") or {}).get("superseded")]
    winners = dedupe_events(live)
    won = {id(r) for r in winners}

    def sheet_key(m: dict):
        toks = team_tokens(m.get("summary", ""))
        return (toks, m.get("event_date"), m.get("kind", ""), what(m.get("summary", ""), m.get("kind", ""))) if toks and m.get("source") == "calendar_sheet" and m.get("event_date") else None

    losers: dict[tuple, list[dict]] = {}
    for r in live:
        k = sheet_key(r.get("metadata") or {})
        if k is not None and id(r) not in won:
            losers.setdefault(k, []).append(r)

    out, seen = [], {}                                       # seen: (title, dates, place) -> rows kept so far
    for r in winners:
        m = dict(r.get("metadata") or {})
        k = sheet_key(m)
        for other in (losers.get(k, []) if k else []):
            om = other.get("metadata") or {}
            for f in _FILL:
                if not m.get(f) and om.get(f):
                    m[f] = om[f]
        base = ((m.get("summary") or "").strip().lower(), m.get("event_date"), m.get("end_date"), (m.get("location") or "").strip().lower())
        prev = next((p for p in seen.get(base, []) if _same_slot(p["metadata"], m)), None)
        if prev is not None:                                # the same event listed twice (same minute, or one time window inside the other): keep one
            pm = prev["metadata"]
            if _span(m) > _span(pm):                        # keep the wider window (a 11:00-13:15 event, not its 11:30-12:30 copy)
                for f in ("start_time", "end_time"):
                    pm[f] = m.get(f)
                for f in ("when", "time"):
                    if m.get(f):
                        pm[f] = m[f]
            for f in _FILL:
                if not pm.get(f) and m.get(f):
                    pm[f] = m[f]
            continue
        row = {**r, "metadata": m}
        seen.setdefault(base, []).append(row)
        out.append(row)
    return out


def _mins(t) -> int | None:
    m = re.fullmatch(r"(\d{1,2}):(\d{2})", str(t or ""))
    return int(m.group(1)) * 60 + int(m.group(2)) if m else None


def _span(m: dict) -> int:
    a, b = _mins(m.get("start_time")), _mins(m.get("end_time"))
    return (b - a) if a is not None and b is not None and b > a else 0


def _same_slot(a: dict, b: dict) -> bool:
    """Same start (and end) to the minute, or one timed window inside the other. Back-to-back sessions (16:30-17:00, then 17:00-18:30) are different."""
    if (a.get("start_time"), a.get("end_time")) == (b.get("start_time"), b.get("end_time")):
        return True
    a0, a1, b0, b1 = _mins(a.get("start_time")), _mins(a.get("end_time")), _mins(b.get("start_time")), _mins(b.get("end_time"))
    if None in (a0, a1, b0, b1):
        return False
    return (a0 <= b0 and b1 <= a1) or (b0 <= a0 and a1 <= b1)
