"""Builds the printable 8.5x11 posters: HTML -> PDF + PNG with headless Chrome. Each poster has its OWN tracked QR (?src=print-...), so Insights
shows which one gets scanned. Run: python build.py   (needs Google Chrome; assets/ holds the real homepage screenshots)"""
import base64, subprocess, sys
from pathlib import Path
import qrcode

HERE = Path(__file__).resolve().parent
OUT = HERE / "out"
OUT.mkdir(exist_ok=True)
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
SITE = "https://nuevaai.org/"
NAVY, BLUE, CREAM, GRAY = "#0e2147", "#1677ff", "#f4efe8", "#e5e5ea"


def qr_svg(tag: str) -> str:
    q = qrcode.QRCode(version=None, error_correction=qrcode.constants.ERROR_CORRECT_M, box_size=1, border=0)
    q.add_data(f"{SITE}?src={tag}")
    q.make(fit=True)
    m = q.get_matrix()
    n = len(m)
    rects = "".join(f'<rect x="{x}" y="{y}" width="1.02" height="1.02"/>' for y, row in enumerate(m) for x, v in enumerate(row) if v)
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="-4 -4 {n + 8} {n + 8}" shape-rendering="crispEdges"><rect x="-4" y="-4" width="{n + 8}" height="{n + 8}" fill="#fff"/><g fill="#000">{rects}</g></svg>'


def b64(path: str, mime: str) -> str:
    return f"data:{mime};base64," + base64.b64encode((HERE / path).read_bytes()).decode()


PHONE = b64("assets/phone-home.jpg", "image/jpeg")
LAPTOP = b64("assets/laptop-home.png", "image/png")
DISCLAIMER = "Student-made. Not officially affiliated with or endorsed by The Nueva School. Answers can be wrong; check the sources."

BASE_CSS = f"""
@page {{ size: 8.5in 11in; margin: 0 }}
* {{ box-sizing: border-box; margin: 0; padding: 0 }}
html, body {{ width: 816px; height: 1056px; overflow: hidden; background: {CREAM}; }}
body {{ font-family: "Helvetica Neue", "Inter", Arial, sans-serif; color: {NAVY}; position: relative; -webkit-print-color-adjust: exact; print-color-adjust: exact; }}
.brand {{ position: absolute; left: 48px; top: 40px; font-weight: 800; font-size: 30px; letter-spacing: -0.04em; }}
.brand b {{ color: {BLUE}; font-weight: 800 }}
.h {{ font-weight: 900; letter-spacing: -0.055em; line-height: .86 }}
.blue {{ color: {BLUE} }}
.qr {{ background: #fff; border: 3px solid {NAVY}; border-radius: 26px; padding: 14px; box-shadow: 0 10px 0 rgba(14,33,71,.12) }}
.qr svg {{ display: block; width: 100%; height: 100% }}
.bubble {{ position: absolute; font-weight: 600; padding: 18px 28px; border-radius: 34px; line-height: 1.12; letter-spacing: -0.02em }}
.me {{ background: {BLUE}; color: #fff; border-bottom-right-radius: 8px }}
.bot {{ background: {GRAY}; color: #111; border-bottom-left-radius: 8px }}
.url {{ position: absolute; left: 0; right: 0; text-align: center; font-weight: 900; letter-spacing: -0.05em; color: {BLUE} }}
.url span {{ border-bottom: 10px solid {BLUE}; padding-bottom: 0 }}
.fine {{ position: absolute; left: 48px; right: 48px; bottom: 16px; font-size: 12px; font-weight: 600; color: #6b7280; text-align: center }}
.scan {{ position: absolute; font-weight: 800; letter-spacing: -0.03em }}
"""

def page(css: str, body: str) -> str:
    return f"<!doctype html><meta charset=utf-8><style>{BASE_CSS}{css}</style>{body}"


