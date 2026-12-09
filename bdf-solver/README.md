# BDF bar solver — Nastran SOL 101 in the browser

A static web page that reads a simple Nastran bulk data deck (CBAR / CROD models), solves the linear static
problem with a small Python solver running **in the visitor's browser** (Pyodide + numpy), and post-processes
the results. No server, no upload: GitHub Pages serves the files as they are.

## Files

| File | Role |
|---|---|
| `index.html` | page layout |
| `style.css` | styles |
| `app.js` | loads Python, runs the solver, draws the plots and tables (Plotly) |
| `solver.py` | the solver: parser, element matrices, assembly, SPC partitioning, AUTOSPC, solution, recovery |
| `examples/*.bdf` | example decks shown in the *Examples* menu (BE 1 truss, BE 2 beam and L-frame, extra cases) |
| `docs/implementation_notes.pdf` (+ `.tex`) | how the solver works: parser, elements, loads, constraints, recovery, validation |
| `docs/BE2_two_approaches.pdf` | BE 2 slides: the numpy mini-Nastran step by step, and the SymPy hand calculation |
| `docs/BE2_poutre_2travees_mini_nastran.ipynb` | the BE 2 notebook (pure Python, numpy + SymPy) |

## Put it on https://mid2supaero.github.io

1. Copy the whole `bdf-solver/` folder to the root of the repository that builds the site
   (next to `surrogate/`, `gp-bo/`, …).
2. Commit and push. The page is then at **https://mid2supaero.github.io/bdf-solver/**.
3. Optional: link it from `teaching.html`. A link can open a given example directly:
   `https://mid2supaero.github.io/bdf-solver/?example=poutre_2travees_32elem`

Jekyll copies these files unchanged (no front matter needed). The page loads two libraries from jsDelivr:
Pyodide 0.27.7 (about 15 MB the first time, then cached by the browser) and Plotly 2.35.2.

## Test locally

The page fetches `solver.py` and the examples, so it needs a web server (opening `index.html` as a file does not work):

```bash
cd bdf-solver
python -m http.server 8000
# open http://localhost:8000
```

The solver also runs on its own in CPython:

```bash
python solver.py examples/poutre_2travees_32elem.bdf      # prints an F06-like report
```

## Add an example

Drop the `.bdf` into `examples/` and add one line in the `<select id="exampleSel">` of `index.html`, inside the `<optgroup>` you want:

```html
<option value="my_model.bdf">My model — short description</option>
```

## Supported input

* **Formats:** free field (commas), small field (8 columns), large field (`GRID*`, 16 columns), continuations.
* **Case control:** `SPC =`, `LOAD =`, `SUBCASE`, `LABEL`, `TITLE`. Without case control, the only SPC set and load set are used.
* **Bulk data:** `GRID` (basic system, PS field), `CBAR` (orientation vector or G0, pin flags PA/PB), `CROD`,
  `PBAR` (K1/K2 shear flexibility, stress points C…F), `PBARL` (BAR, ROD, TUBE), `PROD`, `MAT1`,
  `SPC` (enforced value), `SPC1` (THRU), `SPCADD`, `FORCE`, `MOMENT`, `PLOAD1` (FX FY FZ FXE FYE FZE; FR or LE;
  distributed or concentrated), `GRAV`, `LOAD`.
* **Reported as not supported:** coordinate systems (CP/CD), bar offsets, CBEAM, plates/solids, MPC/RBE, INCLUDE.

## What the solver does (same chain as Nastran)

1. Parse the deck; check coincident and unconnected grids.
2. Element frame from the orientation vector, 12×12 Euler–Bernoulli stiffness (Timoshenko if K1/K2), pin flags by static condensation.
3. Consistent loads ∫Nᵀp dx (PLOAD1, GRAV); FORCE/MOMENT at grids.
4. g-set assembly (6 DOF per grid), SPC partition into s-set and f-set, AUTOSPC on DOFs without stiffness.
5. Mechanism check (scaled eigenvalues of K_ff): the message names the grids and components that move.
6. Solution, EPSILON residual, SPC forces, element end forces f = k u − f_eq, equilibrium check.
7. Fields inside elements from the end forces and element loads (exact for beam theory), deflection by integration of M/EI.

## Sign conventions (element axes)

* N: axial force, tension positive. T: torque about x.
* M1 = E I1 v″ (plane 1, x–y), M2 = E I2 w″ (plane 2, x–z): for a beam along +X with y up, M1 > 0 is sagging.
* V1 = dM1/dx, V2 = dM2/dx.
* Fibre stress σ = N/A − M1·y/I1 − M2·z/I2 at the PBAR stress points, or the section corners for PBARL BAR.

Nastran's printed CBAR forces follow Nastran's own sign convention: compare magnitudes, or check one sign by hand.

## Post-processing

* **Model**: geometry, merged SPCs per grid, loads, element axes; hover an element for its end forces and stresses.
* **Deformed**: scale slider, colour by |U|, T1–T3 or R1–R3; the shape inside elements is the beam-theory solution.
* **Diagrams**: N, T, M1, M2, V1, V2, σ axial, σ max/min, T1–T3, R1–R3 along X, Y, Z or the element length;
  *exact inside elements*, *element ends* or *at center* (Patran); optionally drawn on the structure.
* **Tables**: displacements, SPC forces, element forces, stresses, equilibrium check; CSV export.
* **Report**: F06-like text, and the whole result object as JSON.

Stresses: like Nastran, bending stresses need the C/D/E/F points of the PBAR (or a PBARL). Without them the page gives
the axial stress N/A and says so. Strain energy: both ½uᵀKu and the exact value from the internal forces are given.

## Validation (examples folder)

| Deck | Quantity | Expected | Solver |
|---|---|---|---|
| BE 1 truss, free and small field | v4; N1, N2, N3; σ | −0.65983 mm; −2000, −8000, −2000 N; −20, −80, −20 MPa | same |
| BE 1 variant A2 = 2A | v4; N1, N2 | −0.36657 mm; −1111.1, −8888.9 N | same |
| BE 2, 1, 4 and 16 elements/span | θ1, θ2, θ3 | qL³/96EI·(−3, 2, −1) | exact for all meshes |
| | reactions | 4375 / 6250 / −625 N | exact |
| | M max, v max (exact curves) | 957 031.25 N·mm at 437.5; 1.815587 mm at 472.44 | all meshes |
| | strain energy | ½∫M²/EI = 5683.697 N·mm | exact value on all meshes; ½uᵀKu = 4305.8 / 5678.3 / 5683.7 |
| L-frame, 2 and 9 elements, 2 subcases | corner displacements | mesh independent | identical |
| Cantilever (GRID*) | tip deflection | PL³/3EI = 190.477 mm | 190.477 |
| Two-bar truss (CROD) | bar force, deflection | 707.1 N, 0.03536 mm | same |
| 3D L-frame (PBARL TUBE) | tip deflection | 7.49957 mm (bending + torsion) | 7.49957 |
| Portal frame (pin flag, GRAV) | moment at the hinge; vertical reaction | 0; total weight | 0; equal |

Teaching tool: check critical results with Nastran.
