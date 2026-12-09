"""
solver.py - a small linear-static (SOL 101) solver for Nastran bar/rod models.

Runs in the browser through Pyodide (or in plain CPython with numpy).
Entry point: run_json(bdf_text) -> JSON string with model, results and messages.

Supported
  formats : free field (commas), small field (8 chars), large field (GRID*, 16 chars),
            continuations (+, *, blank first field)
  case    : SPC =, LOAD =, SUBCASE, LABEL, SUBTITLE, TITLE
  bulk    : GRID (CP = CD = 0, PS field), CBAR (orientation vector or G0, PA/PB pin flags),
            CROD, PBAR (K1/K2 shear flexibility, C/D/E/F stress points), PBARL (BAR, ROD, TUBE),
            PROD, MAT1, SPC, SPC1 (THRU), SPCADD, FORCE, MOMENT, PLOAD1 (FX FY FZ FXE FYE FZE,
            scale FR or LE, distributed or concentrated), GRAV, LOAD, PARAM (ignored)
Not supported (reported): coordinate systems, offsets, CBEAM, plates, solids, MPCs, RBEs.

Sign conventions used for the results (element frame x, y, z):
  N  = axial force, tension positive          T  = torque about x
  M1 = E I1 v''  (bending in plane 1 = x-y)    M2 = E I2 w''  (plane 2 = x-z)
  V1 = dM1/dx,  V2 = dM2/dx
  For a beam along +X with y up, M1 > 0 is sagging. Fibre stress: s = N/A - M1 y / I1 - M2 z / I2.
"""
import json
import math
import re

import numpy as np

VERSION = "1.0"


# =============================================================================
# 1. Reading the deck
# =============================================================================
class Msgs:
    def __init__(self):
        self.items = []

    def info(self, t):
        self.items.append({"level": "info", "text": t})

    def warn(self, t):
        self.items.append({"level": "warning", "text": t})

    def error(self, t):
        self.items.append({"level": "error", "text": t})

    @property
    def has_error(self):
        return any(m["level"] == "error" for m in self.items)


class BDFError(Exception):
    pass


_real_re = re.compile(r"^([+-]?(\d+\.?\d*|\.\d+))([+-]\d+)$")


def to_real(s, default=None, name="field"):
    s = s.strip()
    if s == "":
        return default
    t = s.upper().replace("D", "E")
    try:
        return float(t)
    except ValueError:
        m = _real_re.match(t)            # Nastran short exponent: 1.5-3, 2.+4
        if m:
            return float(m.group(1) + "E" + m.group(3))
    raise BDFError(f"cannot read a real number in {name}: '{s}'")


def to_int(s, default=None, name="field"):
    s = s.strip()
    if s == "":
        return default
    try:
        return int(s)
    except ValueError:
        try:
            f = float(s)
            if f.is_integer():
                return int(f)
        except ValueError:
            pass
    raise BDFError(f"cannot read an integer in {name}: '{s}'")


def is_int_field(s):
    s = s.strip()
    return s != "" and re.fullmatch(r"[+-]?\d+", s) is not None


def _line_fields(line):
    """Return (name, data_fields, width, is_continuation)."""
    line = line.expandtabs(8).rstrip("\n\r")
    if "," in line[:80] or ("," in line):
        parts = [p.strip() for p in line.split(",")]
        head = parts[0]
        data = parts[1:]
        if len(data) == 9 and (data[8] == "" or data[8].startswith("+")):
            data = data[:8]
        cont = head == "" or head.startswith("+") or head.startswith("*")
        name = "" if cont else head.upper().rstrip("*")
        return name, data, 8, cont
    head = line[:8]
    cont = head.strip() == "" or head.startswith("+") or head.startswith("*")
    large = ("*" in head) and not cont
    if head.startswith("*"):
        large = True
    if large:
        data = [line[8 + 16 * k: 8 + 16 * (k + 1)].strip() for k in range(4)]
        width = 4
    else:
        data = [line[8 + 8 * k: 8 + 8 * (k + 1)].strip() for k in range(8)]
        width = 8
    name = "" if cont else head.strip().upper().rstrip("*")
    return name, data, width, cont


def split_deck(text, msgs):
    """Split into executive/case-control lines and bulk cards."""
    lines = text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    has_bulk = any(l.strip().upper().startswith("BEGIN BULK") or l.strip().upper().startswith("BEGIN,BULK")
                   for l in lines)
    case_lines, bulk_lines = [], []
    in_bulk = not has_bulk
    in_case = False
    for raw in lines:
        line = raw.split("$", 1)[0]
        up = line.strip().upper()
        if not in_bulk:
            if up.startswith("BEGIN BULK") or up.startswith("BEGIN,BULK"):
                in_bulk = True
                continue
            if up.startswith("CEND"):
                in_case = True
                continue
            if up.startswith("INCLUDE"):
                msgs.warn("INCLUDE is not supported: paste the included file into the deck.")
            if in_case and up:
                case_lines.append(line.strip())
            continue
        if up.startswith("ENDDATA"):
            break
        if up.startswith("INCLUDE"):
            msgs.warn("INCLUDE is not supported: paste the included file into the deck.")
            continue
        if line.strip() == "":
            continue
        bulk_lines.append(line)
    if not has_bulk:
        msgs.info("No BEGIN BULK found: the whole text is read as Bulk Data.")

    cards = []
    for line in bulk_lines:
        name, data, width, cont = _line_fields(line)
        if cont:
            if not cards:
                continue
            card = cards[-1]
            w = card["w"]
            while len(card["f"]) % w:
                card["f"].append("")
            card["f"].extend(data)
            card["w"] = width
        else:
            cards.append({"name": name, "f": list(data), "w": width, "line": line.strip()})
    return case_lines, cards


def parse_case(case_lines):
    glob = {"SPC": None, "LOAD": None, "LABEL": "", "SUBTITLE": "", "TITLE": ""}
    subcases = []
    cur = glob
    for l in case_lines:
        up = l.upper()
        if up.startswith("SUBCASE"):
            sid = to_int(up.split()[1] if len(up.split()) > 1 else "1", 1)
            cur = {"ID": sid}
            subcases.append(cur)
            continue
        if "=" in l:
            k, v = [t.strip() for t in l.split("=", 1)]
            k = k.upper().split("(")[0]
            if k in ("SPC", "LOAD"):
                try:
                    cur[k] = int(v.split()[0])
                except ValueError:
                    pass
            elif k in ("LABEL", "SUBTITLE", "TITLE"):
                cur[k] = v
    return glob, subcases


