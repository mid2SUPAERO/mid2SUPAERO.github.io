"""Properties and elements: MAT1, PBAR/PBARL/PBEAM/PBEAML, PROD, PMASS; CROD, CBAR, CBEAM, CMASS1, CONM2.

Element matrices follow CoFE (getBeamElementMatrices.m, Crod.m), which were checked there against
matrices punched by Nastran: Euler-Bernoulli or Timoshenko (K1, K2) beam, Nastran's coupled mass
matrices and their lumped versions (default, PARAM COUPMASS < 1).

Additions to CoFE: PLOAD1 consistent loads, CBAR/CBEAM pin flags (static condensation), beam
differential stiffness for SOL 105, CONM2, and the internal-force fields along the elements.

Output conventions = Nastran (checked against CoFE's reference F06 files):
  M1 = E I1 v'', M2 = E I2 w'' (element axes), V1 = -dM1/dx, V2 = -dM2/dx,
  axial force positive in tension, bending stress at point (y, z): -M1 y / I1 - M2 z / I2.
"""
import math

import numpy as np

from .bdf import BdfError

GP4, GW4 = np.polynomial.legendre.leggauss(4)
GP6, GW6 = np.polynomial.legendre.leggauss(6)


# =========================================================================== materials, properties
class Mat1:
    def __init__(self, mid, E, G, nu, rho):
        if E is None and G is not None and nu is not None:
            E = 2 * (1 + nu) * G
        if G is None and E is not None and nu is not None:
            G = E / (2 * (1 + nu))
        if nu is None and E is not None and G:
            nu = E / (2 * G) - 1
        if E is None:
            raise BdfError(f"MAT1 {mid}: E (or G and NU) is required")
        self.mid, self.E, self.G, self.nu, self.rho = mid, E, (G or 0.0), nu, (rho or 0.0)


class BarProp:
    """Constant cross-section for CBAR / CBEAM (from PBAR, PBARL, PBEAM, PBEAML)."""

    def __init__(self, pid, mid, A, I1, I2, J, nsm=0.0, K1=0.0, K2=0.0, pts=None, src="PBAR", rmax=None, i12=0.0):
        self.pid, self.mid, self.A, self.I1, self.I2, self.J = pid, mid, A, I1, I2, J
        self.nsm, self.K1, self.K2 = nsm or 0.0, K1 or 0.0, K2 or 0.0
        self.pts = pts or []
        self.src, self.rmax, self.i12 = src, rmax, i12


def section_from_dims(pid, typ, d, card):
    """PBARL / PBEAML library sections BAR, ROD, TUBE -> (A, I1, I2, J, points, rmax)."""
    try:
        if typ == "BAR":
            b, h = d[0], d[1]                        # DIM1 along z_elem, DIM2 along y_elem
            a_, b_ = max(b, h) / 2, min(b, h) / 2
            J = a_ * b_ ** 3 * (16 / 3 - 3.36 * b_ / a_ * (1 - b_ ** 4 / (12 * a_ ** 4)))
            pts = [(h / 2, b / 2), (h / 2, -b / 2), (-h / 2, -b / 2), (-h / 2, b / 2)]
            return b * h, b * h ** 3 / 12, h * b ** 3 / 12, J, pts, None
        if typ == "ROD":
            r = d[0]
            I = math.pi * r ** 4 / 4
            return math.pi * r * r, I, I, 2 * I, [(0, r), (r, 0), (0, -r), (-r, 0)], r
        if typ == "TUBE":
            ro, ri = d[0], d[1]
            I = math.pi * (ro ** 4 - ri ** 4) / 4
            return math.pi * (ro * ro - ri * ri), I, I, 2 * I, [(0, ro), (ro, 0), (0, -ro), (-ro, 0)], ro
    except (IndexError, TypeError):
        raise BdfError(f"{card} {pid}: missing dimensions for type {typ}")
    raise BdfError(f"{card} {pid}: section type {typ} not supported (BAR, ROD, TUBE; or use PBAR/PBEAM)")


