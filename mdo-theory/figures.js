/* Interactive figures for "MDO (Part 1): theory". Vanilla JS, depends on ../mdo-common.js */
(function () {
  "use strict";
  const { C, el, slider, button, shell, Plot, magma, blues, eig2, solve } = MDO;
  const fx = (v, d = 2) => (v < 0 ? "−" : "") + Math.abs(v).toFixed(d);
  const status = (cls, text) => `<span class="status ${cls}">${text}</span>`;

  // ======================================================================== 1. quadratic form explorer
  (function () {
    const root = shell("fig-quad", "A quadratic form and its gradient",
      "Edit the four entries of <i>A</i>. The surface is <i>Q(x) = xᵀAx</i>; drag the point. The true gradient is <b>(A + Aᵀ)x</b>: it equals <b>2Ax</b> only when <i>A</i> is symmetric.");
    const ctr = el("div", { class: "controls" }, root);
    const A = { a: 2.0, b: 1.2, c: -0.4, d: 1.5 };  // [[a,b],[c,d]]
    const row = el("div", { class: "fig-row" }, root), cv = el("canvas", {}, row), side = el("div", { style: "min-width:230px;max-width:260px" }, row);
    const P = new Plot(cv, 430, 330, [-3, 3], [-2.3, 2.3], { l: 26, r: 8, t: 8, b: 24 });
    let p = [1.3, 0.9];
    const Q = (x, y) => A.a * x * x + (A.b + A.c) * x * y + A.d * y * y;
    const S = [];
    function draw() {
      P.clear();
      P.heat((x, y) => 0.5 + 0.5 * Math.tanh(Q(x, y) / 9), magma, 3);
      P.contour(Q, [-12, -8, -4, -2, 2, 4, 8, 12], "rgba(255,255,255,.35)", 1);
      P.contour(Q, [0], "#fff", 2.2);
      P.axes({ grid: false, xticks: [-2, 0, 2], yticks: [-2, 0, 2] });
      const g = [2 * A.a * p[0] + (A.b + A.c) * p[1], (A.b + A.c) * p[0] + 2 * A.d * p[1]];   // (A + A^T) p
      const nv = [2 * (A.a * p[0] + A.b * p[1]), 2 * (A.c * p[0] + A.d * p[1])];             // 2 A p
      const k = 0.18;
      P.clip(true);
      if (Math.hypot(nv[0] - g[0], nv[1] - g[1]) > 0.05) P.arrow(p[0], p[1], p[0] + k * nv[0], p[1] + k * nv[1], "rgba(255,255,255,.65)", 2);
      P.arrow(p[0], p[1], p[0] + k * g[0], p[1] + k * g[1], C.orange, 3);
      P.clip(false);
      P.dots([p[0]], [p[1]], "#fff", 5); P.dots([p[0]], [p[1]], C.ink, 2.5);
      const ev = eig2(A.a, (A.b + A.c) / 2, A.d);
      const cls = ev[0] > 1e-9 ? status("ok", "positive definite: a bowl") : ev[1] < -1e-9 ? status("bad", "negative definite: a dome") : ev[0] < -1e-9 ? status("warn", "indefinite: a saddle") : status("warn", "semi-definite: a valley");
      side.innerHTML = `<div class="readout" style="flex-direction:column;align-items:flex-start;gap:6px">
        <div>Q(p) = <span class="num">${fx(Q(p[0], p[1]))}</span> at p = (${fx(p[0])}, ${fx(p[1])})</div>
        <div><span class="legend-line" style="border-color:${C.orange}"></span>∇Q = (A+Aᵀ)p = <span class="num">(${fx(g[0])}, ${fx(g[1])})</span></div>
        <div><span class="legend-line" style="border-color:#bbb"></span>2Ap = <span class="num">(${fx(nv[0])}, ${fx(nv[1])})</span></div>
        <div>eigenvalues of ½(A+Aᵀ): <span class="num">${fx(ev[0])}, ${fx(ev[1])}</span></div><div>${cls}</div>
        <div class="caption-note">White line: Q = 0 (two lines for a saddle). The antisymmetric part of A never shows up in Q.</div></div>`;
    }
    const mk = (lab, key) => slider(ctr, lab, -3, 3, 0.1, A[key], v => fx(v, 1), v => { A[key] = v; draw(); });
    const sa = mk("A₁₁", "a"), sb = mk("A₁₂", "b"), sc = mk("A₂₁", "c"), sd = mk("A₂₂", "d");
    button(ctr, "Symmetrize", () => { const m = (A.b + A.c) / 2; sb.set(m); sc.set(m); });
    button(ctr, "Saddle", () => { sa.set(1.5); sb.set(0.5); sc.set(0.5); sd.set(-1.2); });
    P.onPointer((x, y) => { p = [Math.max(-2.9, Math.min(2.9, x)), Math.max(-2.2, Math.min(2.2, y))]; draw(); });
    draw();
  })();

  // ======================================================================== 2. Himmelblau: stationary points
  (function () {
    const root = shell("fig-himmelblau", "Where the gradient vanishes: Himmelblau's function",
      "Click anywhere to place a point. The readout gives the gradient, the Hessian eigenvalues and the verdict of the second-order conditions. Then let <b>gradient descent</b> or <b>Newton</b> run from that point.");
    const ctr = el("div", { class: "controls" }, root), row = el("div", { class: "fig-row" }, root), cv = el("canvas", {}, row), side = el("div", { style: "min-width:240px;max-width:270px" }, row);
    const P = new Plot(cv, 460, 400, [-5, 5], [-5, 5], { l: 30, r: 8, t: 8, b: 26 });
    const f = (x, y) => (x * x + y - 11) ** 2 + (x + y * y - 7) ** 2;
    const grad = (x, y) => [4 * x * (x * x + y - 11) + 2 * (x + y * y - 7), 2 * (x * x + y - 11) + 4 * y * (x + y * y - 7)];
    const hess = (x, y) => [12 * x * x + 4 * y - 42, 4 * x + 4 * y, 12 * y * y + 4 * x - 26];
    const classify = (x, y) => { const h = hess(x, y), ev = eig2(h[0], h[1], h[2]); return { ev, h, kind: ev[0] > 1e-9 ? "min" : ev[1] < -1e-9 ? "max" : ev[0] < -1e-9 ? "saddle" : "semi" }; };
    // stationary points by Newton from a few guesses
    const stat = [];
    [[3, 2], [-2.8, 3.1], [-3.8, -3.3], [3.6, -1.8], [-0.27, -0.92], [0.09, 2.88], [-3.07, -0.08], [3.39, 0.07], [-0.13, -1.95]].forEach(g => {
      let x = g[0], y = g[1];
      for (let i = 0; i < 40; i++) { const gr = grad(x, y), h = hess(x, y), d = solve([[h[0], h[1]], [h[1], h[2]]], [-gr[0], -gr[1]]); x += d[0]; y += d[1]; }
      stat.push([x, y, classify(x, y).kind]);
    });
    let p = [-1.5, -3.6], path = [], timer = null, lastMsg = "";
    function draw() {
      P.clear();
      P.heat((x, y) => Math.log(1 + f(x, y)) / Math.log(900), magma, 3);
      P.contour(f, [2, 10, 30, 70, 130, 250, 450, 700], "rgba(255,255,255,.3)", 1);
      P.axes({ grid: false, xticks: [-4, -2, 0, 2, 4], yticks: [-4, -2, 0, 2, 4] });
      const ctx = P.ctx;
      stat.forEach(s => { const px = P.X(s[0]), py = P.Y(s[1]); ctx.save(); ctx.lineWidth = 2; ctx.strokeStyle = "#fff";
        if (s[2] === "min") { ctx.fillStyle = C.navy; ctx.beginPath(); ctx.arc(px, py, 6, 0, 7); ctx.fill(); ctx.stroke(); }
        else if (s[2] === "max") { ctx.fillStyle = C.red; ctx.beginPath(); ctx.arc(px, py, 6, 0, 7); ctx.fill(); ctx.stroke(); }
        else { ctx.fillStyle = C.orange; ctx.beginPath(); ctx.moveTo(px, py - 7); ctx.lineTo(px + 7, py); ctx.lineTo(px, py + 7); ctx.lineTo(px - 7, py); ctx.closePath(); ctx.fill(); ctx.stroke(); } ctx.restore(); });
      if (path.length > 1) { P.line(path.map(q => q[0]), path.map(q => q[1]), "#fff", 2); P.dots(path.map(q => q[0]), path.map(q => q[1]), "#fff", 2); }
      const g = grad(p[0], p[1]), gn = Math.hypot(g[0], g[1]), k = Math.min(1.2, gn * 0.02) / (gn || 1);
      P.arrow(p[0], p[1], p[0] - k * g[0] * 8 / 8, p[1] - k * g[1], C.orange, 3);
      P.dots([p[0]], [p[1]], "#fff", 5); P.dots([p[0]], [p[1]], C.ink, 2.5);
      const c = classify(p[0], p[1]);
      const verdict = Math.hypot(g[0], g[1]) < 1e-3 ? (c.kind === "min" ? status("ok", "SOSC holds: strong local minimum") : c.kind === "max" ? status("bad", "local maximum") : c.kind === "saddle" ? status("warn", "saddle point") : status("warn", "inconclusive")) : status("warn", "∇f ≠ 0: FONC fails, not a stationary point");
      side.innerHTML = `<div class="readout" style="flex-direction:column;align-items:flex-start;gap:6px">
        <div>p = <span class="num">(${fx(p[0], 3)}, ${fx(p[1], 3)})</span>, f = <span class="num">${fx(f(p[0], p[1]), 3)}</span></div>
        <div>∇f = <span class="num">(${fx(g[0], 3)}, ${fx(g[1], 3)})</span>, ‖∇f‖ = <span class="num">${gn.toFixed(3)}</span></div>
        <div>Hessian eigenvalues: <span class="num">${fx(c.ev[0], 2)}, ${fx(c.ev[1], 2)}</span></div><div>${verdict}</div>
        <div>${lastMsg}</div>
        <div class="caption-note"><span class="legend-dot" style="background:${C.navy}"></span>4 minima &nbsp;<span class="legend-dot" style="background:${C.orange};border-radius:2px;transform:rotate(45deg)"></span>4 saddles &nbsp;<span class="legend-dot" style="background:${C.red}"></span>1 maximum. Orange arrow: −∇f.</div></div>`;
    }
    function stop() { if (timer) { clearInterval(timer); timer = null; } }
    function run(method) {
      stop(); path = [p.slice()]; let it = 0;
      timer = setInterval(() => {
        const g = grad(p[0], p[1]);
        if (Math.hypot(g[0], g[1]) < 1e-7 || it > 400 || Math.abs(p[0]) > 8 || Math.abs(p[1]) > 8) { stop(); lastMsg = `${method === "gd" ? "Gradient descent" : "Newton"}: ${it} iterations`; draw(); return; }
        let d;
        if (method === "gd") { d = [-g[0], -g[1]]; let t = 0.02; const f0 = f(p[0], p[1]); while (f(p[0] + t * d[0], p[1] + t * d[1]) > f0 - 1e-4 * t * (d[0] ** 2 + d[1] ** 2) && t > 1e-9) t *= 0.5; d = [t * d[0], t * d[1]]; }
        else { const h = hess(p[0], p[1]); d = solve([[h[0], h[1]], [h[1], h[2]]], [-g[0], -g[1]]); const n = Math.hypot(d[0], d[1]); if (n > 2) d = [d[0] * 2 / n, d[1] * 2 / n]; }
        p = [p[0] + d[0], p[1] + d[1]]; path.push(p.slice()); it++; lastMsg = `${method === "gd" ? "Gradient descent" : "Newton"}: iteration ${it}`; draw();
      }, 60);
    }
    button(ctr, "Gradient descent", () => run("gd")); button(ctr, "Newton", () => run("newton"));
    button(ctr, "Reset", () => { stop(); path = []; lastMsg = ""; p = [-1.5, -3.6]; draw(); });
    P.onPointer((x, y) => { stop(); path = []; lastMsg = ""; p = [Math.max(-4.9, Math.min(4.9, x)), Math.max(-4.9, Math.min(4.9, y))]; draw(); });
    draw();
  })();

  // ======================================================================== 3. sequential vs simultaneous
  (function () {
    const root = shell("fig-seq", "Why optimize simultaneously? Alternating optimization gets stuck",
      "Minimize <i>f = x₁² + x₂² + κ x₁x₂</i> subject to <i>x₁ + x₂ ≥ 2</i>. The sequential strategy optimizes one variable with the other frozen, alternately. Drag the start point; change κ.");
    const ctr = el("div", { class: "controls" }, root), row = el("div", { class: "fig-row" }, root), cv = el("canvas", {}, row), side = el("div", { style: "min-width:230px;max-width:260px" }, row);
    const P = new Plot(cv, 400, 400, [-1.6, 3.6], [-1.6, 3.6], { l: 30, r: 8, t: 8, b: 26 });
    let kap = 0, start = [3, 3], path = [[3, 3]], shown = 0, timer = null;
    const f = (x, y) => x * x + y * y + kap * x * y;
    function compute() {
      path = [start.slice()]; let x1 = start[0], x2 = start[1];
      for (let k = 0; k < 14; k++) { x1 = Math.max(-kap * x2 / 2, 2 - x2); path.push([x1, x2]); x2 = Math.max(-kap * x1 / 2, 2 - x1); path.push([x1, x2]); }
    }
    function draw() {
      P.clear(); const c = P.ctx;
      P.heat((x, y) => Math.min(1, Math.log(1 + Math.max(0, f(x, y)) ) / 3.2), blues, 3);
      P.contour(f, [0.5, 1, 2, 4, 6, 9, 13, 18], "rgba(31,59,115,.45)", 1);
      // infeasible side
      c.save(); c.beginPath(); c.rect(P.m.l, P.m.t, P.W - P.m.l - P.m.r, P.H - P.m.t - P.m.b); c.clip();
      c.fillStyle = "rgba(192,57,43,.13)"; c.beginPath(); c.moveTo(P.X(-1.6), P.Y(3.6)); c.lineTo(P.X(3.6), P.Y(-1.6)); c.lineTo(P.X(-1.6), P.Y(-1.6)); c.closePath(); c.fill();
      c.strokeStyle = C.red; c.lineWidth = 2; c.beginPath(); c.moveTo(P.X(-1.6), P.Y(3.6)); c.lineTo(P.X(3.6), P.Y(-1.6)); c.stroke(); c.restore();
      P.axes({ grid: false, xticks: [-1, 0, 1, 2, 3], yticks: [-1, 0, 1, 2, 3], xlabel: "x₁", ylabel: "x₂" });
      const pts = path.slice(0, shown + 1);
      if (pts.length > 1) P.line(pts.map(q => q[0]), pts.map(q => q[1]), C.orange, 2.5);
      P.dots(pts.map(q => q[0]), pts.map(q => q[1]), C.orange, 3);
      P.star(1, 1, C.green, 11); P.dots([start[0]], [start[1]], C.ink, 5);
      const cur = pts[pts.length - 1], fs = f(cur[0], cur[1]), fo = f(1, 1), done = shown >= path.length - 1;
      side.innerHTML = `<div class="readout" style="flex-direction:column;align-items:flex-start;gap:6px">
        <div><span class="legend-dot" style="background:${C.orange}"></span>sequential: x = <span class="num">(${fx(cur[0])}, ${fx(cur[1])})</span></div>
        <div>f = <span class="num">${fs.toFixed(3)}</span> ${done ? "(stopped)" : ""}</div>
        <div><span class="legend-dot" style="background:${C.green}"></span>simultaneous optimum: x = (1, 1), f = <span class="num">${fo.toFixed(3)}</span></div>
        <div>${done ? (fs - fo > 1e-3 ? status("bad", "suboptimal by " + (fs - fo).toFixed(3)) : status("ok", "reaches the optimum")) : status("warn", "iterating…")}</div>
        <div class="caption-note">Red region: infeasible. At the stopping point neither variable can move alone without violating the constraint, yet f still decreases <i>along</i> the constraint.</div></div>`;
    }
    function play() { if (timer) clearInterval(timer); compute(); shown = 0; draw(); timer = setInterval(() => { if (shown >= path.length - 1) { clearInterval(timer); timer = null; draw(); return; } shown++; draw(); }, 280); }
    slider(ctr, "κ", -1, 1, 0.1, 0, v => fx(v, 1), v => { kap = v; play(); });
    button(ctr, "Run sequential", play);
    P.onPointer((x, y) => { start = [Math.max(-1.4, Math.min(3.4, x)), Math.max(-1.4, Math.min(3.4, y))]; compute(); shown = 0; if (timer) { clearInterval(timer); timer = null; } draw(); });
    compute(); shown = path.length - 1; draw();
  })();

  // ======================================================================== 4. adjoint on a spring chain + OC
  (function () {
    const root = shell("fig-adjoint", "One solve, all the derivatives: the adjoint on a chain of springs",
      "Eight springs in series (stiffness <i>k = x<sup>3</sup></i>), loads on three nodes. Drag the bars to set the densities <i>x<sub>e</sub></i>. The gradient <b>−u<sup>T</sup>(∂K/∂x)u</b> needs a single solve; the dots are finite differences (2n solves).");
    const ctr = el("div", { class: "controls" }, root), cv = el("canvas", {}, root), out = el("div", { class: "readout" }, root);
    const n = 8, pe = 3, fvec = [0, 0, 0.5, 0, 0, 1, 0, 2];
    let x = new Array(n).fill(0.5), hist = [];
    function solveChain(x) {
      const K = Array.from({ length: n }, () => new Array(n).fill(0));
      for (let e = 0; e < n; e++) { const k = x[e] ** pe; K[e][e] += k; if (e > 0) { K[e - 1][e - 1] += k; K[e][e - 1] -= k; K[e - 1][e] -= k; } }
      const u = solve(K, fvec), el_ = u.map((v, i) => v - (i ? u[i - 1] : 0)); return { u, el: el_ };
    }
    const comp = x => { const s = solveChain(x); return fvec.reduce((a, f, i) => a + f * s.u[i], 0); };
    const adj = x => { const s = solveChain(x); return x.map((v, e) => -pe * Math.pow(v, pe - 1) * s.el[e] ** 2); };
    const fd = x => x.map((v, e) => { const h = 1e-6, a = x.slice(), b = x.slice(); a[e] += h; b[e] -= h; return (comp(a) - comp(b)) / (2 * h); });
    function oc(x, eta = 0.3) {
      const g = adj(x); let lo = 0, hi = 1e9, xn;
      for (let i = 0; i < 80; i++) { const lam = 0.5 * (lo + hi); xn = x.map((v, e) => Math.min(Math.min(v + 0.2, 1), Math.max(Math.max(v - 0.2, 1e-3), v * Math.pow(Math.max(-g[e], 1e-30) / lam, eta)))); if (xn.reduce((a, b) => a + b, 0) / n > 0.5) lo = lam; else hi = lam; }
      return xn;
    }
    const W = 640, H = 330, ctx = MDO.hidpi(cv, W, H); cv.style.maxWidth = "100%";
    const bx = e => 60 + e * 72, bw = 44;
    function draw() {
      ctx.clearRect(0, 0, W, H); const g = adj(x), g2 = fd(x), c = comp(x), err = Math.max(...g.map((v, i) => Math.abs(v - g2[i])));
      // chain
      ctx.strokeStyle = C.ink; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(14, 38); ctx.lineTo(14, 18); ctx.moveTo(14, 58); ctx.lineTo(14, 38); ctx.stroke();
      for (let e = 0; e < n; e++) { const x0 = e ? bx(e - 1) + bw / 2 : 14, x1 = bx(e) + bw / 2; ctx.strokeStyle = C.navy; ctx.lineWidth = 0.8 + 5 * x[e]; ctx.beginPath(); ctx.moveTo(x0, 38);
        for (let k = 1; k <= 6; k++) ctx.lineTo(x0 + (x1 - x0) * (k / 7), 38 + (k % 2 ? -8 : 8)); ctx.lineTo(x1, 38); ctx.stroke(); }
      for (let i = 0; i < n; i++) { ctx.fillStyle = C.ink; ctx.beginPath(); ctx.arc(bx(i) + bw / 2, 38, 4, 0, 7); ctx.fill(); if (fvec[i]) { ctx.strokeStyle = ctx.fillStyle = C.red; ctx.lineWidth = 2.5; const px = bx(i) + bw / 2, L = 14 + 14 * fvec[i]; ctx.beginPath(); ctx.moveTo(px, 38); ctx.lineTo(px, 38 + L + 8); ctx.stroke(); ctx.beginPath(); ctx.moveTo(px, 38 + L + 14); ctx.lineTo(px - 4, 38 + L + 6); ctx.lineTo(px + 4, 38 + L + 6); ctx.fill(); ctx.font = "11px sans-serif"; ctx.fillText("F=" + fvec[i], px + 6, 38 + L + 4); } }
      // density bars
      const y0 = 235, h1 = 100;
      ctx.font = "12px -apple-system,Helvetica,sans-serif"; ctx.fillStyle = C.ink; ctx.fillText("design xₑ (drag)", 4, 128);
      for (let e = 0; e < n; e++) { ctx.fillStyle = "#cfd8ea"; ctx.fillRect(bx(e), 135, bw, 78); ctx.fillStyle = C.navy; ctx.fillRect(bx(e), 135 + 78 * (1 - x[e]), bw, 78 * x[e]); ctx.fillStyle = C.ink; ctx.font = "11px sans-serif"; ctx.textAlign = "center"; ctx.fillText(x[e].toFixed(2), bx(e) + bw / 2, 227); ctx.textAlign = "left"; }
      ctx.font = "12px -apple-system,Helvetica,sans-serif"; ctx.fillStyle = C.ink; ctx.fillText("−dC/dxₑ: bars = adjoint, dots = finite differences", 4, 250);
      const gm = Math.max(...g.map(v => -v), 1e-9);
      for (let e = 0; e < n; e++) { const hh = 52 * (-g[e]) / gm; ctx.fillStyle = C.orange; ctx.fillRect(bx(e), 322 - hh, bw, hh); ctx.fillStyle = C.blue; ctx.beginPath(); ctx.arc(bx(e) + bw / 2, 322 - 52 * (-g2[e]) / gm, 4, 0, 7); ctx.fill(); }
      out.innerHTML = `<span>compliance C = <b class="num">${c.toFixed(2)}</b></span><span>mean density = <b class="num">${(x.reduce((a, b) => a + b, 0) / n).toFixed(3)}</b></span><span>max |adjoint − FD| = <b class="num">${err.toExponential(1)}</b></span><span>${hist.length ? "OC iterations: " + hist.length : ""}</span>`;
    }
    cv.style.cursor = "ns-resize";
    const setFromEvent = (ev) => { const r = cv.getBoundingClientRect(), sx = W / r.width, px = (ev.clientX - r.left) * sx, py = (ev.clientY - r.top) * (H / r.height); const e = Math.round((px - 60 - bw / 2) / 72); if (e < 0 || e >= n || py < 125 || py > 220) return; x[e] = Math.max(0.05, Math.min(1, 1 - (py - 135) / 78)); hist = []; draw(); };
    let down = false; cv.addEventListener("pointerdown", ev => { down = true; cv.setPointerCapture(ev.pointerId); setFromEvent(ev); }); cv.addEventListener("pointermove", ev => { if (down) setFromEvent(ev); }); cv.addEventListener("pointerup", () => down = false);
    button(ctr, "One OC step", () => { x = oc(x); hist.push(comp(x)); draw(); });
    let t = null;
    button(ctr, "Run OC", () => { if (t) clearInterval(t); let k = 0; t = setInterval(() => { x = oc(x); hist.push(comp(x)); draw(); if (++k >= 40) { clearInterval(t); t = null; } }, 90); });
    button(ctr, "Uniform", () => { x = new Array(n).fill(0.5); hist = []; draw(); });
    button(ctr, "Random", () => { x = x.map(() => 0.2 + 0.8 * Math.random()); hist = []; draw(); });
    draw();
  })();

  // ======================================================================== 5. MDA on the Gray two-discipline problem
  const disc2 = (y1, x) => { let y2 = 1; for (let i = 0; i < 50; i++) { const e = Math.exp(-y1 * y2), r = e - x * y2, dr = -y1 * e - x; y2 -= r / dr; if (Math.abs(r) < 1e-14) break; } return y2; };
  function mda(x, mode, maxit, tol) {
    let y1 = 1, y2 = 1; const hist = [], pts = [[y2, y1]];
    for (let k = 0; k < maxit; k++) {
      let n1, n2;
      if (mode === "jacobi") { n1 = y2 * y2; n2 = disc2(y1, x); } else { n1 = y2 * y2; n2 = disc2(n1, x); }
      const res = Math.abs(n1 - y1) + Math.abs(n2 - y2);
      if (mode === "gs") pts.push([y2, n1]); pts.push([n2, n1]);
      hist.push(res); y1 = n1; y2 = n2; if (!isFinite(res)) break; if (res < tol) break;
    }
    return { y1, y2, hist, pts, ok: hist[hist.length - 1] < tol };
  }
  (function () {
    const root = shell("fig-mda", "A multidisciplinary analysis: chasing the coupling",
      "Discipline 1 is explicit, <i>y₁ = y₂²</i>; discipline 2 is implicit, <i>exp(−y₁y₂) − x y₂ = 0</i>. Their curves cross at the consistent state. Fixed-point iteration zigzags between them; weak coupling converges quickly, strong coupling slowly or not at all.");
    const ctr = el("div", { class: "controls" }, root), row = el("div", { class: "fig-row" }, root), c1 = el("canvas", {}, row), c2 = el("canvas", {}, row), out = el("div", { class: "readout" }, root);
    const P1 = new Plot(c1, 330, 300, [0, 1.6], [0, 2.4], { l: 40, r: 8, t: 10, b: 36 }), P2 = new Plot(c2, 330, 300, [0, 120], [-10, 1], { l: 44, r: 8, t: 10, b: 36 });
    let x = 1.0, mode = "gs";
    function draw() {
      const g = mda(x, "gs", 120, 1e-10), j = mda(x, "jacobi", 120, 1e-10), cur = mode === "gs" ? g : j;
      P1.clear(); P1.axes({ xlabel: "y₂", ylabel: "y₁" });
      const ys2 = [], ys1 = []; for (let i = 0; i <= 100; i++) { const y2 = 0.02 + 1.58 * i / 100; ys2.push(y2); ys1.push(y2 * y2); }
      P1.clip(true); P1.line(ys2, ys1, C.green, 2.5);
      const a = [], b = []; for (let i = 1; i <= 200; i++) { const y2 = 1.6 * i / 200, y1 = -Math.log(x * y2) / y2; if (isFinite(y1) && y1 > 0 && y1 < 2.6) { a.push(y2); b.push(y1); } } P1.line(a, b, C.red, 2.5);
      P1.line(cur.pts.map(q => q[0]), cur.pts.map(q => q[1]), C.navy, 1.4); P1.dots(cur.pts.map(q => q[0]), cur.pts.map(q => q[1]), C.navy, 2.2);
      P1.clip(false);
      P1.text("D1: y₁ = y₂²", 1.0, 0.25, C.green, "left", "bold 12px sans-serif"); P1.text("D2: exp(−y₁y₂) = x y₂", 0.62, 2.12, C.red, "left", "bold 12px sans-serif");
      if (cur.ok) P1.star(cur.y2, cur.y1, C.ink, 9);
      P2.clear(); P2.axes({ xlabel: "iteration", ylabel: "log₁₀ residual", yticks: [-10, -8, -6, -4, -2, 0] });
      const lg = h => h.map(v => Math.max(-10, Math.log10(Math.max(v, 1e-30))));
      P2.clip(true); P2.line(j.hist.map((_, i) => i + 1), lg(j.hist), C.orange, 2.2); P2.line(g.hist.map((_, i) => i + 1), lg(g.hist), C.navy, 2.2); P2.clip(false);
      P2.text("Jacobi", 70, -2.0, C.orange, "left", "bold 12px sans-serif"); P2.text("Gauss–Seidel", 70, -3.0, C.navy, "left", "bold 12px sans-serif");
      const f = g.y1 * g.y1 - g.y2 + 3, nm = r => r.ok ? r.hist.length + " iterations" : "no convergence in 120";
      out.innerHTML = `<span>Gauss–Seidel: <b>${nm(g)}</b></span><span>Jacobi: <b>${nm(j)}</b></span><span>state y = (${g.y1.toFixed(4)}, ${g.y2.toFixed(4)}), f = ${f.toFixed(4)}</span>`;
    }
    slider(ctr, "x", 0.3, 3, 0.01, 1.0, v => v.toFixed(2), v => { x = v; draw(); });
    const bj = button(ctr, "show Gauss–Seidel path", () => { mode = "gs"; bj.classList.add("active"); bk.classList.remove("active"); draw(); }), bk = button(ctr, "show Jacobi path", () => { mode = "jacobi"; bk.classList.add("active"); bj.classList.remove("active"); draw(); });
    bj.classList.add("active"); draw();
  })();

  // ======================================================================== 6. all-in-one: the cost of nesting
  (function () {
    const root = shell("fig-aio", "All-in-one (MDF): every design point costs a full analysis",
      "The optimizer varies <i>x</i> only; for each trial value the whole MDA is solved. The curve is <i>f = y₁² − y₂ + 3</i> after convergence; the bars are the number of discipline sweeps needed. Run a golden-section search and count.");
    const ctr = el("div", { class: "controls" }, root), cv = el("canvas", {}, root), out = el("div", { class: "readout" }, root);
    const P = new Plot(cv, 640, 300, [0.3, 3], [2.4, 3.6], { l: 46, r: 46, t: 12, b: 36 });
    const fOf = x => { const r = mda(x, "gs", 500, 1e-10); return { f: r.y1 * r.y1 - r.y2 + 3, it: r.hist.length, ok: r.ok }; };
    const xs = [], fs = [], its = []; for (let i = 0; i <= 110; i++) { const x = 0.45 + (3 - 0.45) * i / 110; xs.push(x); const r = fOf(x); fs.push(r.f); its.push(r.it); }
    let evals = [], timer = null, sel = 1.0;
    function draw() {
      P.clear(); const c = P.ctx;
      P.axes({ xlabel: "design variable x", ylabel: "f after the MDA", yticks: [2.5, 2.8, 3.1, 3.4] });
      c.save(); c.fillStyle = "rgba(31,59,115,.15)"; xs.forEach((x, i) => { const h = Math.min(its[i], 250) / 250 * (P.H - P.m.t - P.m.b); c.fillRect(P.X(x) - 2, P.H - P.m.b - h, 4, h); }); c.restore();
      c.save(); c.fillStyle = C.navy; c.font = "11px sans-serif"; c.textAlign = "left"; c.fillText("sweeps per MDA →", P.W - P.m.r - 108, P.m.t + 10); c.restore();
      P.clip(true); P.line(xs, fs.map(v => Math.min(v, 3.6)), C.orange, 2.5); P.clip(false);
      evals.forEach((e, i) => { P.dots([e.x], [Math.min(e.f, 3.6)], C.navy, 4); });
      const r = fOf(sel); P.dots([sel], [r.f], C.red, 5);
      const tot = evals.reduce((a, e) => a + e.it, 0);
      out.innerHTML = `<span>x = <b>${sel.toFixed(2)}</b>: f = <b>${r.f.toFixed(3)}</b>, <b>${r.it}</b> sweeps${r.ok ? "" : " (not converged)"}</span><span>optimizer: <b>${evals.length}</b> MDAs, <b>${tot}</b> sweeps in total</span>`;
    }
    slider(ctr, "x", 0.45, 3, 0.01, 1.0, v => v.toFixed(2), v => { sel = v; draw(); });
    button(ctr, "Golden-section search", () => {
      if (timer) clearInterval(timer); evals = []; const gr = (Math.sqrt(5) - 1) / 2; let a = 0.45, b = 3, c = b - gr * (b - a), d = a + gr * (b - a); const ev = x => { const r = fOf(x); evals.push({ x, f: r.f, it: r.it }); return r.f; }; let fc = ev(c), fd = ev(d); draw();
      timer = setInterval(() => { if (b - a < 0.01) { clearInterval(timer); timer = null; sel = (a + b) / 2; draw(); return; } if (fc < fd) { b = d; d = c; fd = fc; c = b - gr * (b - a); fc = ev(c); } else { a = c; c = d; fc = fd; d = a + gr * (b - a); fd = ev(d); } sel = (a + b) / 2; draw(); }, 220);
    });
    draw();
  })();
})();
