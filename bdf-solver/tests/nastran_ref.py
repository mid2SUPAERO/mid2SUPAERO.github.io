"""Readers for the Nastran HDF5 reference results shipped with CoFE (tests/reference/*)."""
import os

import h5py
import numpy as np

import pycofe

HERE = os.path.dirname(os.path.abspath(__file__))
REF = os.path.join(HERE, "reference")


def run_ref(case, deck):
    path = os.path.join(REF, case, deck)
    with open(path) as fh:
        r = pycofe.run(fh.read(), resolver=pycofe.file_resolver(os.path.dirname(path)))
    assert r["ok"], [m["text"] for m in r["messages"] if m["level"] == "error"]
    return r


class H5:
    def __init__(self, case, name):
        self.f = h5py.File(os.path.join(REF, case, name), "r")
        self.res = self.f["NASTRAN/RESULT"]
        dom = self.res["DOMAINS"][:]
        self.dom = {int(d["ID"]): (int(d["SUBCASE"]), int(d["MODE"])) for d in dom}

    def _ids(self, subcase, mode=0):
        return [i for i, (s, m) in self.dom.items() if s == subcase and m == mode]

    def table(self, path, subcase, mode=0):
        d = self.res[path][:]
        ids = self._ids(subcase, mode)
        return d[np.isin(d["DOMAIN_ID"], ids)]

    def nodal(self, path, subcase, mode=0):
        d = self.table(path, subcase, mode)
        return {int(r["ID"]): np.array([r[k] for k in ("X", "Y", "Z", "RX", "RY", "RZ")]) for r in d}

    def eigen(self, subcase):
        """Eigenvalue summary of one subcase. Nastran writes all roots under one domain: the table is
        split where MODE restarts at 1, in increasing order of the eigen subcases."""
        d = self.res["SUMMARY/EIGENVALUE"][:]
        groups, cur = [], []
        for row in d:
            if row["MODE"] == 1 and cur:
                groups.append(cur)
                cur = []
            cur.append(row)
        groups.append(cur)
        eig_subcases = sorted({s for s, m in self.dom.values() if m > 0})
        g = groups[eig_subcases.index(subcase)] if len(groups) == len(eig_subcases) else groups[0]
        return np.array(g, dtype=d.dtype)


def ndiff(a, b):
    """CoFE's normalized difference: max |a - b| / max |a|."""
    a, b = np.asarray(a, float), np.asarray(b, float)
    return float(np.abs(a - b).max() / max(np.abs(a).max(), 1e-300))


def disp_dict(rows):
    return {int(r[0]): np.array(r[1:]) for r in rows}


def align(ref, val):
    """Mode shapes are defined up to a sign."""
    return val if np.dot(ref, val) >= 0 else -val
