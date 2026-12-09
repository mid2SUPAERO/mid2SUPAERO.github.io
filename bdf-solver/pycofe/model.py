"""Model: bulk entries -> objects, preprocessing, DOF sets, assembly (CoFE's Model / DofSet / Point).

DOF sets (Nastran names, CoFE's DofSet):
  g  all grid DOFs (6 per grid, in the displacement frame CD of each grid)
  m  dependent DOFs of rigid elements (RBE2)            n = g - m
  sg permanent SPCs (GRID PS, GRDSET PS)                sb SPCs of the selected SPC set
  sa DOFs removed by AUTOSPC (PARAM AUTOSPC, default YES)
  s  = sg + sb + sa                                     f = n - s
  a  = f (no OMIT/ASET reduction)
"""
import numpy as np

from .bdf import BdfError, to_int, to_real, is_int, components
from .coords import KINDS, resolve_all
from .elements import Mat1, BarProp, RodProp, Crod, Cbar, Cmass1, Conm2, section_from_dims


class Node:
    def __init__(self, gid, cp, x, cd, ps):
        self.id, self.cp, self.x_cp, self.cd, self.ps = gid, cp, np.asarray(x, float), cd, ps
        self.x0 = None
        self.T_g0 = np.eye(3)
        self.gdof = None


class Rbe2:
    def __init__(self, eid, gn, cm, gms):
        self.eid, self.gn, self.cm, self.gms = eid, gn, cm, gms


