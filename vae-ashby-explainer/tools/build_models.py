"""Bundle the per-beta JSON files written by train_vae_multi.py into ../models.json."""
import json, math, os
HERE = os.path.dirname(os.path.abspath(__file__))
from train_vae_multi import MATS  # same 22 materials
X = [[math.log10(e), math.log10(r)] for _, _, r, e in MATS]
lo = [min(x[i] for x in X) for i in range(2)]; hi = [max(x[i] for x in X) for i in range(2)]
models = []
for b in ["0", "4.5e-5", "1e-3", "1e-2", "1e-1"]:
    m = json.load(open(os.path.join(HERE, f"b_{b}.json")))
    m["loss"] = [l for l in m["loss"] if l[0] == 1 or l[0] % 200 == 0]
    models.append(m)
out = {"lo": [round(v, 5) for v in lo], "hi": [round(v, 5) for v in hi],
       "mats": [{"f": f, "n": n, "rho": r, "E": e} for f, n, r, e in MATS], "models": models}
json.dump(out, open(os.path.join(HERE, "..", "models.json"), "w"), separators=(",", ":"))
print("wrote models.json")
