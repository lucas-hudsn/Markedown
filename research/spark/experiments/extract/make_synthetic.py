"""Builds a synthetic brand-guide PDF whose every design value is known, plus the answer key.

Everything in it is made up ("Nordlicht Werkzeugbau", fictitious). It exists because the app's own
example PDF is RGB-only and has no spot colours, rounded corners, gradients, tracking or raster
images, so the extraction experiments had nothing to be scored against.

Usage: python make_synthetic.py OUT_DIR     (writes synthetic-brand-guide.pdf and synthetic-truth.json)
Needs: pymupdf, numpy, pillow, fonttools (for font subsetting). Fonts: DejaVu (system, free licence).
"""
import io, json, sys, pathlib
import numpy as np
import pymupdf
from PIL import Image

OUT = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else ".")
OUT.mkdir(parents=True, exist_ok=True)
W, H = 595.276, 841.89  # A4 in pt
MM = 72 / 25.4
MARGIN_L, MARGIN_R, MARGIN_T, MARGIN_B = 20 * MM, 20 * MM, 25 * MM, 18 * MM
BODY, LEAD, PARA_GAP = 10.0, 15.0, 8.0  # body size, leading (1.5), extra space between paragraphs
DEJAVU = "/usr/share/fonts/truetype/dejavu/"

BLUE_CMYK = (1, 0.7, 0, 0)
GRAPHITE = (0x1F / 255, 0x29 / 255, 0x33 / 255)
RULE = (0xD5 / 255, 0xDA / 255, 0xE0 / 255)
GREEN_DRAWN = (0x00 / 255, 0xB0 / 255, 0x50 / 255)  # the guide *says* #00A651: a planted mismatch

truth = {
    "page": {"width_pt": W, "height_pt": H, "margin_left_pt": MARGIN_L, "margin_right_pt": MARGIN_R, "margin_top_pt": MARGIN_T, "margin_bottom_pt": MARGIN_B},
    "type": {"body_size": BODY, "leading": LEAD, "line_height_ratio": LEAD / BODY, "paragraph_gap": PARA_GAP,
             "sizes": [8, 10, 12.5, 15.625, 19.53, 24.41], "scale_ratio": 1.25,
             "label_tracking_em": 0.12, "label_uppercase": True,
             "label_font": "Helvetica", "label_font_embedded": False,
             "heading_family": "DejaVu Sans", "heading_weight": 700, "body_family": "DejaVu Serif", "body_weight": 400},
    "grid": {"columns": 2, "gutter_pt": 16.0},
    "logo": {"bbox_pt": [MARGIN_L, 28.0, MARGIN_L + 96.0, 28.0 + 32.0], "pages": [1, 2, 3], "clear_space_pt": None},
    "swatches": [],
    "shapes": {"corner_radii_pt": [4.0, 8.0, 12.0], "stroke_widths_pt": [0.5, 1.5], "stroke_colors": ["#D5DAE0", "#1F2933"], "gradients": 1},
    "image": {"dominant": ["#0B3D5C", "#E8A33D", "#F2EFE8"], "shares": [0.5, 0.3, 0.2]},
    "scanned_page": 4,
}

doc = pymupdf.open()


def raw(page, ops: str):
    """Append raw content-stream operators (PDF coordinates: origin bottom-left)."""
    pymupdf.TOOLS._insert_contents(page, ops.encode("latin-1"), True)


def add_resource(page, kind, name, value):
    # Resources (and its sub-dictionaries) may be indirect objects: write the new object and point at it.
    x = doc.get_new_xref()
    doc.update_object(x, value)
    t, v = doc.xref_get_key(page.xref, "Resources")
    res = int(v.split()[0]) if t == "xref" else None
    owner, prefix = (res, "") if res else (page.xref, "Resources/")
    t, v = doc.xref_get_key(owner, f"{prefix}{kind}")
    if t == "xref":
        doc.xref_set_key(int(v.split()[0]), name, f"{x} 0 R")
    else:
        doc.xref_set_key(owner, f"{prefix}{kind}/{name}", f"{x} 0 R")


def fonts(page):
    page.insert_font(fontname="hb", fontfile=DEJAVU + "DejaVuSans-Bold.ttf")
    page.insert_font(fontname="hr", fontfile=DEJAVU + "DejaVuSans.ttf")
    page.insert_font(fontname="br", fontfile=DEJAVU + "DejaVuSerif.ttf")