class RodProp:
    def __init__(self, pid, mid, A, J=0.0, C=0.0, nsm=0.0):
        self.pid, self.mid, self.A, self.J, self.C, self.nsm = pid, mid, A, J or 0.0, C or 0.0, nsm or 0.0


# =========================================================================== element helpers
def beam_frame(xa, xb, v, eid, kind):
    d = xb - xa
    L = float(np.linalg.norm(d))
    if L <= 0:
        raise BdfError(f"{kind} {eid}: zero length")
    ex = d / L
    ez = np.cross(ex, v)
    if np.linalg.norm(ez) <= 1e-10 * max(np.linalg.norm(v), 1e-300):
        raise BdfError(f"{kind} {eid}: the orientation vector is parallel to the element axis")
    ez /= np.linalg.norm(ez)
    ey = np.cross(ez, ex)
    ey /= np.linalg.norm(ey)
    return L, np.vstack([ex, ey, ez])


def rod_frame(xa, xb, eid):
    """CoFE's Crod frame (z = basic Z unless the rod is along Z)."""
    d = xb - xa
    L = float(np.linalg.norm(d))
    if L <= 0:
        raise BdfError(f"CROD {eid}: zero length")
    ex = d / L
    z = np.array([0.0, 0.0, 1.0])
    if np.abs(ex - z).sum() < 0.1 or np.abs(ex + z).sum() < 0.1:
        z = np.array([1.0, 0.0, 0.0])
    ey = np.cross(z, ex)
    ey /= np.linalg.norm(ey)
    ez = np.cross(ex, ey)
    ez /= np.linalg.norm(ez)
    return L, np.vstack([ex, ey, ez])


def beam_matrices(L, E, G, A, I1, I2, J, mpl, K1, K2, coupled, torsion_mass):
    """CoFE getBeamElementMatrices (Iz = I1 plane 1, Iy = I2 plane 2), 0-based."""
    psiY = 0.0 if not K1 else 12 * E * I1 / (K1 * A * G * L * L)
    psiZ = 0.0 if not K2 else 12 * E * I2 / (K2 * A * G * L * L)
    X = E * A / L
    Y1 = 12 * E * I1 / ((1 + psiY) * L ** 3)
    Z1 = 12 * E * I2 / ((1 + psiZ) * L ** 3)
    Y2 = 6 * E * I1 / ((1 + psiY) * L ** 2)
    Z2 = 6 * E * I2 / ((1 + psiZ) * L ** 2)
    Y3 = (4 + psiY) * E * I1 / ((1 + psiY) * L)
    Z3 = (4 + psiZ) * E * I2 / ((1 + psiZ) * L)
    Y4 = (2 - psiY) * E * I1 / ((1 + psiY) * L)
    Z4 = (2 - psiZ) * E * I2 / ((1 + psiZ) * L)
    S = G * J / L
    k11 = np.diag([X, Y1, Z1, S, Z3, Y3])
    k11[2, 4] = k11[4, 2] = -Z2
    k11[1, 5] = k11[5, 1] = Y2
    k22 = np.diag([X, Y1, Z1, S, Z3, Y3])
    k22[2, 4] = k22[4, 2] = Z2
    k22[1, 5] = k22[5, 1] = -Y2
    k12 = np.diag([-X, -Y1, -Z1, -S, Z4, Y4])
    k12[2, 4] = -Z2
    k12[4, 2] = Z2
    k12[1, 5] = Y2
    k12[5, 1] = -Y2
    k = np.block([[k11, k12], [k12.T, k22]])

    a = 0.5 * L
    m = np.diag([70, 78, 78, 0, 8 * a * a, 8 * a * a, 70, 78, 78, 0, 8 * a * a, 8 * a * a]).astype(float)
    for (i, j, v) in ((0, 6, 35), (1, 5, 22 * a), (1, 7, 27), (1, 11, -13 * a), (2, 4, -22 * a), (2, 8, 27),
                      (2, 10, 13 * a), (4, 8, -13 * a), (4, 10, -6 * a * a), (5, 7, 13 * a), (5, 11, -6 * a * a),
                      (7, 11, -22 * a), (8, 10, 22 * a)):
        m[i, j] = m[j, i] = v
    m *= mpl * a / 105
    if torsion_mass:
        m[3, 3] = m[9, 9] = (I1 + I2) / A * m[0, 0] if A else 0.0
        m[3, 9] = m[9, 3] = m[3, 3] / 2
    if not coupled:
        t = [0, 1, 2, 6, 7, 8]
        r = [3, 9]
        lt = m[np.ix_(t, t)].sum(1)
        lr = m[np.ix_(r, r)].sum(1)
        m = np.zeros((12, 12))
        m[t, t] = lt
        m[r, r] = lr
    return k, m


