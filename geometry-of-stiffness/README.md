# The Geometry of Stiffness (Part 1 of 2) — Distill article

Static site, no build step. Upload the whole folder to your web host (GitHub Pages, Netlify, any static server).

```
index.html            article (Distill template v2 markup: d-front-matter, d-title, d-article, d-math, d-cite…)
figures.js            interactive figures 1–5 (vanilla JS, canvas + SVG, no dependencies); exports helpers as window.GS
figures2.js           mechanical schemes, quadratic-form expander, code tabs, 1-D topology optimisation (needs figures.js first)
style.css             figure styling (cream / orange / magma palette)
template.v2.js        Distill template, built from github.com/distillpub/template (Apache-2.0, see TEMPLATE_LICENSE.txt)
assets/               companion PDF notes and Jupyter notebook (linked from the appendix)
```

## Before publishing
- Edit the `authors` block in `<d-front-matter>` (name, URL, affiliation) and the `published` date.
- KaTeX is loaded by the template from `distill.pub/third-party/katex/`. Pages must be served over http(s);
  to preview locally run `python3 -m http.server` in this folder and open http://localhost:8000.
- To use the hosted template instead of the local copy, replace
  `<script src="template.v2.js">` with `<script src="https://distill.pub/template.v2.js">`.

## Figures
1. `#fig-bowl`   — δ²Π as a rotating 3-D bowl + level sets; k₁ → 0 shows the rigid-body valley.
2. `#fig-quad`   — reading xᵀAx: ellipse / circle / valley / saddle from the eigenvalues.
3. `#fig-chain`  — the chain in motion: step load, modes 1–2, pluck; live energy bar and traces.
4. `#fig-metric` — mass as a metric: U- and T-level sets touch at the modes; morph to q = M^½ d.
5. `#fig-fea`    — fixed–free bar: FE modes, animated in-plane colour map (u or ε) with colour bar, ω_FE/ω_exact, explicit Δt.

Schemes and new figures (figures2.js): `#fig-model`, `#fig-fbd`, `#fig-unit` (column j of K, interactive),
`#fig-assembly`, `#fig-supports`, `#fig-discretize`, `#fig-qcalc` (expand / recover A = ½ Hessian / classify),
`#code-tabs` (Python, MATLAB, Julia, SymPy), `#fig-topo` (SIMP + OC on the bar, compared with the analytic optimum).

Math: the template loads an old KaTeX from distill.pub. Avoid \boldsymbol, \operatorname, \dots (use \ldots / \cdots).

## Figures in this article
fig-bowl, fig-qcalc, code-tabs (quad), fig-quad, fig-model, fig-fbd, fig-unit, fig-supports, fig-chain, fig-metric

The series lives in two sibling folders, `geometry-of-stiffness/` (Part 1) and `quadratic-form-of-design/` (Part 2);
the cross-links use relative paths (`../geometry-of-stiffness/`, `../quadratic-form-of-design/`).
