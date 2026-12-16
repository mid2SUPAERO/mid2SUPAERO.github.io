/* Checks of the JavaScript engine (web/engine.js), Node 18+, no dependencies.
 *
 *   python tests/make_refs.py          # pycofe results + Nastran HDF5 values -> tests/refs/
 *   node tests/test_engine.js
 *
 * 1. Oracle: the engine against pycofe on every example deck (displacements, SPC forces, element forces,
 *    stresses, fields along the elements, energies, eigenvalues and mode shapes).
 * 2. Nastran: the engine against the Nastran results of CoFE's verification runs.
 * 3. Hand calculations and error handling (BE 1, BE 2, Euler column, mechanism detection, parser).
 */
"use strict";
const fs = require("fs"), path = require("path");
global.BDFLinalg = require("../web/linalg.js");
const E = require("../web/engine.js");

const ROOT = path.join(__dirname, ".."), REFS = path.join(__dirname, "refs"), NREF = path.join(ROOT, "python", "tests", "reference");
let nfail = 0, npass = 0;
const results = [];
function check(name, ok, detail = "") {
  if (ok) npass++; else nfail++;
  results.push(`${ok ? "  ok  " : "  FAIL"} ${name}${detail ? "  " + detail : ""}`);
}
function ndiff(a, b) {           // CoFE's normalized difference: max |a - b| / max |a|
  const fa = a.flat(Infinity), fb = b.flat(Infinity);
  if (fa.length !== fb.length) return Infinity;
  let mx = 0, md = 0;
  for (let i = 0; i < fa.length; i++) { mx = Math.max(mx, Math.abs(fa[i])); md = Math.max(md, Math.abs(fa[i] - fb[i])); }
  return md / Math.max(mx, 1e-300);
}
const fmt = (x) => x.toExponential(1);
const resolverFor = (dir) => (name) => { const p = path.join(dir, name); return fs.existsSync(p) ? fs.readFileSync(p, "utf8") : null; };
const align = (ref, v) => { let d = 0; for (let i = 0; i < ref.length; i++) d += ref[i] * v[i]; return d >= 0 ? v : v.map((x) => -x); };

// ------------------------------------------------------------------ 1. oracle: pycofe
const TOL = 1e-9;
if (!fs.existsSync(path.join(REFS, "pycofe"))) {
  console.log("tests/refs missing: run  python tests/make_refs.py  first");
  process.exit(2);
}
for (const f of fs.readdirSync(path.join(ROOT, "examples")).filter((f) => f.endsWith(".bdf")).sort()) {
  const ref = JSON.parse(fs.readFileSync(path.join(REFS, "pycofe", f.replace(".bdf", ".json")), "utf8"));
  const r = E.run(fs.readFileSync(path.join(ROOT, "examples", f), "utf8"));
  check(`${f}: runs like pycofe`, r.ok === ref.ok && r.subcases.length === ref.subcases.length);
  for (let k = 0; k < ref.subcases.length; k++) {
    const a = ref.subcases[k], b = r.subcases[k], tag = `${f} subcase ${a.id} ${a.analysis}`;
    if (!a.ok) continue;
    if (a.analysis === "STATICS") {
      const keys = ["N_A", "N_B", "T_B", "M1_A", "M1_B", "M2_A", "M2_B", "V1_A", "V2_A", "smax_A", "smin_A", "smax_B", "smin_B", "energy"];
      const ef = (s) => s.eforces.map((e) => keys.map((q) => e[q]));
      const fld = (s) => Object.keys(s.fields).sort((x, y) => x - y).map((id) => ["M1", "M2", "N", "V1"].map((q) => s.fields[id][q]).concat([s.fields[id].u, s.fields[id].r]));
      const d = [ndiff(a.disp, b.disp), ndiff(a.spcf, b.spcf), ndiff(ef(a), ef(b)), ndiff(fld(a), fld(b)), Math.abs(a.energy_exact - b.energy_exact) / Math.max(Math.abs(a.energy_exact), 1e-300)];
      check(`${tag}: disp, SPC forces, element forces, fields, energy`, d.every((x) => x < TOL), d.map(fmt).join(" "));
    } else {
      const ev = (s) => s.eigen.map((t) => [t.eigenvalue, t.genmass, t.genstiff]);
      const de = ndiff(ev(a), ev(b));
      let ds = 0;
      const lam = a.eigen.map((t) => t.eigenvalue);
      a.modes.forEach((m, i) => {
        if (lam.some((l, j) => j !== i && Math.abs(l - lam[i]) < 1e-6 * Math.abs(lam[i]))) return;     // repeated roots
        const x = m.disp.flatMap((r) => r.slice(1)), y = align(x, b.modes[i].disp.flatMap((r) => r.slice(1)));
        ds = Math.max(ds, ndiff(x, y));
      });
      check(`${tag}: eigenvalues, generalized mass/stiffness, shapes`, de < TOL && ds < 1e-7, `${fmt(de)} ${fmt(ds)}`);
    }
  }
}

