"""Offline tests for the lunch stage's discovery from the cafe SITE (pipeline/lunch.py: parse_widget_page, parse_widget_events, month_of_event,
discover_site, discover). The fixture is the real response the cafe page's calendar widget returned on 2026-12-01 (Pre-K entries included).
San Mateo and Hillsborough are found individually, Pre-K/K is ignored, the iCal feed is only a fallback, and every failure is soft.
Run: python test_lunch_site.py"""
import json
from datetime import date

from pipeline import lunch as L
from testkit import Checker

T = Checker("lunch site discovery")
check = T.check

PAGE = '''<html><script>var pgc_object = {"ajax_url":"https://nuevaschoolcafe.com/wp-admin/admin-ajax.php","nonce":"836122d7e4","trans":{"all_day":"All day"}};</script>
<div data-config='{"header":{}}' data-calendarids='["egnhnsunit@gmail.com"]' class="pgc-calendar"></div></html>'''


def att(fid, title):
    return [{"fileUrl": f"https://drive.google.com/open?id={fid}", "title": title, "mimeType": "application/pdf", "fileId": fid}]


FID = {"pre_nov": "1PscUWKYPb_xxekG7GghxK807watQ7mr0", "hb_nov": "1My5l5G7boHyIfvOtkg5WBHrEEKvNZprL", "sm_nov": "18VWumVVbiS0o_zufqulRS8jV-WV4z_Bf",
       "hb_dec": "1apS1eywY-LM7J4LPMVcU9J68nS2h_mvG", "sm_dec": "1gDl34XY28NXTWSx6Li9rVK_tk_91TPgt", "pre_dec": "1b8HudXx_aXG25InMyGoltTB3UrPkovYo"}
PAYLOAD = {"items": [
    {"title": "Pre K- K Lunch Menu", "attachments": att(FID["pre_nov"], "Hillsborough Menu Nov-2026 Pre K - K.pdf"), "start": "2026-11-01", "end": "2026-12-01"},
    {"title": "Hillsborough Lunch ", "attachments": att(FID["hb_nov"], "Hillsborough Menu Nov-2026 (r).pdf"), "start": "2026-11-01", "end": "2026-12-01"},
    {"title": "San Mateo Lunch Menu", "attachments": att(FID["sm_nov"], "November Menu US 2026.pdf"), "start": "2026-11-02", "end": "2026-12-01"},
    {"title": "Hillsborough Lunch Menu", "attachments": att(FID["hb_dec"], "December Menu Hillsborough 2026.pdf"), "start": "2026-12-01", "end": "2026-12-19"},
    {"title": "San Mateo Lunch", "attachments": att(FID["sm_dec"], "December Menu  US 2026.xlsm.pdf"), "start": "2026-12-01", "end": "2026-12-19"},
    {"title": "Pre K - K Lunch Menu", "attachments": att(FID["pre_dec"], "Hillsborough Menu Dec. 2026 Pre K - K.pdf"), "start": "2026-12-01", "end": "2026-12-19"},
], "calendars": {"egnhnsunit@gmail.com": {"summary": "x"}}}

# ---- the widget settings on the page
cfg = L.parse_widget_page(PAGE)
check("page: nonce, ajax url and calendar id are read from the widget", cfg == {"nonce": "836122d7e4", "ajax_url": "https://nuevaschoolcafe.com/wp-admin/admin-ajax.php", "calendar_ids": ["egnhnsunit@gmail.com"]}, cfg)
T.raises("page: no widget -> an error, not a guess", lambda: L.parse_widget_page("<html>no calendar here</html>"), RuntimeError)
check("page: a foreign ajax url is never posted to (falls back to the cafe's own)", L.parse_widget_page(PAGE.replace("https://nuevaschoolcafe.com/wp-admin", "https://evil.example/wp-admin"))["ajax_url"] == L.CAFE_AJAX)
check("page: with no calendar ids listed the known cafe calendar is used", L.parse_widget_page(PAGE.replace("data-calendarids='[\"egnhnsunit@gmail.com\"]'", "")) ["calendar_ids"] == [L.CAFE_CALENDAR_ID])
check("page: junk calendar ids are dropped", L.parse_widget_page(PAGE.replace("egnhnsunit@gmail.com\"]'", "x y\", \"a@b.org\"]'"))["calendar_ids"] == ["a@b.org"])
check("page: a nonce outside the JSON object is still found", L.parse_widget_page('<script>window.x={"nonce":"abc123def"}</script>')["nonce"] == "abc123def")

