"""Experiment 2g. Declared design values in PPTX and DOCX files, read with the standard library only.

PPTX: theme colour scheme (dk1, lt1, dk2, lt2, accent1-6, hlink), major/minor fonts, slide size, and for each slide
      master and layout the placeholders with position, size, font size and colour.
DOCX: theme (same part), page size and margins, default font, and every paragraph style in use-order with font,
      size, colour, weight, spacing.
These are values the file states, not measurements: nothing is rendered.

Usage: python -I office_theme.py file.pptx|file.docx [...]      (--json for machine output)
"""
import json, re, sys, zipfile
from pathlib import Path
import defusedxml.ElementTree as ET

A = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
P = "{http://schemas.openxmlformats.org/presentationml/2006/main}"
W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
EMU_PT = 12700  # English Metric Units per point


def colour(node):
    """<a:srgbClr val>, <a:sysClr lastClr> or a reference to a theme colour (<a:schemeClr val>)."""
    if node is None:
        return None
    for c in node:
        tag = c.tag.replace(A, "")
        if tag == "srgbClr":
            return "#" + c.get("val").upper()
        if tag == "sysClr":
            return "#" + (c.get("lastClr") or "000000").upper()
        if tag == "schemeClr":
            mods = [m.tag.replace(A, "") + "=" + m.get("val", "") for m in c]
            return "theme:" + c.get("val") + ("(" + ",".join(mods) + ")" if mods else "")
    return None


def theme(z, name):
    root = ET.fromstring(z.read(name))
    scheme = root.find(f".//{A}clrScheme")
    fonts = root.find(f".//{A}fontScheme")
    return {
        "name": root.get("name"),
        "colour_scheme": scheme.get("name"),
        "colours": {c.tag.replace(A, ""): colour(c) for c in scheme},
        "font_scheme": fonts.get("name"),
        "heading_font": fonts.find(f"{A}majorFont/{A}latin").get("typeface"),
        "body_font": fonts.find(f"{A}minorFont/{A}latin").get("typeface"),
    }


def placeholders(z, name):
    root = ET.fromstring(z.read(name))
    out = []
    for sp in root.iter(f"{P}sp"):
        ph = sp.find(f"{P}nvSpPr/{P}nvPr/{P}ph")
        if ph is None:
            continue
        off, ext = sp.find(f".//{A}xfrm/{A}off"), sp.find(f".//{A}xfrm/{A}ext")
        rpr = sp.find(f".//{A}lvl1pPr/{A}defRPr")
        if rpr is None:
            rpr = sp.find(f".//{A}rPr")
        item = {"type": ph.get("type", "body"), "idx": ph.get("idx")}
        if off is not None and ext is not None:
            item["box_pt"] = [round(int(v) / EMU_PT, 1) for v in (off.get("x"), off.get("y"), ext.get("cx"), ext.get("cy"))]
        if rpr is not None:
            if rpr.get("sz"): item["size_pt"] = int(rpr.get("sz")) / 100
            if rpr.get("b"): item["bold"] = rpr.get("b") == "1"
            if rpr.get("cap"): item["caps"] = rpr.get("cap")
            if rpr.get("spc"): item["tracking_pt"] = int(rpr.get("spc")) / 100
            c = colour(rpr.find(f"{A}solidFill"))
            if c: item["colour"] = c
            lat = rpr.find(f"{A}latin")
            if lat is not None: item["font"] = lat.get("typeface")
        out.append(item)
    return out


def text_styles(z, name):
    """Title and body text defaults of a slide master (p:txStyles), level 1 only."""
    root = ET.fromstring(z.read(name))
    out = {}
    for kind in ("titleStyle", "bodyStyle"):
        lvl = root.find(f"{P}txStyles/{P}{kind}/{A}lvl1pPr")
        if lvl is None:
            continue
        rpr = lvl.find(f"{A}defRPr")
        ln = lvl.find(f"{A}lnSpc/{A}spcPct")
        d = {"align": lvl.get("algn")}
        if rpr is not None:
            d.update({"size_pt": int(rpr.get("sz", 0)) / 100 or None, "bold": rpr.get("b") == "1", "colour": colour(rpr.find(f"{A}solidFill")),
                      "font": (rpr.find(f"{A}latin").get("typeface") if rpr.find(f"{A}latin") is not None else None)})
        if ln is not None: d["line_height"] = int(ln.get("val")) / 100000
        out[kind] = d
    return out