def logo(page):
    """A vector mark: rounded square, two white bars, and a word mark drawn as bars (no text)."""
    x, y = MARGIN_L, 28.0
    sh = page.new_shape()
    sh.draw_rect(pymupdf.Rect(x, y, x + 32, y + 32), radius=0.25)  # radius is a fraction of the short side: 8 pt
    sh.finish(fill=BLUE_CMYK, color=None)
    sh.draw_rect(pymupdf.Rect(x + 8, y + 8, x + 13, y + 24)); sh.finish(fill=(1, 1, 1), color=None)
    sh.draw_rect(pymupdf.Rect(x + 19, y + 8, x + 24, y + 24)); sh.finish(fill=(1, 1, 1), color=None)
    for i, w in enumerate((10, 6, 12, 8, 9)):  # "letters" of the word mark
        x0 = x + 40 + sum((10, 6, 12, 8, 9)[:i]) + i * 2.75
        sh.draw_rect(pymupdf.Rect(x0, y + 10, x0 + w, y + 22)); sh.finish(fill=GRAPHITE, color=None)
    sh.commit()


def footer(page, n):
    page.draw_line((MARGIN_L, H - MARGIN_B + 6), (W - MARGIN_R, H - MARGIN_B + 6), color=RULE, width=0.5)
    page.insert_text((MARGIN_L, H - MARGIN_B + 18), f"Nordlicht Werkzeugbau GmbH (fictitious) · Brand basics · {n}", fontname="br", fontsize=8, color=GRAPHITE)


def paragraph(page, x, y, width, text, size=BODY, lead=LEAD, font="br"):
    """Greedy line breaking so that leading and paragraph gap are exact. Returns the next baseline."""
    f = pymupdf.Font(fontfile=DEJAVU + ("DejaVuSerif.ttf" if font == "br" else "DejaVuSans.ttf"))
    line = ""
    for word in text.split():
        trial = (line + " " + word).strip()
        if f.text_length(trial, size) > width and line:
            page.insert_text((x, y), line, fontname=font, fontsize=size, color=GRAPHITE)
            y += lead
            line = word
        else:
            line = trial
    if line:
        page.insert_text((x, y), line, fontname=font, fontsize=size, color=GRAPHITE)
        y += lead
    return y + PARA_GAP


LOREM = ("Nordlicht builds press tools and fixtures for small series. This page is filler text that only "
         "exists so that line height, paragraph spacing and the column grid can be measured against a known answer. "
         "Every paragraph is set in the same size on the same leading, and the gap between paragraphs is constant.")

# ---------------------------------------------------------------- page 1: colours and shapes
p = doc.new_page(width=W, height=H)
fonts(p); logo(p)
p.insert_text((MARGIN_L, MARGIN_T + 40), "Brand colours", fontname="hb", fontsize=24.41, color=GRAPHITE)
p.insert_font(fontname="helv")  # base-14 Helvetica: a font that is *not* embedded, with a simple encoding
raw(p, f"q BT /helv 8 Tf {0.12 * 8:.3f} Tc {GRAPHITE[0]:.3f} {GRAPHITE[1]:.3f} {GRAPHITE[2]:.3f} rg 1 0 0 1 {MARGIN_L:.2f} {H - (MARGIN_T + 8):.2f} Tm (SECTION ONE) Tj ET Q\n")

add_resource(p, "ColorSpace", "CsAmber", "[/Separation /PANTONE#20137#20C /DeviceCMYK <</FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 0.41 1 0] /N 1>>]")
sw_w, sw_h, gap, top = 110.0, 70.0, (W - MARGIN_L - MARGIN_R - 4 * 110.0) / 3, MARGIN_T + 64
defs = [
    ("Signal Blue (primary)", ["C100 M70 Y0 K0", "RGB 0 80 216", "#0050D8", "Pantone 286 C", "RAL 5002"], "cmyk"),
    ("Amber (accent)", ["Pantone 137 C", "CMYK 0/41/100/0", "#FFA300"], "spot"),
    ("Graphite (text)", ["#1F2933", "RGB 31/41/51"], "rgb"),
    ("Leaf (success)", ["#00A651", "RGB 0, 166, 81"], "rgb-mismatch"),
]
for i, (label, lines, kind) in enumerate(defs):
    x = MARGIN_L + i * (sw_w + gap)
    r = pymupdf.Rect(x, top, x + sw_w, top + sw_h)
    if kind == "cmyk":
        p.draw_rect(r, fill=BLUE_CMYK, color=None)
    elif kind == "spot":
        raw(p, f"q /CsAmber cs 1 scn {x:.2f} {H - top - sw_h:.2f} {sw_w:.2f} {sw_h:.2f} re f Q\n")
    elif kind == "rgb":
        p.draw_rect(r, fill=GRAPHITE, color=None)
    else:
        p.draw_rect(r, fill=GREEN_DRAWN, color=None)
    p.insert_text((x, top + sw_h + 14), label, fontname="hb", fontsize=10, color=GRAPHITE)
    for j, t in enumerate(lines):
        p.insert_text((x, top + sw_h + 27 + j * 11), t, fontname="hr", fontsize=8, color=GRAPHITE)
    truth["swatches"].append({"label": label, "declared": lines, "drawn_space": kind, "rect_pt": [x, top, x + sw_w, top + sw_h],
                              "mismatch": kind == "rgb-mismatch"})

