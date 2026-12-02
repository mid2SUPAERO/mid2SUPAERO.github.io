# The Finite Element Method, step by step — Distill article + notebooks

Static folder, no build step. Put it at the root of the site repo as `fem-step-by-step/`
(the Colab links and the notebooks' auto-download of `q8fem.py` assume
`mid2SUPAERO/mid2SUPAERO.github.io/main/fem-step-by-step/notebooks/`).

```
index.html            the article (Distill template v2)
fem.js                Q8 plane-stress solver in JavaScript + the 10 interactive figures
style.css             styles (shared look with the other articles of the site)
template.v2.js        Distill template (Apache-2.0, see TEMPLATE_LICENSE.txt)
notebooks/
  q8fem.py                                  readable reference FE code (~230 lines)
  01_mesh_and_shape_functions.ipynb         nodes, 1-D / Q8 / brick shape functions (SymPy)
  02_strain_stress_B_and_D.ipynb            B, D, rigid-body checks, material constants
  03_element_stiffness_jacobian_gauss.ipynb Jacobian, Gauss quadrature, exact vs 3x3 vs 2x2, Ke columns
  04_assembly_supports_loads_solve.ipynb    assembly, supports, 1:8:1 loads, energy principle, solve
  05_stress_recovery.ipynb                  D B u at 2x2 points, extrapolation, nodal averaging
  06_refinement_and_singularities.ipynb     26 -> 3266 unknowns, convergence, wall-corner singularity
```

Problem (our choice; the video shows no numbers): L = 1 m, h = 0.2 m, t = 0.02 m, E = 210 GPa, nu = 0.3,
P = 10 kN parabolic end shear, wall at x = L. Python and JavaScript agree to 10 digits.
Content and storyline follow Basem Rajjoub's video https://www.youtube.com/watch?v=sPq7T1qM1e4 .

Math: the template loads an old KaTeX from distill.pub. Avoid \boldsymbol, \operatorname, \dots.