def read_pptx(z):
    names = z.namelist()
    pres = ET.fromstring(z.read("ppt/presentation.xml"))
    sz = pres.find(f"{P}sldSz")
    out = {"kind": "pptx", "slide_size_pt": [int(sz.get("cx")) / EMU_PT, int(sz.get("cy")) / EMU_PT],
           "themes": [theme(z, n) for n in sorted(names) if re.fullmatch(r"ppt/theme/theme\d+\.xml", n)],
           "masters": [], "layouts": [], "slides": sum(1 for n in names if re.fullmatch(r"ppt/slides/slide\d+\.xml", n)),
           "embedded_fonts": [n for n in names if n.startswith("ppt/fonts/")],
           "media": sum(1 for n in names if n.startswith("ppt/media/"))}
    for n in sorted(names):
        if re.fullmatch(r"ppt/slideMasters/slideMaster\d+\.xml", n):
            # the master's colour map says which theme slot "tx1", "bg2" ... point at
            cmap = ET.fromstring(z.read(n)).find(f"{P}clrMap")
            out["masters"].append({"part": n, "colour_map": dict(cmap.attrib) if cmap is not None else {}, "text_styles": text_styles(z, n), "placeholders": placeholders(z, n)})
        if re.fullmatch(r"ppt/slideLayouts/slideLayout\d+\.xml", n):
            root = ET.fromstring(z.read(n))
            out["layouts"].append({"part": n, "name": root.find(f"{P}cSld").get("name"), "placeholders": placeholders(z, n)})
    # resolve "theme:tx2" and "+mj-lt" against the first theme and the first master's colour map
    if out["themes"] and out["masters"]:
        th, cmap = out["themes"][0], out["masters"][0]["colour_map"]
        def fix(d):
            c = d.get("colour")
            if isinstance(c, str) and c.startswith("theme:"):
                slot = re.match(r"theme:(\w+)", c).group(1)
                d["colour_resolved"] = th["colours"].get(cmap.get(slot, slot))
            if d.get("font") in ("+mj-lt", "+mn-lt"):
                d["font_resolved"] = th["heading_font"] if d["font"] == "+mj-lt" else th["body_font"]
        for group in out["masters"] + out["layouts"]:
            for ph in group["placeholders"]: fix(ph)
            for st in group.get("text_styles", {}).values(): fix(st)
    return out