def beam_kd(L, N):
    """Consistent differential (geometric) stiffness of a beam under axial force N (tension > 0)."""
    kd = np.zeros((12, 12))
    c = N / (30 * L)
    b = c * np.array([[36, 3 * L, -36, 3 * L], [3 * L, 4 * L * L, -3 * L, -L * L],
                      [-36, -3 * L, 36, -3 * L], [3 * L, -L * L, -3 * L, 4 * L * L]])
    kd[np.ix_([1, 5, 7, 11], [1, 5, 7, 11])] = b
    S = np.diag([1, -1, 1, -1])
    kd[np.ix_([2, 4, 8, 10], [2, 4, 8, 10])] = S @ b @ S
    return kd


def rod_kd(L, N):
    """CoFE Crod differential stiffness."""
    kd = np.zeros((12, 12))
    for i, j in ((1, 7), (2, 8)):
        kd[i, i] = kd[j, j] = N / L
        kd[i, j] = kd[j, i] = -N / L
    return kd


def hermite(s, L):
    return np.array([1 - 3 * s ** 2 + 2 * s ** 3, L * (s - 2 * s ** 2 + s ** 3),
                     3 * s ** 2 - 2 * s ** 3, L * (-s ** 2 + s ** 3)])


def R12(Te0, TgA, TgB):
    R = np.zeros((12, 12))
    RA, RB = Te0 @ TgA.T, Te0 @ TgB.T
    R[0:3, 0:3] = R[3:6, 3:6] = RA
    R[6:9, 6:9] = R[9:12, 9:12] = RB
    return R