// ------------------------------------------------------------------ 2. Nastran
const NAS = JSON.parse(fs.readFileSync(path.join(REFS, "nastran.json"), "utf8"));
const runRef = (deck) => { const p = path.join(NREF, deck); return E.run(fs.readFileSync(p, "utf8"), { resolver: resolverFor(path.dirname(p)) }); };
for (const [key, ref] of Object.entries(NAS)) {
  const r = runRef(ref.deck);
  check(`Nastran ${key}: deck runs`, r.ok, r.ok ? "" : r.messages.filter((m) => m.level === "error").map((m) => m.text).join("; "));
  if (!r.ok) continue;
  if (ref.static) for (const [sid, e] of Object.entries(ref.static)) {
    const sc = r.subcases.find((s) => String(s.id) === sid);
    const D = Object.fromEntries(sc.disp.map((row) => [String(row[0]), row.slice(1)]));
    const Q = Object.fromEntries(sc.spcf.map((row) => [String(row[0]), row.slice(1)]));
    const ids = Object.keys(e.disp).sort();
    const parts = [ndiff(ids.map((g) => e.disp[g]), ids.map((g) => D[g])), ndiff(Object.keys(e.spcf).map((g) => e.spcf[g]), Object.keys(e.spcf).map((g) => Q[g] || [0, 0, 0, 0, 0, 0]))];
    const EF = Object.fromEntries(sc.eforces.map((x) => [String(x.eid), x]));
    if (e.rod_axial) parts.push(ndiff(Object.keys(e.rod_axial).map((k) => e.rod_axial[k]), Object.keys(e.rod_axial).map((k) => EF[k].N_B)));
    if (e.bar) {
      parts.push(ndiff(Object.keys(e.bar).map((k) => e.bar[k]), Object.keys(e.bar).map((k) => ["M1_A", "M2_A", "M1_B", "M2_B", "V1_A", "V2_A", "N_A", "T_B"].map((q) => EF[k][q]))));
      parts.push(ndiff(Object.keys(e.bar_stress).map((k) => e.bar_stress[k]), Object.keys(e.bar_stress).map((k) => [...EF[k].S_A, ...EF[k].S_B, EF[k].axial, EF[k].smax_A, EF[k].smin_A, EF[k].smax_B, EF[k].smin_B])));
    }
    if (e.beam) parts.push(ndiff(Object.keys(e.beam).map((k) => e.beam[k]), Object.keys(e.beam).map((k) => [["M1_A", "M1_B"], ["M2_A", "M2_B"], ["V1_A", "V1_B"], ["V2_A", "V2_B"], ["N_A", "N_B"]].map(([p, q]) => [EF[k][p], EF[k][q]]))));
    if (e.energy) parts.push(ndiff(Object.keys(e.energy).filter((k) => EF[k]).map((k) => e.energy[k]), Object.keys(e.energy).filter((k) => EF[k]).map((k) => EF[k].energy)));
    check(`Nastran ${key} subcase ${sid}: displacements, SPC forces, forces, stresses, energy`, parts.every((x) => x < 1e-6), parts.map(fmt).join(" "));
  }
  const eigCheck = (label, sc, refEig, refShapes, col) => {
    const n = Math.min(refEig.length, sc.eigen.length);
    const de = ndiff(refEig.slice(0, n).map((t) => t.EIGEN), sc.eigen.slice(0, n).map((t) => t.eigenvalue));
    const dg = ndiff(refEig.slice(0, n).map((t) => t[col]), sc.eigen.slice(0, n).map((t) => (col === "MASS" ? t.genmass : t.genstiff)));
    let ds = 0;
    const lam = refEig.map((t) => t.EIGEN);
    for (let k = 0; k < n; k++) {
      if (lam.some((l, j) => j !== k && Math.abs(l - lam[k]) < 1e-6 * Math.abs(lam[k]))) continue;
      const shp = refShapes[String(k + 1)], ids = Object.keys(shp).sort();
      const D = Object.fromEntries(sc.modes[k].disp.map((row) => [String(row[0]), row.slice(1)]));
      const a = ids.flatMap((g) => shp[g]), b = align(a, ids.flatMap((g) => D[g]));
      ds = Math.max(ds, ndiff(a, b));
    }
    check(label, n >= 4 && de < 1e-6 && dg < 1e-5 && ds < 1e-5, `${n} roots: eigenvalues ${fmt(de)}, ${col.toLowerCase()} ${fmt(dg)}, shapes ${fmt(ds)}`);
  };
  if (ref.eigen) eigCheck(`Nastran ${key}: eigenvalues, generalized mass, mode shapes`, r.subcases[0], ref.eigen, ref.shapes, "MASS");
  if (ref.buckling) for (const [sid, b] of Object.entries(ref.buckling))
    eigCheck(`Nastran ${key} subcase ${sid}: load factors, generalized stiffness, shapes`, r.subcases.find((s) => String(s.id) === sid), b.eigen, b.shapes, "STIFF");
}
{
  // random coordinate systems (NX Nastran): displacements in each CD frame and in basic
  const dir = path.join(NREF, "coords");
  const r = E.run(fs.readFileSync(path.join(dir, "truss_rand_coords.dat"), "utf8"));
  const csv = (f) => fs.readFileSync(path.join(dir, f), "utf8").trim().split("\n").slice(1).map((l) => l.split(",").map(Number));
  const D = Object.fromEntries(r.subcases[0].disp.map((row) => [row[0], row.slice(1, 4)]));
  const D0 = Object.fromEntries(r.subcases[0].disp0.map((row) => [row[0], row.slice(1, 4)]));
  const g = csv("truss_rand_coords_u_g.csv"), z = csv("truss_rand_coords_u_0.csv");
  const d1 = ndiff(g.map((row) => row.slice(2, 5)), g.map((row) => D[row[0]])), d2 = ndiff(z.map((row) => row.slice(2, 5)), z.map((row) => D0[row[0]]));
  check("NX Nastran truss with 100 random CORD2R/C/S: displacements in CD frames and basic", d1 < 1e-5 && d2 < 1e-5, `${fmt(d1)} ${fmt(d2)}`);
}

