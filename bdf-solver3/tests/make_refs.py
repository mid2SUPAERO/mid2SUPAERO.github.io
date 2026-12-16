"""Write the reference values used by tests/test_engine.js.

    python tests/make_refs.py            ->  tests/refs/pycofe/*.json   (pycofe results on every example deck)
                                             tests/refs/nastran.json     (Nastran HDF5 results of CoFE's verification runs)

pycofe (python/pycofe) is the oracle for the JavaScript engine, as lasso-python is for BinView's d3plot
reader: it is not used by the web page. pycofe itself is checked against Nastran by python/tests.
Needs numpy and h5py.
"""
import json
import math
import os
import sys

import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "python"))
import pycofe  # noqa: E402

OUT = os.path.join(ROOT, "tests", "refs")
REF = os.path.join(ROOT, "python", "tests", "reference")


def clean(o):
    if isinstance(o, dict):
        return {k: clean(v) for k, v in o.items() if not k.startswith("_")}
    if isinstance(o, (list, tuple)):
        return [clean(v) for v in o]
    if isinstance(o, np.ndarray):
        return clean(o.tolist())
    if isinstance(o, (np.integer,)):
        return int(o)
    if isinstance(o, (float, np.floating)):
        o = float(o)
        return None if not math.isfinite(o) else o
    return o


def pycofe_refs():
    os.makedirs(os.path.join(OUT, "pycofe"), exist_ok=True)
    decks = sorted(f for f in os.listdir(os.path.join(ROOT, "examples")) if f.endswith(".bdf"))
    for f in decks:
        r = pycofe.run(open(os.path.join(ROOT, "examples", f)).read())
        keep = {"ok": r["ok"], "model": {k: r["model"][k] for k in ("grids", "counts", "plane")} if "model" in r else None,
                "subcases": r.get("subcases", [])}
        with open(os.path.join(OUT, "pycofe", f.replace(".bdf", ".json")), "w") as fh:
            json.dump(clean(keep), fh)
    print(f"pycofe results for {len(decks)} decks")


def nastran_refs():
    import h5py
    out = {}

    def domains(h):
        return {int(d["ID"]): (int(d["SUBCASE"]), int(d["MODE"])) for d in h["NASTRAN/RESULT/DOMAINS"][:]}

    def nodal(h, path, sub, mode=0):
        dom = domains(h)
        ids = [i for i, v in dom.items() if v == (sub, mode)]
        d = h["NASTRAN/RESULT/" + path][:]
        d = d[np.isin(d["DOMAIN_ID"], ids)]
        return {str(int(r["ID"])): [float(r[k]) for k in ("X", "Y", "Z", "RX", "RY", "RZ")] for r in d}

    def eig_groups(h):
        d = h["NASTRAN/RESULT/SUMMARY/EIGENVALUE"][:]
        groups, cur = [], []
        for row in d:
            if row["MODE"] == 1 and cur:
                groups.append(cur)
                cur = []
            cur.append({k: float(row[k]) for k in ("EIGEN", "FREQ", "MASS", "STIFF")})
        groups.append(cur)
        return groups

    for case, deck_static in (("001_ten_bar_truss", "static"), ("004_72_bar_truss", "static"),
                              ("003_svanberg_bar", "static"), ("002_svanberg_beam", "static")):
        h = h5py.File(os.path.join(REF, case, deck_static + ".h5"), "r")
        subs = sorted({s for s, m in domains(h).values() if m == 0 and s > 0})
        entry = {"deck": f"{case}/static.dat", "static": {}}
        for s in subs:
            e = {"disp": nodal(h, "NODAL/DISPLACEMENT", s), "spcf": nodal(h, "NODAL/SPC_FORCE", s)}
            res = h["NASTRAN/RESULT"]
            ids = [i for i, v in domains(h).items() if v == (s, 0)]
            if "ELEMENTAL/ELEMENT_FORCE/ROD" in res:
                d = res["ELEMENTAL/ELEMENT_FORCE/ROD"][:]
                d = d[np.isin(d["DOMAIN_ID"], ids)]
                e["rod_axial"] = {str(int(r["EID"])): float(r["AF"]) for r in d}
            if "ELEMENTAL/ELEMENT_FORCE/BAR" in res:
                d = res["ELEMENTAL/ELEMENT_FORCE/BAR"][:]
                d = d[np.isin(d["DOMAIN_ID"], ids)]
                e["bar"] = {str(int(r["EID"])): [float(r[c]) for c in ("BM1A", "BM2A", "BM1B", "BM2B", "TS1", "TS2", "AF", "TRQ")] for r in d}
                d = res["ELEMENTAL/STRESS/BAR"][:]
                d = d[np.isin(d["DOMAIN_ID"], ids)]
                e["bar_stress"] = {str(int(r["EID"])): [float(r[c]) for c in ("X1A", "X2A", "X3A", "X4A", "X1B", "X2B", "X3B", "X4B", "AX", "MAXA", "MINA", "MAXB", "MINB")] for r in d}
            if "ELEMENTAL/ELEMENT_FORCE/BEAM" in res:
                d = res["ELEMENTAL/ELEMENT_FORCE/BEAM"][:]
                d = d[np.isin(d["DOMAIN_ID"], ids)]
                e["beam"] = {str(int(r["EID"])): [[float(r[c][0]), float(r[c][-1])] for c in ("BM1", "BM2", "TS1", "TS2", "AF")] for r in d}
            if "ELEMENTAL/ENERGY/STRAIN_ELEM" in res:
                d = res["ELEMENTAL/ENERGY/STRAIN_ELEM"][:]
                d = d[np.isin(d["DOMAIN_ID"], ids)]
                e["energy"] = {str(int(r["ID"])): float(r["ENERGY"]) for r in d}
            entry["static"][str(s)] = e
        out[case + "/static"] = entry
        hm = h5py.File(os.path.join(REF, case, "modes.h5"), "r")
        sub = sorted({s for s, m in domains(hm).values() if m > 0})[0]
        g = eig_groups(hm)[0]
        modes = {}
        for k in range(len(g)):
            modes[str(k + 1)] = nodal(hm, "NODAL/EIGENVECTOR", sub, k + 1)
        out[case + "/modes"] = {"deck": f"{case}/modes.dat", "subcase": sub, "eigen": g, "shapes": modes}
    hb = h5py.File(os.path.join(REF, "001_ten_bar_truss", "buckling.h5"), "r")
    groups = eig_groups(hb)
    buck = {}
    for k, sid in enumerate((3, 4)):
        buck[str(sid)] = {"eigen": groups[k], "shapes": {str(m + 1): nodal(hb, "NODAL/EIGENVECTOR", sid, m + 1) for m in range(len(groups[k]))}}
    out["001_ten_bar_truss/buckling"] = {"deck": "001_ten_bar_truss/buckling.dat", "buckling": buck}
    with open(os.path.join(OUT, "nastran.json"), "w") as fh:
        json.dump(out, fh)
    print("Nastran references:", ", ".join(out))


if __name__ == "__main__":
    pycofe_refs()
    nastran_refs()
