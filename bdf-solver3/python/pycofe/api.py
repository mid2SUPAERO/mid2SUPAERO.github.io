"""pycofe - a small Nastran-like finite element solver for bar models, in pure Python (numpy).

Architecture and element formulations follow CoFE, the Complete Open Finite Element
program by Anthony Ricciardi (MATLAB, MIT license, https://github.com/vtpasquale/NASTRAN_CoFE):
    deck -> lines -> fields -> bulk entries -> Model -> preprocess -> DOF sets -> assemble
         -> solutions (STATICS, MODES, BUCK) -> recovery -> output
This package is a Python re-implementation of that pipeline for teaching, restricted to
line elements, with additions for the course (PLOAD1, pin flags, PBARL, fields along elements).

    import pycofe
    result = pycofe.run(open("model.bdf").read())      # dict
    print(result["report"])                             # F06-like text
"""
import json
import math
import os

import numpy as np

from .bdf import BdfError, Messages, read_deck, bulk_cards, read_sol, read_case_control
from .model import Model
from . import solve, output

__version__ = "2.1.1"
__all__ = ["run", "run_json", "build_model", "file_resolver", "model_json", "BdfError", "__version__"]


def build_model(text, resolver=None, msgs=None):
    """Parse a deck and return (model, subcases, sol, title, msgs); the model is preprocessed and assembled."""
    msgs = msgs or Messages()
    execl, case, bulk = read_deck(text, msgs, resolver)
    sol = read_sol(execl)
    glob, subcases = read_case_control(case, sol, msgs)
    model = Model(msgs)
    model.read_cards(bulk_cards(bulk))
    if msgs.has_error:
        return model, subcases, sol, glob.get("TITLE", ""), msgs
    model.preprocess()
    if not msgs.has_error:
        model.assemble()
    return model, subcases, sol, glob.get("TITLE", ""), msgs


def _defaults(model, subcases, msgs):
    """Without SPC =/LOAD =/METHOD =, use the only set of the deck (convenient for hand-written decks)."""
    for sc in subcases:
        if sc.get("SPC") is None and len(set(model.spc) | set(model.spcadd)) == 1:
            sc.values["SPC"] = (list(model.spc) + list(model.spcadd))[0]
            msgs.info(f"Subcase {sc.id}: no SPC = in Case Control, using the only SPC set ({sc.get('SPC')}).")
        if sc.get("ANALYSIS") == "STATICS" and sc.get("LOAD") is None:
            sets = set(model.forces) | set(model.eloads) | set(model.grav) | set(model.load_combos)
            if len(sets) == 1:
                sc.values["LOAD"] = list(sets)[0]
                msgs.info(f"Subcase {sc.id}: no LOAD = in Case Control, using the only load set ({sc.get('LOAD')}).")
        if sc.get("ANALYSIS") in ("MODES", "BUCK") and sc.get("METHOD") is None and len(model.eigrl) == 1:
            sc.values["METHOD"] = list(model.eigrl)[0]


def model_json(model):
    xyz = np.array([model.nodes[g].x0 for g in model.gids])
    span = float(np.ptp(xyz, axis=0).max()) if len(model.gids) > 1 else 1.0
    tol = 1e-6 * max(span, 1e-30)
    plane = None
    for k, name in ((2, "XY"), (1, "XZ"), (0, "YZ")):
        if np.ptp(xyz[:, k]) <= tol:
            plane = name
            break
    coinc = []
    if len(model.gids) <= 5000:
        order = np.lexsort(xyz.T[::-1])
        for a, b in zip(order[:-1], order[1:]):
            if np.linalg.norm(xyz[a] - xyz[b]) < tol:
                coinc.append([int(model.gids[a]), int(model.gids[b])])
    els = []
    for eid in sorted(model.elements):
        e = model.elements[eid]
        els.append(dict(eid=int(eid), type=e.kind, ga=int(e.ga), gb=int(e.gb), L=e.L, ex=e.Te0[0].tolist(),
                        ey=e.Te0[1].tolist(), ez=e.Te0[2].tolist(), A=e.A, I1=e.I1, I2=e.I2, J=e.J, E=e.E,
                        rel=[int(r) for r in e.rel]))
    masses = []
    for eid in sorted(model.masses):
        m = model.masses[eid]
        g = m.g if m.kind == "CONM2" else m.g1
        masses.append(dict(eid=int(eid), type=m.kind, g=int(g), mass=float(getattr(m, "mass", 0.0))))
    rbe = [dict(eid=r.eid, gn=r.gn, gms=r.gms, cm="".join(map(str, r.cm))) for r in model.rbe2]
    return dict(grids=[[int(g)] + model.nodes[g].x0.tolist() for g in model.gids],
                cd={str(g): int(model.nodes[g].cd) for g in model.gids if model.nodes[g].cd},
                elements=els, masses=masses, rbe2=rbe, plane=plane, span=span, coincident=coinc,
                counts=dict(grids=len(model.gids), elements=len(model.elements), masses=len(model.masses),
                            rbe2=len(model.rbe2), dof=model.n_g),
                mass=dict(total=_total_mass(model),
                          coupled=bool(model.coupled_mass)))


