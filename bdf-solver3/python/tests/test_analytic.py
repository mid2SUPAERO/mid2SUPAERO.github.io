"""pycofe against hand calculations (course decks BE 1 / BE 2 and classical results)."""
import math
import os

import numpy as np
import pytest

import pycofe

EX = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "examples")


def run(text):
    r = pycofe.run(text)
    assert r["ok"], [m["text"] for m in r["messages"] if m["level"] == "error"]
    return r


def ex(name):
    with open(os.path.join(EX, name)) as fh:
        return run(fh.read())


def d(sc):
    return {r[0]: np.array(r[1:]) for r in sc["disp"]}


# --------------------------------------------------------------------------- BE 1 truss
@pytest.mark.parametrize("deck", ["treillis_3barres.bdf", "treillis_3barres_petitchamp.bdf"])
def test_be1_truss(deck):
    sc = ex(deck)["subcases"][0]
    E, A, P, H, L1 = 70000.0, 100.0, 10000.0, 577.35, math.hypot(1000, 577.35)
    s = H / L1
    delta = P / (E * A * (1 / H + 2 * s * s / L1))
    assert d(sc)[4][1] == pytest.approx(-delta, rel=1e-9)
    N = [e["N_B"] for e in sc["eforces"]]
    assert N == pytest.approx([-E * A * delta * s / L1, -E * A * delta / H, -E * A * delta * s / L1], rel=1e-9)


def test_be1_variant_redistribution():
    sc = ex("treillis_3barres_variante.bdf")["subcases"][0]
    N = {e["eid"]: e["N_B"] for e in sc["eforces"]}
    assert N[2] == pytest.approx(-8888.89, rel=1e-5) and N[1] == pytest.approx(-1111.11, rel=1e-5)


