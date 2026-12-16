"""pycofe against Nastran results (reference runs from CoFE's verification suite, MIT license).

ten-bar truss   CROD + CMASS1/PMASS + PARAM COUPMASS: static (2 subcases), modes, buckling (SOL 105)
Svanberg beam   CBEAM cantilever (PBEAM): static, modes
Svanberg bar    CBAR cantilever (PBAR, stress points): element matrices, static, modes
72-bar truss    CROD space truss: static (2 subcases), modes
"""
import os

import numpy as np
import pytest
import scipy.io

import pycofe
from nastran_ref import H5, REF, run_ref, ndiff, disp_dict, align

TOL = 1e-6


# --------------------------------------------------------------------------- static results
@pytest.mark.parametrize("case,deck,h5,subcases,etype", [
    ("001_ten_bar_truss", "static.dat", "static.h5", [1, 2], "ROD"),
    ("004_72_bar_truss", "static.dat", "static.h5", [1, 2], "ROD"),
    ("003_svanberg_bar", "static.dat", "static.h5", [1], "BAR"),
    ("002_svanberg_beam", "static.dat", "static.h5", [1], "BEAM"),
])
def test_static(case, deck, h5, subcases, etype):
    r = run_ref(case, deck)
    ref = H5(case, h5)
    for sid in subcases:
        sc = next(s for s in r["subcases"] if s["id"] == sid)
        # displacements (displacement frame of each grid)
        nas = ref.nodal("NODAL/DISPLACEMENT", sid)
        ours = disp_dict(sc["disp"])
        a = np.array([nas[g] for g in sorted(nas)])
        b = np.array([ours[g] for g in sorted(nas)])
        assert ndiff(a, b) < TOL, f"{case} subcase {sid} displacements"
        # SPC forces
        nas = ref.nodal("NODAL/SPC_FORCE", sid)
        ours = disp_dict(sc["spcf"])
        a = np.array([nas[g] for g in sorted(nas)])
        b = np.array([ours.get(g, np.zeros(6)) for g in sorted(nas)])
        assert ndiff(a, b) < TOL, f"{case} subcase {sid} SPC forces"
        ef = {e["eid"]: e for e in sc["eforces"]}
        if etype == "ROD":
            d = ref.table("ELEMENTAL/ELEMENT_FORCE/ROD", sid)
            assert ndiff(d["AF"], [ef[int(e)]["N_B"] for e in d["EID"]]) < TOL
            s = ref.table("ELEMENTAL/STRESS/ROD", sid)
            assert ndiff(s["A"], [ef[int(e)]["axial"] for e in s["EID"]]) < TOL
        elif etype == "BAR":
            d = ref.table("ELEMENTAL/ELEMENT_FORCE/BAR", sid)
            pairs = (("BM1A", "M1_A"), ("BM2A", "M2_A"), ("BM1B", "M1_B"), ("BM2B", "M2_B"),
                     ("TS1", "V1_A"), ("TS2", "V2_A"), ("AF", "N_A"), ("TRQ", "T_B"))
            nas_tab = np.array([[row[c] for c, _ in pairs] for row in d])
            our_tab = np.array([[ef[int(row["EID"])][k] for _, k in pairs] for row in d])
            assert ndiff(nas_tab, our_tab) < TOL, "bar forces"
            s = ref.table("ELEMENTAL/STRESS/BAR", sid)
            cols = ["X1A", "X2A", "X3A", "X4A", "X1B", "X2B", "X3B", "X4B", "AX", "MAXA", "MINA", "MAXB", "MINB"]
            nas_tab = np.array([[row[c] for c in cols] for row in s])
            our_tab = np.array([ef[int(row["EID"])]["S_A"] + ef[int(row["EID"])]["S_B"] +
                                [ef[int(row["EID"])][k] for k in ("axial", "smax_A", "smin_A", "smax_B", "smin_B")]
                                for row in s])
            assert ndiff(nas_tab, our_tab) < TOL, "bar stresses"
        else:   # BEAM: stations 0 (end A) and last (end B)
            d = ref.table("ELEMENTAL/ELEMENT_FORCE/BEAM", sid)
            for row in d:
                e = ef[int(row["EID"])]
                for col, (ka, kb) in (("BM1", ("M1_A", "M1_B")), ("BM2", ("M2_A", "M2_B")),
                                      ("TS1", ("V1_A", "V1_B")), ("TS2", ("V2_A", "V2_B")), ("AF", ("N_A", "N_B"))):
                    ref_a, ref_b = row[col][0], row[col][-1]
                    scale = max(abs(ref_a), abs(ref_b), 1.0)
                    assert abs(ref_a - e[ka]) < TOL * scale and abs(ref_b - e[kb]) < TOL * scale, col
        # element strain energy
        if "ELEMENTAL/ENERGY/STRAIN_ELEM" not in ref.res:
            continue
        es = ref.table("ELEMENTAL/ENERGY/STRAIN_ELEM", sid)
        es = {int(x["ID"]): x["ENERGY"] for x in es if int(x["ID"]) in ef}
        if es:
            assert ndiff([es[k] for k in sorted(es)], [ef[k]["energy"] for k in sorted(es)]) < TOL