# ---- A: phone
A = page(f"""
.head {{ position:absolute; left:46px; top:92px; font-size:122px }}
.phone {{ position:absolute; right:34px; top:112px; width:340px; height:712px; transform: rotate(5deg); background:#0b0f1a; border-radius:56px; padding:13px; box-shadow: 0 30px 60px rgba(14,33,71,.35) }}
.phone .screen {{ width:100%; height:100%; border-radius:44px; overflow:hidden; background:#fff; position:relative }}
.phone img {{ width:100%; height:100%; object-fit:cover; object-position:top; display:block }}
.phone .notch {{ position:absolute; top:9px; left:50%; width:90px; height:24px; margin-left:-45px; background:#0b0f1a; border-radius:20px; z-index:2 }}
.qrA {{ position:absolute; left:56px; top:640px; width:232px; height:232px; transform: rotate(-5deg) }}
.sub {{ position:absolute; left:50px; top:528px; width:330px; font-size:21px; font-weight:600; color:#5b6477; line-height:1.25 }}
.urlA {{ bottom:60px; font-size:100px }}
""", f"""<div class=brand>Nueva<b>AI</b></div>
<div class="h head">Skip<br>the<br>group<br><span class=blue>chat.</span></div>
<div class=sub>Lunch, games, clubs, classes, the calendar. Ask in plain English and get the answer.</div>
<div class=phone><div class=notch></div><div class=screen><img src="{PHONE}"></div></div>
<div class="qr qrA">{qr_svg('print-phone')}</div>
<div class="url urlA"><span>nuevaai.org</span></div>
<div class=fine>{DISCLAIMER}</div>""")

# ---- B: laptop
B = page(f"""
.head {{ position:absolute; left:48px; top:96px; font-size:124px }}
.laptop {{ position:absolute; left:50%; margin-left:-340px; top:372px; width:680px }}
.lid {{ background:#0b0f1a; border-radius:20px 20px 4px 4px; padding:14px 14px 18px; box-shadow:0 24px 50px rgba(14,33,71,.3) }}
.lid img {{ width:100%; display:block; border-radius:6px; aspect-ratio:16/10; object-fit:cover; object-position:top }}
.base {{ height:16px; background:linear-gradient(#cfd3da,#b4b9c3); border-radius:0 0 22px 22px; width:760px; margin-left:-40px; box-shadow:0 8px 14px rgba(14,33,71,.2) }}
.qrB {{ position:absolute; right:48px; bottom:58px; width:178px; height:178px; transform: rotate(4deg) }}
.b1 {{ left:30px; top:690px; font-size:25px }} .b2 {{ left:30px; top:764px; font-size:25px }}
.urlB {{ left:0; right:auto; text-align:left; padding-left:50px; bottom:84px; font-size:88px }}
.urlB span {{ border-bottom-width:8px }}
""", f"""<div class=brand>Nueva<b>AI</b></div>
<div class="h head">Ask it<br>like a <span class=blue>text.</span></div>
<div class=laptop><div class=lid><img src="{LAPTOP}"></div><div class=base></div></div>
<div class="bubble me b1">what's for lunch today?</div>
<div class="bubble bot b2">Here's today's menu for your campus.</div>
<div class="qr qrB">{qr_svg('print-laptop')}</div>
<div class="url urlB"><span>nuevaai.org</span></div>
<div class=fine>{DISCLAIMER}</div>""")

# ---- C: glance from across the hall
C = page(f"""
.head {{ position:absolute; left:0; right:0; top:96px; text-align:center; font-size:106px }}
.qrC {{ position:absolute; left:50%; margin-left:-180px; top:508px; width:360px; height:360px; transform: rotate(-3deg) }}
.urlC {{ top:898px; font-size:92px; bottom:auto }}
""", f"""<div class=brand>Nueva<b>AI</b></div>
<div class="h head">Lunch.<br>Games.<br>Clubs.<br><span class=blue>Classes.</span></div>
<div class="qr qrC">{qr_svg('print-glance')}</div>
<div class="url urlC"><span>nuevaai.org</span></div>
<div class=fine>{DISCLAIMER}</div>""")

for name, html in (("1-phone", A), ("2-laptop", B), ("3-glance", C)):
    f = OUT / f"{name}.html"
    f.write_text(html, encoding="utf-8")
    subprocess.run([CHROME, "--headless=new", "--disable-gpu", "--no-pdf-header-footer", f"--print-to-pdf={OUT / (name + '.pdf')}", f"file://{f}"], check=True, capture_output=True)
    subprocess.run([CHROME, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=3", "--window-size=816,1056", f"--screenshot={OUT / (name + '.png')}", f"file://{f}"], check=True, capture_output=True)
    print("built", name)