# =========================================================================== line elements
class LineElement:
    """Common part of CROD and CBAR/CBEAM: element frame, matrices, loads, recovery, fields."""
    is_line = True

    def __init__(self, eid, kind, pid, ga, gb):
        self.eid, self.kind, self.pid, self.ga, self.gb = eid, kind, pid, ga, gb
        self.rel = []
        self.loads = []                 # element-frame loads: dict(type='dist'|'conc', ...)

    # ---- setup -------------------------------------------------------------------------
    def nodes(self, model):
        try:
            return model.nodes[self.ga], model.nodes[self.gb]
        except KeyError as err:
            raise BdfError(f"{self.kind} {self.eid}: grid {err.args[0]} does not exist")

    def finish_setup(self, nA, nB):
        self.gdof = np.r_[nA.gdof:nA.gdof + 6, nB.gdof:nB.gdof + 6]
        self.R = R12(self.Te0, nA.T_g0, nB.T_g0)
        self.xa, self.xb = nA.x0, nB.x0

    # ---- loads ---------------------------------------------------------------------------
    def add_pload1(self, ld, scale):
        typ = ld["type"]
        if typ in ("FX", "FY", "FZ"):
            d = self.Te0 @ np.eye(3)["XYZ".index(typ[1])]
        elif typ in ("FXE", "FYE", "FZE"):
            d = np.eye(3)["XYZ".index(typ[1])]
        else:
            raise BdfError(f"PLOAD1 on element {self.eid}: type {typ} not supported (FX FY FZ FXE FYE FZE)")
        x1, p1, x2, p2 = ld["x1"], ld["p1"] * scale, ld["x2"], ld["p2"]
        p2 = None if p2 is None else p2 * scale
        if ld["scale"] == "FR":
            x1 = x1 * self.L
            x2 = None if x2 is None else x2 * self.L
        elif ld["scale"] != "LE":
            raise BdfError(f"PLOAD1 on element {self.eid}: SCALE = {ld['scale']} not supported (FR or LE)")
        if x2 is None or abs(x2 - x1) < 1e-12 * self.L:
            self.loads.append(dict(type="conc", a=x1, P=p1 * d))
        else:
            if p2 is None:
                p2 = p1
            a, b, pa, pb = (x1, x2, p1, p2) if x2 > x1 else (x2, x1, p2, p1)
            self.loads.append(dict(type="dist", a=a, b=b, pa=pa * d, pb=pb * d))

    def add_distributed(self, q_elem):
        if np.any(q_elem):
            self.loads.append(dict(type="dist", a=0.0, b=self.L, pa=q_elem.copy(), pb=q_elem.copy()))

    def f_eq(self):
        f = np.zeros(12)
        L = self.L
        for ld in self.loads:
            if ld["type"] == "conc":
                pts, wts, P = [ld["a"]], [1.0], [ld["P"]]
            else:
                a, b = ld["a"], ld["b"]
                pts = 0.5 * (b - a) * GP4 + 0.5 * (a + b)
                wts = 0.5 * (b - a) * GW4
                P = [ld["pa"] + (ld["pb"] - ld["pa"]) * (x - a) / (b - a) for x in pts]
            for x, w, p in zip(pts, wts, P):
                s = x / L
                f[[0, 6]] += w * p[0] * np.array([1 - s, s])
                if self.kind == "CROD":
                    f[[1, 7]] += w * p[1] * np.array([1 - s, s])
                    f[[2, 8]] += w * p[2] * np.array([1 - s, s])
                else:
                    Nh = hermite(s, L)
                    f[[1, 5, 7, 11]] += w * p[1] * Nh
                    f[[2, 4, 8, 10]] += w * p[2] * Nh * np.array([1, -1, 1, -1])
        return f

    def load_integrals(self, x):
        I0, I1 = np.zeros(3), np.zeros(3)
        for ld in self.loads:
            if ld["type"] == "conc":
                if x > ld["a"] + 1e-12 * self.L:
                    I0 += ld["P"]
                    I1 += ld["P"] * (x - ld["a"])
                continue
            a, b = ld["a"], ld["b"]
            if x <= a:
                continue
            u = min(x, b)
            t = 0.5 * (u - a) * GP4 + 0.5 * (u + a)
            w = 0.5 * (u - a) * GW4
            for ti, wi in zip(t, w):
                p = ld["pa"] + (ld["pb"] - ld["pa"]) * (ti - a) / (b - a)
                I0 += wi * p
                I1 += wi * p * (x - ti)
        return I0, I1

    # ---- pin flags -----------------------------------------------------------------------
    def condensed(self, f):
        if not self.rel:
            return self.k, f
        r = self.rel
        kk = [i for i in range(12) if i not in r]
        Krr, Kkr = self.k[np.ix_(r, r)], self.k[np.ix_(kk, r)]
        X = np.linalg.solve(Krr, np.c_[Kkr.T, f[r]])
        Kc = np.zeros((12, 12))
        Kc[np.ix_(kk, kk)] = self.k[np.ix_(kk, kk)] - Kkr @ X[:, :-1]
        fc = np.zeros(12)
        fc[kk] = f[kk] - Kkr @ X[:, -1]
        return Kc, fc

    def local_disp(self, ug, f):
        ue = self.R @ ug[self.gdof]
        if self.rel:
            r = self.rel
            kk = [i for i in range(12) if i not in r]
            ue[r] = np.linalg.solve(self.k[np.ix_(r, r)], f[r] - self.k[np.ix_(r, kk)] @ ue[kk])
        return ue

    # ---- recovery ------------------------------------------------------------------------
    def recover(self, ug, with_loads=True, fields=True):
        f = self.f_eq() if with_loads else np.zeros(12)
        ue = self.local_disp(ug, f)
        fe = self.k @ ue - f
        out = dict(eid=self.eid, type=self.kind, ga=self.ga, gb=self.gb,
                   N_A=-fe[0], N_B=fe[6], T_A=-fe[3], T_B=fe[9],
                   energy_nodal=0.5 * float(ue @ (self.k @ ue)))
        if self.kind == "CROD":
            out.update(M1_A=0.0, M1_B=0.0, M2_A=0.0, M2_B=0.0, V1_A=0.0, V1_B=0.0, V2_A=0.0, V2_B=0.0)
            out["axial_stress"] = fe[6] / self.A if self.A else 0.0
            out["torsional_stress"] = self.p.C * fe[9] / self.J if self.J else 0.0
        else:
            out.update(M1_A=-fe[5], M1_B=fe[11], M2_A=fe[4], M2_B=-fe[10],
                       V1_A=-fe[1], V1_B=fe[7], V2_A=-fe[2], V2_B=fe[8])
        self._stress_end_values(out)
        if fields:
            out["fields"] = self.fields(ue, out, with_loads)
        out["energy"] = out["fields"]["energy"] if fields else out["energy_nodal"]
        return out, ue

    def _stress_end_values(self, out):
        A = self.A or 1.0
        out["axial"] = out["N_B"] / A
        if self.kind == "CROD":
            out["S_A"] = out["S_B"] = []
            out.update(smax_A=out["N_A"] / A, smin_A=out["N_A"] / A, smax_B=out["N_B"] / A, smin_B=out["N_B"] / A)
            return
        for end in ("A", "B"):
            sb = [-out["M1_" + end] * y / self.I1 if self.I1 else 0.0 for y, z in self.p.pts]
            sb = [s - (out["M2_" + end] * z / self.I2 if self.I2 else 0.0) for s, (y, z) in zip(sb, self.p.pts)]
            out["S_" + end] = sb
            ax = out["N_" + end] / A
            out["smax_" + end] = ax + (max(sb) if sb else 0.0)
            out["smin_" + end] = ax + (min(sb) if sb else 0.0)

    def internal(self, x, end):
        """Internal forces at x from the end-A values and the element loads (Nastran signs)."""
        I0, I1 = self.load_integrals(x)
        dM1, dM2 = -end["V1_A"], -end["V2_A"]
        N = end["N_A"] - I0[0]
        T = end["T_B"]
        if self.kind == "CROD":
            return N, T, 0.0, 0.0, 0.0, 0.0
        M1 = end["M1_A"] + dM1 * x + I1[1]
        M2 = end["M2_A"] + dM2 * x + I1[2]
        V1 = -(dM1 + I0[1])
        V2 = -(dM2 + I0[2])
        return N, T, M1, M2, V1, V2

    def fields(self, ue, end, with_loads):
        """Values along the element: exact internal forces, integrated deflection and rotation."""
        L = self.L

        def sample(xg):
            F = np.array([self.internal(x, end) for x in xg]).T
            N, T, M1, M2, V1, V2 = F
            s = xg / L
            ux = ue[0] + (ue[6] - ue[0]) * s
            rx = ue[3] + (ue[9] - ue[3]) * s
            if self.kind == "CROD":
                vy = ue[1] + (ue[7] - ue[1]) * s
                wz = ue[2] + (ue[8] - ue[2]) * s
                ry = ue[4] + (ue[10] - ue[4]) * s
                rz = ue[5] + (ue[11] - ue[5]) * s
            else:
                ks1 = self.p.K1 * self.A * self.G if self.p.K1 else 0.0
                ks2 = self.p.K2 * self.A * self.G if self.p.K2 else 0.0
                vy, rz = integrate(xg, M1, -V1, self.E * self.I1, ks1, ue[1], ue[5], ue[7], ue[11])
                wz, wp = integrate(xg, M2, -V2, self.E * self.I2, ks2, ue[2], -ue[4], ue[8], -ue[10])
                ry = -wp
            return N, T, M1, M2, V1, V2, ux, vy, wz, rx, ry, rz

        xg = L * np.arange(241) / 240.0                 # integration grid; every 6th point is output
        extra = []
        if self.kind != "CROD":
            F = sample(xg)
            fsc = max(np.abs(F[4]).max(), np.abs(F[5]).max(), np.abs(F[0]).max(), np.abs(F[2]).max() / L, np.abs(F[3]).max() / L)
            rsc = max(np.abs(F[11]).max(), np.abs(F[10]).max(), np.abs(F[7]).max() / L, np.abs(F[8]).max() / L)
            for arr, sc in ((F[4], fsc), (F[5], fsc), (F[11], rsc), (F[10], rsc)):
                extra += roots(xg, arr, L, 1e-8 * sc)
        extra, ongrid = dedupe(sorted(extra), xg, 1e-9 * L)
        allx = np.r_[xg, extra]
        flag = np.r_[[i % 6 == 0 or i in ongrid for i in range(241)], np.ones(len(extra), bool)]
        order = np.argsort(allx, kind="stable")
        xg, flag = allx[order], flag[order]
        vals = sample(xg)
        keep = np.nonzero(flag)[0]
        N, T, M1, M2, V1, V2, ux, vy, wz, rx, ry, rz = (a[keep] for a in vals)
        xs = xg[keep]
        A = self.A or 1.0
        if self.kind == "CROD" or not self.p.pts:
            smax = smin = N / A
        else:
            S = np.array([N / A - (M1 * y / self.I1 if self.I1 else 0) - (M2 * z / self.I2 if self.I2 else 0)
                          for y, z in self.p.pts])
            smax, smin = S.max(0), S.min(0)
        u0 = (self.Te0.T @ np.vstack([ux, vy, wz])).T
        r0 = (self.Te0.T @ np.vstack([rx, ry, rz])).T
        pts = self.xa[None, :] + np.outer(xs, self.Te0[0])
        return dict(s=xs, xyz=pts, u=u0, r=r0, N=N, T=T, M1=M1, M2=M2, V1=V1, V2=V2,
                    sax=N / A, smax=smax, smin=smin, energy=self.exact_energy(end))

    def exact_energy(self, end):
        cuts = {0.0, self.L}
        for ld in self.loads:
            if ld["type"] == "conc":
                cuts.add(min(max(ld["a"], 0.0), self.L))
            else:
                cuts |= {min(max(ld["a"], 0.0), self.L), min(max(ld["b"], 0.0), self.L)}
        cuts = sorted(cuts)
        E, G = self.E, self.G
        U = 0.0
        for a0, b0 in zip(cuts[:-1], cuts[1:]):
            if b0 - a0 <= 0:
                continue
            for g_, w_ in zip(GP6, GW6):
                x = 0.5 * (b0 - a0) * g_ + 0.5 * (a0 + b0)
                N, T, M1, M2, V1, V2 = self.internal(x, end)
                d = N * N / (E * self.A) if self.A else 0.0
                if G * self.J > 0:
                    d += T * T / (G * self.J)
                if self.kind != "CROD":
                    d += (M1 * M1 / (E * self.I1) if self.I1 else 0.0) + (M2 * M2 / (E * self.I2) if self.I2 else 0.0)
                    if self.p.K1 and G:
                        d += V1 * V1 / (self.p.K1 * self.A * G)
                    if self.p.K2 and G:
                        d += V2 * V2 / (self.p.K2 * self.A * G)
                U += 0.25 * (b0 - a0) * w_ * d
        return U

    def kd(self, N):
        return rod_kd(self.L, N) if self.kind == "CROD" else beam_kd(self.L, N)


