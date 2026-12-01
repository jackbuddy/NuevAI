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


def _sheet_key(m: dict):
    toks = team_tokens(m.get("summary", ""))
    return (toks, m.get("event_date"), m.get("kind", ""), what(m.get("summary", ""), m.get("kind", ""))) if toks and m.get("source") == "calendar_sheet" and m.get("event_date") else None


def _dedupe_and_fill(rows: list[dict]) -> list[dict]:
    """Superseded rows out; copies of one team event from the public tab / a shared sheet / an email collapse to dedupe_events' winner, which
    borrows any detail it lacks (the shared copy often has no location) from the copies it replaced. Rows are copied, never modified."""
    live = [r for r in rows if not (r.get("metadata") or {}).get("superseded")]
    winners = dedupe_events(live)
    won = {id(r) for r in winners}
    losers: dict[tuple, list[dict]] = {}
    for r in live:
        k = _sheet_key(r.get("metadata") or {})
        if k is not None and id(r) not in won:
            losers.setdefault(k, []).append(r)
    out = []
    for r in winners:
        m = dict(r.get("metadata") or {})
        k = _sheet_key(m)
        for other in (losers.get(k, []) if k else []):
            om = other.get("metadata") or {}
            for f in _FILL:
                if not m.get(f) and om.get(f):
                    m[f] = om[f]
        out.append({**r, "metadata": m})
    return out


def merge_for_display(rows: list[dict]) -> list[dict]:
    """The Calendar tab's one-row-per-event view. Superseded rows never show; copies of the same team event from the public tab, a shared sheet
    and/or an email collapse to the winner of dedupe_events, which then borrows any detail it lacks (the shared copy often has no location,
    the public tab does) from the copies it replaced; and any other rows that are the same event to the minute (same date, title, start and
    end) collapse to one. Two different practices on one day at different times stay separate. Order is preserved; rows are not modified."""
    winners = _dedupe_and_fill(rows)
    winners = _merge_games(winners)
    out, seen = [], {}                                       # seen: (title, dates, place) -> rows kept so far
    for r in winners:
        m = dict(r.get("metadata") or {})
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


def _clock(t) -> str:
    m = _mins(t)
    if m is None:
        return str(t)
    h, mm = divmod(m, 60)
    return f"{(h + 11) % 12 + 1}{':%02d' % mm if mm else ''} {'PM' if h >= 12 else 'AM'}"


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


_OPP_NOISE = {"high", "school", "hs", "the"}


def _opponent(summary: str) -> frozenset:
    """The opponent words of "<team> - Game <opponent> - Home|Away" ('San Mateo High School' and 'San Mateo' both give {san, mateo}); empty when the
    title names none ("<team> - Game - Away": the feed puts the opponent in the location instead)."""
    s = re.sub(r"\s+-\s+(?:home|away|neutral)\s*$", "", summary or "", flags=re.I)
    m = re.search(r"-\s+Game\b\s*(.*)$", s, flags=re.I)
    return frozenset(t for t in re.findall(r"[a-z0-9]+", (m.group(1) if m else "").lower()) if t not in _OPP_NOISE)


_TEAM_NOISE = {"us", "ms", "ls", "nueva", "the", "team", "schedule", "tab", "sheet", "copy"}


def _team_full(summary: str) -> frozenset:
    """Every word of the team label ("MS (5th/6th - JVA) Boys' Basketball": 5th, 6th, jva, boys, basketball), order-free, so 'US Boys Varsity
    Basketball' and 'US Boys Basketball Varsity' match while two different MS teams never do (team_tokens() cuts a label at the first ' - ')."""
    team = re.split(r"\s+-\s+(?:Game|Practice|First|Last|CCS)\b", summary or "", maxsplit=1)[0]
    return frozenset(t for t in re.findall(r"[a-z0-9]+", team.lower().replace("'", "")) if t not in _TEAM_NOISE)


def _opponent_of(m: dict) -> frozenset:
    """The opponent for matching: the title's, else (for an away game, where the feed puts the opponent's school in the location) the location's words."""
    o = _opponent(m.get("summary", ""))
    if o or _side(m) != "away":
        return o
    return frozenset(t for t in re.findall(r"[a-z0-9]+", str(m.get("location") or "").lower()) if t not in _OPP_NOISE)


def _is_jv(m: dict) -> bool:
    """JV is sometimes only in the opponent text ("US Girls Basketball - Game JV - KIPP - JV - Away"), so look at the whole title."""
    return bool(re.search(r"\b(jv|junior varsity)\b", str(m.get("summary") or ""), re.I))


def _side(m: dict) -> str:
    v = str(m.get("home_away") or "").lower()
    return v if v in ("home", "away") else ""


