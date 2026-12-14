# Taming Flutter (Part 2 of 2): Distill article

This is a static site with no build step. Copy the folder to the root of mid2supaero.github.io, next to `flutter-typical-section/`.

```
index.html        the article
fl-core.js        shared helpers (a copy of ../flutter-typical-section/figures.js; its figures stay inactive on this page)
figures.js        5 interactive figures
data.js           exported from asetools: Theodorsen table, LQR root loci and time histories,
                  composite wing modes and tailoring sweep, piezo plate modes
assets/           notebooks 06-10 and figures
```

The figures are:
- `#fig-lqr`: open and closed-loop roots against airspeed, plus an animated response of the flapped section.
- `#fig-rfa`: a live Roger fit of C(k) and its indicial response.
- `#fig-wake`: a live discrete-vortex wake simulation, compared with Theodorsen.
- `#fig-wing`: animated modes of the composite wing, plus the ply-angle tailoring sweep.
- `#fig-plate`: animated modes of the piezo plate.

The PDF course and the complete zip package are linked from `../flutter-typical-section/assets/`.