def integrate(x, M, dM, EI, kGA, vA, thA, vB, thB):
    """EI theta' = M, v' = theta - (dM/dx)/kGA (Timoshenko), from end A, corrected trapezoid rule."""
    if EI <= 0:
        return vA + (vB - vA) * x / x[-1], thA + (thB - thA) * x / x[-1]
    th, v = np.zeros_like(x), np.zeros_like(x)
    th[0], v[0] = thA, vA
    for i in range(1, len(x)):
        h = x[i] - x[i - 1]
        th[i] = th[i - 1] + (0.5 * h * (M[i] + M[i - 1]) - h * h / 12 * (dM[i] - dM[i - 1])) / EI
    slope = th - (dM / kGA if kGA else 0.0)
    ds = M / EI
    for i in range(1, len(x)):
        h = x[i] - x[i - 1]
        v[i] = v[i - 1] + 0.5 * h * (slope[i] + slope[i - 1]) - h * h / 12 * (ds[i] - ds[i - 1])
    v = v + (vB - v[-1]) * x / x[-1]
    th = th + (thB - th[-1]) * x / x[-1]
    return v, th


def roots(xg, y, L, tol=0.0):
    """Zeros of a sampled curve (linear interpolation), ignoring sign changes at round-off level (|y| <= tol)."""
    out = []
    for k in range(len(xg) - 1):
        if y[k] == 0 and 0 < k and y[k - 1] * y[k + 1] < 0 and max(abs(y[k - 1]), abs(y[k + 1])) > tol:
            out.append(float(xg[k]))
        elif y[k] * y[k + 1] < 0 and max(abs(y[k]), abs(y[k + 1])) > tol:
            x0 = xg[k] - y[k] * (xg[k + 1] - xg[k]) / (y[k + 1] - y[k])
            if 1e-9 * L < x0 < L * (1 - 1e-9):
                out.append(float(x0))
    return out