def _same_game(a: dict, b: dict) -> bool:
    """The same game written by two sources: same team (word set), same day, same start time, and nothing that tells them apart. A missing
    opponent, side or time matches anything; two named opponents match when one's words are inside the other's ('Cristo Rey' / 'Cristo Rey San
    Jose Jesuit', 'Kehillah' / 'Kehillah Jewish School'); two different named opponents never do."""
    if a.get("event_date") != b.get("event_date") or a.get("kind") != "game" or b.get("kind") != "game":
        return False
    ta, tb = _team_full(a.get("summary", "")), _team_full(b.get("summary", ""))
    if not ta or ta != tb or _is_jv(a) != _is_jv(b):
        return False
    oa, ob = _opponent_of(a), _opponent_of(b)
    ta0, tb0 = _mins(a.get("start_time")), _mins(b.get("start_time"))
    if ta0 is not None and tb0 is not None and ta0 != tb0:
        # two sources can disagree on the time of one game (the school feed was changed, the team sheet was not). That is still one game when both
        # clearly name the same opponent within a few hours; a game with no opponent in its title is not merged across different times (it could be another game)
        if not (oa and ob and (oa <= ob or ob <= oa) and abs(ta0 - tb0) <= 180):
            return False
    sa, sb = _side(a), _side(b)
    if sa and sb and sa != sb:
        return False
    ta_, tb_ = _opponent(a.get("summary", "")), _opponent(b.get("summary", ""))      # at the same time a title with no opponent matches any opponent
    return not ta_ or not tb_ or ta_ <= tb_ or tb_ <= ta_


def _merge_games(rows: list[dict]) -> list[dict]:
    """One row per game across the feed, shared sheets and emails (their titles word the same game differently). The row that names the opponent
    wins (then the newer source); it borrows the location and any other detail the other copy has. Order is preserved."""
    kept: list[dict] = []
    # games are processed in a canonical order, so which rows merge never depends on the order the lookup returned them in; the output keeps the input order
    order = sorted(range(len(rows)), key=lambda i: (str((rows[i].get("metadata") or {}).get("event_date") or ""), str((rows[i].get("metadata") or {}).get("start_time") or ""),
                                                    str((rows[i].get("metadata") or {}).get("summary") or ""), str(rows[i].get("chunk_id") or ""), i))
    first_idx: dict[int, int] = {}
    for i in order:
        r = rows[i]
        m = r.get("metadata") or {}
        hit = next((k for k in kept if _same_game(k["metadata"], m)), None) if m.get("kind") == "game" else None
        if hit is None:
            kept.append({**r, "metadata": dict(m)})
            first_idx[id(kept[-1])] = i
            continue
        first_idx[id(hit)] = min(first_idx[id(hit)], i)
        km = hit["metadata"]
        better = bool(_opponent(m.get("summary", ""))) and not _opponent(km.get("summary", ""))
        if better or (bool(_opponent(m.get("summary", ""))) == bool(_opponent(km.get("summary", ""))) and _stamp(r) > _stamp(hit)):
            base, other = dict(m), km
            hit["chunk_id"], hit["metadata"] = r.get("chunk_id"), base
            if "content" in r:
                hit["content"] = r["content"]
        else:
            base, other = km, m
        for f in _FILL + ("summary",):
            if f != "summary" and not base.get(f) and other.get(f):
                base[f] = other[f]
        if not base.get("home_away") and other.get("home_away"):
            base["home_away"] = other["home_away"]
        if base.get("start_time") and other.get("start_time") and base["start_time"] != other["start_time"]:
            base["time_conflict"] = other["start_time"]                  # the losing copy's time: shown so the disagreement is not hidden
    for k in kept:
        km = k["metadata"]
        if km.get("time_conflict"):
            note = f"Another source lists this game at {_clock(km['time_conflict'])}; check with athletics if it matters."
            if note not in (km.get("description") or ""):
                km["description"] = ((km.get("description") or "").rstrip() + "\n" + note).strip()
            if isinstance(k.get("content"), str) and "Another source lists" not in k["content"]:
                k["content"] = k["content"].rstrip() + "\n" + note
    for k in kept:                                           # the text the model reads must carry the location the winner borrowed
        loc = (k["metadata"].get("location") or "").strip()
        if loc and isinstance(k.get("content"), str) and "Location:" not in k["content"]:
            k["content"] = k["content"].rstrip() + f"\nLocation: {loc}"
    kept.sort(key=lambda k: first_idx[id(k)])
    return kept


def merge_games(rows: list[dict]) -> list[dict]:
    """What chat retrieval uses: dedupe_events (sheet copies) plus the same game listed by the school feed under different words."""
    return _merge_games(_dedupe_and_fill(rows))
