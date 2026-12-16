/* BDFInsights - checks of a solved deck, as cards with evidence.
 *
 *   BDFInsights.compute(result, units) -> [{ level, title, value, detail, subcase?, evidence: [{ label, kind, id }] }]
 *
 * level: "bad" (results unusable or wrong), "warn" (check this), "ok" (passed), "info" (good to know).
 * evidence items point at grids or elements: the app selects them in the 3D view when clicked.
 * Idea taken from BinView's model-check cards (MIT, polynomialconsultant).
 */
const BDFInsights = (() => {
  "use strict";
  const fmtN = (v, d = 3) => (typeof BDFUnits !== "undefined" ? BDFUnits.fmtNum(v, d) : String(+(+v).toPrecision(d)));
  const amax = (a) => a.reduce((m, v) => Math.max(m, Math.abs(v)), 0);

  function compute(r, U) {
    const cards = [];
    const add = (level, title, value, detail, evidence = [], subcase = null) => cards.push({ level, title, value, detail, evidence, subcase });
    const u = U || (typeof BDFUnits !== "undefined" ? BDFUnits.create("model") : { fmt: (q, v) => fmtN(v), label: () => "", conv: (q, v) => v });
    const errs = r.messages.filter((m) => m.level === "error"), warns = r.messages.filter((m) => m.level === "warning");

    // ---------------------------------------------------------------- run status
    if (errs.length) add("bad", "Solution failed", `${errs.length} error${errs.length > 1 ? "s" : ""}`, errs.slice(0, 3).map((m) => m.text).join("\n"));
    else if (r.ok) add("ok", "Solution", `${(r.subcases || []).length} subcase${(r.subcases || []).length > 1 ? "s" : ""} solved`,
      `SOL ${r.sol || "101 (default)"} · ${r.model.counts.grids} grids · ${r.model.counts.elements} line elements · ${r.model.counts.dof} DOFs`);
    const m = r.model;
    if (!m) return cards;

    // ---------------------------------------------------------------- model
    for (const w of warns) {
      if (/card\(s\) ignored/.test(w.text)) add("warn", "Cards ignored", w.text.split(" ")[0] + " card(s)", w.text + " They have no effect on the results.");
      else if (/INCLUDE/.test(w.text)) add("warn", "INCLUDE not read", "", w.text);
    }
    if (m.coincident && m.coincident.length) add("warn", "Coincident grids", `${m.coincident.length} pair(s)`,
      "Grids at the same location are not connected unless an element, an RBE2 or an equivalence joins them. A hinge built this way is intentional only if an RBE2 or pin flags tie the translations.",
      m.coincident.slice(0, 8).flatMap(([a, b]) => [{ label: `grid ${a}`, kind: "grid", id: a }, { label: `grid ${b}`, kind: "grid", id: b }]));
    if (r.freeGrids && r.freeGrids.length) add("warn", "Free grids", `${r.freeGrids.length} grid(s)`, "Grids with no element, mass or RBE2: their 6 DOFs need SPCs (AUTOSPC removes them).",
      r.freeGrids.slice(0, 10).map((g) => ({ label: `grid ${g}`, kind: "grid", id: g })));
    const noPts = m.elements.filter((e) => (e.type === "CBAR" || e.type === "CBEAM") && !e.pts);
    if (noPts.length) add("info", "Bending stresses not computed", `${noPts.length} bar(s)`,
      "PBAR/PBEAM without stress recovery points C, D, E, F (fields 9–16): Nastran prints only the axial stress for these elements. Use PBARL/PBEAML or fill C1…F2 to get SA-MAX/SA-MIN with bending.",
      noPts.slice(0, 10).map((e) => ({ label: `${e.type} ${e.eid}`, kind: "elem", id: e.eid })));
    orientation(m, add);
    const tm = m.mass.total;
    if (tm > 0) add("info", "Model mass", u.fmt("mass", tm, 5), `Translational mass (${m.mass.coupled ? "coupled" : "lumped"} formulation, includes CONM2 and CMASS1). ${m.params.WTMASS ? `WTMASS = ${m.params.WTMASS} applied.` : ""}`);

    // ---------------------------------------------------------------- subcases
    for (const sc of r.subcases || []) {
      const tag = `Subcase ${sc.id}`;
      if (!sc.ok) {
        if (sc.mechanisms && sc.mechanisms.length)
          add("bad", "Mechanism", `${sc.mechanisms.length} free motion(s)`, `${tag}: the structure can move without deforming. The listed DOFs move in the first null mode; add SPCs or connect the grids.`,
            sc.mechanisms.flat().slice(0, 10).map(([g, c, v]) => ({ label: `grid ${g} ${c} (${v})`, kind: "grid", id: g })), sc.id);
        continue;
      }
      if (sc.autospc && sc.autospc.length) {
        const trans = sc.autospc.filter(([, c]) => c <= 3);
        add(trans.length ? "warn" : "info", "AUTOSPC", `${sc.autospc.length} DOF(s)`,
          `${tag}: DOFs without stiffness were constrained automatically` + (trans.length ? `, including ${trans.length} translation(s): check the connectivity.` : " (rotations of grids joined only by CRODs, or released ends)."),
          sc.autospc.slice(0, 10).map(([g, c]) => ({ label: `grid ${g} ${"123456"[c - 1] <= 3 ? "T" + c : "R" + (c - 3)}`, kind: "grid", id: g })), sc.id);
      }
      if (sc.analysis === "STATICS") statics(r, sc, u, add, tag);
      else if (sc.analysis === "MODES") modes(r, sc, u, add, tag);
      else buckling(r, sc, u, add, tag);
    }
    const rank = { bad: 0, warn: 1, ok: 2, info: 3 };
    return cards.map((c, i) => [c, i]).sort((a, b) => rank[a[0].level] - rank[b[0].level] || a[1] - b[1]).map((x) => x[0]);
  }

  function orientation(m, add) {
    if (!m.plane) return;
    const n = { XY: [0, 0, 1], XZ: [0, 1, 0], YZ: [1, 0, 0] }[m.plane];
    const bars = m.elements.filter((e) => e.type !== "CROD");
    if (!bars.length) return;
    const viaI1 = [], viaI2 = [], skew = [];
    for (const e of bars) {
      const cz = Math.abs(e.ez[0] * n[0] + e.ez[1] * n[1] + e.ez[2] * n[2]), cy = Math.abs(e.ey[0] * n[0] + e.ey[1] * n[1] + e.ey[2] * n[2]);
      if (cz > 0.999) viaI1.push(e); else if (cy > 0.999) viaI2.push(e); else skew.push(e);
    }
    const diff = (e) => e.I1 && e.I2 && Math.abs(e.I1 - e.I2) > 1e-6 * Math.max(e.I1, e.I2);
    if (viaI1.length && viaI2.length && [...viaI1, ...viaI2].some(diff))
      add("warn", "Mixed bar orientations", `${viaI1.length} on I1, ${viaI2.length} on I2`,
        `The model lies in the ${m.plane} plane. In-plane bending uses I1 (plane 1) when the element z axis is normal to the plane, I2 otherwise. Both happen here with I1 ≠ I2: check the orientation vectors.`,
        viaI2.slice(0, 8).map((e) => ({ label: `${e.type} ${e.eid} (I2)`, kind: "elem", id: e.eid })));
    else if (skew.length)
      add("warn", "Skewed bar orientation", `${skew.length} element(s)`, `The model lies in the ${m.plane} plane but these elements have their y/z axes oblique to it: in-plane loads bend them in both planes.`,
        skew.slice(0, 8).map((e) => ({ label: `${e.type} ${e.eid}`, kind: "elem", id: e.eid })));
    else {
      const i = viaI1.length ? "I1 (plane 1, moment M1)" : "I2 (plane 2, moment M2)";
      add("info", "In-plane bending", viaI1.length ? "I1 / M1" : "I2 / M2", `The model lies in the ${m.plane} plane and the orientation vectors make every bar bend in it about ${i}.`);
    }
  }

  function statics(r, sc, u, add, tag) {
    const A = sc.applied, R = sc.reactions, span = r.model.span || 1;
    const fs = Math.max(amax(A.slice(0, 3)), amax(R.slice(0, 3)), 1e-300), ms = Math.max(amax(A.slice(3)), amax(R.slice(3)), fs * span, 1e-300);
    const res = A.map((v, i) => v + R[i]);
    const e = Math.max(amax(res.slice(0, 3)) / fs, amax(res.slice(3)) / ms);
    if (fs <= 1e-299 && !sc.spcf.length) add("warn", "No load", "", `${tag}: the applied load and the SPC forces are zero.`, [], sc.id);
    else add(e < 1e-6 ? "ok" : "warn", "Equilibrium", `residual ${fmtN(e, 2)}`, `${tag}: applied loads + SPC forces = 0 (relative to the largest force and moment). ΣF applied = (${A.slice(0, 3).map((v) => u.fmt("force", v)).join(", ")}).`, [], sc.id);
    add(Math.abs(sc.epsilon) < 1e-9 ? "ok" : "warn", "EPSILON", fmtN(sc.epsilon, 2), `${tag}: Nastran's residual check r·u / f·u. Values above 1e-9 point at ill-conditioning (very stiff and very soft parts together).`, [], sc.id);
    // displacements
    let best = null;
    for (const row of sc.disp0) { const d = Math.hypot(row[1], row[2], row[3]); if (!best || d > best[1]) best = [row[0], d]; }
    if (best && best[1] > 0) {
      const ratio = best[1] / span;
      add(ratio > 0.05 ? "warn" : "info", "Largest displacement", u.fmt("length", best[1]),
        `${tag}: grid ${best[0]}, ${fmtN(100 * ratio, 2)} % of the model size.` + (ratio > 0.05 ? " Above a few percent the linear (small displacement) answer is questionable." : ""),
        [{ label: `grid ${best[0]}`, kind: "grid", id: best[0] }], sc.id);
    }
    // stress and moment extremes along the elements
    let smax = null, mmax = null;
    for (const [eid, f] of Object.entries(sc.fields || {})) {
      f.smax.forEach((v, i) => { if (!smax || Math.abs(v) > Math.abs(smax[1])) smax = [+eid, v, f.s[i]]; });
      f.smin.forEach((v, i) => { if (!smax || Math.abs(v) > Math.abs(smax[1])) smax = [+eid, v, f.s[i]]; });
      for (const q of ["M1", "M2"]) f[q].forEach((v, i) => { if (!mmax || Math.abs(v) > Math.abs(mmax[1])) mmax = [+eid, v, f.s[i], q]; });
    }
    const elOf = (id) => r.model.elements.find((e) => e.eid === id) || {};
    const sref = fs / Math.max(...r.model.elements.map((e) => e.A || 0), 1e-300);
    if (smax && Math.abs(smax[1]) > 1e-9 * sref) add("info", "Peak stress", u.fmt("stress", smax[1]), `${tag}: element ${smax[0]} at x = ${u.fmt("length", smax[2])} from end A (${elOf(smax[0]).pts || elOf(smax[0]).type === "CROD" ? "axial and bending at the recovery points" : "axial only: no recovery points"}).`,
      [{ label: `element ${smax[0]}`, kind: "elem", id: smax[0] }], sc.id);
    if (mmax && Math.abs(mmax[1]) > 1e-9 * Math.max(fs * span, amax(A.slice(3)))) add("info", "Peak bending moment", u.fmt("moment", mmax[1]), `${tag}: ${mmax[3]} in element ${mmax[0]} at x = ${u.fmt("length", mmax[2])}. The maximum can be inside an element: the diagram is exact between the grids.`,
      [{ label: `element ${mmax[0]}`, kind: "elem", id: mmax[0] }], sc.id);
    // energy
    const tot = sc.eforces.reduce((s, e) => s + (e.energy || 0), 0);
    if (tot > 0 && sc.eforces.length >= 4) {
      const top = [...sc.eforces].sort((a, b) => b.energy - a.energy), share = top[0].energy / tot;
      if (share > 0.5) add("info", "Energy concentration", `${fmtN(100 * share, 3)} % in element ${top[0].eid}`,
        `${tag}: one element stores most of the strain energy: it governs the stiffness (and is the first candidate for mesh refinement or redesign).`,
        [{ label: `element ${top[0].eid}`, kind: "elem", id: top[0].eid }], sc.id);
    }
    if (Math.abs(sc.energy - sc.energy_exact) > 1e-6 * Math.abs(sc.energy_exact) && sc.energy_exact > 0)
      add("info", "Strain energy", u.fmt("energy", sc.energy_exact), `${tag}: ½uᵀKu = ${u.fmt("energy", sc.energy)} differs from the exact energy of the internal forces (distributed loads, Timoshenko shear): the difference is the work of the load between the grids.`, [], sc.id);
  }

  function modes(r, sc, u, add, tag) {
    const rigid = sc.eigen.filter((e) => Math.abs(e.eigenvalue) < 1e-6 * Math.max(...sc.eigen.map((x) => Math.abs(x.eigenvalue)), 1e-300));
    if (rigid.length) add(rigid.length > 6 ? "warn" : "info", "Rigid-body modes", `${rigid.length}`, `${tag}: zero-frequency modes (free-free model${rigid.length > 6 ? ", or a mechanism: more than 6 rigid modes" : ""}).`, [], sc.id);
    const first = sc.eigen.find((e) => !rigid.includes(e));
    if (first) add("info", "First elastic mode", u.fmt("frequency", first.cycles, 5), `${tag}: mode ${first.mode}. ${sc.eigen.length} root(s) extracted.`, [], sc.id);
    if (!r.model.mass.coupled) add("info", "Lumped mass", "COUPMASS off", `${tag}: Nastran's default lumped mass gives slightly low frequencies with coarse meshes. PARAM,COUPMASS,1 selects the consistent (coupled) mass.`, [], sc.id);
    for (let k = 1; k < sc.eigen.length; k++) {
      const a = sc.eigen[k - 1].cycles, b = sc.eigen[k].cycles;
      if (a > 0 && Math.abs(b - a) < 1e-4 * b) { add("info", "Repeated frequencies", `modes ${k} and ${k + 1}`, `${tag}: equal frequencies (symmetry). Their shapes are any combination of the two: do not compare them one by one with another code.`, [], sc.id); break; }
    }
  }

  function buckling(r, sc, u, add, tag) {
    const pos = sc.eigen.filter((e) => e.eigenvalue > 0), neg = sc.eigen.filter((e) => e.eigenvalue < 0);
    if (pos.length) {
      const l = pos[0].eigenvalue;
      add(l < 1 ? "bad" : l < 1.5 ? "warn" : "ok", "Buckling load factor", fmtN(l, 5),
        `${tag}: the load of subcase ${sc.statsub} times ${fmtN(l, 4)} buckles the structure (mode ${pos[0].mode}).` + (l < 1 ? " Below 1: the structure buckles under the applied load." : ""), [], sc.id);
    }
    if (neg.length) add("info", "Negative load factors", `${neg.length}`, `${tag}: buckling with the load reversed (factor ${fmtN(neg[0].eigenvalue, 4)}). They matter only if the load can change sign.`, [], sc.id);
  }

  return { compute };
})();
if (typeof module !== "undefined") module.exports = BDFInsights;
