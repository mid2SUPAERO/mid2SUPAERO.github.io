# The Geometry of Stiffness — Distill article

Static site, no build step. Upload the whole folder to your web host (GitHub Pages, Netlify, any static server).

```
index.html            article (Distill template v2 markup: d-front-matter, d-title, d-article, d-math, d-cite…)
figures.js            the 5 interactive figures (vanilla JS, canvas + SVG, no dependencies)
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
5. `#fig-fea`    — fixed–free bar: FE modes and ω_FE/ω_exact, consistent vs lumped, explicit Δt.
