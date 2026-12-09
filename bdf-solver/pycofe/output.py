"""Output: F06-like text report and JSON for the web page."""
import math

import numpy as np

COMP = ["T1", "T2", "T3", "R1", "R2", "R3"]


def _e(v):
    v = float(v) + 0.0
    return f"{v:14.6E}" if v != 0 else f"{'0.0':>14}"


def _disp_table(L, title, model, ug):
    L.append(f"{'':>40}{title}")
    L.append(f"{'POINT ID.':>10}{'TYPE':>6}" + "".join(f"{c:>14}" for c in COMP))
    for gid in model.gids:
        nd = model.nodes[gid]
        L.append(f"{gid:>10}{'G':>6}" + "".join(_e(v) for v in ug[nd.gdof:nd.gdof + 6]))


def f06(result, model):
    L = []
    L.append("=" * 112)
    L.append(f" pycofe - Nastran-like solver (Python translation inspired by CoFE)   {result.get('title', '')}")
    L.append("=" * 112)
    c = result["model"]["counts"]
    L.append(f" grids {c['grids']}   line elements {c['elements']}   mass elements {c['masses']}   "
             f"RBE2 {c['rbe2']}   g-set {c['dof']}   mass formulation: {'coupled' if model.coupled_mass else 'lumped'}")
    for sc in result["subcases_raw"]:
        L.append("")
        L.append(f" SUBCASE {sc['id']}   {sc['analysis']}   {sc.get('label', '')}")
        L.append("-" * 112)
        if not sc.get("ok"):
            L.append(" *** no results (see messages) ***")
            continue
        L.append(f" f-set = {sc['n_f']}   s-set = {sc['n_s']}" +
                 (f"   EPSILON = {sc['epsilon']:.3E}" if sc["analysis"] == "STATICS" else ""))
        if sc["analysis"] == "STATICS":
            L.append(f" strain energy: 1/2 u.K.u = {sc['energy']:.6E}   exact (internal forces) = {sc['energy_exact']:.6E}")
            L.append("")
            _disp_table(L, "D I S P L A C E M E N T   V E C T O R", model, sc["ug"])
            L.append("")
            L.append(f"{'':>30}F O R C E S   O F   S I N G L E - P O I N T   C O N S T R A I N T")
            L.append(f"{'POINT ID.':>10}{'TYPE':>6}" + "".join(f"{c:>14}" for c in COMP))
            for gid in model.gids:
                nd = model.nodes[gid]
                q = sc["q_g"][nd.gdof:nd.gdof + 6]
                if np.any(q):
                    L.append(f"{gid:>10}{'G':>6}" + "".join(_e(v) for v in q))
            _element_tables(L, sc["elements"])
            ap, re_ = sc["applied"], sc["reactions"]
            L.append("")
            L.append(" EQUILIBRIUM (basic system, moments about the origin)" + "".join(f"{c:>14}" for c in ("FX", "FY", "FZ", "MX", "MY", "MZ")))
            L.append(f" {'applied loads':<53}" + "".join(_e(v) for v in ap))
            L.append(f" {'SPC forces':<53}" + "".join(_e(v) for v in re_))
            L.append(f" {'sum':<53}" + "".join(_e(v) for v in ap + re_))
        else:
            if sc["analysis"] == "BUCK":
                L.append(f" reference static subcase (STATSUB) = {sc.get('statsub')}")
            L.append("")
            L.append(f"{'':>46}R E A L   E I G E N V A L U E S")
            L.append(f"{'MODE':>7}{'EXTRACTION':>14}{'EIGENVALUE':>16}{'RADIANS':>19}{'CYCLES':>19}{'GENERALIZED':>21}{'GENERALIZED':>20}")
            L.append(f"{'NO.':>7}{'ORDER':>14}{'':>54}{'MASS':>21}{'STIFFNESS':>20}")
            for t in sc["eigen"]:
                L.append(f"{t['mode']:>9}{t['mode']:>10}{t['eigenvalue']:>19.6E}{t['radians']:>19.6E}{t['cycles']:>19.6E}"
                         f"{t['genmass']:>19.6E}{t['genstiff']:>19.6E}")
            for md in sc["modes"]:
                t = sc["eigen"][md["mode"] - 1]
                L.append("")
                L.append(f"      EIGENVALUE = {t['eigenvalue']:.6E}" + (f"   CYCLES = {t['cycles']:.6E}" if sc["analysis"] == "MODES" else ""))
                _disp_table(L, f"R E A L   E I G E N V E C T O R   N O .   {md['mode']}", model, md["ug"])
    L.append("")
    L.append(" Sign conventions (Nastran): M1 = E I1 v'', M2 = E I2 w'', V = -dM/dx, axial force > 0 in tension,")
    L.append(" bar stress at point (y, z) = -M1 y/I1 - M2 z/I2 (+ axial).")
    return "\n".join(L)


