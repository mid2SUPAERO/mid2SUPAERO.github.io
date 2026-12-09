# BDF bar solver — Nastran SOL 101 / 103 / 105 in the browser

A static web page that reads a Nastran bulk data deck (bar models), runs a linear static, normal modes or buckling
analysis with **pycofe**, a Python solver running in the visitor's browser (Pyodide + numpy), and post-processes the
results. No server, no upload: GitHub Pages serves the files as they are.

pycofe re-implements in Python the architecture of [CoFE](https://github.com/vtpasquale/NASTRAN_CoFE)
(Complete Open Finite Element, A. Ricciardi, MATLAB, MIT license), for line elements. It reproduces the Nastran
results of CoFE's verification suite to machine precision (see *Validation*).

## Files

| Path | Role |
|---|---|
| `index.html`, `style.css`, `app.js` | the page: Pyodide loading, plots (Plotly), tables, downloads |
| `pycofe/` | the solver package (pure Python + numpy), also usable in CPython. The code is in `api.py` and the other modules: `__init__.py` only re-exports it, because Jekyll does not publish files starting with `_` (the page writes that line itself) |
| `examples/*.bdf` | decks of the *Examples* menu: BE 1, BE 2, modes and buckling, Nastran reference cases |
| `tests/` | pytest suite: Nastran reference results (from CoFE) and hand calculations |
| `docs/implementation_notes.pdf` (+ `.tex`) | how pycofe works, sign conventions, validation table |
| `docs/pycofe_pipeline.ipynb` | teaching notebook: the CoFE pipeline step by step, compared with Nastran |
| `docs/BE2_two_approaches.pdf`, `docs/BE2_poutre_2travees_mini_nastran.ipynb` | BE 2 slides and notebook |
| `LICENSE` | MIT (pycofe and CoFE notices) |

## Put it on https://mid2supaero.github.io

1. Replace the `bdf-solver/` folder at the root of the site repository with this one and push.
2. The page is at **https://mid2supaero.github.io/bdf-solver/**; a link can open an example:
   `…/bdf-solver/?example=euler_column_buckling`.

The page loads Pyodide 0.27.7 (about 15 MB the first time, then cached) and Plotly 2.35.2 from jsDelivr.

**After an update.** `app.js`, `style.css`, the solver files and the examples are requested with `?v=<version>`, so a
new version is fetched as soon as `index.html` is reloaded. GitHub Pages lets browsers keep `index.html` for up to
10 minutes: reload with Ctrl+Shift+R (Cmd+Shift+R on a Mac) to see a change at once. When you change the code,
increase `APP_VERSION` in `app.js` and the `?v=` of `index.html` together.

**Stale results.** When the deck is edited after a run, a yellow bar says that the results are out of date, with a
*Run now* button; *Auto-run* re-solves a moment after each edit. The run number and time are shown above the results.

## Use pycofe in Python

```bash
cd bdf-solver
python -m pycofe examples/ten_bar_truss_buckling.bdf     # F06-like report
python -m pytest                                          # 30 tests (needs pytest, h5py, scipy)
```

```python
import pycofe
r = pycofe.run(open("examples/be2_beam_modes.bdf").read())
print([t["cycles"] for t in r["subcases"][0]["eigen"]])      # natural frequencies (Hz)
```

## Test locally

```bash
cd bdf-solver
python -m http.server 8000        # then open http://localhost:8000
```

## Supported input

* **Formats:** free field, small field, large field (`GRID*`, `CORD2C*`), continuations, INCLUDE (Python only).
* **Case control:** `SUBCASE`, `SPC`, `LOAD`, `METHOD`, `STATSUB`, `ANALYSIS`, `LABEL`, `TITLE`; SOL 101, 103, 105.
* **Bulk data:** `GRID` (CP, CD, PS), `GRDSET`, `CORD2R/C/S`, `CROD`, `CBAR`, `CBEAM` (pin flags), `RBE2`, `CONM2`,
  `CMASS1`, `PBAR`, `PBARL`/`PBEAML` (BAR, ROD, TUBE), `PBEAM` (constant section), `PROD`, `PMASS`, `MAT1`, `SPC`,
  `SPC1`, `SPCADD`, `SPCD`, `FORCE`, `MOMENT`, `PLOAD1`, `GRAV`, `LOAD`, `EIGRL`, `PARAM` COUPMASS / WTMASS / AUTOSPC.
* **Not supported (reported):** plates and solids, RBE3/MPC, bar offsets, tapered PBEAM, superelements.

## Sign conventions (Nastran)

M1 = E I1 v″, M2 = E I2 w″, V = −dM/dx, N > 0 in tension; bar stress σ = N/A − M1·y/I1 − M2·z/I2 at the C, D, E, F
points. Displacements and SPC forces are in the displacement frame (CD) of each grid. Mass is lumped unless
`PARAM,COUPMASS,1`; modes are mass-normalized; buckling modes are normalized to max = 1.

## Validation

| Case (Nastran reference from CoFE) | Compared | Max. normalized difference |
|---|---|---|
| Ten-bar truss: statics (2 subcases), modes, buckling (2 subcases) | displacements, SPC forces, rod forces and stresses, strain energy, eigenvalues, shapes, load factors | 3e-15 / 1e-15 / 3e-14 |
| 72-bar space truss: statics, modes | displacements, SPC forces, forces, 10 frequencies and shapes | 5e-15 / 9e-15 |
| CBAR cantilever: element matrices, statics, modes | k and m, forces, SA1–SB4, SA-MAX/MIN, 10 modes | 1e-10 / 6e-14 / 2e-12 |
| CBEAM cantilever: statics, modes | forces at both ends, displacements, 10 modes | 1e-14 / 1e-13 |
| Truss with 100 random CORD2R/C/S (NX Nastran) | locations, displacements in each CD frame and basic | 1e-7 (listing precision) |
| BE 1 and BE 2 decks, Euler column, cantilever, RBE2, SPCD, pin flag, GRAV | hand calculations | ≤ 2e-4 (mesh), exact otherwise |

Teaching tool: check critical results with Nastran.
