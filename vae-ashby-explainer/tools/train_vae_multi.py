"""Train the chapter-2 Ashby VAE (same recipe as tools/train_vae.py) for several beta values,
exporting encoder AND decoder so the explainer page can show q(z|x) and the beta trade-off."""
import json, sys
import autograd.numpy as np
from autograd import grad
import numpy as onp

MATS = [
 ("Elastomers","Natural rubber",950,0.00165),("Elastomers","Polyurethane",1200,0.01625),
 ("Composites","Al/SiC composite",2780,90.5),("Composites","CFRP epoxy",1565,54.9),
 ("Composites","GFRP epoxy",1860,21.4),("Foams","Flexible polymer foam",54,0.002),
 ("Foams","Rigid polymer foam",320,0.34),("Metals & alloys","Al-alloys",2755,72),
 ("Metals & alloys","Nickel",8890,205),("Metals & alloys","Stainless steel",7740,200),
 ("Metals & alloys","Titanium alloys",4610,115),("Polymers","Epoxies",1270,2.41),
 ("Polymers","Phenolics",1280,3.795),("Polymers","Polyamides",1135,1.49),
 ("Polymers","Polycarbonate",1200,2.38),("Natural materials","Hardwood oak",940,22.9),
 ("Natural materials","Plywood",750,6.5),("Natural materials","Softwood pine",520,9.35),
 ("Technical ceramics","Alumina",3700,330),("Technical ceramics","Silicon carbide",3100,400),
 ("Technical ceramics","Silicon nitride",3195,310),("Technical ceramics","Zirconia",5400,200),
]
X = onp.array([[onp.log10(e), onp.log10(r)] for _,_,r,e in MATS])
lo, hi = X.min(0), X.max(0)
Xn = (X - lo) / (hi - lo)
H, L = 250, 2
SEED = int(sys.argv[3]) if len(sys.argv) > 3 else 0

def train(BETA, seed=SEED, steps=10000):
    rs = onp.random.RandomState(seed)
    def init(i, o): return [rs.randn(i, o) * onp.sqrt(2.0 / i), onp.zeros(o)]
    P = init(2, H) + init(H, 2 * L) + init(L, H) + init(H, 2)
    def enc(p, x):
        h = np.maximum(0, x @ p[0] + p[1]); o = h @ p[2] + p[3]
        return o[:, :L], o[:, L:]
    def dec(p, z):
        h = np.maximum(0, z @ p[4] + p[5]); return 1 / (1 + np.exp(-(h @ p[6] + p[7])))
    def loss(p, x, eps):
        mu, lv = enc(p, x); z = mu + np.exp(0.5 * lv) * eps
        rec = np.sum((dec(p, z) - x) ** 2)
        kl = -0.5 * np.sum(1 + lv - mu ** 2 - np.exp(lv))
        return rec + BETA * kl, rec, kl
    g = grad(lambda p, x, e: loss(p, x, e)[0])
    m = [onp.zeros_like(a) for a in P]; v = [onp.zeros_like(a) for a in P]
    lr, b1, b2 = 2e-3, 0.9, 0.999
    hist = []
    for t in range(1, steps + 1):
        eps = rs.randn(len(Xn), L)
        gs = g(P, Xn, eps)
        for i in range(len(P)):
            m[i] = b1 * m[i] + (1 - b1) * gs[i]; v[i] = b2 * v[i] + (1 - b2) * gs[i] ** 2
            P[i] = P[i] - lr * (m[i] / (1 - b1 ** t)) / (onp.sqrt(v[i] / (1 - b2 ** t)) + 1e-8)
        if t % 100 == 0 or t == 1:
            tot, rec, kl = loss(P, Xn, eps); hist.append([t, float(tot), float(rec), float(kl)])
    mu, lv = enc(P, Xn)
    rec = dec(P, mu) * (hi - lo) + lo
    errE = onp.abs(10 ** rec[:, 0] - 10 ** X[:, 0]) / 10 ** X[:, 0]
    errR = onp.abs(10 ** rec[:, 1] - 10 ** X[:, 1]) / 10 ** X[:, 1]
    # final full-data loss averaged over several eps draws
    ev = [loss(P, Xn, rs.randn(len(Xn), L)) for _ in range(50)]
    rec_f = float(onp.mean([e[1] for e in ev])); kl_f = float(onp.mean([e[2] for e in ev]))
    print("beta %g | E %.1f%% (max %.1f) rho %.1f%% (max %.1f) | rec %.4g kl %.4g" % (
        BETA, 100*errE.mean(), 100*errE.max(), 100*errR.mean(), 100*errR.max(), rec_f, kl_f), flush=True)
    r = lambda a, d=4: onp.round(onp.asarray(a, dtype=float), d).tolist()
    return {
        "beta": BETA,
        "enc": {"W1": r(P[0]), "b1": r(P[1]), "W2": r(P[2]), "b2": r(P[3])},
        "dec": {"W1": r(P[4]), "b1": r(P[5]), "W2": r(P[6]), "b2": r(P[7])},
        "mu": r(mu, 5), "logvar": r(lv, 4),
        "Erec": r(10 ** rec[:, 0], 5), "rhorec": r(10 ** rec[:, 1], 2),
        "loss": [[h[0], round(h[1], 6), round(h[2], 6), round(h[3], 4)] for h in hist],
        "recon": {"E_mean": float(errE.mean()), "E_max": float(errE.max()),
                  "rho_mean": float(errR.mean()), "rho_max": float(errR.max()),
                  "rec": rec_f, "kl": kl_f},
    }

if __name__ == "__main__":
    beta = float(sys.argv[1]); out = sys.argv[2]
    json.dump(train(beta), open(out, "w"), separators=(",", ":"))