def read_docx(z):
    names = z.namelist()
    out = {"kind": "docx", "themes": [theme(z, n) for n in sorted(names) if re.fullmatch(r"word/theme/theme\d+\.xml", n)], "styles": []}
    doc = ET.fromstring(z.read("word/document.xml"))
    sect = doc.find(f".//{W}sectPr")
    if sect is not None:
        pg, mar = sect.find(f"{W}pgSz"), sect.find(f"{W}pgMar")
        if pg is not None: out["page_size_pt"] = [int(pg.get(W + "w")) / 20, int(pg.get(W + "h")) / 20]
        if mar is not None: out["margins_pt"] = {k: int(mar.get(W + k)) / 20 for k in ("top", "right", "bottom", "left") if mar.get(W + k)}
    used = {}
    for p in doc.iter(f"{W}pStyle"):
        used[p.get(W + "val")] = used.get(p.get(W + "val"), 0) + 1
    styles = ET.fromstring(z.read("word/styles.xml"))
    d = styles.find(f"{W}docDefaults/{W}rPrDefault/{W}rPr")
    if d is not None:
        f, s = d.find(f"{W}rFonts"), d.find(f"{W}sz")
        out["default"] = {"font": (f.get(W + "ascii") or "theme:" + str(f.get(W + "asciiTheme"))) if f is not None else None, "size_pt": int(s.get(W + "val")) / 2 if s is not None else None}
    for st in styles.iter(f"{W}style"):
        if st.get(W + "type") != "paragraph":
            continue
        sid, rpr, ppr = st.get(W + "styleId"), st.find(f"{W}rPr"), st.find(f"{W}pPr")
        item = {"id": sid, "name": st.find(f"{W}name").get(W + "val"), "used": used.get(sid, 0)}
        based = st.find(f"{W}basedOn")
        if based is not None: item["based_on"] = based.get(W + "val")
        if rpr is not None:
            f, s, c = rpr.find(f"{W}rFonts"), rpr.find(f"{W}sz"), rpr.find(f"{W}color")
            if f is not None: item["font"] = f.get(W + "ascii") or "theme:" + str(f.get(W + "asciiTheme"))
            if s is not None: item["size_pt"] = int(s.get(W + "val")) / 2
            if c is not None: item["colour"] = ("#" + c.get(W + "val").upper()) if c.get(W + "val") not in (None, "auto") else None; item["theme_colour"] = c.get(W + "themeColor")
            if rpr.find(f"{W}b") is not None: item["bold"] = rpr.find(f"{W}b").get(W + "val") != "0"
            if rpr.find(f"{W}caps") is not None: item["caps"] = True
            if rpr.find(f"{W}spacing") is not None: item["tracking_pt"] = int(rpr.find(f"{W}spacing").get(W + "val")) / 20
        if ppr is not None and ppr.find(f"{W}spacing") is not None:
            sp = ppr.find(f"{W}spacing")
            for k, key in (("before", "space_before_pt"), ("after", "space_after_pt")):
                if sp.get(W + k): item[key] = int(sp.get(W + k)) / 20
            if sp.get(W + "line"): item["line"] = (int(sp.get(W + "line")) / 240) if sp.get(W + "lineRule", "auto") == "auto" else f'{int(sp.get(W + "line")) / 20} pt'
        if item["used"] or sid in ("Normal", "Title", "Heading1", "Heading2", "Heading3") or re.match(r"(berschrift|Titre|Standard)", sid or ""):
            out["styles"].append(item)
    return out


if __name__ == "__main__":
    for path in [a for a in sys.argv[1:] if not a.startswith("--")]:
        resolved = Path(path).resolve()
        if not resolved.is_file():
            raise FileNotFoundError(f"Office file not found: {resolved.name}")
        with zipfile.ZipFile(resolved) as z:
            data = read_pptx(z) if "ppt/presentation.xml" in z.namelist() else read_docx(z)
        if "--json" in sys.argv:
            print(json.dumps({"file": path.rsplit("/", 1)[-1], **data}, indent=1)); continue
        print(f"\n=== {path.rsplit('/', 1)[-1]} ({data['kind']})")
        for t in data["themes"]:
            print(f"  theme '{t['name']}': heading font {t['heading_font']!r}, body font {t['body_font']!r}, colour scheme {t['colour_scheme']!r}")
            print("    " + "  ".join(f"{k}={v}" for k, v in t["colours"].items()))
        if data["kind"] == "pptx":
            print(f"  slide {data['slide_size_pt'][0]:g} x {data['slide_size_pt'][1]:g} pt, {len(data['masters'])} master(s), {len(data['layouts'])} layouts, {data['slides']} slides, {data['media']} media files, embedded fonts: {len(data['embedded_fonts'])}")
            for m in data["masters"]:
                print(f"  {m['part']}: text styles {json.dumps(m['text_styles'])}")
                for ph in m["placeholders"]: print(f"    placeholder {json.dumps(ph)}")
            for l in data["layouts"][:4]:
                print(f"  layout {l['name']!r}: " + "; ".join(f"{p['type']} {p.get('box_pt', 'inherits')}" + (f" {p['size_pt']:g}pt" if 'size_pt' in p else "") for p in l["placeholders"]))
            n_ph = sum(len(l["placeholders"]) for l in data["layouts"]) + sum(len(m["placeholders"]) for m in data["masters"])
            print(f"  total placeholders with geometry: {sum(1 for l in data['layouts'] + data['masters'] for p in l['placeholders'] if 'box_pt' in p)} of {n_ph}")
        else:
            print(f"  page {data.get('page_size_pt')}, margins {data.get('margins_pt')}, default {data.get('default')}")
            for s in data["styles"]: print(f"    style {json.dumps(s)}")