# --------------------------------------------------------------------------- modes
@pytest.mark.parametrize("case", ["001_ten_bar_truss", "002_svanberg_beam", "003_svanberg_bar", "004_72_bar_truss"])
def test_modes(case):
    r = run_ref(case, "modes.dat")
    ref = H5(case, "modes.h5")
    sc = r["subcases"][0]
    eig = ref.eigen(sc["id"])
    n = min(len(eig), len(sc["eigen"]))
    assert n >= 4
    ours = np.array([t["eigenvalue"] for t in sc["eigen"][:n]])
    assert ndiff(eig["EIGEN"][:n], ours) < TOL, "eigenvalues"
    assert ndiff(eig["MASS"][:n], [t["genmass"] for t in sc["eigen"][:n]]) < TOL, "generalized mass"
    # mass-normalized mode shapes (skip repeated eigenvalues, whose vectors are not unique)
    lam = eig["EIGEN"][:n]
    for k in range(n):
        close = [j for j in range(n) if j != k and abs(lam[j] - lam[k]) < 1e-6 * abs(lam[k])]
        if close:
            continue
        nas = ref.nodal("NODAL/EIGENVECTOR", sc["id"], k + 1)
        ours = disp_dict(sc["modes"][k]["disp"])
        a = np.concatenate([nas[g] for g in sorted(nas)])
        b = align(a, np.concatenate([ours[g] for g in sorted(nas)]))
        assert ndiff(a, b) < 1e-5, f"mode {k + 1}"


# --------------------------------------------------------------------------- buckling
def test_buckling_ten_bar():
    r = run_ref("001_ten_bar_truss", "buckling.dat")
    ref = H5("001_ten_bar_truss", "buckling.h5")
    for sid, statsub in ((3, 1), (4, 2)):
        sc = next(s for s in r["subcases"] if s["id"] == sid)
        assert sc["analysis"] == "BUCK" and sc["statsub"] == statsub
        eig = ref.eigen(sid)
        n = min(len(eig), len(sc["eigen"]))
        assert n >= 4
        assert ndiff(eig["EIGEN"][:n], [t["eigenvalue"] for t in sc["eigen"][:n]]) < TOL
        # MAX normalization -> generalized stiffness identical
        assert ndiff(eig["STIFF"][:n], [t["genstiff"] for t in sc["eigen"][:n]]) < 1e-5
        for k in range(n):
            nas = ref.nodal("NODAL/EIGENVECTOR", sid, k + 1)
            ours = disp_dict(sc["modes"][k]["disp"])
            a = np.concatenate([nas[g] for g in sorted(nas)])
            b = align(a, np.concatenate([ours[g] for g in sorted(nas)]))
            assert ndiff(a, b) < 1e-5, f"buckling mode {k + 1}"


