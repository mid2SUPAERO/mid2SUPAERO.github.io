# The JavaScript engine

`web/engine.js` is a function-by-function port of pycofe (`python/pycofe`), which follows CoFE. Same names, same order,
same JSON output (`BDFEngine.run(text, { resolver })` ≡ `pycofe.run(text, resolver)`), so a difference between the two is
a bug in one of them, and the tests find it.

| stage | pycofe | engine.js |
|---|---|---|
| deck → lines → fields → cards (free, small, large field, continuations, INCLUDE) | `bdf.py` | `readDeck`, `splitLine`, `bulkCards` |
| Case Control, subcases, SOL defaults | `bdf.py` | `readSol`, `readCaseControl` |
| CORD2R/C/S resolution, `T_c0(x)` | `coords.py` | `CoordSys`, `resolveAll` |
| element matrices (CoFE beam with shear, coupled/lumped mass, pin-flag condensation, PLOAD1, recovery, fields) | `elements.py` | `beamMatrices`, `LineElement`, `Crod`, `Cbar`, `Conm2`, `Cmass1` |
| card handlers, preprocessing, RBE2 `G_m`, assembly, MPC reduction, loads, GRAV | `model.py` | `Model` |
| DOF sets with AUTOSPC, mechanism detection, statics, modes, buckling | `solve.py` | `Partition`, `mechanismCheck`, `statics`, `modes`, `buckling` |
| F06 printout, JSON | `output.py`, `api.py` | `f06`, `subcaseJson`, `modelJson`, `run` |

## Linear algebra (`web/linalg.js`)

Dense, row-major `Float64Array`s. Cholesky (with a relative pivot test), triangular solves and inverse, congruence
`X A Xᵀ`, and a symmetric eigensolver (Householder tridiagonalization + implicit QL, the JAMA `tred2`/`tql2` pair).

- **Statics**: Cholesky of `K_ff`.
- **Mechanisms**: Cholesky of the diagonally scaled `K_ff`; only if it fails, the eigenvectors of the near-zero
  eigenvalues give the DOFs that move (reported in the error message and the insight card).
- **Modes**: `K φ = λ M φ` with `K = L Lᵀ` becomes the standard problem `L⁻¹ M L⁻ᵀ y = (1/λ) y`, so a singular mass
  matrix (massless rotations) is allowed. A small shift `K + σM` handles rigid-body modes.
- **Buckling**: `(K + λ K_d) φ = 0` the same way with `K_d` in place of `M`; factors sorted by `|λ|`, shapes normalized to a
  largest component of 1.

Element matrices are 12×12 and the model matrices dense: up to about 1500 grids (9000 DOFs) the page stays responsive.

## Values along the elements

Each element is sampled on 241 points (every 6th is output, i.e. 41 points) plus the points where V or the slope
changes sign (so the moment and deflection extremes are exact). The internal forces come from the end forces and the
element loads; the deflection is integrated from the curvature with an end-corrected trapezoidal rule (exact for cubics)
and the Timoshenko shear term. Sign changes below 1e-8 of the scale are ignored, and a point closer than 1e-9 L to a grid
point reuses it: this keeps Python and JavaScript on the same points despite round-off.

## Tests

`tests/test_engine.js` compares, for every example deck, the displacements, SPC forces, element forces, stresses, the
fields along the elements and the exact strain energy (relative difference < 1e-9), the eigenvalues, generalized mass and
stiffness, and the mode shapes (sign-aligned, repeated roots skipped). It then runs CoFE's verification decks and compares
with Nastran's HDF5 results (< 1e-6), checks BE 1 / BE 2 hand calculations and Euler's load, and checks that a missing
support is reported as a mechanism with the moving DOFs.
