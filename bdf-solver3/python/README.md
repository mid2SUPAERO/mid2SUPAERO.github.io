# pycofe

Python reference solver of the BDF solver: a re-implementation of CoFE (Complete Open Finite Element, A. Ricciardi,
MIT) for line elements. Needs numpy only (h5py for the Nastran comparisons).

```python
import sys; sys.path.insert(0, "python")
import pycofe
res = pycofe.run(open("examples/poutre_2travees_8elem.bdf").read())
print(res["report"])                      # F06-style printout; res["subcases"] holds the JSON results
```

`python -m pycofe deck.bdf` prints the report. `pytest -q` (in this folder) compares pycofe with the Nastran results in
`tests/reference`. The web page does not use pycofe: it runs `web/engine.js`, a JavaScript port that is tested against
pycofe by `tests/test_engine.js`. The step-by-step notebook is `docs/pycofe_pipeline.ipynb`, the theory is in
`docs/implementation_notes.pdf`.