# --------------------------------------------------------------------------- element matrices
@pytest.mark.parametrize("coupled", [False, True])
def test_bar_element_matrices(coupled):
    """CBAR stiffness and mass vs matrices punched by Nastran (CoFE barmat test)."""
    deck = open(os.path.join(REF, "003_svanberg_bar", "barmat.dat")).read()
    bdf = open(os.path.join(REF, "003_svanberg_bar", "svanberg.bdf")).read() if "INCLUDE" in deck else ""
    text = deck if not bdf else deck.replace(next(l for l in deck.splitlines() if l.upper().startswith("INCLUDE")), bdf)
    model, *_ = pycofe.build_model(text)
    nas = scipy.io.loadmat(os.path.join(REF, "003_svanberg_bar", "barMatrices.mat"))
    e = model.elements[1]
    assert ndiff(nas["k"], e.k) < 1e-8
    if model.coupled_mass == coupled:
        assert ndiff(nas["m"], e.m) < 1e-8


# --------------------------------------------------------------------------- coordinate systems
def test_random_coordinate_systems():
    """20-node truss, 100 random CORD2R/C/S (CP and CD): displacements vs NX Nastran, in each CD frame."""
    path = os.path.join(REF, "coords", "truss_rand_coords.dat")
    r = pycofe.run(open(path).read(), raw=True)
    assert r["ok"]
    model = r["_model"]
    # location of grid 4 in several systems (Femap listing in CoFE's test)
    x0 = model.nodes[4].x0
    expect = {0: (-3.311129E-12, 120., 240.), 3: (120., 90., 240.), 4: (268.3282, 26.56505, 90.),
              120: (209.2676, -154.5887, -74.69447), 319: (234.6864, 90.48062, 41.28919),
              1419: (221.4435, 72.45807, -126.0349), 1270: (-188.6176, -30.08591, 220.797),
              7547: (146.0503, -122.6481, -95.02941), 1712: (180.9601, 30.36212, 155.6088),
              1869: (205.0785, 177.0128, -76.73323)}
    for cid, loc in expect.items():
        assert ndiff(loc, model.coords[cid].from_basic(x0)) < 1e-6, f"location in CID {cid}"
    ref = np.genfromtxt(os.path.join(REF, "coords", "truss_rand_coords_u_g.csv"), delimiter=",", skip_header=1)
    ours = disp_dict(r["subcases"][0]["disp"])
    a = ref[:, 2:5]
    b = np.array([ours[int(g)][:3] for g in ref[:, 0]])
    assert ndiff(a, b) < 1e-5
    ref0 = np.genfromtxt(os.path.join(REF, "coords", "truss_rand_coords_u_0.csv"), delimiter=",", skip_header=1)
    ours0 = disp_dict(r["subcases"][0]["disp0"])
    assert ndiff(ref0[:, 2:5], np.array([ours0[int(g)][:3] for g in ref0[:, 0]])) < 1e-5


@pytest.mark.parametrize("name", ["simple_case", "complex_case"])
def test_grid_locations_vs_basic(name):
    """Grids defined in chained CORD2R/C/S give the same basic locations as the converted deck."""
    a = pycofe.run(open(os.path.join(REF, "coords", name + ".dat")).read())
    b = pycofe.run(open(os.path.join(REF, "coords", name + "_basic.dat")).read())
    ga = {g[0]: g[1:] for g in a["model"]["grids"]}
    gb = {g[0]: g[1:] for g in b["model"]["grids"]}
    assert set(ga) == set(gb)
    assert ndiff([gb[k] for k in sorted(gb)], [ga[k] for k in sorted(gb)]) < 1e-5   # deck values have 7 digits
