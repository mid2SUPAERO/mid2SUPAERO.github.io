/* Interactive figures for "MDO (Part 2): aerostructural application". Vanilla JS; needs ../mdo-common.js and data.js (window.MDO2). */
(function () {
  "use strict";
  const { C, el, slider, button, shell, Plot, magma, blues, solve } = MDO;
  const D = window.MDO2, PR = D.params;
  const fx = (v, d = 2) => (v < 0 ? "−" : "") + Math.abs(v).toFixed(d);
  const status = (cls, text) => `<span class="status ${cls}">${text}</span>`;
  const N = 10, NT = 4, DEG = Math.PI / 180;

  // ====================================================================== reduced wing model (JS port of wing.py)
  function chordOf(b) { return PR.S_REF / b; }
  function build(b, tsec) {
    const s = b / 2, dy = s / N, c = chordOf(b);
    const yn = [], yc = [];
    for (let k = 0; k <= N; k++) yn.push(s * k / N);
    for (let e = 0; e < N; e++) yc.push(0.5 * (yn[e] + yn[e + 1]));
    // downwash influence matrix (horseshoe vortices, symmetric wing)
    const W = [];
    for (let i = 0; i < N; i++) { W.push([]); for (let j = 0; j < N; j++) {
      const y1 = yn[j], y2 = yn[j + 1], yi = yc[i];
      W[i].push(((1 / (yi - y1) - 1 / (yi - y2)) + (1 / (yi + y2) - 1 / (yi + y1))) / (4 * Math.PI)); } }
    const A = W.map((row, i) => row.map((w, j) => (i === j ? 1 : 0) + 0.5 * PR.A2D * c * w));
    // element thickness by linear interpolation of the NT control values
    const tel = [];
    for (let e = 0; e < N; e++) { const ye = (e + 0.5) / N, j = Math.min(Math.floor(ye * (NT - 1)), NT - 2), w = (ye - j / (NT - 1)) * (NT - 1); tel.push(tsec[j] * (1 - w) + tsec[j + 1] * w); }
    const n2 = 2 * (N + 1), K = Array.from({ length: n2 }, () => new Array(n2).fill(0));
    for (let e = 0; e < N; e++) {
      const EI = PR.E_MOD * (PR.WBOX_C * c * Math.pow(PR.HBOX_C * c, 2) / 2) * tel[e], L = dy, k = EI / Math.pow(L, 3);
      const m = [[12, 6 * L, -12, 6 * L], [6 * L, 4 * L * L, -6 * L, 2 * L * L], [-12, -6 * L, 12, -6 * L], [6 * L, 2 * L * L, -6 * L, 4 * L * L]];
      for (let a = 0; a < 4; a++) for (let q = 0; q < 4; q++) K[2 * e + a][2 * e + q] += k * m[a][q];
    }
    const Kr = K.slice(2).map(r => r.slice(2));
    return { b, s, dy, c, yn, yc, W, A, Kr, tel, tsec };
  }
  const vrhs = (M, alpha, twist, d) => {
    const th = [0]; for (let k = 0; k < N; k++) th.push(d[2 * k + 1]);
    return M.yc.map((y, e) => 0.5 * PR.A2D * M.c * PR.V * (alpha + twist * y / M.s - Math.tan(PR.SWEEP) * 0.5 * (th[e] + th[e + 1])));
  };
  const loadq = (M, Gam) => {
    const q = new Array(2 * (N + 1)).fill(0);
    for (let e = 0; e < N; e++) { const F = PR.RHO * PR.V * Gam[e] * M.dy; q[2 * e] += F / 2; q[2 * e + 1] += F * M.dy / 12; q[2 * e + 2] += F / 2; q[2 * e + 3] -= F * M.dy / 12; }
    return q.slice(2);
  };
  const solveAero = (M, alpha, twist, d) => solve(M.A, vrhs(M, alpha, twist, d));
  const solveStruct = (M, Gam) => solve(M.Kr, loadq(M, Gam));
  const norm = (v) => Math.sqrt(v.reduce((s, x) => s + x * x, 0));
  const sub = (a, b) => a.map((x, i) => x - b[i]);
  const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
  function outputs(M, alpha, twist, Gam, d) {
    let L = 0, Di = 0, Ws = 0;
    for (let i = 0; i < N; i++) { L += 2 * PR.RHO * PR.V * Gam[i] * M.dy; let w = 0; for (let j = 0; j < N; j++) w += M.W[i][j] * Gam[j]; Di += 2 * PR.RHO * w * Gam[i] * M.dy;
      Ws += PR.G * PR.RHO_M * PR.KNS * 2 * 2 * PR.WBOX_C * M.c * M.tel[i] * M.dy; }
    const Dr = Di + 0.5 * PR.RHO * PR.V * PR.V * PR.S_REF * PR.CD0, Wt = PR.W0 + Ws;
    const th = [0]; for (let k = 0; k < N; k++) th.push(d[2 * k + 1]);
    const sigma = []; for (let e = 0; e < N; e++) sigma.push(PR.E_MOD * (PR.HBOX_C * M.c / 2) * (th[e + 1] - th[e]) / M.dy);
    const f = Wt * (Math.exp(PR.RANGE * PR.SFC * Dr / (PR.V * L)) - 1);
    const defl = [0]; for (let k = 0; k < N; k++) defl.push(d[2 * k]);
    return { L, Di, D: Dr, Ws, W: Wt, f, sigma, sr: sigma.map(x => 2.5 * Math.abs(x) / PR.SIG_Y), defl };
  }
  // Newton: the residual is linear in the states, so one linear solve of the full 3N x 3N system is exact.
  function newton(M, alpha, twist) {
    const n = 3 * N, J = Array.from({ length: n }, () => new Array(n).fill(0)), rhs = new Array(n).fill(0);
    // r1 = A Gam - v(d) ; r2 = K d - q(Gam). Columns by unit states (linearity).
    const res = (u) => { const G = u.slice(0, N), d = u.slice(N), v = vrhs(M, alpha, twist, d), q = loadq(M, G), r = [];
      for (let i = 0; i < N; i++) { let s = 0; for (let j = 0; j < N; j++) s += M.A[i][j] * G[j]; r.push(s - v[i]); }
      for (let i = 0; i < 2 * N; i++) { let s = 0; for (let j = 0; j < 2 * N; j++) s += M.Kr[i][j] * d[j]; r.push(s - q[i]); } return r; };
    const r0 = res(new Array(n).fill(0));
    for (let i = 0; i < n; i++) { const e = new Array(n).fill(0); e[i] = 1; const r = res(e); for (let k = 0; k < n; k++) J[k][i] = r[k] - r0[k]; rhs[i] = -r0[i]; }
    const u = solve(J, rhs); return { Gam: u.slice(0, N), d: u.slice(N), J };
  }
  function iterate(M, alpha, twist, kind, maxit) {
    let d = new Array(2 * N).fill(0), Gam = new Array(N).fill(0), hist = [], om = 1, rprev = null;
    for (let k = 0; k < maxit; k++) {
      let dn, Gn;
      if (kind === "jacobi") { Gn = solveAero(M, alpha, twist, d); dn = solveStruct(M, Gam); }
      else { Gn = solveAero(M, alpha, twist, d); dn = solveStruct(M, Gn); }
      const r = sub(dn, d), rel = norm(sub(Gn, Gam).concat(r)) / (norm(Gn.concat(dn)) + 1e-300); hist.push(rel);
      if (kind === "aitken") {
        if (rprev) { const dr = sub(r, rprev); om = -om * dot(rprev, dr) / dot(dr, dr); }
        dn = d.map((x, i) => x + om * r[i]); rprev = r;
      }
      Gam = Gn; d = dn;
      if (!(rel > 1e-11) || rel > 1e6) break;
    }
    if (kind !== "jacobi") Gam = solveAero(M, alpha, twist, d);
    return { Gam, d, hist };
  }
  function trim(M, twist) {   // L - W is affine in alpha: two evaluations give the exact root
    const g = (a) => { const s = newton(M, a, twist), o = outputs(M, a, twist, s.Gam, s.d); return o.L - o.W; };
    const g0 = g(0.0), g1 = g(0.1); return -g0 * 0.1 / (g1 - g0);
  }

  // ====================================================================== 1. wing MDA explorer
  (function () {
    const root = shell("fig-mda-wing", "One wing, two disciplines, one fixed point",
      "Move the sliders and watch the coupled solution change. The wing twists back under load (washout, through the sweep), which unloads the tip, which changes the loads again. Three fixed-point solvers chase that loop; <b>Newton</b> solves the whole linear system once.");
    const ctr = el("div", { class: "controls" }, root);
    const st = { alpha: 9.03, twist: 0, t: 28 };
    const row = el("div", { class: "fig-row" }, root);
    const c1 = el("canvas", {}, row), c2 = el("canvas", {}, row), c3 = el("canvas", {}, row);
    const out = el("div", { class: "readout" }, root);
    const P1 = new Plot(c1, 300, 230, [0, 1], [0, 1.25], { l: 38, r: 8, t: 10, b: 36 });
    const P2 = new Plot(c2, 300, 230, [0, 1], [0, 1.6], { l: 42, r: 8, t: 10, b: 36 });
    const P3 = new Plot(c3, 330, 230, [0, 60], [-11, 1], { l: 40, r: 8, t: 10, b: 36 });
    function draw() {
      const b = 28, M = build(b, [st.t * 1e-3, st.t * 1e-3, st.t * 1e-3, st.t * 1e-3]), a = st.alpha * DEG, tw = st.twist * DEG;
      const nw = newton(M, a, tw), o = outputs(M, a, tw, nw.Gam, nw.d);
      const rig = solveAero(M, a, tw, new Array(2 * N).fill(0)), orig = outputs(M, a, tw, rig, new Array(2 * N).fill(0));
      const eta = M.yc.map(y => y / M.s), G0 = Math.max(...nw.Gam);
      // --- loading
      P1.clear(); P1.axes({ xlabel: "y / (b/2)", ylabel: "Γ / Γmax (loading)", xticks: [0, .25, .5, .75, 1], yticks: [0, .5, 1] });
      const ell = Array.from({ length: 41 }, (_, i) => i / 40);
      P1.line(ell, ell.map(x => Math.sqrt(1 - x * x)), "#bbb", 1.5, [4, 3]);
      const Gr = Math.max(...rig);
      P1.line([0].concat(eta), [rig[0] / Gr * Gr / G0].concat(rig.map(g => g / G0)), C.blue, 1.5, [2, 2]);
      P1.line([0].concat(eta), [nw.Gam[0] / G0].concat(nw.Gam.map(g => g / G0)), C.orange, 2.5);
      P1.dots(eta, nw.Gam.map(g => g / G0), C.orange, 2.5);
      P1.text("elliptical", 0.52, 0.45, "#999"); P1.text("rigid wing", 0.05, 0.12, C.blue); P1.text("flexible wing", 0.05, 0.03, C.orange);
      // --- deflection
      P2.clear(); const wmax = Math.max(1.6, ...o.defl) * 1; P2.yr = [0, Math.ceil(Math.max(1.0, ...o.defl) * 2) / 2 + 0.5];
      P2.axes({ xlabel: "y / (b/2)", ylabel: "deflection w [m]", xticks: [0, .25, .5, .75, 1] });
      P2.line(M.yn.map(y => y / M.s), M.yn.map(() => 0), "#bbb", 1.5, [4, 3]);
      P2.line(M.yn.map(y => y / M.s), o.defl, C.navy, 2.5); P2.dots(M.yn.map(y => y / M.s), o.defl, C.navy, 2.5);
      P2.text("tip: " + fx(o.defl[N]) + " m", 0.06, o.defl[N] * 0.93 + 0.02, C.navy);
      // --- convergence
      const hj = iterate(M, a, tw, "jacobi", 60).hist, hg = iterate(M, a, tw, "gs", 60).hist, ha = iterate(M, a, tw, "aitken", 60).hist;
      const lg = h => h.map(v => Math.max(-11, Math.min(1, Math.log10(Math.max(v, 1e-300)))));
      P3.clear(); P3.axes({ xlabel: "iteration", ylabel: "log₁₀ relative change", xticks: [0, 15, 30, 45, 60], yticks: [-10, -8, -6, -4, -2, 0] });
      P3.line(hj.map((_, i) => i + 1), lg(hj), C.blue, 2); P3.line(hg.map((_, i) => i + 1), lg(hg), C.green, 2); P3.line(ha.map((_, i) => i + 1), lg(ha), C.purple, 2);
      P3.dots([1], [-11], C.red, 4); P3.text("Newton: 1 solve", 3, -10.4, C.red);
      P3.text("Jacobi", 34, -2.1, C.blue); P3.text("Gauss–Seidel", 34, -3.0, C.green); P3.text("Gauss–Seidel + Aitken", 34, -3.9, C.purple);
      const conv = (h) => h[h.length - 1] < 1e-9 ? h.length + " it." : status("bad", "no convergence");
      const sr = Math.max(...o.sr), tipLoss = (1 - o.L / orig.L) * 100;
      out.innerHTML = `<div>L = <span class="num">${(o.L / 1e3).toFixed(0)} kN</span>, W = <span class="num">${(o.W / 1e3).toFixed(0)} kN</span> &nbsp;${Math.abs(o.L - o.W) < 0.01 * o.W ? status("ok", "≈ level flight") : status("warn", "L ≠ W")}</div>
        <div>L/D = <span class="num">${(o.L / o.D).toFixed(1)}</span></div>
        <div>lift lost to flexibility: <span class="num">${tipLoss.toFixed(1)} %</span></div>
        <div>stress ratio (max, 2.5 g): <span class="num">${sr.toFixed(2)}</span> ${sr > 1 ? status("bad", "yields") : status("ok", "ok")}</div>
        <div>iterations: Jacobi <span class="num">${conv(hj)}</span>, G-S <span class="num">${conv(hg)}</span>, + Aitken <span class="num">${conv(ha)}</span></div>`;
    }
    slider(ctr, "α", 2, 14, 0.1, st.alpha, v => v.toFixed(1) + "°", v => { st.alpha = v; draw(); });
    const sTw = slider(ctr, "twist", -6, 6, 0.1, st.twist, v => v.toFixed(1) + "°", v => { st.twist = v; draw(); });
    const sT = slider(ctr, "skin t", 8, 40, 0.5, st.t, v => v.toFixed(1) + " mm", v => { st.t = v; draw(); });
    const sA = ctr.querySelector("input");
    button(ctr, "Trim α (L = W)", () => {
      const M = build(28, new Array(4).fill(st.t * 1e-3)), a = trim(M, st.twist * DEG) / DEG;
      st.alpha = Math.max(2, Math.min(14, a)); sA.value = st.alpha; sA.dispatchEvent(new Event("input"));
    });
    draw();
  })();

  // ====================================================================== 2. coupled vs uncoupled derivatives
  (function () {
    const root = shell("fig-derivs", "Total derivatives of the fuel burn: coupled, finite-difference, feed-forward",
      "Sensitivity of the fuel burn to each design variable at the baseline design (28 m span, 28 mm skins, α trimmed). The <b>coupled adjoint</b> agrees with finite differences; dropping the two coupling blocks of the Jacobian (a feed-forward shortcut) does not.");
    const names = [["α", "kg / deg", D.derivs.coupled[0] * DEG, D.derivs.uncoupled[0] * DEG, D.derivs.fd[0] * DEG],
      ["span b", "kg / m", D.derivs.coupled[1], D.derivs.uncoupled[1], D.derivs.fd[1]],
      ["tip twist θ", "kg / deg", D.derivs.coupled[2] * DEG, D.derivs.uncoupled[2] * DEG, D.derivs.fd[2] * DEG]];
    for (let k = 0; k < 4; k++) names.push(["skin t" + (k + 1), "kg / mm", D.derivs.coupled[3 + k] * 1e-3, D.derivs.uncoupled[3 + k] * 1e-3, D.derivs.fd[3 + k] * 1e-3]);
    const tbl = el("table", { class: "summary-table", style: "font-size:13px;margin-top:10px" }, root);
    tbl.innerHTML = `<tr><th>variable</th><th>coupled (adjoint)</th><th>finite diff.</th><th>feed-forward</th><th>error of feed-forward</th><th style="width:34%"></th></tr>`;
    names.forEach(r => {
      const [nm, unit, cp, un, fd] = r, mx = Math.max(Math.abs(cp), Math.abs(un), Math.abs(fd)) || 1, err = 100 * (un - cp) / Math.abs(cp);
      const bar = (v, col) => `<div style="height:7px;margin:2px 0;background:${col};width:${(100 * Math.abs(v) / mx).toFixed(1)}%;opacity:.85"></div>`;
      const tr = el("tr", {}, tbl);
      tr.innerHTML = `<td><b>${nm}</b> <span style="color:#999">[${unit}]</span></td><td class="num">${fx(cp, 2)}</td><td class="num">${fx(fd, 2)}</td><td class="num">${fx(un, 2)}</td>
        <td class="num" style="color:${Math.abs(err) > 10 ? C.red : C.muted}">${(err > 0 ? "+" : "") + err.toFixed(0)} %</td><td>${bar(cp, C.navy)}${bar(un, C.orange)}</td>`;
    });
    el("div", { class: "caption-note", html: `<span class="legend-line" style="border-color:${C.navy}"></span>coupled &nbsp; <span class="legend-line" style="border-color:${C.orange}"></span>feed-forward. Bars are scaled within each row. Negative: more of that variable burns less fuel. The derivative with respect to the tip twist is off by a factor of three, enough to send an optimizer the wrong way.` }, root);
  })();

  // ====================================================================== 3. baseline vs optimized wing
  (function () {
    const root = shell("fig-optwing", "The optimized wing (MDF, 4 thickness stations, span free)",
      "Baseline: 28 m span, 28 mm skins everywhere. Optimized: the optimizer lengthens the wing, thins the outer skins until the stress constraint is active all along the span, and washes the tip out.");
    const ctr = el("div", { class: "controls" }, root); let mode = "both";
    const bs = [["both", "Both"], ["base", "Baseline"], ["opt", "Optimized"]].map(([k, t]) => { const b = button(ctr, t, () => { mode = k; bs.forEach(x => x.classList.remove("active")); b.classList.add("active"); draw(); }); if (k === mode) b.classList.add("active"); return b; });
    const row = el("div", { class: "fig-row" }, root), mk = (w) => el("canvas", {}, row);
    const c1 = mk(), c2 = mk(), c3 = mk(), out = el("div", { class: "readout", style: "flex-direction:column;align-items:flex-start;gap:3px" }, root);
    const P1 = new Plot(c1, 248, 220, [0, 1], [0, 32], { l: 38, r: 8, t: 10, b: 36 });
    const P2 = new Plot(c2, 248, 220, [0, 1], [0, 1.7], { l: 40, r: 8, t: 10, b: 36 });
    const P3 = new Plot(c3, 248, 220, [0, 1], [0, Math.ceil(Math.max(...D.optimized.defl, ...D.baseline.defl) * 2) / 2], { l: 40, r: 8, t: 10, b: 36 });
    const B = D.baseline, O = D.optimized;
    const step = (x, y) => { const X = [], Y = []; const n = y.length, h = 1 / n; for (let i = 0; i < n; i++) { X.push(i * h, (i + 1) * h); Y.push(y[i], y[i]); } return [X, Y]; };
    function draw() {
      const show = (k) => mode === "both" || mode === k;
      P1.clear(); P1.axes({ xlabel: "y / (b/2)", ylabel: "skin thickness [mm]", xticks: [0, .25, .5, .75, 1] });
      [["base", B, C.blue], ["opt", O, C.orange]].forEach(([k, d, col]) => { if (show(k)) { const [X, Y] = step(d.yc_s, d.t_mm); P1.line(X, Y, col, 2.5); } });
      P2.clear(); P2.axes({ xlabel: "y / (b/2)", ylabel: "Γ / Γroot", xticks: [0, .25, .5, .75, 1], yticks: [0, .5, 1, 1.5] });
      const ell = Array.from({ length: 41 }, (_, i) => i / 40); P2.line(ell, ell.map(x => Math.sqrt(1 - x * x)), "#bbb", 1.5, [4, 3]);
      [["base", B, C.blue], ["opt", O, C.orange]].forEach(([k, d, col]) => { if (show(k)) P2.line(d.yc_s, d.loading, col, 2.5); });
      P2.text("elliptical", 0.55, 0.45, "#999");
      P3.clear(); P3.axes({ xlabel: "y / (b/2)", ylabel: "deflection [m]", xticks: [0, .25, .5, .75, 1] });
      [["base", B, C.blue], ["opt", O, C.orange]].forEach(([k, d, col]) => { if (show(k)) P3.line(d.yn_s, d.defl, col, 2.5); });
      const rowf = (nm, f) => `<div><b>${nm}</b>: ` + (show("base") ? `<span class="num" style="color:${C.blue}">${f(B)}</span>` : "") + (mode === "both" ? " → " : "") + (show("opt") ? `<span class="num" style="color:${C.orange}">${f(O)}</span>` : "") + `</div>`;
      out.innerHTML = rowf("fuel burn", d => d.fuel_kg.toFixed(0) + " kg") + rowf("wing structural mass", d => d.Ws_kg.toFixed(0) + " kg") + rowf("span", d => d.b.toFixed(1) + " m") +
        rowf("induced drag", d => (d.Di / 1e3).toFixed(2) + " kN") + rowf("L/D", d => d.LD.toFixed(1)) + rowf("trimmed α / tip twist", d => d.alpha.toFixed(1) + "° / " + d.twist.toFixed(1) + "°") +
        `<div class="caption-note">The optimum has a <em>lower</em> L/D than the baseline (27.0 vs 29.0): the objective is fuel burn, not L/D. A lighter wing wins.</div>`;
    }
    draw();
  })();

  // ====================================================================== 4. span study
  (function () {
    const root = shell("fig-span", "Why not a longer wing? The span trade-off",
      "Each point is a complete optimization (thicknesses, twist, α) at a fixed span. A longer span cuts induced drag but needs a heavier wing; the best compromise sits where the two effects balance.");
    const ctr = el("div", { class: "controls" }, root), row = el("div", { class: "fig-row" }, root), mk = () => el("canvas", {}, row), out = el("div", { class: "readout" }, root);
    const c1 = mk(), c2 = mk(), c3 = mk(), S = D.span;
    const P1 = new Plot(c1, 248, 220, [19, 41], [1850, 2250], { l: 46, r: 8, t: 10, b: 36 });
    const P2 = new Plot(c2, 248, 220, [19, 41], [0, 11000], { l: 46, r: 8, t: 10, b: 36 });
    const P3 = new Plot(c3, 248, 220, [19, 41], [1.4, 2.8], { l: 40, r: 8, t: 10, b: 36 });
    const ib = S.fuel.indexOf(Math.min(...S.fuel));
    let sel = 28;
    const interp = (arr, b) => { const i = Math.max(0, Math.min(S.b.length - 2, Math.floor((b - S.b[0]) / 2))), w = (b - S.b[i]) / 2; return arr[i] * (1 - w) + arr[i + 1] * w; };
    function draw() {
      P1.clear(); P1.axes({ xlabel: "span b [m]", ylabel: "fuel burn [kg]", xticks: [20, 25, 30, 35, 40] }); P1.line(S.b, S.fuel, C.navy, 2.5); P1.dots(S.b, S.fuel, C.navy, 3);
      P1.star(S.b[ib], S.fuel[ib], C.red); P1.dots([sel], [interp(S.fuel, sel)], C.orange, 6);
      P2.clear(); P2.axes({ xlabel: "span b [m]", ylabel: "wing structural mass [kg]", xticks: [20, 25, 30, 35, 40] }); P2.line(S.b, S.Ws, C.orange, 2.5); P2.dots(S.b, S.Ws, C.orange, 3); P2.dots([sel], [interp(S.Ws, sel)], C.navy, 6);
      P3.clear(); const di = S.Di.map(v => v / 1e3); P3.axes({ xlabel: "span b [m]", ylabel: "induced drag [kN]", xticks: [20, 25, 30, 35, 40] }); P3.line(S.b, di, C.green, 2.5); P3.dots(S.b, di, C.green, 3); P3.dots([sel], [interp(di, sel)], C.navy, 6);
      out.innerHTML = `<div>b = <span class="num">${sel.toFixed(1)} m</span></div><div>fuel <span class="num">${interp(S.fuel, sel).toFixed(0)} kg</span></div><div>Ws <span class="num">${interp(S.Ws, sel).toFixed(0)} kg</span></div><div>Di <span class="num">${(interp(S.Di, sel) / 1e3).toFixed(2)} kN</span></div>
        <div>best: <span class="num">${S.b[ib]} m</span> (grid) — the full optimizer, with span free, finds <span class="num">${D.optimized.b.toFixed(1)} m</span></div>`;
    }
    slider(ctr, "span", 20, 40, 0.5, sel, v => v.toFixed(1) + " m", v => { sel = v; draw(); });
    draw();
  })();

  // ====================================================================== 5. sequential vs simultaneous on the wing
  (function () {
    const Q = D.seq;
    const root = shell("fig-seq-wing", "Sequential design versus MDO on the wing",
      "Two design variables on a 28 m wing: tip twist θ (aerodynamics) and a uniform skin thickness t (structures), with α trimmed. Colour is the fuel burn; the black line is the stress limit (feasible above it). The orange path is a designer alternating between the aerodynamic and the structural optimum.");
    const ctr = el("div", { class: "controls" }, root), row = el("div", { class: "fig-row" }, root), cv = el("canvas", {}, row), side = el("div", { style: "min-width:230px;max-width:280px" }, row);
    const P = new Plot(cv, 460, 360, [-9, 3], [12, 40], { l: 44, r: 8, t: 10, b: 38 });
    let k = Q.path.length - 1, showMdo = true;
    const nT = Q.th.length, nM = Q.t_mm.length;
    const bil = (g, x, y) => { const fi = (x - Q.th[0]) / (Q.th[nT - 1] - Q.th[0]) * (nT - 1), fj = (y - Q.t_mm[0]) / (Q.t_mm[nM - 1] - Q.t_mm[0]) * (nM - 1);
      const i = Math.max(0, Math.min(nT - 2, Math.floor(fi))), j = Math.max(0, Math.min(nM - 2, Math.floor(fj))), u = fi - i, v = fj - j;
      return g[j][i] * (1 - u) * (1 - v) + g[j][i + 1] * u * (1 - v) + g[j + 1][i] * (1 - u) * v + g[j + 1][i + 1] * u * v; };
    const fmin = Math.min(...Q.fuel.flat()), fmax = 3000;
    const fuelAt = (x, y) => bil(Q.fuel, x, y), strAt = (x, y) => bil(Q.stress, x, y);
    const base = document.createElement("canvas"); let baseDone = false;
    function draw() {
      P.clear();
      P.heat((x, y) => (Math.min(fuelAt(x, y), fmax) - fmin) / (fmax - fmin), blues, 3);
      P.contour(fuelAt, [2300, 2400, 2500, 2600, 2700, 2800], "rgba(255,255,255,.35)", 1);
      P.contour(strAt, [1.0], "#111", 2.4);
      P.axes({ xlabel: "tip twist θ [deg]", ylabel: "skin thickness t [mm]", grid: false, xticks: [-8, -6, -4, -2, 0, 2], yticks: [15, 20, 25, 30, 35, 40] });
      const px = Q.path.slice(0, k + 1).map(p => p[0]), py = Q.path.slice(0, k + 1).map(p => p[1]);
      P.line(px, py, C.orange, 2.2); P.dots(px, py, C.orange, 3);
      P.dots([px[k]], [py[k]], "#fff", 6); P.dots([px[k]], [py[k]], C.orange, 3.6);
      if (showMdo) { P.star(Q.mdo[0], Q.mdo[1], C.red, 11); P.text("MDO", Q.mdo[0] + 0.25, Q.mdo[1] - 0.6, C.red, "left", "bold 12px sans-serif"); }
      P.text("infeasible (yields)", -8.8, 13.4, "#fff"); P.text("feasible", 0.0, 38.6, "#444");
      const cur = fuelAt(px[k], py[k]);
      side.innerHTML = `<div class="readout" style="flex-direction:column;align-items:flex-start;gap:6px">
        <div>step <span class="num">${k}</span> of ${Q.path.length - 1}: ${k % 2 === 1 ? "aerodynamics moves θ" : k === 0 ? "start" : "structures resizes t"}</div>
        <div>θ = <span class="num">${fx(px[k])}°</span>, t = <span class="num">${py[k].toFixed(1)} mm</span></div>
        <div>fuel burn <span class="num">${cur.toFixed(0)} kg</span></div>
        <div>MDO optimum: θ = <span class="num">${fx(Q.mdo[0])}°</span>, t = <span class="num">${Q.mdo[1].toFixed(1)} mm</span>, fuel <span class="num">${Q.mdo_fuel.toFixed(0)} kg</span></div>
        <div>sequential end point: fuel <span class="num">${Q.seq_fuel.toFixed(0)} kg</span> &nbsp; ${status("bad", "+" + (100 * (Q.seq_fuel / Q.mdo_fuel - 1)).toFixed(1) + " %")}</div>
        <div class="caption-note">Each step is optimal for one discipline given the other, and the process still stalls on the stress limit. From there, neither team can improve alone; moving the twist and the thickness together along the limit lowers the fuel burn further.</div></div>`;
    }
    slider(ctr, "step", 0, Q.path.length - 1, 1, k, v => String(v), v => { k = v; draw(); });
    button(ctr, "Show MDO optimum", () => { showMdo = !showMdo; draw(); });
    draw();
  })();
})();