class Model:
    def __init__(self, msgs):
        self.msgs = msgs
        self.coords_raw, self.nodes, self.mats = {}, {}, {}
        self.bar_props, self.prod, self.pmass = {}, {}, {}
        self.elements, self.masses, self.rbe2 = {}, {}, []
        self.spc, self.spcadd, self.spcd = {}, {}, {}
        self.forces, self.eloads, self.grav, self.load_combos = {}, {}, {}, {}
        self.eigrl, self.params, self.ignored = {}, {}, {}
        self.grdset = dict(cp=0, cd=0, ps=[])

    # ------------------------------------------------------------------ lookups
    def material(self, mid, who):
        if mid not in self.mats:
            raise BdfError(f"{who}: MAT1 {mid} not found")
        return self.mats[mid]

    def coord(self, cid, who):
        if cid not in self.coords:
            raise BdfError(f"{who}: coordinate system {cid} not defined")
        return self.coords[cid]

    def param(self, name, default=None):
        return self.params.get(name, default)

    # ------------------------------------------------------------------ entries -> model
    def read_cards(self, cards):
        handlers = {
            "GRID": self._grid, "GRDSET": self._grdset, "CORD2R": self._cord2, "CORD2C": self._cord2,
            "CORD2S": self._cord2, "MAT1": self._mat1, "PBAR": self._pbar, "PBARL": self._pbarl,
            "PBEAM": self._pbeam, "PBEAML": self._pbeaml, "PROD": self._prod, "PMASS": self._pmass,
            "CROD": self._crod, "CBAR": self._cbar, "CBEAM": self._cbar, "CMASS1": self._cmass1,
            "CONM2": self._conm2, "RBE2": self._rbe2, "SPC": self._spc, "SPC1": self._spc1,
            "SPCADD": self._spcadd, "SPCD": self._spcd, "FORCE": self._force, "MOMENT": self._force,
            "PLOAD1": self._pload1, "GRAV": self._grav, "LOAD": self._load, "EIGRL": self._eigrl,
            "PARAM": self._param, "MDLPRM": None, "EIGR": None, "NLPARM": None, "ENDDATA": None,
        }
        for c in cards:
            h = handlers.get(c.name, "?")
            if h is None:
                continue
            if h == "?":
                self.ignored[c.name] = self.ignored.get(c.name, 0) + 1
                continue
            try:
                h(c)
            except BdfError as err:
                self.msgs.error(str(err))
            except (IndexError, TypeError, ValueError) as err:
                self.msgs.error(f"{c.name}: could not read the card ({err}): {c.text[:70]}")
        for n, k in sorted(self.ignored.items()):
            self.msgs.warn(f"{k} {n} card(s) ignored (not supported).")

    def _unique(self, table, key, what):
        if key in table:
            raise BdfError(f"{what} {key} is defined twice")

    def _grid(self, c):
        gid = to_int(c.f(1), what="GRID ID")
        self._unique(self.nodes, gid, "GRID")
        cp = to_int(c.f(2), None, f"GRID {gid} CP")
        cd = to_int(c.f(6), None, f"GRID {gid} CD")
        ps = components(c.f(7), f"GRID {gid} PS") if c.f(7).strip() else None
        x = [to_real(c.f(k), 0.0, f"GRID {gid}") for k in (3, 4, 5)]
        self.nodes[gid] = Node(gid, cp, x, cd, ps)

    def _grdset(self, c):
        self.grdset = dict(cp=to_int(c.f(2), 0), cd=to_int(c.f(6), 0), ps=components(c.f(7)))

    def _cord2(self, c):
        cid = to_int(c.f(1), what=c.name)
        self._unique(self.coords_raw, cid, c.name)
        vals = [to_real(c.f(k), 0.0, f"{c.name} {cid}") for k in range(3, 12)]
        self.coords_raw[cid] = KINDS[c.name](cid, to_int(c.f(2), 0), vals[0:3], vals[3:6], vals[6:9])

    def _mat1(self, c):
        mid = to_int(c.f(1), what="MAT1 MID")
        self._unique(self.mats, mid, "MAT1")
        self.mats[mid] = Mat1(mid, to_real(c.f(2)), to_real(c.f(3)), to_real(c.f(4)), to_real(c.f(5), 0.0))

    def _pbar(self, c):
        pid = to_int(c.f(1), what="PBAR PID")
        self._unique(self.bar_props, pid, "PBAR/PBARL/PBEAM")
        r = lambda i: to_real(c.f(i), 0.0, f"PBAR {pid}")
        pts = []
        if any(c.f(k).strip() for k in range(9, 17)):
            v = [r(k) for k in range(9, 17)]
            pts = [(v[2 * i], v[2 * i + 1]) for i in range(4)]
        i12 = r(19)
        if i12:
            self.msgs.warn(f"PBAR {pid}: I12 = {i12} ignored (principal axes assumed).")
        self.bar_props[pid] = BarProp(pid, to_int(c.f(2)), r(3), r(4), r(5), r(6), r(7), r(17), r(18), pts, "PBAR")

    def _pbarl(self, c, card="PBARL"):
        pid = to_int(c.f(1), what=f"{card} PID")
        self._unique(self.bar_props, pid, "PBAR/PBARL/PBEAM")
        typ = c.f(4).strip().upper()
        dims = [to_real(x, None) for x in c.fields[8:16]]
        dims = [d for d in dims if d is not None]
        A, I1, I2, J, pts, rmax = section_from_dims(pid, typ, dims, card)
        nsm = to_real(c.f(9 + len(dims)), 0.0) if card == "PBARL" else 0.0
        self.bar_props[pid] = BarProp(pid, to_int(c.f(2)), A, I1, I2, J, nsm, 0.0, 0.0, pts, f"{card} {typ}", rmax)
        self.msgs.info(f"{card} {pid} {typ}: A = {A:.6g}, I1 = {I1:.6g}, I2 = {I2:.6g}, J = {J:.6g}")

    def _pbeaml(self, c):
        self._pbarl(c, "PBEAML")

    def _pbeam(self, c):
        """Constant-section PBEAM: end-A values; K1/K2 default 1.0 (0 = rigid in shear)."""
        pid = to_int(c.f(1), what="PBEAM PID")
        self._unique(self.bar_props, pid, "PBAR/PBARL/PBEAM")
        f = c.fields + [""] * 48
        r = lambda s: to_real(s, 0.0, f"PBEAM {pid}")
        A, I1, I2, I12, J, nsm = (r(f[k]) for k in range(2, 8))
        pts = [(r(f[8 + 2 * i]), r(f[9 + 2 * i])) for i in range(4)] if any(x.strip() for x in f[8:16]) else []
        # intermediate / end-B stations: lines starting with SO (YES, YESA, NO); constant section assumed
        k = 16
        stations = 0
        while f[k].strip().upper() in ("YES", "YESA", "NO"):
            stations += 1
            k += 16
        K1 = to_real(f[k], 1.0)
        K2 = to_real(f[k + 1], 1.0)
        if stations:
            self.msgs.info(f"PBEAM {pid}: {stations} station line(s) read; the end-A section is used along the whole beam.")
        if I12:
            self.msgs.warn(f"PBEAM {pid}: I12 = {I12} ignored.")
        self.bar_props[pid] = BarProp(pid, to_int(c.f(2)), A, I1, I2, J, nsm, K1, K2, pts, "PBEAM")

    def _prod(self, c):
        pid = to_int(c.f(1), what="PROD PID")
        self._unique(self.prod, pid, "PROD")
        self.prod[pid] = RodProp(pid, to_int(c.f(2)), to_real(c.f(3), 0.0), to_real(c.f(4), 0.0),
                                 to_real(c.f(5), 0.0), to_real(c.f(6), 0.0))

    def _pmass(self, c):
        for i in range(1, len(c.fields), 2):
            if c.f(i).strip():
                self.pmass[to_int(c.f(i))] = to_real(c.f(i + 1), 0.0)

    def _add_element(self, e):
        if e.eid in self.elements or e.eid in self.masses:
            raise BdfError(f"Element ID {e.eid} is used twice")
        (self.elements if getattr(e, "is_line", False) else self.masses)[e.eid] = e

    def _crod(self, c):
        eid = to_int(c.f(1), what="CROD EID")
        self._add_element(Crod(eid, "CROD", to_int(c.f(2), eid), to_int(c.f(3)), to_int(c.f(4))))

    def _cbar(self, c):
        eid = to_int(c.f(1), what=f"{c.name} EID")
        x1, x2, x3 = c.f(5), c.f(6), c.f(7)
        g0 = v = None
        if is_int(x1) and not x2.strip() and not x3.strip():
            g0 = int(x1)
        else:
            v = np.array([to_real(x1, 0.0), to_real(x2, 0.0), to_real(x3, 0.0)])
        offt = c.f(8).strip().upper() or "GGG"
        if c.name == "CBEAM" and offt and not offt.startswith("G") and not offt.startswith("B"):
            offt = "GGG"                         # CBEAM field 8 may hold BIT
        pa, pb = components(c.f(9)), components(c.f(10))
        offs = [to_real(c.f(k), 0.0) for k in range(11, 17)]
        if any(abs(o) > 0 for o in offs):
            raise BdfError(f"{c.name} {eid}: offsets WA/WB are not supported")
        self._add_element(Cbar(eid, c.name, to_int(c.f(2), eid), to_int(c.f(3)), to_int(c.f(4)), v, g0, pa, pb, offt))

    def _cmass1(self, c):
        eid = to_int(c.f(1), what="CMASS1 EID")
        self._add_element(Cmass1(eid, to_int(c.f(2), eid), to_int(c.f(3), 0), to_int(c.f(4), 0),
                                 to_int(c.f(5), 0), to_int(c.f(6), 0)))

    def _conm2(self, c):
        eid = to_int(c.f(1), what="CONM2 EID")
        r = lambda i: to_real(c.f(i), 0.0)
        self._add_element(Conm2(eid, to_int(c.f(2)), to_int(c.f(3), 0), r(4), [r(5), r(6), r(7)],
                                [r(9), r(10), r(11), r(12), r(13), r(14)]))

    def _rbe2(self, c):
        eid = to_int(c.f(1), what="RBE2 EID")
        gn = to_int(c.f(2), what=f"RBE2 {eid} GN")
        cm = components(c.f(3), f"RBE2 {eid} CM")
        gms = []
        for s in c.fields[3:]:
            s = s.strip()
            if not s:
                continue
            if not is_int(s):
                break                            # ALPHA (real) ends the list
            gms.append(int(s))
        self.rbe2.append(Rbe2(eid, gn, cm, gms))

    def _spc(self, c):
        sid = to_int(c.f(1), what="SPC SID")
        for k in (2, 5):
            if c.f(k).strip():
                self.spc.setdefault(sid, []).append((to_int(c.f(k)), components(c.f(k + 1)), to_real(c.f(k + 2), 0.0), False))

    def _spc1(self, c):
        sid = to_int(c.f(1), what="SPC1 SID")
        comps = components(c.f(2), f"SPC1 {sid}")
        ids = [t.strip() for t in c.fields[2:] if t.strip()]
        i = 0
        while i < len(ids):
            if i + 2 < len(ids) and ids[i + 1].upper() == "THRU":
                lo, hi = to_int(ids[i]), to_int(ids[i + 2])
                for g in range(lo, hi + 1):              # missing grids inside THRU ranges are skipped
                    self.spc.setdefault(sid, []).append((g, comps, 0.0, True))
                i += 3
            else:
                self.spc.setdefault(sid, []).append((to_int(ids[i]), comps, 0.0, False))
                i += 1

    def _spcadd(self, c):
        sid = to_int(c.f(1), what="SPCADD SID")
        self.spcadd[sid] = [to_int(t) for t in c.fields[1:] if t.strip()]

    def _spcd(self, c):
        sid = to_int(c.f(1), what="SPCD SID")
        for k in (2, 5):
            if c.f(k).strip():
                self.spcd.setdefault(sid, []).append((to_int(c.f(k)), components(c.f(k + 1)), to_real(c.f(k + 2), 0.0)))

    def _force(self, c):
        sid = to_int(c.f(1), what=f"{c.name} SID")
        vec = to_real(c.f(4), 0.0) * np.array([to_real(c.f(k), 0.0) for k in (5, 6, 7)])
        self.forces.setdefault(sid, []).append(dict(kind=c.name, g=to_int(c.f(2)), cid=to_int(c.f(3), 0), vec=vec))

    def _pload1(self, c):
        sid = to_int(c.f(1), what="PLOAD1 SID")
        self.eloads.setdefault(sid, []).append(dict(
            eid=to_int(c.f(2)), type=c.f(3).strip().upper(), scale=c.f(4).strip().upper(),
            x1=to_real(c.f(5), 0.0), p1=to_real(c.f(6), 0.0), x2=to_real(c.f(7), None), p2=to_real(c.f(8), None)))

    def _grav(self, c):
        sid = to_int(c.f(1), what="GRAV SID")
        acc = to_real(c.f(3), 0.0) * np.array([to_real(c.f(k), 0.0) for k in (4, 5, 6)])
        self.grav.setdefault(sid, []).append(dict(cid=to_int(c.f(2), 0), acc=acc))

    def _load(self, c):
        sid = to_int(c.f(1), what="LOAD SID")
        S = to_real(c.f(2), 1.0)
        rest = c.fields[2:]
        pairs = [(to_real(rest[i]), to_int(rest[i + 1])) for i in range(0, len(rest) - 1, 2)
                 if rest[i].strip() and rest[i + 1].strip()]
        self.load_combos[sid] = (S, pairs)

    def _eigrl(self, c):
        sid = to_int(c.f(1), what="EIGRL SID")
        self.eigrl[sid] = dict(v1=to_real(c.f(2), None), v2=to_real(c.f(3), None), nd=to_int(c.f(4), None),
                               norm=(c.f(8).strip().upper() or "MASS"))

    def _param(self, c):
        self.params[c.f(1).strip().upper()] = c.f(2).strip().upper()

    # ------------------------------------------------------------------ preprocess
    def preprocess(self):
        self.coords = resolve_all(self.coords_raw)
        self.coupled_mass = to_real(self.param("COUPMASS", "-1"), -1.0) > 0
        self.wtmass = to_real(self.param("WTMASS", "1.0"), 1.0)
        self.autospc = self.param("AUTOSPC", "YES") != "NO"
        self.gids = sorted(self.nodes)
        if not self.gids:
            raise BdfError("No GRID found")
        for i, gid in enumerate(self.gids):
            n = self.nodes[gid]
            n.gdof = 6 * i
            cp = n.cp if n.cp is not None else self.grdset["cp"]
            n.x0 = self.coord(cp, f"GRID {gid} CP").to_basic(n.x_cp)
            cd = n.cd if n.cd is not None else self.grdset["cd"]
            n.cd = cd
            n.T_g0 = self.coord(cd, f"GRID {gid} CD").T_c0(n.x0)
            n.ps = n.ps if n.ps is not None else list(self.grdset["ps"])
        self.n_g = 6 * len(self.gids)
        bad = []
        for e in list(self.elements.values()) + list(self.masses.values()):
            try:
                e.setup(self)
            except BdfError as err:
                self.msgs.error(str(err))
                bad.append(e.eid)
        for eid in bad:
            self.elements.pop(eid, None)
            self.masses.pop(eid, None)
        self._rbe2_matrix()

    def _rbe2_matrix(self):
        """u_m = G_m u_n from the RBE2 elements (CoFE Rbe2.preprocess_sub)."""
        rows, self.m_dofs = [], []
        for r in self.rbe2:
            if r.gn not in self.nodes:
                raise BdfError(f"RBE2 {r.eid}: independent grid {r.gn} not found")
            nN = self.nodes[r.gn]
            for gm in r.gms:
                if gm not in self.nodes:
                    raise BdfError(f"RBE2 {r.eid}: dependent grid {gm} not found")
                nM = self.nodes[gm]
                TmN = nM.T_g0 @ nN.T_g0.T
                rv = nM.T_g0 @ (nM.x0 - nN.x0)                 # offset in M's displacement frame
                Rm = np.zeros((6, 6))
                Rm[:3, :3] = Rm[3:, 3:] = TmN
                rig = np.eye(6)
                rig[:3, 3:] = np.array([[0, rv[2], -rv[1]], [-rv[2], 0, rv[0]], [rv[1], -rv[0], 0]])
                Gloc = rig @ Rm                                  # u_M (6) = Gloc @ u_N (6)
                for ci in r.cm:
                    dof = nM.gdof + ci - 1
                    if dof in self.m_dofs:
                        raise BdfError(f"RBE2 {r.eid}: grid {gm} component {ci} is already dependent")
                    self.m_dofs.append(dof)
                    rows.append((dof, nN.gdof, Gloc[ci - 1]))
        self.G_rows = rows
        dep_grids = {d // 6 for d in self.m_dofs}
        for r in rows:
            if r[1] // 6 in dep_grids and any(r[1] + j in self.m_dofs for j in range(6)):
                raise BdfError("RBE2 chains (an independent grid that is dependent in another RBE2) are not supported")

    # ------------------------------------------------------------------ assembly
    def assemble(self):
        n = self.n_g
        K, M = np.zeros((n, n)), np.zeros((n, n))
        for e in self.elements.values():
            Kc, _ = e.condensed(np.zeros(12))
            K[np.ix_(e.gdof, e.gdof)] += e.R.T @ Kc @ e.R
            M[np.ix_(e.gdof, e.gdof)] += e.R.T @ e.m @ e.R
        for e in self.masses.values():
            M[np.ix_(e.gdof, e.gdof)] += e.m_g
        M *= self.wtmass
        self.K_gg, self.M_gg = K, M
        self.n_dofs = np.setdiff1d(np.arange(n), np.array(self.m_dofs, int))
        G = np.zeros((len(self.m_dofs), n))
        for i, (dof, ndof0, row) in enumerate(self.G_rows):
            G[i, ndof0:ndof0 + 6] = row
        self.G_mg = G                                     # u_m = G_mg[:, n] u_n
        self.K_nn = self.reduce_mpc(K)
        self.M_nn = self.reduce_mpc(M)

    def reduce_mpc(self, A):
        if not self.m_dofs:
            return A
        N, Mi = self.n_dofs, np.array(self.m_dofs, int)
        Gm = self.G_mg[:, N]
        return (A[np.ix_(N, N)] + A[np.ix_(N, Mi)] @ Gm + Gm.T @ A[np.ix_(Mi, N)] + Gm.T @ A[np.ix_(Mi, Mi)] @ Gm)

    def reduce_mpc_vec(self, p):
        if not self.m_dofs:
            return p
        N, Mi = self.n_dofs, np.array(self.m_dofs, int)
        return p[N] + self.G_mg[:, N].T @ p[Mi]

    def expand_mpc(self, u_n):
        if not self.m_dofs:
            return u_n
        u = np.zeros(self.n_g)
        u[self.n_dofs] = u_n
        u[np.array(self.m_dofs, int)] = self.G_mg[:, self.n_dofs] @ u_n
        return u

    def to_n(self, g_dofs):
        """Positions in the n-set of a list of g-set DOFs."""
        if not self.m_dofs:
            return np.asarray(g_dofs, int)
        pos = {d: i for i, d in enumerate(self.n_dofs)}
        return np.array([pos[d] for d in g_dofs], int)

    # ------------------------------------------------------------------ loads
    def load_entries(self, sid, seen=None):
        seen = seen or set()
        if sid in seen:
            raise BdfError(f"LOAD {sid} references itself")
        seen.add(sid)
        if sid in self.load_combos:
            S, pairs = self.load_combos[sid]
            out = []
            for si, li in pairs:
                out += [(S * si * sc, kind, it) for sc, kind, it in self.load_entries(li, seen)]
            return out
        out = [(1.0, "force", f) for f in self.forces.get(sid, [])]
        out += [(1.0, "pload1", f) for f in self.eloads.get(sid, [])]
        out += [(1.0, "grav", f) for f in self.grav.get(sid, [])]
        out += [(1.0, "spcd", f) for f in self.spcd.get(sid, [])]
        return out

    def load_vector(self, sid):
        """p_g, enforced displacements {gdof: value}, drawing info; sets element loads."""
        p = np.zeros(self.n_g)
        draw, spcd = [], {}
        for e in self.elements.values():
            e.loads = []
        if sid is None:
            return p, spcd, draw
        entries = self.load_entries(sid)
        if not entries and sid not in self.load_combos:
            raise BdfError(f"Load set {sid} is selected but no FORCE/MOMENT/PLOAD1/GRAV/SPCD/LOAD has this ID")
        for scale, kind, it in entries:
            if kind == "force":
                if it["g"] not in self.nodes:
                    raise BdfError(f"{it['kind']} on grid {it['g']}: grid not found")
                nd = self.nodes[it["g"]]
                v0 = self.coord(it["cid"], f"{it['kind']} on grid {it['g']}").T_c0(nd.x0).T @ it["vec"] * scale
                off = 0 if it["kind"] == "FORCE" else 3
                p[nd.gdof + off: nd.gdof + off + 3] += nd.T_g0 @ v0
                draw.append(dict(type=it["kind"].lower(), g=it["g"], vec=v0.tolist()))
            elif kind == "pload1":
                e = self.elements.get(it["eid"])
                if e is None:
                    raise BdfError(f"PLOAD1 on element {it['eid']}: no CBAR/CBEAM/CROD with this ID")
                e.add_pload1(it, scale)
            elif kind == "grav":
                a0 = self.coord(it["cid"], "GRAV").T.T @ it["acc"] * scale     # direction of a rectangular CID
                self._gravity(p, a0, draw)
            elif kind == "spcd":
                g, comps, val = it
                if g not in self.nodes:
                    raise BdfError(f"SPCD on grid {g}: grid not found")
                for ci in comps:
                    spcd[self.nodes[g].gdof + ci - 1] = spcd.get(self.nodes[g].gdof + ci - 1, 0.0) + scale * val
        for e in self.elements.values():
            if e.loads:
                f = e.f_eq()
                _, fc = e.condensed(f)
                p[e.gdof] += e.R.T @ fc
                for ld in e.loads:
                    if ld["type"] == "dist":
                        draw.append(dict(type="dist", eid=e.eid, xa=(e.xa + e.Te0[0] * ld["a"]).tolist(),
                                         xb=(e.xa + e.Te0[0] * ld["b"]).tolist(),
                                         pa=(e.Te0.T @ ld["pa"]).tolist(), pb=(e.Te0.T @ ld["pb"]).tolist()))
                    else:
                        draw.append(dict(type="conc", eid=e.eid, x=(e.xa + e.Te0[0] * ld["a"]).tolist(),
                                         vec=(e.Te0.T @ ld["P"]).tolist()))
        return p, spcd, draw

    def _gravity(self, p, a0, draw):
        """GRAV: rigid-body acceleration times the mass matrix (as Nastran).

        With coupled mass the element part is also kept as a distributed load, so that the
        internal forces inside CBAR/CBEAM/CROD are exact; with lumped mass the loads stay at the nodes.
        """
        acc = np.zeros(self.n_g)
        for gid in self.gids:
            nd = self.nodes[gid]
            acc[nd.gdof:nd.gdof + 3] = nd.T_g0 @ a0
        if self.coupled_mass:
            for e in self.elements.values():
                e.add_distributed(e.Te0 @ (e.mpl * a0) * self.wtmass)
            Mm = np.zeros((self.n_g, self.n_g))
            for e in self.masses.values():
                Mm[np.ix_(e.gdof, e.gdof)] += e.m_g
            p += self.wtmass * (Mm @ acc)
        else:
            p += self.M_gg @ acc
        if not np.any(self.M_gg):
            self.msgs.warn("GRAV: the model has no mass (MAT1 RHO, NSM, CONM2, CMASS1), no load produced.")
        draw.append(dict(type="grav", vec=a0.tolist()))