# ---- the events: individually per campus, Pre-K ignored
menus = L.parse_widget_events(PAYLOAD)
by = {(m["campus"], m["month"]): m for m in menus}
check("events: exactly San Mateo and Hillsborough for November and December (4), no Pre-K", sorted(by) == [("hillsborough", "2026-11"), ("hillsborough", "2026-12"), ("san_mateo", "2026-11"), ("san_mateo", "2026-12")] and len(menus) == 4, sorted(by))
check("events: December San Mateo is the US file, December Hillsborough the Hillsborough file", by[("san_mateo", "2026-12")]["file_id"] == FID["sm_dec"] and by[("hillsborough", "2026-12")]["file_id"] == FID["hb_dec"])
check("events: no Pre-K file id leaked into any menu", not ({FID["pre_nov"], FID["pre_dec"]} & {m["file_id"] for m in menus}))
check("events: the file name is kept for the source label", by[("san_mateo", "2026-12")]["filename"] == "December Menu  US 2026.xlsm.pdf")
check("events: empty / malformed payloads give nothing and never raise", L.parse_widget_events({}) == [] and L.parse_widget_events({"items": None}) == [] and L.parse_widget_events({"items": ["x", 3, {"title": "San Mateo", "attachments": "no"}]}) == [])
bad = {"items": [{"title": "San Mateo Lunch", "start": "2026-12-01", "attachments": [
    {"title": "menu.pdf", "fileId": "short", "mimeType": "application/pdf"},                                   # id too short
    {"title": "menu.docx", "fileId": FID["sm_dec"], "mimeType": "application/msword"},                          # not a PDF
    {"title": "menu.pdf", "fileId": "../../etc/passwd/xxxxxxxxxxxxxxxxxxx", "mimeType": "application/pdf"},    # not a Drive id
    {"title": "menu.pdf", "fileUrl": "https://evil.example/x?id=" + FID["sm_dec"], "mimeType": "application/pdf"}]}]}
got = L.parse_widget_events(bad)
check("events: only real PDFs with a plausible Drive id are kept, and the download URL is always built by us (never taken from the page)", [m["file_id"] for m in got] == [FID["sm_dec"]] and "evil" not in json.dumps(got), got)
check("events: a title naming neither campus is ignored", L.parse_widget_events({"items": [{"title": "Staff lunch", "start": "2026-12-01", "attachments": att(FID["sm_dec"], "menu.pdf")}]}) == [])
check("events: the campus can come from the file name when the title does not say", [m["campus"] for m in L.parse_widget_events({"items": [{"title": "Lunch", "start": "2026-12-01", "attachments": att(FID["hb_dec"], "Hillsborough December.pdf")}]})] == ["hillsborough"])
check("events: a Pre-K word in the FILE name drops it even under a campus title", L.parse_widget_events({"items": [{"title": "Hillsborough Lunch", "start": "2026-12-01", "attachments": att(FID["pre_dec"], "Menu Pre-K.pdf")}]}) == [])

# ---- which month
check("month: the file name's month and year win over the start date", L.month_of_event("Lunch", "December Menu US 2026.pdf", "2026-11-30") == "2026-12")
check("month: 'Nov-2026' and 'Dec. 2026' styles", L.month_of_event("", "Hillsborough Menu Nov-2026 (r).pdf", "") == "2026-11" and L.month_of_event("", "Hillsborough Menu Dec. 2026 x.pdf", "") == "2026-12")
check("month: falls back to the start date", L.month_of_event("San Mateo Lunch", "menu.pdf", "2027-01-04") == "2027-01")
check("month: nothing usable -> None", L.month_of_event("Lunch", "menu.pdf", "") is None and L.month_of_event("Lunch", "menu.pdf", "soon") is None)

# ---- discover_site with a faked network
class Resp:
    def __init__(self, text="", payload=None, status=200):
        self.text, self._p, self.status_code = text, payload, status

    def raise_for_status(self):
        if self.status_code >= 400:
            raise RuntimeError(f"HTTP {self.status_code}")

    def json(self):
        if self._p is None:
            raise ValueError("no json")
        return self._p


calls = []
orig_get, orig_post = L._get, L._post


def fake_net(page=Resp(PAGE), ajax=Resp(payload=PAYLOAD), ical=Resp("BEGIN:VCALENDAR\nEND:VCALENDAR")):
    def g(url, **kw):
        calls.append(("GET", url))
        return ical if "calendar.google.com" in url else page

    def p(url, fields, **kw):
        calls.append(("POST", url, fields))
        return ajax
    L._get, L._post = g, p


