/* BDFUnits - model unit systems and display units for Nastran decks.
 *
 * Nastran has no units: a deck is written in one consistent system (N, mm, t, MPa is the usual
 * aerospace teaching choice). The model system says what one model unit of mass, length and time is
 * in SI; every result quantity is a dimension [mass, length, time], so it can be shown in any unit.
 * "Model units" keeps the raw numbers and shows no unit labels.
 * Idea and layout taken from BinView's units module (MIT, polynomialconsultant).
 */
const BDFUnits = (() => {
  "use strict";
  // SI value of one model unit of mass, length, time
  const SYSTEMS = [
    { key: "model", label: "Model units (no conversion)", M: 1, L: 1, T: 1 },
    { key: "t-mm-s", label: "t · mm · s  (N, MPa, N·mm)", M: 1000, L: 1e-3, T: 1 },
    { key: "kg-m-s", label: "kg · m · s  (N, Pa, J)", M: 1, L: 1, T: 1 },
    { key: "kg-mm-ms", label: "kg · mm · ms  (kN, GPa, kN·mm)", M: 1, L: 1e-3, T: 1e-3 },
    { key: "g-mm-ms", label: "g · mm · ms  (N, MPa, N·mm)", M: 1e-3, L: 1e-3, T: 1e-3 },
    { key: "lbf-in-s", label: "lbf·s²/in · in · s  (lbf, psi, lbf·in)", M: 175.126835, L: 0.0254, T: 1 },
    { key: "slug-ft-s", label: "slug · ft · s  (lbf, psf, lbf·ft)", M: 14.5939029, L: 0.3048, T: 1 },
  ];
  // dimensions [M, L, T]
  const D = {
    length: [0, 1, 0], angle: [0, 0, 0], force: [1, 1, -2], moment: [1, 2, -2], stress: [1, -1, -2], energy: [1, 2, -2],
    mass: [1, 0, 0], frequency: [0, 0, -1], eigenvalue: [0, 0, -2], factor: [0, 0, 0], lineload: [1, 0, -2],
    area: [0, 2, 0], inertia: [0, 4, 0], density: [1, -3, 0], lineic: [1, -1, 0], accel: [0, 1, -2], none: [0, 0, 0],
  };
  const CATALOG = {
    length: [["mm", 1e-3], ["m", 1], ["cm", 1e-2], ["µm", 1e-6], ["in", 0.0254], ["ft", 0.3048]],
    angle: [["rad", 1], ["deg", Math.PI / 180], ["mrad", 1e-3]],
    force: [["N", 1], ["kN", 1e3], ["daN", 10], ["MN", 1e6], ["lbf", 4.4482216152605], ["kip", 4448.2216152605]],
    moment: [["N·mm", 1e-3], ["N·m", 1], ["kN·m", 1e3], ["kN·mm", 1], ["lbf·in", 0.112984829], ["kip·in", 112.984829], ["lbf·ft", 1.3558179483]],
    stress: [["MPa", 1e6], ["GPa", 1e9], ["kPa", 1e3], ["Pa", 1], ["psi", 6894.757293], ["ksi", 6894757.293], ["bar", 1e5]],
    energy: [["mJ", 1e-3], ["J", 1], ["kJ", 1e3], ["N·mm", 1e-3], ["lbf·in", 0.112984829]],
    mass: [["kg", 1], ["t", 1e3], ["g", 1e-3], ["lb", 0.45359237], ["slinch", 175.126835], ["slug", 14.5939029]],
    frequency: [["Hz", 1], ["rad/s", 1 / (2 * Math.PI)], ["rpm", 1 / 60]],
    eigenvalue: [["rad²/s²", 1]],
    factor: [["–", 1]],
    lineload: [["N/mm", 1e3], ["N/m", 1], ["kN/m", 1e3], ["lbf/in", 175.126835]],
    area: [["mm²", 1e-6], ["m²", 1], ["cm²", 1e-4], ["in²", 0.00064516]],
    inertia: [["mm⁴", 1e-12], ["m⁴", 1], ["cm⁴", 1e-8], ["in⁴", 4.162314256e-7]],
    density: [["t/mm³", 1e12], ["kg/m³", 1], ["g/cm³", 1e3], ["lb/in³", 27679.9047]],
    lineic: [["kg/m", 1], ["t/mm", 1e6], ["kg/mm", 1e3], ["lb/in", 17.85796]],
    accel: [["mm/s²", 1e-3], ["m/s²", 1], ["g", 9.80665], ["in/s²", 0.0254]],
    none: [["", 1]],
  };
  // natural display unit of each system (first choice), so the default shows the deck's own numbers
  const NATURAL = {
    "t-mm-s": { length: "mm", force: "N", moment: "N·mm", stress: "MPa", energy: "N·mm", mass: "t", lineload: "N/mm", area: "mm²", inertia: "mm⁴", density: "t/mm³", lineic: "t/mm", accel: "mm/s²" },
    "kg-m-s": { length: "m", force: "N", moment: "N·m", stress: "Pa", energy: "J", mass: "kg", lineload: "N/m", area: "m²", inertia: "m⁴", density: "kg/m³", lineic: "kg/m", accel: "m/s²" },
    "kg-mm-ms": { length: "mm", force: "kN", moment: "kN·mm", stress: "GPa", energy: "J", mass: "kg", lineload: "N/mm", area: "mm²", inertia: "mm⁴", density: "kg/m³", lineic: "kg/mm", accel: "mm/s²" },
    "g-mm-ms": { length: "mm", force: "N", moment: "N·mm", stress: "MPa", energy: "mJ", mass: "g", lineload: "N/mm", area: "mm²", inertia: "mm⁴", density: "g/cm³", lineic: "kg/m", accel: "mm/s²" },
    "lbf-in-s": { length: "in", force: "lbf", moment: "lbf·in", stress: "psi", energy: "lbf·in", mass: "slinch", lineload: "lbf/in", area: "in²", inertia: "in⁴", density: "lb/in³", lineic: "lb/in", accel: "in/s²" },
    "slug-ft-s": { length: "ft", force: "lbf", moment: "lbf·ft", stress: "psi", energy: "lbf·in", mass: "slug", lineload: "lbf/in", area: "in²", inertia: "in⁴", density: "lb/in³", lineic: "lb/in", accel: "m/s²" },
  };
  const QNAME = { length: "Length / displacement", angle: "Rotation", force: "Force", moment: "Moment", stress: "Stress", energy: "Energy",
    mass: "Mass", frequency: "Frequency", lineload: "Distributed load", area: "Area", inertia: "Inertia", density: "Density" };
  const DISPLAY_QUANTITIES = ["length", "angle", "force", "moment", "stress", "energy", "mass", "frequency"];

  const sysOf = (key) => SYSTEMS.find((s) => s.key === key) || SYSTEMS[0];
  const siPerModel = (sys, q) => { const d = D[q] || D.none; return Math.pow(sys.M, d[0]) * Math.pow(sys.L, d[1]) * Math.pow(sys.T, d[2]); };

  /* Guess the system from Young's moduli and densities (steel ≈ 210 GPa, aluminium ≈ 70 GPa). */
  function guess(model) {
    const mats = (model && model.mats) || [];
    if (!mats.length) return { key: "model", why: "no MAT1 card" };
    const E = mats.map((m) => m.E).filter((e) => e > 0).sort((a, b) => a - b);
    if (!E.length) return { key: "model", why: "no Young's modulus" };
    const e = E[Math.floor(E.length / 2)];
    const rho = mats.map((m) => m.rho).filter((r) => r > 0);
    const r = rho.length ? rho[0] : null;
    const near = (v, lo, hi) => v >= lo && v <= hi;
    if (near(e, 1e3, 1e6)) {                       // MPa: N-mm-t (or g-mm-ms, same stress unit)
      if (r != null && near(r, 1e-4, 1e-1)) return { key: "g-mm-ms", why: `E = ${e} (MPa) with ρ = ${r} (g/mm³)` };
      return { key: "t-mm-s", why: `E = ${e} looks like MPa${r != null ? `, ρ = ${r} like t/mm³` : ""}` };
    }
    if (near(e, 1e9, 1e12)) return { key: "kg-m-s", why: `E = ${e.toExponential(2)} looks like Pa` };
    if (near(e, 1, 1e3)) return { key: "kg-mm-ms", why: `E = ${e} looks like GPa` };
    if (near(e, 1e6, 1e8)) return { key: "lbf-in-s", why: `E = ${e.toExponential(2)} looks like psi` };
    return { key: "model", why: `E = ${e} does not match a usual system` };
  }

  /* A units context: model system + display choice per quantity. */
  function create(systemKey = "model", display = {}) {
    const sys = sysOf(systemKey), plain = sys.key === "model";
    const disp = {};
    for (const q of Object.keys(CATALOG)) {
      const nat = (NATURAL[sys.key] || {})[q];
      const want = display[q] || nat || CATALOG[q][0][0];
      disp[q] = CATALOG[q].find(([n]) => n === want) || CATALOG[q][0];
    }
    if (!plain) disp.angle = CATALOG.angle.find(([n]) => n === (display.angle || "rad")) || CATALOG.angle[0];
    const free = (q) => q === "angle" || q === "frequency";      // shown in chosen units even in "model units"
    const factor = (q) => {
      if (!(q in CATALOG) || (plain && !free(q))) return 1;
      return siPerModel(sys, q) / disp[q][1];
    };
    const label = (q) => (!(q in CATALOG) || (plain && !free(q)) ? "" : disp[q][0]);
    const conv = (q, v) => (v == null ? v : v * factor(q));
    return {
      system: sys, plain, factor, label, conv,
      fmt: (q, v, digits = 4) => fmtNum(conv(q, v), digits) + (label(q) ? " " + label(q) : ""),
      choices: (q) => (free(q) || !plain ? CATALOG[q].map(([n]) => n) : []),
      display: () => Object.fromEntries(Object.entries(disp).map(([q, [n]]) => [q, n])),
    };
  }
  function fmtNum(v, digits = 4) {
    if (v == null || !Number.isFinite(v)) return String(v);
    if (v === 0) return "0";
    const a = Math.abs(v);
    if (a >= 1e-3 && a < 1e6) return String(+v.toPrecision(digits));
    return v.toExponential(digits - 1).replace("e+", "e");
  }
  return { SYSTEMS, CATALOG, QNAME, DISPLAY_QUANTITIES, guess, create, fmtNum, siPerModel };
})();
if (typeof module !== "undefined") module.exports = BDFUnits;