def _total_mass(model):
    acc = np.zeros(model.n_g)
    for g in model.gids:
        nd = model.nodes[g]
        acc[nd.gdof:nd.gdof + 3] = nd.T_g0 @ np.array([1.0, 0.0, 0.0])
    return float(acc @ model.M_gg @ acc)


def run(text, resolver=None, raw=False):
    """Run a deck. Returns a dict (JSON-ready unless raw=True, which also keeps numpy results)."""
    msgs = Messages()
    out = dict(version=__version__, ok=False, messages=msgs.items)
    try:
        model, subcases, sol, title, msgs = build_model(text, resolver, msgs)
        out["messages"] = msgs.items
        out["title"], out["sol"] = title, sol
        if msgs.has_error:
            return out
        out["model"] = model_json(model)
        if out["model"]["coincident"]:
            c = out["model"]["coincident"]
            msgs.warn(f"{len(c)} pair(s) of coincident grids, e.g. {c[0]}: equivalence them if they should be connected.")
        used = set()
        for e in model.elements.values():
            used |= {e.ga, e.gb}
        for r in model.rbe2:
            used |= {r.gn, *r.gms}
        for m in model.masses.values():
            used |= {getattr(m, "g", None), getattr(m, "g1", None)}
        free = [g for g in model.gids if g not in used]
        if free:
            msgs.warn(f"{len(free)} grid(s) not connected to any element (e.g. {free[:5]}).")
        _defaults(model, subcases, msgs)
        results = {}
        raw_list = []
        for sc in sorted(subcases, key=lambda s: 0 if s.get("ANALYSIS") != "BUCK" else 1):
            try:
                if sc.get("ANALYSIS") == "STATICS":
                    r = solve.statics(model, sc, msgs)
                elif sc.get("ANALYSIS") == "MODES":
                    r = solve.modes(model, sc, msgs)
                else:
                    ref_id = sc.get("STATSUB")
                    if ref_id is None:       # the static subcase just before it (Nastran), else the first one
                        k = subcases.index(sc)
                        before = [s for s in subcases[:k] if s.get("ANALYSIS") == "STATICS"]
                        statics = [s for s in subcases if s.get("ANALYSIS") == "STATICS"]
                        ref_id = before[-1].id if before else statics[0].id if statics else None
                    r = solve.buckling(model, sc, results.get(ref_id), msgs)
            except BdfError as err:
                msgs.error(str(err))
                r = dict(id=sc.id, analysis=sc.get("ANALYSIS"), label=sc.get("LABEL") or "", ok=False,
                         spc=sc.get("SPC"), load=sc.get("LOAD"), mechanisms=[], autospc=[], spc_by_grid={}, loads=[])
                if "mechanism" in str(err):
                    r["mechanisms"] = [[]]
            except np.linalg.LinAlgError as err:
                msgs.error(f"Subcase {sc.id}: linear algebra failure ({err}).")
                r = dict(id=sc.id, analysis=sc.get("ANALYSIS"), ok=False, mechanisms=[], autospc=[],
                         spc_by_grid={}, loads=[])
            results[sc.id] = r
            raw_list.append(r)
        raw_list.sort(key=lambda r: r["id"])
        out["subcases_raw"] = raw_list
        out["report"] = output.f06(out, model)
        out["subcases"] = [output.subcase_json(model, r) for r in raw_list]
        out["ok"] = not msgs.has_error and all(r.get("ok") for r in raw_list)
        if raw:
            out["_model"] = model
        else:
            out.pop("subcases_raw")
    except BdfError as err:
        msgs.error(str(err))
    except Exception as err:                  # keep the page alive on unexpected input
        msgs.error(f"Unexpected error: {type(err).__name__}: {err}")
    out["messages"] = msgs.items
    return out


def _clean(o):
    if isinstance(o, dict):
        return {k: _clean(v) for k, v in o.items() if not k.startswith("_")}
    if isinstance(o, (list, tuple)):
        return [_clean(v) for v in o]
    if isinstance(o, np.ndarray):
        return _clean(o.tolist())
    if isinstance(o, np.integer):
        return int(o)
    if isinstance(o, (float, np.floating)):
        o = float(o)
        if not math.isfinite(o):
            return None
        return 0.0 if o == 0 else o
    return o


def run_json(text):
    return json.dumps(_clean(run(text)))


def file_resolver(base_dir):
    def resolve(name):
        p = os.path.join(base_dir, name)
        if os.path.exists(p):
            with open(p) as fh:
                return fh.read()
        return None
    return resolve