try:
    fake_net()
    found = L.discover_site(date(2026, 12, 1))
    post = next(c for c in calls if c[0] == "POST")
    check("discover_site: reads the page, then posts the widget's own request to the cafe's admin-ajax", calls[0] == ("GET", L.CAFE_PAGE) and post[1] == L.CAFE_AJAX and post[2]["action"] == "pgc_ajax_get_calendar" and post[2]["_ajax_nonce"] == "836122d7e4", calls)
    check("discover_site: the range starts on the 1st of this month and ends after next month, Pacific time", post[2]["start"].startswith("2026-12-01T00:00:00-08:00") and post[2]["end"].startswith("2027-02-01T00:00:00-08:00"), (post[2]["start"], post[2]["end"]))
    check("discover_site: sends the calendar ids and the public flag like the widget", post[2]["thisCalendarids"] == "egnhnsunit@gmail.com" and post[2]["isPublic"] == 1)
    check("discover_site: returns the parsed menus", len(found) == 4)
    for label, ajax in (("an error object", Resp(payload={"error": "bad nonce"})), ("non-JSON", Resp(payload=None)), ("HTTP 403", Resp(payload={}, status=403)), ("a JSON list", Resp(payload=[1, 2]))):
        fake_net(ajax=ajax)
        T.raises(f"discover_site: {label} raises (discover turns it into a problem)", lambda: L.discover_site(date(2026, 12, 1)))
    fake_net(page=Resp("<html>cloudflare challenge</html>"))
    T.raises("discover_site: a page without the widget raises", lambda: L.discover_site(date(2026, 12, 1)), RuntimeError)
    fake_net(page=Resp("", status=503))
    T.raises("discover_site: HTTP 503 on the page raises", lambda: L.discover_site(date(2026, 12, 1)))

    # ---- discover(): site first, iCal only for gaps, always soft
    calls.clear(); fake_net()
    found, problems = L.discover(date(2026, 12, 1), log=lambda *_: None)
    keys = sorted((m["campus"], m["month"]) for m in found)
    check("discover: December menus for both campuses are found from the site (this month); next month has none yet", ("san_mateo", "2026-12") in keys and ("hillsborough", "2026-12") in keys and all(m["via"] == "site" for m in found), keys)
    check("discover: the missing January menus are reported, per campus", any("san_mateo menu for 2027-01" in p for p in problems) and any("hillsborough menu for 2027-01" in p for p in problems), problems)
    check("discover: the iCal feed is consulted for the January gap only", any("calendar.google.com" in c[1] for c in calls if c[0] == "GET"))
    check("discover: no Pre-K menu is ever returned", all("pre" not in m["filename"].lower() for m in found))

    both_months = {"items": PAYLOAD["items"] + [
        {"title": "San Mateo Lunch", "attachments": att("1" * 33, "January Menu US 2027.pdf"), "start": "2027-01-04", "end": "2027-01-30"},
        {"title": "Hillsborough Lunch Menu", "attachments": att("2" * 33, "January Menu Hillsborough 2027.pdf"), "start": "2027-01-04", "end": "2027-01-30"}]}
    calls.clear(); fake_net(ajax=Resp(payload=both_months))
    found, problems = L.discover(date(2026, 12, 1), log=lambda *_: None)
    check("discover: with everything on the site the iCal feed is not even requested and there are no problems", problems == [] and len(found) == 4 and not any("calendar.google.com" in c[1] for c in calls if c[0] == "GET"), (problems, calls))

    ICAL = ("BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART;VALUE=DATE:20261201\nSUMMARY:San Mateo Lunch Menu\n"
            f"ATTACH;FILENAME=Dec.pdf;FMTTYPE=application/pdf:https://drive.google.com/open?id={FID['sm_dec']}\nEND:VEVENT\nEND:VCALENDAR\n")
    fake_net(page=Resp("<html>nothing</html>"), ical=Resp(ICAL))
    found, problems = L.discover(date(2026, 12, 1), log=lambda *_: None)
    check("discover: when the site widget is down the iCal feed still supplies what it has", [(m["campus"], m["via"]) for m in found] == [("san_mateo", "ical")] and any("widget unavailable" in p for p in problems), (found, problems))
    def boom(url, **kw): raise OSError("network down")
    L._get = boom
    found, problems = L.discover(date(2026, 12, 1), log=lambda *_: None)
    check("discover: with both sources down it returns nothing and reports both problems, never raising", found == [] and any("widget unavailable" in p for p in problems) and any("feed unreachable" in p for p in problems), problems)
finally:
    L._get, L._post = orig_get, orig_post
T.done()