y = top + sw_h + 100
p.insert_text((MARGIN_L, y), "Shapes", fontname="hb", fontsize=15.625, color=GRAPHITE)
y += 14
for i, rad in enumerate((4.0, 8.0, 12.0)):  # cards with a hairline border
    x = MARGIN_L + i * 150
    r = pymupdf.Rect(x, y, x + 130, y + 48)
    p.draw_rect(r, fill=(1, 1, 1), color=RULE, width=0.5, radius=rad / 48)
    p.insert_text((x + 10, y + 28), f"Radius {rad:g} pt", fontname="hr", fontsize=10, color=GRAPHITE)
y += 70
p.draw_line((MARGIN_L, y), (W - MARGIN_R, y), color=GRAPHITE, width=1.5)
y += 16
# an axial gradient, blue to amber, clipped to a rectangle
add_resource(p, "Shading", "Sh0", f"<</ShadingType 2 /ColorSpace /DeviceRGB /Coords [{MARGIN_L:.2f} 0 {W - MARGIN_R:.2f} 0] /Function <</FunctionType 2 /Domain [0 1] /C0 [0 0.314 0.847] /C1 [1 0.639 0] /N 1>> /Extend [true true]>>")
raw(p, f"q {MARGIN_L:.2f} {H - y - 30:.2f} {W - MARGIN_L - MARGIN_R:.2f} 30 re W n /Sh0 sh Q\n")
y += 50
# a raster image with three flat colours in known shares (50 / 30 / 20 %)
img = np.zeros((200, 400, 3), np.uint8)
img[:, :200] = (0x0B, 0x3D, 0x5C); img[:, 200:320] = (0xE8, 0xA3, 0x3D); img[:, 320:] = (0xF2, 0xEF, 0xE8)
buf = io.BytesIO(); Image.fromarray(img).save(buf, "PNG")
p.insert_image(pymupdf.Rect(MARGIN_L, y, MARGIN_L + 240, y + 120), stream=buf.getvalue())
footer(p, 1)

# ---------------------------------------------------------------- page 2: typography on a two-column grid
p = doc.new_page(width=W, height=H)
fonts(p); logo(p)
p.insert_text((MARGIN_L, MARGIN_T + 40), "Typography", fontname="hb", fontsize=24.41, color=GRAPHITE)
col_w = (W - MARGIN_L - MARGIN_R - 16.0) / 2
for c in range(2):
    x = MARGIN_L + c * (col_w + 16.0)
    y = MARGIN_T + 80
    p.insert_text((x, y), "A second-level heading", fontname="hb", fontsize=19.53, color=GRAPHITE); y += 28
    for k in range(4):
        y = paragraph(p, x, y, col_w, LOREM)
    p.insert_text((x, y + 8), "Third level", fontname="hb", fontsize=15.625, color=GRAPHITE); y += 30
    p.insert_text((x, y), "Fourth level", fontname="hb", fontsize=12.5, color=GRAPHITE); y += 20
    y = paragraph(p, x, y, col_w, LOREM)
footer(p, 2)

# ---------------------------------------------------------------- page 3: single column, a table with rules
p = doc.new_page(width=W, height=H)
fonts(p); logo(p)
p.insert_text((MARGIN_L, MARGIN_T + 40), "A sample table", fontname="hb", fontsize=24.41, color=GRAPHITE)
y = MARGIN_T + 80
for k in range(3):
    y = paragraph(p, MARGIN_L, y, W - MARGIN_L - MARGIN_R, LOREM)
for row in range(6):
    p.insert_text((MARGIN_L, y + 12), f"Row {row + 1}", fontname="br", fontsize=BODY, color=GRAPHITE)
    p.insert_text((MARGIN_L + 240, y + 12), f"{(row + 1) * 125} pcs", fontname="br", fontsize=BODY, color=GRAPHITE)
    p.draw_line((MARGIN_L, y + 18), (W - MARGIN_R, y + 18), color=RULE, width=0.5)
    y += 24
footer(p, 3)

# ---------------------------------------------------------------- page 4: page 1 as a scan (image only, no text layer)
pix = doc[0].get_pixmap(dpi=110)
p = doc.new_page(width=W, height=H)
p.insert_image(p.rect, stream=pix.tobytes("jpeg", jpg_quality=80))

doc.subset_fonts()
doc.save(OUT / "synthetic-brand-guide.pdf", garbage=3, deflate=True)
(OUT / "synthetic-truth.json").write_text(json.dumps(truth, indent=2))
print("wrote", OUT / "synthetic-brand-guide.pdf", doc.page_count, "pages")