def parse_bulk(cards, msgs):
    m = dict(grid={}, cbar={}, crod={}, pbar={}, prod={}, mat1={}, spc={}, spcadd={},
             force={}, gload={}, load={}, ignored={})

    def F(c, i):
        f = c["f"]
        return f[i - 1] if i - 1 < len(f) else ""

    for c in cards:
        n = c["name"]
        try:
            if n == "GRID":
                gid = to_int(F(c, 1), name="GRID ID")
                cp = to_int(F(c, 2), 0)
                cd = to_int(F(c, 6), 0)
                if cp or cd:
                    raise BDFError(f"GRID {gid}: coordinate systems (CP/CD) are not supported")
                xyz = [to_real(F(c, k), 0.0, f"GRID {gid}") for k in (3, 4, 5)]
                m["grid"][gid] = dict(xyz=np.array(xyz), ps=F(c, 7).strip())
            elif n == "CBAR":
                eid = to_int(F(c, 1), name="CBAR EID")
                pid = to_int(F(c, 2), eid)
                ga, gb = to_int(F(c, 3), name=f"CBAR {eid} GA"), to_int(F(c, 4), name=f"CBAR {eid} GB")
                x1, x2, x3 = F(c, 5), F(c, 6), F(c, 7)
                e = dict(pid=pid, ga=ga, gb=gb, g0=None, v=None)
                if is_int_field(x1) and x2.strip() == "" and x3.strip() == "":
                    e["g0"] = int(x1)
                else:
                    e["v"] = np.array([to_real(x1, 0.0), to_real(x2, 0.0), to_real(x3, 0.0)])
                offt = F(c, 8).strip()
                if offt and offt.upper() != "GGG":
                    msgs.warn(f"CBAR {eid}: OFFT={offt} ignored (only GGG, the default, is handled).")
                e["pa"], e["pb"] = F(c, 9).strip(), F(c, 10).strip()
                offs = [to_real(F(c, k), 0.0) for k in range(11, 17)]
                if any(abs(o) > 0 for o in offs):
                    raise BDFError(f"CBAR {eid}: offsets WA/WB are not supported")
                m["cbar"][eid] = e
            elif n == "CROD":
                eid = to_int(F(c, 1), name="CROD EID")
                m["crod"][eid] = dict(pid=to_int(F(c, 2), eid), ga=to_int(F(c, 3)), gb=to_int(F(c, 4)))
            elif n == "PBAR":
                pid = to_int(F(c, 1))
                p = dict(mid=to_int(F(c, 2)), A=to_real(F(c, 3), 0.0), I1=to_real(F(c, 4), 0.0),
                         I2=to_real(F(c, 5), 0.0), J=to_real(F(c, 6), 0.0), nsm=to_real(F(c, 7), 0.0))
                pts = [to_real(F(c, k), None) for k in range(9, 17)]
                p["pts"] = [(pts[2 * i], pts[2 * i + 1]) for i in range(4)
                            if pts[2 * i] is not None or pts[2 * i + 1] is not None]
                p["pts"] = [(a or 0.0, b or 0.0) for a, b in p["pts"]]
                p["K1"], p["K2"] = to_real(F(c, 17), None), to_real(F(c, 18), None)
                i12 = to_real(F(c, 19), 0.0)
                if i12:
                    msgs.warn(f"PBAR {pid}: I12 = {i12} ignored (principal axes assumed).")
                p["src"] = "PBAR"
                m["pbar"][pid] = p
            elif n == "PBARL":
                pid = to_int(F(c, 1))
                mid = to_int(F(c, 2))
                typ = F(c, 4).strip().upper()
                dims = [to_real(F(c, k), None) for k in range(9, 17)]
                dims = [d for d in dims if d is not None]
                m["pbar"][pid] = pbarl_section(pid, mid, typ, dims, msgs)
            elif n == "PROD":
                pid = to_int(F(c, 1))
                m["prod"][pid] = dict(mid=to_int(F(c, 2)), A=to_real(F(c, 3), 0.0),
                                      J=to_real(F(c, 4), 0.0), nsm=to_real(F(c, 6), 0.0))
            elif n == "MAT1":
                mid = to_int(F(c, 1))
                E, G, nu = to_real(F(c, 2)), to_real(F(c, 3)), to_real(F(c, 4))
                if E is None and G is not None and nu is not None:
                    E = 2 * (1 + nu) * G
                if G is None and E is not None and nu is not None:
                    G = E / (2 * (1 + nu))
                if nu is None and E is not None and G is not None:
                    nu = E / (2 * G) - 1
                if E is None:
                    raise BDFError(f"MAT1 {mid}: E is required")
                if G is None:
                    G = 0.0
                    msgs.warn(f"MAT1 {mid}: G and NU blank, torsional stiffness set to 0.")
                m["mat1"][mid] = dict(E=E, G=G, nu=nu, rho=to_real(F(c, 5), 0.0))
            elif n == "SPC":
                sid = to_int(F(c, 1))
                for k in (2, 5):
                    g = F(c, k).strip()
                    if g:
                        m["spc"].setdefault(sid, []).append(
                            (to_int(g), F(c, k + 1).strip(), to_real(F(c, k + 2), 0.0)))
            elif n == "SPC1":
                sid = to_int(F(c, 1))
                comps = F(c, 2).strip()
                ids = [t.strip() for t in c["f"][2:] if t.strip()]
                grids = []
                i = 0
                while i < len(ids):
                    if i + 2 < len(ids) and ids[i + 1].upper() == "THRU":
                        grids += list(range(to_int(ids[i]), to_int(ids[i + 2]) + 1))
                        i += 3
                    else:
                        grids.append(to_int(ids[i]))
                        i += 1
                for g in grids:
                    m["spc"].setdefault(sid, []).append((g, comps, 0.0))
            elif n == "SPCADD":
                sid = to_int(F(c, 1))
                m["spcadd"][sid] = [to_int(t) for t in c["f"][1:] if t.strip()]
            elif n in ("FORCE", "MOMENT"):
                sid = to_int(F(c, 1))
                g = to_int(F(c, 2))
                if to_int(F(c, 3), 0):
                    raise BDFError(f"{n} on grid {g}: CID must be 0 (basic system)")
                s = to_real(F(c, 4), 0.0)
                vec = s * np.array([to_real(F(c, k), 0.0) for k in (5, 6, 7)])
                m["force"].setdefault(sid, []).append(dict(kind=n, g=g, vec=vec))
            elif n == "PLOAD1":
                sid = to_int(F(c, 1))
                m["gload"].setdefault(sid, []).append(dict(
                    kind="PLOAD1", eid=to_int(F(c, 2)), type=F(c, 3).strip().upper(),
                    scale=F(c, 4).strip().upper(), x1=to_real(F(c, 5), 0.0), p1=to_real(F(c, 6), 0.0),
                    x2=to_real(F(c, 7), None), p2=to_real(F(c, 8), None)))
            elif n == "GRAV":
                sid = to_int(F(c, 1))
                if to_int(F(c, 2), 0):
                    raise BDFError(f"GRAV {sid}: CID must be 0")
                a = to_real(F(c, 3), 0.0)
                vec = a * np.array([to_real(F(c, k), 0.0) for k in (4, 5, 6)])
                m["gload"].setdefault(sid, []).append(dict(kind="GRAV", acc=vec))
            elif n == "LOAD":
                sid = to_int(F(c, 1))
                S = to_real(F(c, 2), 1.0)
                rest = [t for t in c["f"][2:]]
                pairs = []
                for i in range(0, len(rest) - 1, 2):
                    if rest[i].strip() and rest[i + 1].strip():
                        pairs.append((to_real(rest[i]), to_int(rest[i + 1])))
                m["load"][sid] = (S, pairs)
            elif n in ("PARAM", "EIGRL", "EIGR", "NLPARM", "MDLPRM"):
                pass
            elif n == "":
                pass
            else:
                m["ignored"][n] = m["ignored"].get(n, 0) + 1
        except BDFError as err:
            msgs.error(str(err))
        except (IndexError, TypeError, ValueError) as err:
            msgs.error(f"{n}: could not read the card ({err}) -> {c['line'][:60]}")
    for n, k in sorted(m["ignored"].items()):
        msgs.warn(f"{k} {n} card(s) ignored (not supported by this solver).")
    return m


