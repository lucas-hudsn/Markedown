"""Cross-check for fonts.mjs: the same questions answered with PyMuPDF + fontTools.

For every embedded font program: does it still carry a usable family name (name table IDs 16/1, or the CFF
FamilyName) and a numeric weight (OS/2 usWeightClass, or the CFF Weight string)?
Usage: python -I fonts_fonttools.py file.pdf [...]
"""
import io, re, sys, collections
import pymupdf
from fontTools.ttLib import TTFont
from fontTools.cffLib import CFFFontSet

tot = collections.Counter()
for path in sys.argv[1:]:
    doc = pymupdf.open(path)
    seen = {}
    for pno in range(doc.page_count):
        for xref, ext, ftype, base, _, enc in doc.get_page_fonts(pno):
            seen.setdefault(base, (xref, ext, ftype))
    rows = []
    for base, (xref, ext, ftype) in sorted(seen.items()):
        tot["fonts"] += 1
        fam = weight = None
        how = "-"
        if ext == "n/a":
            rows.append((base, ftype, "not embedded", None, None)); tot["not_embedded"] += 1; continue
        try:
            _, _, _, data = doc.extract_font(xref)
        except Exception as e:
            rows.append((base, ftype, f"extract failed: {e}", None, None)); tot["extract_failed"] += 1; continue
        tot["embedded"] += 1
        try:
            tt = TTFont(io.BytesIO(data), lazy=True)
            how = "sfnt"
            if "name" in tt:
                fam = tt["name"].getBestFamilyName()
            if "OS/2" in tt:
                weight = tt["OS/2"].usWeightClass
        except Exception:
            try:
                cff = CFFFontSet(); cff.decompile(io.BytesIO(data), None)
                top = cff[0]
                how = "cff"
                fam = getattr(top, "FamilyName", None)
                weight = getattr(top, "Weight", None)
            except Exception:
                how = "type1/other"
        if fam and re.match(r"^[A-Z]{6}\+", fam):
            tot["family_is_subset_tag"] += 1; fam = None
        if fam: tot["family"] += 1
        if weight: tot["weight"] += 1
        tot[how] += 1
        rows.append((base, ftype, how, fam, weight))
    if "-v" in sys.argv[0:0] or len(sys.argv) <= 3:
        print(f"\n=== {path.rsplit('/', 1)[-1]}")
        for r in rows: print("  %-40s %-10s %-12s family=%s weight=%s" % r)
print("\nTOTAL", dict(tot))