// ------------------------------------------------------------------ 3. hand calculations, errors
{
  const ex = (f) => E.run(fs.readFileSync(path.join(ROOT, "examples", f), "utf8"));
  const sc = ex("poutre_2travees_2elem.bdf").subcases[0];
  const c = 10 * 1000 ** 3 / (96 * 70000 * 720000), D = Object.fromEntries(sc.disp.map((row) => [row[0], row]));
  const rot = [D[1][6], D[2][6], D[3][6]], exp = [-3 * c, 2 * c, -c];
  const mmax = Math.max(...Object.values(sc.fields).flatMap((f) => f.M1));
  const vmin = Math.min(...Object.values(sc.fields).flatMap((f) => f.u.map((u) => u[1])));
  check("BE 2, 1 element per span: rotations qL³/96EI·(−3, 2, −1)", ndiff(exp, rot) < 1e-12);
  check("BE 2: M max = 49 qL²/512 and v max = 1.815587 mm inside the element", Math.abs(mmax - 957031.25) < 1e-6 && Math.abs(vmin + 1.8155865) < 2e-6, `${mmax} ${vmin}`);
  check("BE 2: exact strain energy 5683.697", Math.abs(sc.energy_exact - 5683.697090) < 1e-5);
  const t = ex("treillis_3barres_petitchamp.bdf").subcases[0];
  check("BE 1 (small field): rod forces −2000 / −8000 / −2000 N", ndiff([-2000, -8000, -2000], t.eforces.map((e) => e.N_B)) < 1e-4);
  const eu = ex("euler_column_buckling.bdf").subcases[1].eigen[0].eigenvalue, pcr = Math.PI ** 2 * 210000 * 833.3333 / 1e6;
  check("Euler column: λ1 = π²EI/L² within 1e-4", Math.abs(eu - pcr) / pcr < 1e-4, `${eu.toFixed(3)} vs ${pcr.toFixed(3)}`);
  const m = E.run(fs.readFileSync(path.join(ROOT, "examples", "poutre_2travees_32elem.bdf"), "utf8").replace("SPC1,10,1,1\n", ""));
  const msg = m.messages.find((x) => x.level === "error");
  check("Missing axial support: mechanism found and located", !m.ok && msg && /mechanism 1 moves grid \d+ T1/.test(msg.text), msg ? msg.text.slice(0, 80) : "");
  const p = E.run("GRID,1,,0.,0.,0.\nGRID,2,,1.,0.,0.\nCBAR,1,9,1,2,0.,1.,0.\nMAT1,1,1.");
  check("Missing property reported", !p.ok && p.messages.some((x) => /property 9/.test(x.text)));
  // SOL 105 without ANALYSIS: the subcase with METHOD is the buckling one (user deck, Dec 2026)
  const eb = E.run("SOL 105\nCEND\nspc=100\nSUBCASE 1\nLOAD=200\nSUBCASE 2\nMETHOD=300\nBEGIN BULK\nEIGRL,300,0.,,3\nGRID,11,,0.\nGRID,12,,100.\nCBEAM,21,30,11,12,0.,1.\nPBEAM,30,40,0.187,3.9-3,2.1-3,,4.7-3\nMAT1,40,3+7,,.3\nSPC1,100,1234,11\nSPC1,100,23,12\nFORCE,200,12,,10.,-1.\nENDDATA\n");
  check("SOL 105: subcase with METHOD is buckling, λ1 = 12 E I2 / (L² P) for one element", eb.ok && eb.subcases[1].analysis === "BUCK" && Math.abs(eb.subcases[1].eigen[0].eigenvalue - 7.56) < 1e-9, eb.subcases.map((x) => x.analysis).join(" "));
  check("Nastran short exponent 2.7-9 and 7.+4", E.toReal("2.7-9") === 2.7e-9 && E.toReal("7.+4") === 7e4);
}

console.log(results.join("\n"));
console.log(`\n${npass} passed, ${nfail} failed`);
process.exit(nfail ? 1 : 0);