def pbarl_section(pid, mid, typ, d, msgs):
    p = dict(mid=mid, nsm=0.0, K1=None, K2=None, src=f"PBARL {typ}")
    if typ == "BAR":
        b, h = d[0], d[1]                 # DIM1 along z_elem, DIM2 along y_elem
        a_, b_ = max(b, h) / 2, min(b, h) / 2
        J = a_ * b_ ** 3 * (16 / 3 - 3.36 * b_ / a_ * (1 - b_ ** 4 / (12 * a_ ** 4)))
        p.update(A=b * h, I1=b * h ** 3 / 12, I2=h * b ** 3 / 12, J=J,
                 pts=[(h / 2, b / 2), (h / 2, -b / 2), (-h / 2, -b / 2), (-h / 2, b / 2)])
    elif typ == "ROD":
        r = d[0]
        I = math.pi * r ** 4 / 4
        p.update(A=math.pi * r ** 2, I1=I, I2=I, J=2 * I, pts=[], rmax=r)
    elif typ == "TUBE":
        ro, ri = d[0], d[1]
        I = math.pi * (ro ** 4 - ri ** 4) / 4
        p.update(A=math.pi * (ro ** 2 - ri ** 2), I1=I, I2=I, J=2 * I, pts=[], rmax=ro)
    else:
        raise BDFError(f"PBARL {pid}: section type {typ} not supported (use BAR, ROD, TUBE or a PBAR)")
    msgs.info(f"PBARL {pid} {typ}: A = {p['A']:.6g}, I1 = {p['I1']:.6g}, I2 = {p['I2']:.6g}, J = {p['J']:.6g}")
    return p


# =============================================================================
# 2. Elements
# =============================================================================
GP, GW = np.polynomial.legendre.leggauss(4)


def bar_frame(xa, xb, v):
    d = xb - xa
    L = float(np.linalg.norm(d))
    if L == 0:
        raise BDFError("zero-length element")
    ex = d / L
    ez = np.cross(ex, v)
    nz = np.linalg.norm(ez)
    if nz < 1e-8 * max(np.linalg.norm(v), 1e-30):
        raise BDFError("orientation vector parallel to the element axis")
    ez = ez / nz
    ey = np.cross(ez, ex)
    return L, np.vstack([ex, ey, ez])


def rod_frame(xa, xb):
    d = xb - xa
    L = float(np.linalg.norm(d))
    if L == 0:
        raise BDFError("zero-length element")
    ex = d / L
    trial = np.array([0.0, 0.0, 1.0]) if abs(ex[2]) < 0.9 else np.array([0.0, 1.0, 0.0])
    ey = np.cross(trial, ex)
    ey /= np.linalg.norm(ey)
    ez = np.cross(ex, ey)
    return L, np.vstack([ex, ey, ez])


def T12(R):
    T = np.zeros((12, 12))
    for k in range(4):
        T[3 * k:3 * k + 3, 3 * k:3 * k + 3] = R
    return T


def bending_block(EI, L, phi=0.0):
    c = EI / (L ** 3 * (1 + phi))
    return c * np.array([[12, 6 * L, -12, 6 * L],
                         [6 * L, (4 + phi) * L * L, -6 * L, (2 - phi) * L * L],
                         [-12, -6 * L, 12, -6 * L],
                         [6 * L, (2 - phi) * L * L, -6 * L, (4 + phi) * L * L]])


def k_local(E, G, A, I1, I2, J, L, phi1=0.0, phi2=0.0, rod=False):
    k = np.zeros((12, 12))
    k[np.ix_([0, 6], [0, 6])] = E * A / L * np.array([[1, -1], [-1, 1]])
    k[np.ix_([3, 9], [3, 9])] = G * J / L * np.array([[1, -1], [-1, 1]])
    if not rod:
        k[np.ix_([1, 5, 7, 11], [1, 5, 7, 11])] = bending_block(E * I1, L, phi1)
        S = np.diag([1, -1, 1, -1])
        k[np.ix_([2, 4, 8, 10], [2, 4, 8, 10])] = S @ bending_block(E * I2, L, phi2) @ S
    return k


def hermite(s, L):
    return np.array([1 - 3 * s ** 2 + 2 * s ** 3, L * (s - 2 * s ** 2 + s ** 3),
                     3 * s ** 2 - 2 * s ** 3, L * (-s ** 2 + s ** 3)])


def released_dofs(pa, pb):
    r = []
    for code, off in ((pa, 0), (pb, 6)):
        for ch in code:
            if ch.isdigit() and 1 <= int(ch) <= 6:
                r.append(off + int(ch) - 1)
    return sorted(set(r))