def _element_tables(L, elems):
    bars = [e for e in elems if e["type"] in ("CBAR", "CBEAM")]
    rods = [e for e in elems if e["type"] == "CROD"]
    if bars:
        L.append("")
        L.append(f"{'':>33}F O R C E S   I N   B A R   E L E M E N T S         ( C B A R / C B E A M )")
        L.append(f"{'ELEMENT':>9}{'BEND-MOMENT END-A':>26}{'BEND-MOMENT END-B':>29}{'- SHEAR -':>25}{'AXIAL':>19}")
        L.append(f"{'ID.':>8}{'PLANE 1':>15}{'PLANE 2':>14}{'PLANE 1':>15}{'PLANE 2':>14}{'PLANE 1':>15}{'PLANE 2':>14}{'FORCE':>14}{'TORQUE':>14}")
        for e in bars:
            L.append(f"{e['eid']:>8}" + "".join(_e(e[k]) for k in ("M1_A", "M2_A", "M1_B", "M2_B", "V1_A", "V2_A", "N_A", "T_B")))
        L.append("")
        L.append(f"{'':>33}S T R E S S E S   I N   B A R   E L E M E N T S          ( C B A R / C B E A M )")
        L.append(f"{'ELEMENT':>9}{'SA1':>14}{'SA2':>14}{'SA3':>14}{'SA4':>14}{'AXIAL':>14}{'SA-MAX':>14}{'SA-MIN':>14}")
        L.append(f"{'ID.':>8}{'SB1':>15}{'SB2':>14}{'SB3':>14}{'SB4':>14}{'STRESS':>14}{'SB-MAX':>14}{'SB-MIN':>14}")
        for e in bars:
            sa = (e["S_A"] + [0.0] * 4)[:4]
            sb = (e["S_B"] + [0.0] * 4)[:4]
            L.append(f"{e['eid']:>8}" + "".join(_e(v) for v in sa) + _e(e["axial"]) + _e(e["smax_A"]) + _e(e["smin_A"]))
            L.append(f"{'':>8}" + "".join(_e(v) for v in sb) + f"{'':>14}" + _e(e["smax_B"]) + _e(e["smin_B"]))
    if rods:
        L.append("")
        L.append(f"{'':>33}F O R C E S   A N D   S T R E S S E S   I N   R O D   E L E M E N T S   ( C R O D )")
        L.append(f"{'ELEMENT':>9}{'AXIAL FORCE':>16}{'TORQUE':>14}{'AXIAL STRESS':>16}{'TORSIONAL STRESS':>19}")
        for e in rods:
            L.append(f"{e['eid']:>8}" + _e(e["N_B"]) + _e(e["T_B"]) + f"{float(e['axial_stress']) + 0.0:16.6E}"
                     + f"{float(e['torsional_stress']) + 0.0:19.6E}")


# --------------------------------------------------------------------------- JSON for the web page
ELEM_KEYS = ("eid", "type", "ga", "gb", "N_A", "N_B", "T_A", "T_B", "M1_A", "M1_B", "M2_A", "M2_B",
             "V1_A", "V1_B", "V2_A", "V2_B", "axial", "smax_A", "smin_A", "smax_B", "smin_B", "energy")


def _elem_json(e):
    out = {k: e[k] for k in ELEM_KEYS if k in e}
    out["sax_A"] = e.get("axial")
    out["stress"] = "axial" if e["type"] == "CROD" else ("axial+bending" if e.get("S_A") else "axial only (no C/D/E/F points)")
    out["S_A"], out["S_B"] = e.get("S_A", []), e.get("S_B", [])
    return out


def _fields_json(elems):
    out = {}
    for e in elems:
        f = e.get("fields")
        if f is None:
            continue
        out[str(e["eid"])] = {k: (np.asarray(v).tolist() if not isinstance(v, float) else v) for k, v in f.items()}
    return out


def _rows(model, mat):
    return [[int(g)] + [float(x) for x in mat[i]] for i, g in enumerate(model.gids)]


def subcase_json(model, sc):
    base = {k: sc.get(k) for k in ("id", "analysis", "label", "spc", "load", "method", "ok", "n_f", "n_s",
                                   "autospc", "mechanisms", "spc_by_grid", "loads", "statsub")}
    if not sc.get("ok"):
        return base
    if sc["analysis"] == "STATICS":
        ug = sc["ug"]
        disp_g = np.array([ug[model.nodes[g].gdof:model.nodes[g].gdof + 6] for g in model.gids])
        spcf = [[int(g)] + [float(x) for x in sc["q_g"][model.nodes[g].gdof:model.nodes[g].gdof + 6]]
                for g in model.gids if np.any(sc["q_g"][model.nodes[g].gdof:model.nodes[g].gdof + 6])]
        base.update(epsilon=sc["epsilon"], energy=sc["energy"], energy_exact=sc["energy_exact"],
                    disp=_rows(model, disp_g), disp0=_rows(model, sc["u0"]), spcf=spcf,
                    applied=sc["applied"].tolist(), reactions=sc["reactions"].tolist(),
                    eforces=[_elem_json(e) for e in sc["elements"]], fields=_fields_json(sc["elements"]))
    else:
        modes = []
        for md in sc["modes"]:
            ug = md["ug"]
            disp_g = np.array([ug[model.nodes[g].gdof:model.nodes[g].gdof + 6] for g in model.gids])
            modes.append(dict(mode=md["mode"], disp=_rows(model, disp_g), disp0=_rows(model, md["u0"]),
                              eforces=[_elem_json(e) for e in md["elements"]], fields=_fields_json(md["elements"])))
        base.update(eigen=sc["eigen"], modes=modes)
    return base
