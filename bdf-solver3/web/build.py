"""Inline every module into one self-contained page (the BinView way: no CDN, no server, works offline).

    python web/build.py

writes  index.html               (served by GitHub Pages at /bdf-solver/)
        dist/bdf-solver.html     (the same file, to download and open from disk)
"""
import base64
import json
from pathlib import Path

here = Path(__file__).parent
root = here.parent
html = (here / "index.src.html").read_text(encoding="utf-8")
default_pptx = base64.b64encode((here / "default_template.pptx").read_bytes()).decode()
examples = {p.name: p.read_text(encoding="utf-8") for p in sorted((root / "examples").glob("*.bdf"))}
MODULES = (("LINALG", "linalg.js"), ("ENGINE", "engine.js"), ("UNITS", "units.js"), ("INSIGHTS", "insights.js"), ("PLOT", "plot.js"),
           ("VIEW3D", "view3d.js"), ("TEMPLATE", "template.js"), ("PPTX", "pptx.js"), ("REPORT", "report.js"), ("APP", "app.js"))
for tag, name in MODULES:
    js = (here / name).read_text(encoding="utf-8").replace("</script", "<\\/script")
    js = js.replace("/*@DEFAULT_PPTX@*/", default_pptx)
    assert f"/*@{tag}@*/" in html, tag
    html = html.replace(f"/*@{tag}@*/", js)
assert "/*@EXAMPLES@*/" in html
html = html.replace("/*@EXAMPLES@*/", json.dumps(examples).replace("</", "<\\/"))
(root / "dist").mkdir(exist_ok=True)
for out in (root / "index.html", root / "dist" / "bdf-solver.html"):
    out.write_text(html, encoding="utf-8", newline="\n")
print(f"index.html, dist/bdf-solver.html: {len(html) / 1024:.1f} KB, {len(examples)} examples")