class Element:
    """Geometry, stiffness and loads of one CBAR or CROD, in its local frame."""

    def __init__(self, eid, kind, e, model, gpos):
        self.eid, self.kind = eid, kind
        self.ga, self.gb = e["ga"], e["gb"]
        for g in (self.ga, self.gb):
            if g not in model["grid"]:
                raise BDFError(f"{kind} {eid}: grid {g} does not exist")
        self.xa, self.xb = model["grid"][self.ga]["xyz"], model["grid"][self.gb]["xyz"]
        if kind == "CBAR":
            p = model["pbar"].get(e["pid"])
            if p is None:
                raise BDFError(f"CBAR {eid}: property {e['pid']} (PBAR/PBARL) not found")
            v = e["v"]
            if e["g0"] is not None:
                if e["g0"] not in model["grid"]:
                    raise BDFError(f"CBAR {eid}: orientation grid G0 = {e['g0']} not found")
                v = model["grid"][e["g0"]]["xyz"] - self.xa
            try:
                self.L, self.R = bar_frame(self.xa, self.xb, v)
            except BDFError as err:
                raise BDFError(f"CBAR {eid}: {err}")
        else:
            p = model["prod"].get(e["pid"])
            if p is None:
                raise BDFError(f"CROD {eid}: property {e['pid']} (PROD) not found")
            self.L, self.R = rod_frame(self.xa, self.xb)
        mat = model["mat1"].get(p["mid"])
        if mat is None:
            raise BDFError(f"{kind} {eid}: material {p['mid']} (MAT1) not found")
        self.p, self.mat = p, mat
        self.p_id = e["pid"]
        self.E, self.G = mat["E"], mat["G"]
        self.A = p["A"]
        self.I1, self.I2 = p.get("I1", 0.0), p.get("I2", 0.0)
        self.J = p.get("J", 0.0)
        self.mpl = mat["rho"] * self.A + p.get("nsm", 0.0)          # mass per unit length
        phi1 = phi2 = 0.0
        self.ks1 = self.ks2 = None
        if kind == "CBAR":
            K1, K2 = p.get("K1"), p.get("K2")
            if K1 and self.G > 0:
                self.ks1 = K1 * self.A * self.G
                phi1 = 12 * self.E * self.I1 / (self.ks1 * self.L ** 2)
            if K2 and self.G > 0:
                self.ks2 = K2 * self.A * self.G
                phi2 = 12 * self.E * self.I2 / (self.ks2 * self.L ** 2)
        if kind == "CROD" or (self.I1 == 0 and self.I2 == 0):
            self.stress_kind = "axial"
        elif p.get("rmax") or p.get("pts"):
            self.stress_kind = "axial+bending"
        else:
            self.stress_kind = "axial only (no C/D/E/F points)"
        self.k = k_local(self.E, self.G, self.A, self.I1, self.I2, self.J, self.L, phi1, phi2,
                         rod=(kind == "CROD"))
        self.T = T12(self.R)
        self.rel = released_dofs(e.get("pa", ""), e.get("pb", "")) if kind == "CBAR" else []
        self.dofs = np.r_[6 * gpos[self.ga]:6 * gpos[self.ga] + 6, 6 * gpos[self.gb]:6 * gpos[self.gb] + 6]
        self.loads = []          # list of dict(type='dist', a, b, pa(3), pb(3)) or (type='conc', a, P(3))

    # --- loads ---------------------------------------------------------------
    def add_pload1(self, ld):
        typ = ld["type"]
        if typ in ("FX", "FY", "FZ"):
            d = self.R @ np.eye(3)["XYZ".index(typ[1])]
        elif typ in ("FXE", "FYE", "FZE"):
            d = np.eye(3)["XYZ".index(typ[1])]
        else:
            raise BDFError(f"PLOAD1 on element {self.eid}: type {typ} not supported "
                           f"(FX FY FZ FXE FYE FZE only)")
        x1, p1, x2, p2 = ld["x1"], ld["p1"], ld["x2"], ld["p2"]
        if ld["scale"] == "FR":
            x1 = x1 * self.L
            x2 = None if x2 is None else x2 * self.L
        elif ld["scale"] != "LE":
            raise BDFError(f"PLOAD1 on element {self.eid}: SCALE = {ld['scale']} not supported (FR or LE)")
        if x2 is None or abs(x2 - x1) < 1e-12 * self.L:
            self.loads.append(dict(type="conc", a=x1, P=p1 * d))
        else:
            if p2 is None:
                p2 = p1
            a, b, pa, pb = (x1, x2, p1, p2) if x2 > x1 else (x2, x1, p2, p1)
            self.loads.append(dict(type="dist", a=a, b=b, pa=pa * d, pb=pb * d))

    def add_grav(self, acc):
        q = self.R @ (self.mpl * acc)
        if np.any(q):
            self.loads.append(dict(type="dist", a=0.0, b=self.L, pa=q, pb=q))

    def f_eq(self):
        f = np.zeros(12)
        L = self.L
        for ld in self.loads:
            if ld["type"] == "conc":
                pts, wts, P = [ld["a"]], [1.0], [ld["P"]]
            else:
                a, b = ld["a"], ld["b"]
                pts = 0.5 * (b - a) * GP + 0.5 * (a + b)
                wts = 0.5 * (b - a) * GW
                P = [ld["pa"] + (ld["pb"] - ld["pa"]) * (x - a) / (b - a) for x in pts]
            for x, w, p in zip(pts, wts, P):
                s = x / L
                f[[0, 6]] += w * p[0] * np.array([1 - s, s])
                if self.kind == "CBAR":
                    Nh = hermite(s, L)
                    f[[1, 5, 7, 11]] += w * p[1] * Nh
                    f[[2, 4, 8, 10]] += w * p[2] * Nh * np.array([1, -1, 1, -1])
                else:
                    f[[1, 7]] += w * p[1] * np.array([1 - s, s])
                    f[[2, 8]] += w * p[2] * np.array([1 - s, s])
        return f

    # --- condensation of pin flags --------------------------------------------
    def condensed(self, f):
        if not self.rel:
            return self.k, f
        r = self.rel
        kk = [i for i in range(12) if i not in r]
        Krr = self.k[np.ix_(r, r)]
        Kkr = self.k[np.ix_(kk, r)]
        X = np.linalg.solve(Krr, np.c_[Kkr.T, f[r]])
        Kc = np.zeros((12, 12))
        Kc[np.ix_(kk, kk)] = self.k[np.ix_(kk, kk)] - Kkr @ X[:, :-1]
        fc = np.zeros(12)
        fc[kk] = f[kk] - Kkr @ X[:, -1]
        return Kc, fc

    def local_disp(self, ug, f):
        ul = self.T @ ug[self.dofs]
        if self.rel:
            r = self.rel
            kk = [i for i in range(12) if i not in r]
            ul[r] = np.linalg.solve(self.k[np.ix_(r, r)], f[r] - self.k[np.ix_(r, kk)] @ ul[kk])
        return ul

    # --- distributed load helpers (local components) ---------------------------
    def load_integrals(self, x):
        """For each local direction: int_0^x p dt and int_0^x (x-t) p dt."""
        I0, I1 = np.zeros(3), np.zeros(3)
        for ld in self.loads:
            if ld["type"] == "conc":
                if x > ld["a"] + 1e-12:
                    I0 += ld["P"]
                    I1 += ld["P"] * (x - ld["a"])
                continue
            a, b = ld["a"], ld["b"]
            if x <= a:
                continue
            u = min(x, b)
            t = 0.5 * (u - a) * GP + 0.5 * (u + a)
            w = 0.5 * (u - a) * GW
            for ti, wi in zip(t, w):
                p = ld["pa"] + (ld["pb"] - ld["pa"]) * (ti - a) / (b - a)
                I0 += wi * p
                I1 += wi * p * (x - ti)
        return I0, I1


# =============================================================================
# 3. Assembly and solution
# =============================================================================
COMP = ["T1", "T2", "T3", "R1", "R2", "R3"]


def spc_set_entries(m, sid, msgs, seen=None):
    seen = seen or set()
    if sid in seen:
        return []
    seen.add(sid)
    out = list(m["spc"].get(sid, []))
    for s in m["spcadd"].get(sid, []):
        out += spc_set_entries(m, s, msgs, seen)
    if sid not in m["spc"] and sid not in m["spcadd"]:
        msgs.error(f"SPC set {sid} requested in Case Control but not found in Bulk Data.")
    return out