def dedupe(extra, xg, tol):
    """Split sorted extra points into new points and grid indices: a point within tol of a grid point
    selects that grid point; points within tol of a previous one are dropped."""
    out, grid = [], set()
    for x in extra:
        k = int(np.searchsorted(xg, x))
        j = min((max(k - 1, 0), min(k, len(xg) - 1)), key=lambda i: abs(x - xg[i]))
        if abs(x - xg[j]) <= tol:
            grid.add(j)
        elif not out or x - out[-1] > tol:
            out.append(x)
    return out, grid


class Crod(LineElement):
    def setup(self, model):
        nA, nB = self.nodes(model)
        p = model.prod.get(self.pid)
        if p is None:
            raise BdfError(f"CROD {self.eid}: PROD {self.pid} not found")
        mat = model.material(p.mid, f"PROD {self.pid}")
        self.p, self.E, self.G = p, mat.E, mat.G
        self.A, self.J, self.I1, self.I2 = p.A, p.J, 0.0, 0.0
        self.L, self.Te0 = rod_frame(nA.x0, nB.x0, self.eid)
        L, E, G, A, J = self.L, mat.E, mat.G, p.A, p.J
        k = np.zeros((12, 12))
        k[np.ix_([0, 6], [0, 6])] = E * A / L * np.array([[1, -1], [-1, 1]])
        k[np.ix_([3, 9], [3, 9])] = G * J / L * np.array([[1, -1], [-1, 1]])
        self.k = k
        self.mpl = mat.rho * A + p.nsm
        m = np.zeros((12, 12))
        m[0, 0] = m[6, 6] = 2.5
        m[0, 6] = m[6, 0] = 0.5
        for i in (1, 2, 7, 8):
            m[i, i] = 3.0
        m *= self.mpl * L / 6
        if not model.coupled_mass:
            m = np.diag(m.sum(1))
        self.m = m
        self.finish_setup(nA, nB)


