"""Solutions: STATICS (SOL 101), MODES (SOL 103), BUCK (SOL 105).

Dense numpy linear algebra (no scipy, so that it runs in Pyodide). The eigenproblems are solved
like CoFE's ModesSolution / BuckSolution, through a Cholesky factor of the stiffness:
  modes     K phi = lambda M phi      ->  L^-1 M L^-T y = (1/lambda) y   (singular M allowed)
  buckling  (K + lambda K_d) phi = 0  ->  L^-1 K_d L^-T y = -(1/lambda) y
"""
import math

import numpy as np

from .bdf import BdfError

COMP = ["T1", "T2", "T3", "R1", "R2", "R3"]


class Partition:
    """s-set / f-set of one subcase, in n-set positions."""

    def __init__(self, model, spc_sid, spcd, msgs, label, allow_mechanisms=False):
        self.model = model
        n_n = len(model.n_dofs)
        us = {}                                    # g-dof -> value
        self.spc_by_grid = {}
        for gid in model.gids:
            nd = model.nodes[gid]
            for ci in nd.ps:
                us[nd.gdof + ci - 1] = 0.0
                self.spc_by_grid.setdefault(gid, set()).add(ci)
        if spc_sid is not None:
            for g, comps, val, thru in spc_entries(model, spc_sid):
                if g not in model.nodes:
                    if thru:
                        continue
                    raise BdfError(f"SPC on grid {g}: grid not found")
                for ci in comps:
                    us[model.nodes[g].gdof + ci - 1] = val
                    self.spc_by_grid.setdefault(g, set()).add(ci)
        for dof, val in spcd.items():
            if dof not in us:
                gid = model.gids[dof // 6]
                raise BdfError(f"SPCD on grid {gid} component {dof % 6 + 1}: this DOF is not in the SPC set "
                               "(an enforced displacement needs an SPC on the same DOF)")
            us[dof] = val
        mset = set(model.m_dofs)
        clash = [d for d in us if d in mset]
        if clash:
            d = clash[0]
            raise BdfError(f"Grid {model.gids[d // 6]} component {d % 6 + 1} is both constrained (SPC) and "
                           "dependent in an RBE2: Nastran rejects this too")
        # AUTOSPC on the n-set
        n_pos = {d: i for i, d in enumerate(model.n_dofs)}
        s_n = {n_pos[d]: v for d, v in us.items()}
        self.autospc = []
        if model.autospc:
            diag = np.abs(np.diag(model.K_nn))
            gd = model.n_dofs
            for kind in (0, 3):
                idx = [i for i in range(n_n) if (gd[i] % 6) // 3 == kind // 3]
                dmax = max((diag[i] for i in idx), default=0.0)
                for i in idx:
                    if i not in s_n and diag[i] <= 1e-10 * max(dmax, 1e-300):
                        s_n[i] = 0.0
                        self.autospc.append([int(model.gids[gd[i] // 6]), int(gd[i] % 6 + 1)])
            if self.autospc:
                msgs.info(f"{label}: AUTOSPC constrained {len(self.autospc)} DOF(s) without stiffness "
                          "(e.g. rotations of grids connected only to CRODs).")
        self.s = np.array(sorted(s_n), int)
        self.us = np.array([s_n[i] for i in self.s])
        self.f = np.setdiff1d(np.arange(n_n), self.s)
        self.mechanisms = mechanism_check(model, self.f, msgs, label, allow_mechanisms)


def spc_entries(model, sid, seen=None):
    seen = seen or set()
    if sid in seen:
        return []
    seen.add(sid)
    if sid not in model.spc and sid not in model.spcadd:
        raise BdfError(f"SPC set {sid} is selected in Case Control but not defined in the Bulk Data")
    out = list(model.spc.get(sid, []))
    for s in model.spcadd.get(sid, []):
        out += spc_entries(model, s, seen)
    return out


def mechanism_check(model, f, msgs, label, allow):
    if len(f) == 0 or len(f) > 3000:
        return []
    K = model.K_nn[np.ix_(f, f)]
    d = np.sqrt(np.maximum(np.abs(np.diag(K)), 1e-300))
    w, V = np.linalg.eigh(K / d[:, None] / d[None, :])
    zero = np.where(np.abs(w) < 1e-10 * max(np.abs(w).max(), 1e-300))[0]
    mech = []
    for k in zero[:6]:
        vec = V[:, k] / d
        vec = vec / np.abs(vec).max()
        top = np.argsort(-np.abs(vec))[:6]
        mech.append([[int(model.gids[model.n_dofs[f[i]] // 6]), COMP[model.n_dofs[f[i]] % 6], round(float(vec[i]), 3)]
                     for i in top if abs(vec[i]) > 0.05])
    if len(zero) and not allow:
        detail = "; ".join(f"mechanism {k + 1} moves " + ", ".join(f"grid {g} {c}" for g, c, _ in mm[:4])
                           + (" and others" if len(mm) > 4 else "") for k, mm in enumerate(mech[:3]))
        raise BdfError(f"{label}: the stiffness matrix is singular, {len(zero)} mechanism(s). {detail}. "
                       "Check the SPCs (rigid-body motions), connectivity (coincident grids) and pin flags.")
    if len(zero) and allow:
        msgs.info(f"{label}: {len(zero)} rigid-body mode(s) (zero frequency).")
    return mech


# =========================================================================== helpers
def g_to_basic(model, ug):
    U = np.zeros((len(model.gids), 6))
    for i, gid in enumerate(model.gids):
        nd = model.nodes[gid]
        U[i, :3] = nd.T_g0.T @ ug[nd.gdof:nd.gdof + 3]
        U[i, 3:] = nd.T_g0.T @ ug[nd.gdof + 3:nd.gdof + 6]
    return U


def resultant(model, vg):
    """Resultant force and moment about the basic origin of a g-set vector, in basic."""
    F, M = np.zeros(3), np.zeros(3)
    for gid in model.gids:
        nd = model.nodes[gid]
        f0 = nd.T_g0.T @ vg[nd.gdof:nd.gdof + 3]
        m0 = nd.T_g0.T @ vg[nd.gdof + 3:nd.gdof + 6]
        F += f0
        M += m0 + np.cross(nd.x0, f0)
    return np.r_[F, M]


def recover_elements(model, ug, with_loads=True, fields=True):
    out = []
    for eid in sorted(model.elements):
        r, _ = model.elements[eid].recover(ug, with_loads, fields)
        out.append(r)
    return out


def spc_by_grid_str(part):
    return {str(g): "".join(str(c) for c in sorted(cs)) for g, cs in part.spc_by_grid.items()}


# =========================================================================== statics
def statics(model, sc, msgs):
    label = f"Subcase {sc.id}"
    p_g, spcd, draw = model.load_vector(sc.get("LOAD"))
    if sc.get("LOAD") is None:
        msgs.warn(f"{label}: no LOAD selected, the load vector is zero.")
    part = Partition(model, sc.get("SPC"), spcd, msgs, label)
    p_n = model.reduce_mpc_vec(p_g)
    K = model.K_nn
    f, s = part.f, part.s
    Kff, Kfs = K[np.ix_(f, f)], K[np.ix_(f, s)]
    rhs = p_n[f] - Kfs @ part.us
    uf = np.linalg.solve(Kff, rhs) if len(f) else np.zeros(0)
    r = rhs - Kff @ uf
    den = uf @ p_n[f] if len(f) else 0.0
    eps = float(uf @ r / den) if abs(den) > 1e-300 else 0.0
    u_n = np.zeros(len(model.n_dofs))
    u_n[f], u_n[s] = uf, part.us
    ug = model.expand_mpc(u_n)
    q_n = np.zeros(len(model.n_dofs))
    q_n[s] = K[s, :] @ u_n - p_n[s]
    q_g = np.zeros(model.n_g)
    q_g[model.n_dofs] = q_n
    elems = recover_elements(model, ug, True, True)
    return dict(id=sc.id, analysis="STATICS", label=sc.get("LABEL") or sc.get("SUBTITLE") or "",
                spc=sc.get("SPC"), load=sc.get("LOAD"), ok=True, n_f=int(len(f)), n_s=int(len(s)),
                epsilon=eps, energy=float(0.5 * u_n @ (K @ u_n)), energy_exact=float(sum(e["energy"] for e in elems)),
                autospc=part.autospc, mechanisms=[], spc_by_grid=spc_by_grid_str(part),
                ug=ug, u0=g_to_basic(model, ug), q_g=q_g, applied=resultant(model, p_g),
                reactions=resultant(model, q_g), elements=elems, loads=draw)


# =========================================================================== eigen helpers
def _select(lams, v1, v2, nd, default_nd, key=lambda x: x):
    idx = list(range(len(lams)))
    if v1 is not None:
        idx = [i for i in idx if key(lams[i]) >= v1]
    if v2 is not None:
        idx = [i for i in idx if key(lams[i]) <= v2]
    if nd is not None:
        idx = idx[:nd]
    elif v2 is None:
        idx = idx[:default_nd]
    return idx


def _eigrl(model, sc, msgs, label):
    mid = sc.get("METHOD")
    if mid is None:
        msgs.warn(f"{label}: no METHOD selected, the first 10 roots are computed.")
        return dict(v1=None, v2=None, nd=10, norm="MASS")
    if mid not in model.eigrl:
        raise BdfError(f"{label}: METHOD = {mid} but no EIGRL with this ID")
    return model.eigrl[mid]


def modes(model, sc, msgs):
    label = f"Subcase {sc.id}"
    part = Partition(model, sc.get("SPC"), {}, msgs, label, allow_mechanisms=True)
    f = part.f
    K, M = model.K_nn[np.ix_(f, f)], model.M_nn[np.ix_(f, f)]
    if not np.any(M):
        raise BdfError(f"{label}: the mass matrix is zero (MAT1 RHO, NSM, CONM2 or CMASS1 needed for modes)")
    eg = _eigrl(model, sc, msgs, label)
    shift = 0.0
    if part.mechanisms:
        shift = 1e-6 * np.trace(K) / max(np.trace(M), 1e-300)
    try:
        L = np.linalg.cholesky(K + shift * M)
    except np.linalg.LinAlgError:
        raise BdfError(f"{label}: K is singular in directions without mass (massless mechanism); check the SPCs")
    Li = np.linalg.solve(L, np.eye(len(f)))
    C = Li @ M @ Li.T
    mu, Y = np.linalg.eigh(0.5 * (C + C.T))
    keep = mu > 1e-12 * max(mu.max(), 1e-300)
    lam = 1.0 / mu[keep] - shift
    Phi = Li.T @ Y[:, keep]
    order = np.argsort(lam)
    lam, Phi = lam[order], Phi[:, order]
    lam[np.abs(lam) < 1e-9 * max(np.abs(lam).max(), 1e-300)] = 0.0
    freq = np.sqrt(np.abs(lam)) / (2 * math.pi)
    sel = _select(freq, eg["v1"], eg["v2"], eg["nd"], 20)
    if eg["nd"] is None and eg["v2"] is None and len(freq) > 20:
        msgs.info(f"{label}: EIGRL without ND or V2, the first 20 modes are kept.")
    return _eigen_output(model, sc, part, lam[sel], Phi[:, sel], K, M, eg["norm"], "MODES", label, msgs)


def buckling(model, sc, ref, msgs):
    label = f"Subcase {sc.id}"
    if ref is None or ref.get("analysis") != "STATICS" or not ref.get("ok"):
        raise BdfError(f"{label}: buckling needs a successful static subcase (STATSUB)")
    part = Partition(model, sc.get("SPC"), {}, msgs, label)
    f = part.f
    Kd_g = np.zeros((model.n_g, model.n_g))
    forces = {r["eid"]: r for r in ref["elements"]}
    for eid, e in model.elements.items():
        N = forces[eid]["N_A"] if e.kind != "CROD" else forces[eid]["N_B"]
        Kd_g[np.ix_(e.gdof, e.gdof)] += e.R.T @ e.kd(N) @ e.R
    if not np.any(Kd_g):
        raise BdfError(f"{label}: the static subcase {ref['id']} has no axial force, the differential stiffness is zero")
    Kd = model.reduce_mpc(Kd_g)[np.ix_(f, f)]
    K, M = model.K_nn[np.ix_(f, f)], model.M_nn[np.ix_(f, f)]
    try:
        L = np.linalg.cholesky(K)
    except np.linalg.LinAlgError:
        raise BdfError(f"{label}: K is not positive definite")
    Li = np.linalg.solve(L, np.eye(len(f)))
    C = Li @ Kd @ Li.T
    mu, Y = np.linalg.eigh(0.5 * (C + C.T))
    keep = np.abs(mu) > 1e-12 * max(np.abs(mu).max(), 1e-300)
    lam = -1.0 / mu[keep]
    Phi = Li.T @ Y[:, keep]
    order = np.argsort(np.abs(lam))
    lam, Phi = lam[order], Phi[:, order]
    eg = _eigrl(model, sc, msgs, label)
    sel = _select(lam, eg["v1"], eg["v2"], eg["nd"], 10)
    out = _eigen_output(model, sc, part, lam[sel], Phi[:, sel], K, M, "MAX", "BUCK", label, msgs)
    out["statsub"] = ref["id"]
    return out


def _eigen_output(model, sc, part, lam, Phi, K, M, norm, analysis, label, msgs):
    nf = len(model.n_dofs)
    modes_out, table = [], []
    for k in range(len(lam)):
        phi = Phi[:, k].copy()
        if norm == "MAX" or analysis == "BUCK":
            u_n = np.zeros(nf)
            u_n[part.f] = phi
            ug = model.expand_mpc(u_n)
            imax = np.argmax(np.abs(ug))
            phi /= ug[imax]
        else:
            gm = phi @ M @ phi
            phi /= math.sqrt(gm) if gm > 0 else 1.0
        u_n = np.zeros(nf)
        u_n[part.f] = phi
        ug = model.expand_mpc(u_n)
        gmass, gstiff = float(phi @ M @ phi), float(phi @ K @ phi)
        w = math.sqrt(abs(lam[k])) if analysis == "MODES" else math.sqrt(abs(lam[k]))
        table.append(dict(mode=k + 1, eigenvalue=float(lam[k]), radians=w, cycles=w / (2 * math.pi),
                          genmass=gmass, genstiff=gstiff))
        elems = recover_elements(model, ug, with_loads=False, fields=k < 12)
        modes_out.append(dict(mode=k + 1, ug=ug, u0=g_to_basic(model, ug), elements=elems))
    return dict(id=sc.id, analysis=analysis, label=sc.get("LABEL") or sc.get("SUBTITLE") or "",
                spc=sc.get("SPC"), method=sc.get("METHOD"), ok=True, n_f=int(len(part.f)), n_s=int(len(part.s)),
                autospc=part.autospc, mechanisms=part.mechanisms, spc_by_grid=spc_by_grid_str(part),
                eigen=table, modes=modes_out, loads=[])