def load_set_entries(m, sid, msgs):
    """Return list of (scale, kind, item) for FORCE/MOMENT and element loads."""
    if sid in m["load"]:
        S, pairs = m["load"][sid]
        out = []
        for si, li in pairs:
            for sc, kind, it in load_set_entries(m, li, msgs):
                out.append((S * si * sc, kind, it))
        return out
    out = [(1.0, "force", f) for f in m["force"].get(sid, [])]
    out += [(1.0, "gload", g) for g in m["gload"].get(sid, [])]
    if not out:
        msgs.error(f"Load set {sid} requested in Case Control but no FORCE/MOMENT/PLOAD1/GRAV/LOAD has this ID.")
    return out


def solve_subcase(sc, m, gids, gpos, elems_base, msgs):
    ng = len(gids)
    n = 6 * ng
    res = dict(id=sc["ID"], label=sc.get("LABEL") or sc.get("SUBTITLE") or "", spc=sc["SPC"], load=sc["LOAD"])
    # --- loads -----------------------------------------------------------------
    import copy
    elems = {k: copy.copy(e) for k, e in elems_base.items()}
    for e in elems.values():
        e.loads = []
    P = np.zeros(n)
    draw_loads = []
    if sc["LOAD"] is not None:
        for scale, kind, it in load_set_entries(m, sc["LOAD"], msgs):
            if kind == "force":
                g = it["g"]
                if g not in gpos:
                    raise BDFError(f"{it['kind']} on grid {g}: grid not found")
                off = 0 if it["kind"] == "FORCE" else 3
                P[6 * gpos[g] + off:6 * gpos[g] + off + 3] += scale * it["vec"]
                draw_loads.append(dict(type=it["kind"].lower(), g=g, vec=(scale * it["vec"]).tolist()))
            elif it["kind"] == "PLOAD1":
                if it["eid"] not in elems:
                    raise BDFError(f"PLOAD1 on element {it['eid']}: element not found")
                ld = dict(it)
                ld["p1"] = scale * it["p1"]
                ld["p2"] = None if it["p2"] is None else scale * it["p2"]
                elems[it["eid"]].add_pload1(ld)
            elif it["kind"] == "GRAV":
                if all(e.mpl == 0 for e in elems.values()):
                    msgs.warn("GRAV: no element has mass (MAT1 RHO and NSM are zero), no load produced.")
                for e in elems.values():
                    e.add_grav(scale * it["acc"])
    else:
        msgs.warn(f"Subcase {sc['ID']}: no LOAD selected, the load vector is zero.")

    K = np.zeros((n, n))
    feq = {}
    for eid, e in elems.items():
        f = e.f_eq()
        Kc, fc = e.condensed(f)
        feq[eid] = f
        K[np.ix_(e.dofs, e.dofs)] += e.T.T @ Kc @ e.T
        P[e.dofs] += e.T.T @ fc
        for ld in e.loads:
            if ld["type"] == "dist":
                draw_loads.append(dict(type="dist", eid=eid,
                                       xa=(e.xa + e.R[0] * ld["a"]).tolist(), xb=(e.xa + e.R[0] * ld["b"]).tolist(),
                                       pa=(e.R.T @ ld["pa"]).tolist(), pb=(e.R.T @ ld["pb"]).tolist()))
            else:
                draw_loads.append(dict(type="conc", eid=eid, x=(e.xa + e.R[0] * ld["a"]).tolist(),
                                       vec=(e.R.T @ ld["P"]).tolist()))

    # --- constraints ------------------------------------------------------------
    us_val = {}
    spc_by_grid = {}
    for g, gr in zip(gids, range(ng)):
        ps = m["grid"][g]["ps"]
        for ch in ps:
            if ch.isdigit() and 1 <= int(ch) <= 6:
                us_val[6 * gr + int(ch) - 1] = 0.0
                spc_by_grid.setdefault(g, set()).add(int(ch))
    if sc["SPC"] is not None:
        for g, comps, d in spc_set_entries(m, sc["SPC"], msgs):
            if g not in gpos:
                raise BDFError(f"SPC on grid {g}: grid not found")
            for ch in comps:
                if ch.isdigit() and 1 <= int(ch) <= 6:
                    us_val[6 * gpos[g] + int(ch) - 1] = d
                    spc_by_grid.setdefault(g, set()).add(int(ch))
    else:
        msgs.warn(f"Subcase {sc['ID']}: no SPC selected (only GRID PS constraints, if any).")

    # --- AUTOSPC: DOFs without stiffness ------------------------------------------
    diag = np.abs(np.diag(K))
    autospc = []
    for kind in (0, 3):
        idx = np.array([6 * i + kind + j for i in range(ng) for j in range(3)])
        dmax = diag[idx].max() if len(idx) else 0.0
        for i in idx:
            if i in us_val:
                continue
            if diag[i] <= 1e-10 * max(dmax, 1e-300):
                us_val[i] = 0.0
                autospc.append([int(gids[i // 6]), int(i % 6 + 1)])
    if autospc:
        msgs.info(f"Subcase {sc['ID']}: AUTOSPC constrained {len(autospc)} DOF(s) with no stiffness "
                  f"(e.g. rotations of grids connected only to CRODs).")

    s_dofs = np.array(sorted(us_val), dtype=int)
    f_dofs = np.setdiff1d(np.arange(n), s_dofs)
    us = np.array([us_val[i] for i in s_dofs])
    Kff = K[np.ix_(f_dofs, f_dofs)]
    Kfs = K[np.ix_(f_dofs, s_dofs)]
    rhs = P[f_dofs] - Kfs @ us

    # --- mechanism check (scaled eigenvalues) ------------------------------------------
    mech = []
    if len(f_dofs):
        d = np.sqrt(np.maximum(np.diag(Kff), 1e-300))
        Ks = Kff / d[:, None] / d[None, :]
        if len(f_dofs) <= 3000:
            w, V = np.linalg.eigh(Ks)
            zero = np.where(np.abs(w) < 1e-10 * np.abs(w).max())[0]
            for k in zero[:6]:
                vec = V[:, k] / d
                vec = vec / np.abs(vec).max()
                top = np.argsort(-np.abs(vec))[:6]
                mech.append([[int(gids[f_dofs[i] // 6]), COMP[f_dofs[i] % 6], round(float(vec[i]), 3)]
                             for i in top if abs(vec[i]) > 0.05])
            if len(zero):
                detail = "; ".join(f"mechanism {k + 1} moves " + ", ".join(f"grid {g} {c_}" for g, c_, _ in mm[:4])
                                   + (" and others" if len(mm) > 4 else "") for k, mm in enumerate(mech[:3]))
                raise_msg = (f"Subcase {sc['ID']}: the stiffness matrix is singular, {len(zero)} mechanism(s). "
                             f"{detail}. Check the SPCs (rigid-body motions), connectivity (coincident grids) "
                             "and pin flags.")
                res.update(ok=False, mechanisms=mech, n_f=int(len(f_dofs)), n_s=int(len(s_dofs)),
                           spc_by_grid={str(g): "".join(str(c) for c in sorted(cs)) for g, cs in spc_by_grid.items()},
                           loads=draw_loads, autospc=autospc)
                msgs.error(raise_msg)
                return res
    # --- solve ----------------------------------------------------------------------
    try:
        uf = np.linalg.solve(Kff, rhs) if len(f_dofs) else np.zeros(0)
    except np.linalg.LinAlgError:
        msgs.error(f"Subcase {sc['ID']}: singular stiffness matrix.")
        res.update(ok=False, mechanisms=mech)
        return res
    ug = np.zeros(n)
    ug[f_dofs] = uf
    ug[s_dofs] = us
    r = rhs - Kff @ uf
    denom = uf @ P[f_dofs]
    eps = float(uf @ r / denom) if abs(denom) > 0 else 0.0
    qg = K @ ug - P
    qg[f_dofs] = 0.0
    U = ug.reshape(-1, 6)
    Q = qg.reshape(-1, 6)

    # --- equilibrium ---------------------------------------------------------------
    def resultant(vec6, pts):
        F = vec6[:, :3].sum(0)
        M = vec6[:, 3:].sum(0) + np.cross(pts, vec6[:, :3]).sum(0)
        return np.r_[F, M]

    xyz = np.array([m["grid"][g]["xyz"] for g in gids])
    applied = resultant(P.reshape(-1, 6), xyz)       # consistent nodal loads have the same resultant
    reac = resultant(Q, xyz)

    # --- element results ---------------------------------------------------------------
    eres, fields = [], {}
    energy_exact = 0.0
    for eid, e in sorted(elems.items()):
        f = feq[eid]
        ul = e.local_disp(ug, f)
        fl = e.k @ ul - f
        L = e.L
        r_ = dict(eid=eid, type=e.kind,
                  N_A=-fl[0], N_B=fl[6], T_A=-fl[3], T_B=fl[9],
                  M1_A=-fl[5], M1_B=fl[11], M2_A=fl[4], M2_B=-fl[10],
                  V1_A=fl[1], V1_B=-fl[7], V2_A=fl[2], V2_B=-fl[8])
        # fields along the element: fine grid for the integration, plus the points where V or the slope
        # vanish, so that the extremes of M and of the deflection are sampled exactly
        def internal(x, r_=r_, e=e):
            I0, I1_ = e.load_integrals(x)
            return (r_["N_A"] - I0[0], r_["T_A"], r_["M1_A"] + r_["V1_A"] * x + I1_[1],
                    r_["M2_A"] + r_["V2_A"] * x + I1_[2], r_["V1_A"] + I0[1], r_["V2_A"] + I0[2])
        if e.kind == "CROD":
            r_.update(M1_A=0.0, M1_B=0.0, M2_A=0.0, M2_B=0.0, V1_A=0.0, V1_B=0.0, V2_A=0.0, V2_B=0.0)

        def sample(xg):
            F = np.array([internal(x) for x in xg]).T
            N_, T_, M1_, M2_, V1_, V2_ = F
            if e.kind == "CROD":
                M1_, M2_, V1_, V2_ = (0.0 * N_ for _ in range(4))
            sg = xg / L
            ux_ = ul[0] + (ul[6] - ul[0]) * sg
            rx_ = ul[3] + (ul[9] - ul[3]) * sg
            if e.kind == "CBAR":
                vy_, rz_ = integrate_deflection(xg, M1_, V1_, e.E * e.I1, e.ks1, ul[1], ul[5], ul[7], ul[11])
                wz_, wp_ = integrate_deflection(xg, M2_, V2_, e.E * e.I2, e.ks2, ul[2], -ul[4], ul[8], -ul[10])
                ry_ = -wp_
            else:
                vy_ = ul[1] + (ul[7] - ul[1]) * sg
                wz_ = ul[2] + (ul[8] - ul[2]) * sg
                ry_ = ul[4] + (ul[10] - ul[4]) * sg
                rz_ = ul[5] + (ul[11] - ul[5]) * sg
            return N_, T_, M1_, M2_, V1_, V2_, ux_, vy_, wz_, rx_, ry_, rz_

        def roots(xg, y):
            out = []
            for k in range(len(xg) - 1):
                if y[k] == 0 or y[k] * y[k + 1] < 0:
                    x0 = xg[k] if y[k] == 0 else xg[k] - y[k] * (xg[k + 1] - xg[k]) / (y[k + 1] - y[k])
                    if 1e-9 * L < x0 < L * (1 - 1e-9):
                        out.append(x0)
            return out

        NF = 240
        xg = np.linspace(0.0, L, NF + 1)
        extra = []
        if e.kind == "CBAR":
            p1 = sample(xg)
            for arr in (p1[4], p1[5], p1[11], p1[10]):          # V1, V2, rz (=v'), ry (=-w')
                if np.ptp(arr) > 1e-12 * (np.abs(arr).max() + 1e-300):
                    extra += roots(xg, arr)
        xg = np.unique(np.r_[xg, extra])
        N, Tq, M1, M2, V1, V2, ux, vy, wz, rx, ry, rz = sample(xg)
        keep = np.unique(np.r_[np.searchsorted(xg, np.linspace(0.0, L, 41)), np.searchsorted(xg, extra)])
        keep = keep[keep < len(xg)]
        xs = xg[keep]
        N, Tq, M1, M2, V1, V2, ux, vy, wz, rx, ry, rz = (a[keep] for a in
                                                         (N, Tq, M1, M2, V1, V2, ux, vy, wz, rx, ry, rz))
        ug_pts = (e.R.T @ np.vstack([ux, vy, wz])).T
        rg_pts = (e.R.T @ np.vstack([rx, ry, rz])).T
        # exact strain energy of the element from its internal forces (Gauss, split at point loads)
        cuts = sorted({0.0, L} | {ld["a"] for ld in e.loads if ld["type"] == "conc" and 0 < ld["a"] < L}
                      | {c for ld in e.loads if ld["type"] == "dist" for c in (ld["a"], ld["b"]) if 0 < c < L})
        gp5, gw5 = np.polynomial.legendre.leggauss(6)
        e_energy = 0.0
        for a0, b0 in zip(cuts[:-1], cuts[1:]):
            for g_, w_ in zip(gp5, gw5):
                x_ = 0.5 * (b0 - a0) * g_ + 0.5 * (a0 + b0)
                n_, t_, m1_, m2_, v1_, v2_ = internal(x_ - 1e-12 if x_ >= b0 else x_)
                d_ = n_ ** 2 / (e.E * e.A) if e.A else 0.0
                if e.G * e.J > 0:
                    d_ += t_ ** 2 / (e.G * e.J)
                if e.kind == "CBAR":
                    d_ += (m1_ ** 2 / (e.E * e.I1) if e.I1 else 0) + (m2_ ** 2 / (e.E * e.I2) if e.I2 else 0)
                    d_ += (v1_ ** 2 / e.ks1 if e.ks1 else 0) + (v2_ ** 2 / e.ks2 if e.ks2 else 0)
                e_energy += 0.5 * 0.5 * (b0 - a0) * w_ * d_
        energy_exact += e_energy
        pts = e.xa[None, :] + np.outer(xs, e.R[0])
        # stresses
        smax, smin = stress_range(e, N, M1, M2)
        sax = N / e.A if e.A else np.zeros_like(N)
        r_.update(smax_A=smax[0], smin_A=smin[0], smax_B=smax[-1], smin_B=smin[-1],
                  sax_A=sax[0], sax_B=sax[-1], energy=e_energy, stress=e.stress_kind)
        for k_ in list(r_):
            if isinstance(r_[k_], (np.floating, float)):
                r_[k_] = float(r_[k_])
        eres.append(r_)
        fields[str(eid)] = dict(s=xs.tolist(), xyz=pts.tolist(), u=ug_pts.tolist(), r=rg_pts.tolist(), sax=sax.tolist(),
                                N=N.tolist(), T=Tq.tolist(), M1=M1.tolist(), M2=M2.tolist(),
                                V1=V1.tolist(), V2=V2.tolist(), smax=smax.tolist(), smin=smin.tolist())

    res.update(ok=True, n_f=int(len(f_dofs)), n_s=int(len(s_dofs)), epsilon=eps,
               energy=float(0.5 * ug @ (K @ ug)), energy_exact=float(energy_exact),
               autospc=autospc, mechanisms=[],
               spc_by_grid={str(g): "".join(str(c) for c in sorted(cs)) for g, cs in spc_by_grid.items()},
               disp=[[int(g)] + U[i].tolist() for i, g in enumerate(gids)],
               spcf=[[int(g)] + Q[i].tolist() for i, g in enumerate(gids) if np.any(np.abs(Q[i]) > 0)],
               applied=applied.tolist(), reactions=reac.tolist(),
               eforces=eres, fields=fields, loads=draw_loads)
    return res


def integrate_deflection(x, M, V, EI, kGA, vA, thA, vB, thB):
    """EI theta' = M, v' = theta - V/kGA, from end A; linear closure to match v_B."""
    if EI <= 0:
        return vA + (vB - vA) * x / x[-1], thA + (thB - thA) * x / x[-1]
    th = np.zeros_like(x)
    v = np.zeros_like(x)
    th[0], v[0] = thA, vA
    # corrected trapezoid rule (Euler-Maclaurin end correction): exact for cubic integrands.
    # d(M)/dx = V and d(theta)/dx = M/EI are known, so the correction costs nothing.
    for i in range(1, len(x)):
        h = x[i] - x[i - 1]
        th[i] = th[i - 1] + (0.5 * h * (M[i] + M[i - 1]) - h * h / 12 * (V[i] - V[i - 1])) / EI
    slope = th - (V / kGA if kGA else 0.0)
    dslope = M / EI
    for i in range(1, len(x)):
        h = x[i] - x[i - 1]
        v[i] = v[i - 1] + 0.5 * h * (slope[i] + slope[i - 1]) - h * h / 12 * (dslope[i] - dslope[i - 1])
    v = v + (vB - v[-1]) * x / x[-1]
    th = th + (thB - th[-1]) * x / x[-1]          # closure on the end rotation (trapezoid error only)
    return v, th


def stress_range(e, N, M1, M2):
    A = e.A if e.A else 1.0
    if e.kind == "CROD" or (e.I1 == 0 and e.I2 == 0):
        s = N / A
        return s, s
    pts = e.p.get("pts") or []
    rmax = e.p.get("rmax")
    if rmax:
        b = np.sqrt(M1 ** 2 + M2 ** 2) * rmax / e.I1
        return N / A + b, N / A - b
    if not pts:
        s = N / A                   # no stress recovery point: axial stress only (as Nastran)
        return s, s
    vals = np.array([N / A - (M1 * y / e.I1 if e.I1 else 0) - (M2 * z / e.I2 if e.I2 else 0) for y, z in pts])
    return vals.max(0), vals.min(0)


# =============================================================================
# 4. Driver
# =============================================================================
def run(text):
    msgs = Msgs()
    out = dict(version=VERSION, ok=False, messages=msgs.items)
    try:
        case_lines, cards = split_deck(text, msgs)
        glob, subcases = parse_case(case_lines)
        m = parse_bulk(cards, msgs)
        if not m["grid"]:
            msgs.error("No GRID found.")
            return out
        gids = sorted(m["grid"])
        gpos = {g: i for i, g in enumerate(gids)}
        elems = {}
        for kind, table in (("CBAR", m["cbar"]), ("CROD", m["crod"])):
            for eid, e in sorted(table.items()):
                if eid in elems:
                    msgs.error(f"Element ID {eid} used twice.")
                    continue
                try:
                    elems[eid] = Element(eid, kind, e, m, gpos)
                except BDFError as err:
                    msgs.error(str(err))
        if not elems:
            msgs.error("No CBAR or CROD element found.")
        nopts = sorted({e_.p_id for e_ in elems.values() if e_.stress_kind.startswith("axial only")})
        if nopts:
            msgs.info(f"PBAR {', '.join(map(str, nopts))}: no stress recovery points (C1 ... F2), so the stresses "
                      "are the axial stress N/A only, as in Nastran. Add the C, D, E, F points on the PBAR "
                      "continuation (or use a PBARL) to get bending stresses.")
        # model checks
        xyz = np.array([m["grid"][g]["xyz"] for g in gids])
        span = float(np.ptp(xyz, axis=0).max()) if len(gids) > 1 else 1.0
        tol = 1e-6 * max(span, 1e-30)
        coinc = []
        if len(gids) <= 4000:
            order = np.lexsort(xyz.T[::-1])
            for a, b in zip(order[:-1], order[1:]):
                if np.linalg.norm(xyz[a] - xyz[b]) < tol:
                    coinc.append([int(gids[a]), int(gids[b])])
        if coinc:
            msgs.warn(f"{len(coinc)} pair(s) of coincident grids, e.g. {coinc[0]}: "
                      "if they should be connected, equivalence them.")
        used = set()
        for e in elems.values():
            used |= {e.ga, e.gb}
        free_grids = [g for g in gids if g not in used]
        if free_grids:
            msgs.warn(f"{len(free_grids)} grid(s) not connected to any element (e.g. {free_grids[:5]}); "
                      "their DOFs are removed by AUTOSPC.")
        plane = None
        for k, name in ((2, "XY"), (1, "XZ"), (0, "YZ")):
            if np.ptp(xyz[:, k]) <= tol:
                plane = name
                break
        out["model"] = dict(
            grids=[[int(g)] + m["grid"][g]["xyz"].tolist() for g in gids],
            elements=[dict(eid=int(eid), type=e.kind, ga=int(e.ga), gb=int(e.gb), L=e.L,
                           ex=e.R[0].tolist(), ey=e.R[1].tolist(), ez=e.R[2].tolist(),
                           A=e.A, I1=e.I1, I2=e.I2, J=e.J, E=e.E, rel=[int(r) for r in e.rel])
                      for eid, e in sorted(elems.items())],
            plane=plane, span=span, coincident=coinc,
            counts=dict(grids=len(gids), elements=len(elems), dof=6 * len(gids)))
        if msgs.has_error:
            return out
        if not subcases:
            sc = dict(ID=1, SPC=glob["SPC"], LOAD=glob["LOAD"], LABEL=glob.get("LABEL", ""))
            if sc["SPC"] is None and len(m["spc"]) + len(m["spcadd"]) == 1:
                sc["SPC"] = (list(m["spc"]) + list(m["spcadd"]))[0]
                msgs.info(f"No SPC = in Case Control: using the only SPC set, {sc['SPC']}.")
            sets = set(m["force"]) | set(m["gload"]) | set(m["load"])
            if sc["LOAD"] is None and len(sets) == 1:
                sc["LOAD"] = list(sets)[0]
                msgs.info(f"No LOAD = in Case Control: using the only load set, {sc['LOAD']}.")
            subcases = [sc]
        else:
            for sc in subcases:
                for k in ("SPC", "LOAD"):
                    if sc.get(k) is None:
                        sc[k] = glob[k]
        out["title"] = glob.get("TITLE", "")
        out["subcases"] = []
        for sc in subcases:
            try:
                out["subcases"].append(solve_subcase(sc, m, gids, gpos, elems, msgs))
            except BDFError as err:
                msgs.error(str(err))
        out["ok"] = (not msgs.has_error) and all(s.get("ok") for s in out["subcases"])
        out["report"] = f06_report(out)
    except BDFError as err:
        msgs.error(str(err))
    except Exception as err:            # keep the UI alive on unexpected input
        msgs.error(f"Unexpected error: {type(err).__name__}: {err}")
    return out


def _clean(o):
    if isinstance(o, dict):
        return {k: _clean(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [_clean(v) for v in o]
    if isinstance(o, (np.floating,)):
        o = float(o)
    if isinstance(o, (np.integer,)):
        return int(o)
    if isinstance(o, float) and not math.isfinite(o):
        return None
    if isinstance(o, float) and o == 0.0:
        return 0.0
    return o


def run_json(text):
    return json.dumps(_clean(run(text)))


# =============================================================================
# 5. F06-like text report
# =============================================================================
def f06_report(out):
    L = []
    t = out.get("title") or ""
    L.append("=" * 100)
    L.append(f" SOL 101 (browser solver v{VERSION})   {t}")
    L.append("=" * 100)
    mo = out.get("model", {})
    c = mo.get("counts", {})
    L.append(f" grids: {c.get('grids')}   elements: {c.get('elements')}   g-set: {c.get('dof')}")
    for sc in out.get("subcases", []):
        L.append("")
        L.append(f" SUBCASE {sc['id']}   {sc.get('label', '')}   SPC = {sc.get('spc')}   LOAD = {sc.get('load')}")
        L.append("-" * 100)
        if not sc.get("ok"):
            L.append(" *** singular stiffness matrix: no results ***")
            for k, mm in enumerate(sc.get("mechanisms", [])):
                L.append(f"   mechanism {k + 1}: " + ", ".join(f"grid {g} {cmp} ({v:+.2f})" for g, cmp, v in mm))
            continue
        L.append(f" f-set = {sc['n_f']}   s-set = {sc['n_s']}   EPSILON = {sc['epsilon']:.3E}")
        L.append(f" strain energy: 1/2 u.K.u = {sc['energy']:.6E}   exact from internal forces = {sc['energy_exact']:.6E}")
        if sc.get("autospc"):
            L.append(" AUTOSPC: " + ", ".join(f"{g}-{c_}" for g, c_ in sc["autospc"][:30])
                     + (" ..." if len(sc["autospc"]) > 30 else ""))
        hdr = f"{'POINT ID':>10} {'TYPE':>5}" + "".join(f"{h:>14}" for h in COMP)
        L.append("")
        L.append("                                D I S P L A C E M E N T   V E C T O R")
        L.append(hdr)
        for row in sc["disp"]:
            L.append(f"{row[0]:>10} {'G':>5}" + "".join(f"{v:14.6E}" for v in row[1:]))
        L.append("")
        L.append("                    F O R C E S   O F   S I N G L E - P O I N T   C O N S T R A I N T")
        L.append(hdr)
        for row in sc["spcf"]:
            L.append(f"{row[0]:>10} {'G':>5}" + "".join(f"{v:14.6E}" for v in row[1:]))
        L.append("")
        L.append("                         F O R C E S   I N   B A R / R O D   E L E M E N T S")
        L.append(f"{'EL':>8} {'M1 end-A':>13} {'M2 end-A':>13} {'M1 end-B':>13} {'M2 end-B':>13}"
                 f" {'V1 (A)':>13} {'V2 (A)':>13} {'AXIAL (A)':>13} {'TORQUE':>13}")
        for r in sc["eforces"]:
            L.append(f"{r['eid']:>8} {r['M1_A']:13.5E} {r['M2_A']:13.5E} {r['M1_B']:13.5E} {r['M2_B']:13.5E}"
                     f" {r['V1_A']:13.5E} {r['V2_A']:13.5E} {r['N_A']:13.5E} {r['T_A']:13.5E}")
        L.append("")
        L.append("                         S T R E S S E S   I N   B A R / R O D   E L E M E N T S")
        L.append(f"{'EL':>8} {'AXIAL (A)':>13} {'SA-MAX':>13} {'SA-MIN':>13} {'SB-MAX':>13} {'SB-MIN':>13}   CONTENT")
        for r in sc["eforces"]:
            r = {k: (v + 0.0 if isinstance(v, float) else v) for k, v in r.items()}
            L.append(f"{r['eid']:>8} {r['sax_A']:13.5E} {r['smax_A']:13.5E} {r['smin_A']:13.5E} {r['smax_B']:13.5E}"
                     f" {r['smin_B']:13.5E}   {r['stress']}")
        ap, re_ = np.array(sc["applied"]), np.array(sc["reactions"])
        L.append("")
        L.append(" EQUILIBRIUM (about the origin)     FX            FY            FZ            MX            MY            MZ")
        L.append(" applied loads           " + "".join(f"{v:14.5E}" for v in ap))
        L.append(" SPC forces              " + "".join(f"{v:14.5E}" for v in re_))
        L.append(" sum                     " + "".join(f"{v:14.5E}" for v in ap + re_))
    L.append("")
    L.append(" Sign convention: M1 = E I1 v'', M2 = E I2 w'', V = dM/dx, N > 0 in tension (element axes).")
    return "\n".join(L)


def _cli():
    import sys
    if len(sys.argv) < 2 or not sys.argv[1].lower().endswith((".bdf", ".dat", ".nas", ".blk", ".txt")):
        return
    r = run(open(sys.argv[1]).read())
    print(r.get("report", ""))
    for mm in r["messages"]:
        print(mm["level"].upper(), mm["text"])


if __name__ == "__main__":
    _cli()