class Cbar(LineElement):
    """CBAR and CBEAM (CBEAM: torsional mass, constant section)."""

    def __init__(self, eid, kind, pid, ga, gb, v=None, g0=None, pa="", pb="", offt="GGG"):
        super().__init__(eid, kind, pid, ga, gb)
        self.v_g, self.g0, self.pa, self.pb, self.offt = v, g0, pa, pb, offt

    def setup(self, model):
        nA, nB = self.nodes(model)
        p = model.bar_props.get(self.pid)
        if p is None:
            raise BdfError(f"{self.kind} {self.eid}: property {self.pid} "
                           f"({'PBAR/PBARL' if self.kind == 'CBAR' else 'PBEAM/PBEAML'}) not found")
        mat = model.material(p.mid, f"property {self.pid}")
        self.p, self.E, self.G = p, mat.E, mat.G
        self.A, self.I1, self.I2, self.J = p.A, p.I1, p.I2, p.J
        if self.g0 is not None:
            if self.g0 not in model.nodes:
                raise BdfError(f"{self.kind} {self.eid}: orientation grid G0 = {self.g0} not found")
            v0 = model.nodes[self.g0].x0 - nA.x0
        else:
            v0 = nA.T_g0.T @ self.v_g          # orientation vector given in the displacement frame of GA
        self.L, self.Te0 = beam_frame(nA.x0, nB.x0, v0, self.eid, self.kind)
        if (p.K1 or p.K2) and not mat.G:
            raise BdfError(f"{self.kind} {self.eid}: shear factors K1/K2 need G on MAT1 {p.mid}")
        self.mpl = mat.rho * p.A + p.nsm
        self.k, self.m = beam_matrices(self.L, mat.E, mat.G, p.A, p.I1, p.I2, p.J, self.mpl, p.K1, p.K2,
                                       model.coupled_mass, self.kind == "CBEAM")
        self.rel = sorted(set([c - 1 for c in self.pa] + [c + 5 for c in self.pb]))
        self.finish_setup(nA, nB)


