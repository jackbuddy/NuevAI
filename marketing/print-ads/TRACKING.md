# Printable posters (8.5 x 11 in)

Print the PDFs in `out/` at 100% / "actual size" (they are exactly Letter). The PNGs are 2448 x 3168 (about 288 dpi) for email or slides.
Rebuild with `python build.py` (needs Google Chrome; the screenshots in `assets/` are the real homepage).

| Poster | File | QR goes to | Where it was posted |
|---|---|---|---|
| Skip the group chat (phone) | `out/1-phone.pdf` | `https://nuevaai.org/?src=print-phone` | |
| Ask it like a text (laptop) | `out/2-laptop.pdf` | `https://nuevaai.org/?src=print-laptop` | |
| Lunch. Games. Clubs. Classes. (read from across the hall) | `out/3-glance.pdf` | `https://nuevaai.org/?src=print-glance` | |

Each poster has its own tag, so Insights > campaign sources shows which one gets scanned. To track by location as well, change the tag in
`build.py` (letters, digits, `-` and `_`, up to 24 characters), e.g. `print-phone-cafe`, and rebuild. Every QR was decoded from the rendered page
(also at a quarter of the size) before being committed.
