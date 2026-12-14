# Why Wings Flutter (Part 1 of 2): Distill article

This is a static site with no build step. Copy the folder to the root of mid2supaero.github.io.

```
index.html        the article (Distill template v2 markup)
figures.js        4 interactive figures in vanilla JS; also exposes its helpers as window.FL
data.js           tabulated Theodorsen function C(k), exported from asetools
style.css         same palette as the other articles in the series
template.v2.js    Distill template (Apache-2.0, see TEMPLATE_LICENSE.txt)
assets/           notebooks 02-05, figures, the full PDF course and the complete zip package
```

The figures are:
- `#fig-coalescence`: the steady root locus, plus an animated section in its least stable mode.
- `#fig-work`: work per cycle as a function of the phase between plunge and pitch.
- `#fig-theodorsen`: C(k) in the complex plane, plus the lift hysteresis loop.
- `#fig-vgpk`: the V-g and p-k methods computed live, with sliders for μ, x_α, R and a.

KaTeX is loaded by the template from distill.pub, so the page must be served over http(s). To preview locally, run `python3 -m http.server`.

The cross-link to Part 2 is the relative path `../aeroservoelasticity/`.