# --------------------------------------------------------------------------- BE 2 beam
@pytest.mark.parametrize("deck", ["poutre_2travees_2elem.bdf", "poutre_2travees_8elem.bdf", "poutre_2travees_32elem.bdf"])
def test_be2_continuous_beam(deck):
    r = ex(deck)
    sc = r["subcases"][0]
    q, L, EI = 10.0, 1000.0, 70000.0 * 720000.0
    c = q * L ** 3 / (96 * EI)
    g = sorted(d(sc))
    rot = [d(sc)[g[0]][5], d(sc)[g[len(g) // 2]][5], d(sc)[g[-1]][5]]
    assert rot == pytest.approx([-3 * c, 2 * c, -c], rel=1e-9)
    R = {row[0]: row[2] for row in sc["spcf"] if abs(row[2]) > 1e-9}
    assert sorted(R.values()) == pytest.approx(sorted([7 / 16 * q * L, 5 / 8 * q * L, -q * L / 16]), rel=1e-9)
    Mmax = max(max(f["M1"]) for f in sc["fields"].values())
    assert Mmax == pytest.approx(49 / 512 * q * L * L, rel=1e-9)
    vmin = min(min(np.array(f["u"])[:, 1]) for f in sc["fields"].values())
    assert vmin == pytest.approx(-1.815587, rel=2e-6)
    assert sc["energy_exact"] == pytest.approx(5683.697090, rel=1e-8)


def test_l_frame_mesh_independent_nodes():
    a = ex("portique_L_2elem.bdf")["subcases"]
    b = ex("portique_L_raffine.bdf")["subcases"]
    for sa, sb in zip(a, b):
        assert d(sa)[2] == pytest.approx(d(sb)[2], rel=1e-10, abs=1e-14)
        assert sa["energy_exact"] == pytest.approx(sb["energy_exact"], rel=1e-9)


# --------------------------------------------------------------------------- generated decks
def beam_deck(n, L=1000.0, bc="pinned", load=None, extra="", sol=101, case=""):
    lines = [f"SOL {sol}", "CEND", "SPC = 1", case, "BEGIN BULK"]
    for i in range(n + 1):
        lines.append(f"GRID,{i + 1},,{i * L / n},0.,0.,,345")
    for i in range(n):
        lines.append(f"CBAR,{i + 1},1,{i + 1},{i + 2},0.,1.,0.")
    lines += ["PBAR,1,1,100.,833.333333,833.333333,1406.", "MAT1,1,210000.,,0.3,7.85-9"]
    if bc == "pinned":
        lines += ["SPC1,1,12,1", f"SPC1,1,2,{n + 1}"]
    else:
        lines += ["SPC1,1,126,1"]
    lines += [extra, "ENDDATA"]
    return "\n".join(lines)


@pytest.mark.parametrize("bc,factor", [("pinned", 1.0), ("cantilever", 0.25)])
def test_euler_buckling_cbar(bc, factor):
    n, L, EI = 16, 1000.0, 210000.0 * 833.333333
    P = 1000.0
    tip = n + 1
    text = beam_deck(n, L, bc, extra=f"FORCE,10,{tip},,{P},-1.,0.,0.\nEIGRL,20,,,3",
                     sol=105, case="SUBCASE 1\nLOAD = 10\nSUBCASE 2\nSTATSUB = 1\nMETHOD = 20")
    sc = run(text)["subcases"][1]
    lam1 = sc["eigen"][0]["eigenvalue"]
    assert lam1 * P == pytest.approx(factor * math.pi ** 2 * EI / L ** 2, rel=2e-4)


def test_cantilever_frequencies_coupled_mass():
    n, L, E, I, A, rho = 20, 1000.0, 210000.0, 833.333333, 100.0, 7.85e-9
    text = beam_deck(n, L, "cantilever", extra="EIGRL,1,,,3\nPARAM,COUPMASS,1", sol=103, case="METHOD = 1")
    sc = run(text)["subcases"][0]
    for k, bl in enumerate((1.875104, 4.694091, 7.854757)):
        f = bl ** 2 / (2 * math.pi) * math.sqrt(E * I / (rho * A * L ** 4))
        assert sc["eigen"][k]["cycles"] == pytest.approx(f, rel=1e-4)


def test_rbe2_rigid_offset_and_conm2():
    """A CONM2 on an RBE2 lever: static reaction and frequency of a rigid arm on a spring rod."""
    text = """SOL 101
CEND
SPC = 1
LOAD = 2
BEGIN BULK
GRID,1,,0.,0.,0.
GRID,2,,0.,0.,1000.
GRID,3,,500.,0.,1000.
CROD,1,1,1,2
PROD,1,1,100.
MAT1,1,200000.,,0.3
RBE2,10,2,123456,3
SPC1,1,123456,1
SPC1,1,12456,2
FORCE,2,3,,1000.,0.,0.,-1.
ENDDATA"""
    sc = run(text)["subcases"][0]
    u = d(sc)
    # the rod carries the force; grid 3 follows grid 2 rigidly (rotations blocked at 2)
    assert u[2][2] == pytest.approx(-1000 * 1000 / (200000 * 100), rel=1e-12)
    assert u[3][2] == pytest.approx(u[2][2], rel=1e-12)
    N = sc["eforces"][0]["N_B"]
    assert N == pytest.approx(-1000.0, rel=1e-12)


def test_spcd_enforced_displacement():
    text = beam_deck(4, 1000.0, "pinned",
                     extra="SPCD,5,5,2,1.0\nSPC1,1,2,3", case="LOAD = 5")
    # remove the default right support: enforce 1.0 at grid 5 through SPC (component 2) + SPCD
    sc = run(text)["subcases"][0]
    assert d(sc)[5][1] == pytest.approx(1.0, rel=1e-12)
    applied = np.array(sc["applied"]) + np.array(sc["reactions"])
    assert np.abs(applied).max() < 1e-6


def test_pin_flag_releases_moment():
    text = """SOL 101
CEND
SPC = 1
LOAD = 2
BEGIN BULK
GRID,1,,0.,0.,0.,,345
GRID,2,,500.,0.,0.,,345
GRID,3,,1000.,0.,0.,,345
CBAR,1,1,1,2,0.,1.,0.
CBAR,2,1,2,3,0.,1.,0.
,6
PBAR,1,1,100.,833.3,833.3,1406.
MAT1,1,210000.,,0.3
SPC1,1,126,1
SPC1,1,2,3
PLOAD1,2,1,FY,FR,0.,-1.,1.,-1.
PLOAD1,2,2,FY,FR,0.,-1.,1.,-1.
ENDDATA"""
    sc = run(text)["subcases"][0]
    ef = {e["eid"]: e for e in sc["eforces"]}
    assert abs(ef[2]["M1_A"]) < 1e-6 and abs(ef[1]["M1_B"]) < 1e-6         # hinge at grid 2
    # right half = simply supported span: the hinge carries q*500/2 = 250 N to the cantilever
    assert ef[1]["M1_A"] == pytest.approx(-(1.0 * 500 * 250 + 250 * 500), rel=1e-9)


@pytest.mark.parametrize("coupled", [False, True])
def test_gravity_total_load(coupled):
    text = beam_deck(8, 1000.0, "pinned", extra="GRAV,7,,9810.,0.,-1.,0." + ("\nPARAM,COUPMASS,1" if coupled else ""),
                     case="LOAD = 7")
    sc = run(text)["subcases"][0]
    W = 7.85e-9 * 100 * 1000 * 9810
    assert sc["reactions"][1] == pytest.approx(W, rel=1e-12)


def test_displacement_frame_cylindrical():
    """A radial force on a grid whose CD is cylindrical: the T1 output is the radial displacement."""
    text = """SOL 101
CEND
SPC = 1
LOAD = 2
BEGIN BULK
CORD2C,5,,0.,0.,0.,0.,0.,1.
,1.,0.,0.
GRID,1,,0.,0.,0.
GRID,2,5,1000.,30.,0.,5
CROD,1,1,1,2
PROD,1,1,100.
MAT1,1,200000.,,0.3
SPC1,1,123456,1
SPC1,1,23456,2
FORCE,2,2,5,1000.,1.,0.,0.
ENDDATA"""
    sc = run(text)["subcases"][0]
    assert d(sc)[2][0] == pytest.approx(1000 * 1000 / (200000 * 100), rel=1e-12)
    x = {g[0]: g[1:] for g in run(text)["model"]["grids"]}[2]
    assert x == pytest.approx([1000 * math.cos(math.pi / 6), 1000 * math.sin(math.pi / 6), 0.0])
