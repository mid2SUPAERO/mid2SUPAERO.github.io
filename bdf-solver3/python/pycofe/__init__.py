"""pycofe - a small Nastran-like finite element solver for bar models, in pure Python (numpy).

Architecture and element formulations follow CoFE (A. Ricciardi, MIT license,
https://github.com/vtpasquale/NASTRAN_CoFE). The code lives in api.py and the other modules;
this file only re-exports it. (The web page writes this same line itself: static site generators
such as Jekyll do not publish files whose names start with an underscore.)

    import pycofe
    result = pycofe.run(open("model.bdf").read())      # dict
    print(result["report"])                             # F06-like text
"""
from .api import *                                      # noqa: F401,F403
from .api import __version__, _total_mass               # noqa: F401
