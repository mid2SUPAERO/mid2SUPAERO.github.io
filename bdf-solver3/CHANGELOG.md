# Changelog

## 3.0.0 – 2026-12-11

New architecture, after [BinView](https://github.com/polynomialconsultant/binview).

- **JavaScript engine.** The solver is a line-by-line port of pycofe (`web/engine.js`, `web/linalg.js`): no Pyodide, no CDN,
  the page is one self-contained HTML file (about 450 KB) that also works offline. Solving takes milliseconds.
- **pycofe as oracle.** `tests/make_refs.py` writes pycofe's results on every example and the Nastran HDF5 values;
  `tests/test_engine.js` checks the engine against both (81 checks).
- **CAE layout.** Ribbon, model explorer, entity browser, tabs (Deck, 3D, Diagrams, Tables, F06), side panel with the
  result, insights, statistics, probe and display settings; status bar; light and dark themes; keyboard shortcuts.
- **WebGL 3D view.** Results coloured along the elements, deformation and animation, symbols, labels, picking with values,
  measurement, standard views, PNG export.
- **Diagrams** along chains of elements with extremes, all subcases or all modes, axis-down option, CSV export.
- **Units.** Model unit system (guessed from E) and display units per quantity.
- **Insights.** Checks with evidence that selects the grids or elements in 3D.
- **Reports.** HTML (document or slides) and PowerPoint on a custom template, adapted from BinView.
- **Sessions** saved as JSON; deck and preferences remembered in the browser.
- **Own repository with CI**: build check, pytest, engine tests, headless page test.
- pycofe 2.1.0: sampling of the fields along the elements made independent of round-off (sign changes below 1e-8 of the
  scale are ignored, points closer than 1e-9 L to a grid point reuse it), so that Python and JavaScript give the same points.

## 2.0.1

- Fix "pycofe/__init__.py: HTTP 404" on GitHub Pages: Jekyll does not publish files whose name starts with an underscore.
  The package code moved to `api.py` and the page writes `__init__.py` itself.

## 2.0.0

- New solver pycofe (Python, after CoFE): coordinate systems, CBEAM, RBE2, CONM2, CMASS1, GRAV, SPCD, modes (SOL 103)
  and buckling (SOL 105), automated tests against Nastran results.
- Results refresh: stale indicator, automatic re-solve, cache busting.

## 1.x

- First web page (Pyodide + Plotly) for the BE 2 decks: statics of CBAR/CROD models, diagrams, tables.