# =========================================================================== mass elements
class Cmass1:
    is_line = False
    kind = "CMASS1"

    def __init__(self, eid, pid, g1, c1, g2=None, c2=None):
        self.eid, self.pid, self.g1, self.c1, self.g2, self.c2 = eid, pid, g1, c1, g2, c2

    def setup(self, model):
        if self.pid not in model.pmass:
            raise BdfError(f"CMASS1 {self.eid}: PMASS {self.pid} not found")
        mval = model.pmass[self.pid]
        dofs = []
        for g, c in ((self.g1, self.c1), (self.g2, self.c2)):
            if g:
                if g not in model.nodes:
                    raise BdfError(f"CMASS1 {self.eid}: grid {g} not found")
                if not c or not 1 <= c <= 6:
                    raise BdfError(f"CMASS1 {self.eid}: component must be 1 to 6")
                dofs.append(model.nodes[g].gdof + c - 1)
        self.gdof = np.array(dofs, int)
        self.m_g = mval * (np.array([[1.0, -1.0], [-1.0, 1.0]]) if len(dofs) == 2 else np.array([[1.0]]))
        self.mass = mval


class Conm2:
    is_line = False
    kind = "CONM2"

    def __init__(self, eid, g, cid, mass, offset, inertia):
        self.eid, self.g, self.cid, self.mass, self.offset, self.inertia = eid, g, cid, mass, offset, inertia

    def setup(self, model):
        if self.g not in model.nodes:
            raise BdfError(f"CONM2 {self.eid}: grid {self.g} not found")
        n = model.nodes[self.g]
        if self.cid == -1:
            raise BdfError(f"CONM2 {self.eid}: CID = -1 (offset given as an absolute location) is not supported")
        cs = model.coord(self.cid, f"CONM2 {self.eid}")
        Tc = cs.T_c0(n.x0)                               # basic -> CID components
        r0 = Tc.T @ np.asarray(self.offset, float)
        I11, I21, I22, I31, I32, I33 = self.inertia
        Ic = np.array([[I11, -I21, -I31], [-I21, I22, -I32], [-I31, -I32, I33]])
        I0 = Tc.T @ Ic @ Tc
        S = np.array([[0, -r0[2], r0[1]], [r0[2], 0, -r0[0]], [-r0[1], r0[0], 0]])
        Tm = np.block([[np.eye(3), -S], [np.zeros((3, 3)), np.eye(3)]])
        M0 = Tm.T @ np.block([[self.mass * np.eye(3), np.zeros((3, 3))], [np.zeros((3, 3)), I0]]) @ Tm
        Tg = np.zeros((6, 6))
        Tg[:3, :3] = Tg[3:, 3:] = n.T_g0
        self.m_g = Tg @ M0 @ Tg.T
        self.gdof = np.arange(n.gdof, n.gdof + 6)
