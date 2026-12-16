# BDF solver

**Nastran bar models in the browser.** Open a bulk data deck (`.bdf`, `.dat`), solve it (SOL 101 statics, SOL 103 modes,
SOL 105 buckling) and look at displacements, internal force diagrams, stresses, mode shapes and load factors. One HTML
file, no server, no install, nothing uploaded: the solver is plain JavaScript that runs in the page.

**Live:** <https://mid2supaero.github.io/bdf-solver/> · **Offline:** download [`dist/bdf-solver.html`](dist/bdf-solver.html) and open it.

Made for the finite element classes at ISAE-SUPAERO (BE 1 three-bar truss, BE 2 two-span beam and L-frame), where the
students check the hand calculation, the Python notebook and Nastran/Patran against each other.

![3D view](docs/img/view3d.png)

## What it does

| | |
|---|---|
| **Bulk Data** | GRID, GRDSET, CORD2R/C/S · CBAR, CBEAM, CROD · PBAR, PBARL, PBEAM, PBEAML (BAR, ROD, TUBE), PROD · MAT1 · CONM2, CMASS1, PMASS · RBE2 · SPC, SPC1, SPCADD, SPCD · FORCE, MOMENT, PLOAD1, GRAV, LOAD · EIGRL · PARAM AUTOSPC, COUPMASS, WTMASS |
| **Formats** | free field, small field, large field, continuations, short exponents (`2.7-9`), `INCLUDE` (open the files together) |
| **Case Control** | SUBCASE, SPC, LOAD, METHOD, STATSUB, ANALYSIS, LABEL, TITLE |
| **Solutions** | statics, real eigenvalues (lumped or coupled mass), linear buckling |
| **Results** | displacements and SPC forces in the CD frames, element forces and stresses at the Nastran recovery points, strain energy, eigenvalues, generalized mass and stiffness, an F06-style printout |
| **Between the grids** | exact N, V, M, T along each element (including distributed loads and pin flags) and the deflection integrated from the curvature: the maximum moment inside an element is found, not interpolated |

The interface follows the layout of CAE post-processors (after [BinView](https://github.com/polynomialconsultant/binview)):

- **Explorer** with the model tree (grids, elements by type and property, properties, materials, coordinate systems, RBE2, masses, sets) and the results (subcases, modes), plus an entity browser with search.
- **3D view** (WebGL): elements coloured by any result along their length (banded spectrum), deformed shape with the undeformed ghost, mode and load animation, SPC/load/mass/RBE2 symbols, grid and element labels, picking with the value at the cursor, distance measurement, standard views, PNG export.
- **Diagrams** along chains of elements (N, V, M, T, displacements, rotations, stresses), with the extreme values marked, one subcase or all of them, every mode, the French "axis down" convention, PNG and CSV export.
- **Tables** (displacements, SPC forces, element forces, stresses, energy, equilibrium, eigenvalues, values along an element, model data), sortable, with the largest value of each column highlighted, CSV export.
- **Deck** editor with line, column and field number; with *Auto* on, every edit is solved again after a short pause, and the status chip says when the results are older than the text.
- **Insights**: checks with their evidence, e.g. equilibrium, EPSILON, mechanisms (which DOFs move), AUTOSPC, free and coincident grids, missing stress recovery points, bar orientation in planar models (I1 or I2?), mass, displacement large compared to the model, peak stress and moment, energy concentration, rigid-body and repeated modes, buckling factors below 1 or negative. Click a piece of evidence to see it in 3D.
- **Units**: pick the deck's consistent system (t·mm·s, kg·m·s, lbf·s²/in·in·s…, guessed from Young's modulus), then show each quantity in the unit you like (kN·m, GPa, deg…).
- **Reports**: HTML (document or slides with a Present mode) and PowerPoint, on your own `.pptx` template, with the 3D views, the diagrams, the tables and the insight cards.
- **Sessions**: one JSON file keeps the deck, the units, the view and the report settings.

![Diagrams](docs/img/diagrams.png)
![Modes](docs/img/modes.png)

## How it is checked

The solver exists twice. **pycofe** (`python/`) is a Python re-implementation of
[CoFE](https://github.com/vtpasquale/NASTRAN_CoFE) (Complete Open Finite Element, A. Ricciardi, MIT) for line elements,
tested against Nastran results. The web page runs **a JavaScript port of pycofe** (`web/engine.js`); pycofe is its oracle,
the way BinView checks its reader against lasso-python.

| test | what | tolerance |
|---|---|---|
| `python/tests` (pytest, 30 tests) | pycofe vs Nastran HDF5 results: ten-bar truss (statics, modes, buckling), 72-bar truss, Svanberg CBAR/CBEAM, 100 random CORD2R/C/S (NX), plus BE 1 / BE 2 hand calculations | 1e-6 … 1e-13 |
| `tests/test_engine.js` (81 checks) | JavaScript vs pycofe on every example (displacements, SPC forces, element forces, stresses, fields along the elements, energy, eigenvalues and shapes), JavaScript vs Nastran on the CoFE cases, hand calculations, error handling | 1e-9 vs pycofe, 1e-6 vs Nastran |
| `tests/test_page.mjs` | the built page in headless Chromium: every example solves, the 3D view draws, both reports are written, no script error | |

```bash
cd python && pytest -q                     # pycofe vs Nastran
python tests/make_refs.py                  # pycofe + Nastran values -> tests/refs/ (numpy, h5py)
node tests/test_engine.js                  # JavaScript engine vs pycofe and Nastran
npm install --no-save playwright && npx playwright install chromium && node tests/test_page.mjs
```

GitHub Actions runs the four jobs (build up to date, pytest, engine, page) on every push.

## Repository

```
index.html              the page served by GitHub Pages (built, do not edit)
dist/bdf-solver.html    the same file, to download
web/                    sources: engine.js (solver), linalg.js, units.js, insights.js, view3d.js (WebGL), plot.js,
                        app.js (interface), index.src.html, report.js + pptx.js + template.js (from BinView), build.py
examples/               the decks embedded in the page (BE 1, BE 2, features, CoFE verification cases)
python/pycofe/          the Python reference solver; python/tests/ its tests and the Nastran reference results
tests/                  make_refs.py, test_engine.js, test_page.mjs
docs/                   implementation notes (PDF), the pycofe pipeline notebook, the BE 2 notebook and slides, engine.md
```

Edit the sources in `web/`, then rebuild the single file:

```bash
python web/build.py        # -> index.html and dist/bdf-solver.html (inlines the modules and the examples)
```

`.nojekyll` makes GitHub Pages serve the files as they are. To publish: *Settings → Pages → Deploy from a branch → main / (root)*.

## Limits

Line elements only (no shells or solids), linear analysis, dense matrices (up to about 1500 grids), no offsets on
CBAR/CBEAM, PBEAM uses the end-A section along the whole beam, no I12, no RBE3/MPC, no superelements, no thermal loads.
Unsupported cards are listed in the insights and ignored.

## Credits and license

MIT, see [LICENSE](LICENSE). The element formulations, the solution sequence and the reference cases come from CoFE
(© 2013-2022 Anthony Ricciardi, MIT). The report writer (`report.js`, `pptx.js`, `template.js`, `default_template.pptx`),
the single-file build and the layout ideas come from BinView (© 2026 polynomialconsultant, MIT).
If you use it in teaching material or a paper, see [CITATION.cff](CITATION.cff).
