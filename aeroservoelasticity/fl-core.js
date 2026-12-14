/* fl-core.js: shared helpers (copy of ../flutter-typical-section/figures.js; its figures are skipped when their containers are absent).
   Vanilla JS, no dependencies. Exposes small helpers as window.FL for Part 2. */
(function () {
  "use strict";
  const C = { cream: "#faf8f4", ink: "#1c1c1c", muted: "#7a7a7a", orange: "#e07b28",
    navy: "#1f3b73", green: "#2e8b57", red: "#c0392b", purple: "#7b3fa0", rule: "#e4e0d8", grid: "#ece8df" };
  const SVGNS = "http://www.w3.org/2000/svg";

  // ------------------------------------------------------------- DOM helpers
  function el(tag, attrs, parent) {
    const e = document.createElement(tag);
    for (const k in attrs || {}) {
      if (k === "html") e.innerHTML = attrs[k]; else if (k === "text") e.textContent = attrs[k]; else e.setAttribute(k, attrs[k]);
    }
    if (parent) parent.appendChild(e);
    return e;
  }
  function sv(tag, attrs, parent) {
    const e = document.createElementNS(SVGNS, tag);
    for (const k in attrs || {}) { if (k === "text") e.textContent = attrs[k]; else e.setAttribute(k, attrs[k]); }
    if (parent) parent.appendChild(e);
    return e;
  }
  function slider(parent, label, min, max, step, value, fmt, onInput) {
    const w = el("div", { class: "ctrl" }, parent);
    el("label", { html: label }, w);
    const r = el("input", { type: "range", min, max, step, value }, w);
    const v = el("span", { class: "val" }, w);
    const upd = () => { v.textContent = fmt(+r.value); onInput(+r.value); };
    r.addEventListener("input", upd);
    v.textContent = fmt(+value);
    return r;
  }
  function header(root, title, sub) {
    el("div", { class: "fig-title", text: title }, root);
    el("div", { class: "fig-sub", html: sub }, root);
  }

  // ------------------------------------------------------------- tiny SVG plot
  function Plot(parent, W, H, xr, yr, xl, yl, opts) {
    opts = opts || {};
    const m = { l: 48, r: 12, t: 10, b: 36 };
    const svg = sv("svg", { width: W, height: H, viewBox: `0 0 ${W} ${H}` }, parent);
    const P = { svg, xr, yr, W, H, m };
    P.x = v => m.l + (v - P.xr[0]) / (P.xr[1] - P.xr[0]) * (W - m.l - m.r);
    P.y = v => H - m.b - (v - P.yr[0]) / (P.yr[1] - P.yr[0]) * (H - m.t - m.b);
    const axes = sv("g", {}, svg);
    P.layer = sv("g", {}, svg);
    function nice(a, b, n) {
      const span = b - a, raw = span / n, mag = Math.pow(10, Math.floor(Math.log10(raw)));
      const st = [1, 2, 2.5, 5, 10].map(s => s * mag).find(s => span / s <= n) || raw;
      const out = []; for (let v = Math.ceil(a / st) * st; v <= b + 1e-9; v += st) out.push(+v.toFixed(10)); return out;
    }
    P.drawAxes = function () {
      while (axes.firstChild) axes.removeChild(axes.firstChild);
      nice(P.xr[0], P.xr[1], 6).forEach(v => {
        sv("line", { x1: P.x(v), x2: P.x(v), y1: m.t, y2: H - m.b, stroke: C.grid }, axes);
        sv("text", { x: P.x(v), y: H - m.b + 14, "text-anchor": "middle", "font-size": 10, fill: C.muted, text: +v.toPrecision(4) }, axes);
      });
      nice(P.yr[0], P.yr[1], 5).forEach(v => {
        sv("line", { x1: m.l, x2: W - m.r, y1: P.y(v), y2: P.y(v), stroke: C.grid }, axes);
        sv("text", { x: m.l - 5, y: P.y(v) + 3, "text-anchor": "end", "font-size": 10, fill: C.muted, text: +v.toPrecision(4) }, axes);
      });
      if (P.yr[0] < 0 && P.yr[1] > 0) sv("line", { x1: m.l, x2: W - m.r, y1: P.y(0), y2: P.y(0), stroke: C.muted, "stroke-width": 1 }, axes);
      sv("rect", { x: m.l, y: m.t, width: W - m.l - m.r, height: H - m.t - m.b, fill: "none", stroke: "#cfc8bb" }, axes);
      sv("text", { x: (W + m.l - m.r) / 2, y: H - 4, "text-anchor": "middle", "font-size": 11, fill: C.ink, text: xl }, axes);
      sv("text", { x: 12, y: (H - m.b + m.t) / 2, "text-anchor": "middle", "font-size": 11, fill: C.ink, transform: `rotate(-90 12 ${(H - m.b + m.t) / 2})`, text: yl }, axes);
    };
    P.clear = () => { while (P.layer.firstChild) P.layer.removeChild(P.layer.firstChild); };
    P.clip = (v, r) => Math.max(r[0], Math.min(r[1], v));
    P.line = function (pts, st) {
      let d = "", pen = false;
      pts.forEach(p => {
        const ok = p && isFinite(p[0]) && isFinite(p[1]) && p[1] >= P.yr[0] - 1e-9 && p[1] <= P.yr[1] + 1e-9 && p[0] >= P.xr[0] - 1e-9 && p[0] <= P.xr[1] + 1e-9;
        if (!ok) { pen = false; return; }
        d += (pen ? "L" : "M") + P.x(p[0]).toFixed(1) + "," + P.y(p[1]).toFixed(1); pen = true;
      });
      return sv("path", Object.assign({ d, fill: "none", stroke: C.navy, "stroke-width": 2 }, st || {}), P.layer);
    };
    P.dots = function (pts, st) {
      const g = sv("g", {}, P.layer);
      pts.forEach(p => {
        if (!p || !isFinite(p[0]) || !isFinite(p[1])) return;
        if (p[0] < P.xr[0] || p[0] > P.xr[1] || p[1] < P.yr[0] || p[1] > P.yr[1]) return;
        sv("circle", Object.assign({ cx: P.x(p[0]), cy: P.y(p[1]), r: 2, fill: C.navy }, st || {}), g);
      });
      return g;
    };
    P.vline = (x, st) => sv("line", Object.assign({ x1: P.x(x), x2: P.x(x), y1: m.t, y2: H - m.b, stroke: C.orange, "stroke-dasharray": "4 3" }, st || {}), P.layer);
    P.text = (x, y, t, st) => sv("text", Object.assign({ x: P.x(x), y: P.y(y), "font-size": 11, fill: C.ink, text: t }, st || {}), P.layer);
    P.drawAxes();
    return P;
  }

  // ------------------------------------------------------------- complex arithmetic
  const cx = (re, im) => ({ re, im: im || 0 });
  const cadd = (a, b) => cx(a.re + b.re, a.im + b.im);
  const csub = (a, b) => cx(a.re - b.re, a.im - b.im);
  const cmul = (a, b) => cx(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re);
  const cdiv = (a, b) => { const d = b.re * b.re + b.im * b.im; return cx((a.re * b.re + a.im * b.im) / d, (a.im * b.re - a.re * b.im) / d); };
  const cscale = (a, s) => cx(a.re * s, a.im * s);
  const cabs = a => Math.hypot(a.re, a.im);
  function csqrt(a) { const r = cabs(a); let re = Math.sqrt((r + a.re) / 2), im = Math.sqrt(Math.max(0, (r - a.re) / 2)); if (a.im < 0) im = -im; return cx(re, im); }

  // polynomial roots (Durand-Kerner), coefficients highest degree first, real
  function polyRoots(c) {
    const n = c.length - 1, a = c.map(v => v / c[0]);
    let z = []; for (let i = 0; i < n; i++) z.push(cx(Math.cos(2 * Math.PI * i / n + 0.4) * 1.3, Math.sin(2 * Math.PI * i / n + 0.4) * 1.3));
    for (let it = 0; it < 500; it++) {
      let delta = 0;
      for (let i = 0; i < n; i++) {
        let num = cx(1, 0); for (let k = 1; k <= n; k++) num = cadd(cmul(num, z[i]), cx(a[k], 0));
        let den = cx(1, 0); for (let j = 0; j < n; j++) if (j !== i) den = cmul(den, csub(z[i], z[j]));
        const d = cdiv(num, den); z[i] = csub(z[i], d); delta = Math.max(delta, cabs(d));
      }
      if (delta < 1e-13) break;
    }
    return z;
  }

  // ------------------------------------------------------------- Theodorsen (tabulated)
  function theo(k) {
    const T = window.THEO; if (k <= 0) return cx(1, 0);
    if (k >= T.k[T.k.length - 1]) return cx(T.F[T.F.length - 1], T.G[T.G.length - 1]);
    let lo = 0, hi = T.k.length - 1;
    if (k < T.k[0]) { const t = k / T.k[0]; return cx(1 + t * (T.F[0] - 1), t * T.G[0]); }
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (T.k[mid] > k) hi = mid; else lo = mid; }
    const t = (k - T.k[lo]) / (T.k[hi] - T.k[lo]);
    return cx(T.F[lo] + t * (T.F[hi] - T.F[lo]), T.G[lo] + t * (T.G[hi] - T.G[lo]));
  }

  // ------------------------------------------------------------- typical-section models
  function steadyRoots(U, p) {           // p: {xa, ra, R, a, mu}
    const f = 2 / p.mu, e = 0.5 + p.a, r2 = p.ra * p.ra;
    const A = r2 - p.xa * p.xa, B = r2 * (1 + p.R * p.R) - U * U * f * (e + p.xa), Cc = p.R * p.R * (r2 - U * U * f * e);
    const disc = B * B - 4 * A * Cc;
    let z1, z2;
    if (disc >= 0) { z1 = cx((-B + Math.sqrt(disc)) / (2 * A)); z2 = cx((-B - Math.sqrt(disc)) / (2 * A)); }
    else { z1 = cx(-B / (2 * A), Math.sqrt(-disc) / (2 * A)); z2 = cx(-B / (2 * A), -Math.sqrt(-disc) / (2 * A)); }
    return [csqrt(z1), csqrt(z2), cscale(csqrt(z1), -1), cscale(csqrt(z2), -1)];
  }
  function steadyCritical(p) {
    const f = 2 / p.mu, e = 0.5 + p.a, r2 = p.ra * p.ra, R2 = p.R * p.R, x = p.xa;
    const UD = e > 0 ? Math.sqrt(r2 / (f * e)) : Infinity;
    const qa = f * f * (e + x) * (e + x), qb = -2 * f * (r2 * (1 + R2) * (e + x) - 2 * R2 * e * (r2 - x * x)),
      qc = r2 * (r2 * (1 - R2) * (1 - R2) + 4 * R2 * x * x);
    const d = qb * qb - 4 * qa * qc; let UF = Infinity;
    if (d >= 0 && qa > 0) [(-qb - Math.sqrt(d)) / (2 * qa), (-qb + Math.sqrt(d)) / (2 * qa)].forEach(Q => { if (Q > 0 && Math.sqrt(Q) < UD && Math.sqrt(Q) < UF) UF = Math.sqrt(Q); });
    return { UF, UD };
  }
  // Theodorsen aero matrix A(k) (Nam & Kim)
  function Ak(k, a) {
    const Ck = theo(k), i = cx(0, 1);
    const Lh = csub(cx(1), cdiv(cscale(cmul(i, Ck), 2), cx(k)));
    const La = csub(csub(cx(0.5), cdiv(cmul(i, cadd(cx(1), cscale(Ck, 2))), cx(k))), cscale(Ck, 2 / (k * k)));
    const Mh = cx(0.5), Ma = cx(3 / 8, -1 / k), s = 0.5 + a;
    return [[Lh, csub(La, cscale(Lh, s))],
      [csub(Mh, cscale(Lh, s)), cadd(csub(Ma, cscale(cadd(La, Mh), s)), cscale(Lh, s * s))]];
  }
  function vg(p, ks) {
    const r2 = p.ra * p.ra, R2 = p.R * p.R, out = [];
    ks.forEach(k => {
      const A = Ak(k, p.a);
      // Z = K^-1 (M + A/mu)
      const m11 = cadd(cx(1), cscale(A[0][0], 1 / p.mu)), m12 = cadd(cx(p.xa), cscale(A[0][1], 1 / p.mu)),
        m21 = cadd(cx(p.xa), cscale(A[1][0], 1 / p.mu)), m22 = cadd(cx(r2), cscale(A[1][1], 1 / p.mu));
      const z11 = cscale(m11, 1 / R2), z12 = cscale(m12, 1 / R2), z21 = cscale(m21, 1 / r2), z22 = cscale(m22, 1 / r2);
      const tr = cadd(z11, z22), det = csub(cmul(z11, z22), cmul(z12, z21));
      const sq = csqrt(csub(cmul(tr, tr), cscale(det, 4)));
      [cscale(cadd(tr, sq), 0.5), cscale(csub(tr, sq), 0.5)].forEach((lam, j) => {
        if (lam.re <= 0) return;
        const W = 1 / Math.sqrt(lam.re); out.push({ k, j, U: W / k, W, g: lam.im / lam.re });
      });
    });
    return out;
  }
  function pk(p, Us) {
    const r2 = p.ra * p.ra, a = p.a, mu = p.mu;
    const Ma = [[1, -a], [-a, 1 / 8 + a * a]], CaNC = [[0, 1], [0, 0.5 - a]],
      CaC = [[2, 1 - 2 * a], [-(1 + 2 * a), -(0.5 - 2 * a * a)]], KaC = [[0, 1], [0, -(0.5 + a)]];
    const Ms = [[1, p.xa], [p.xa, r2]], Ks = [[p.R * p.R, 0], [0, r2]];
    // in-vacuo
    const A = r2 - p.xa * p.xa, B = -r2 * (1 + p.R * p.R), Cc = p.R * p.R * r2;
    const w2 = [(-B - Math.sqrt(B * B - 4 * A * Cc)) / (2 * A), (-B + Math.sqrt(B * B - 4 * A * Cc)) / (2 * A)];
    let guess = [cx(0, Math.sqrt(w2[0])), cx(0, Math.sqrt(w2[1]))];
    const res = [];
    Us.forEach(U => {
      const row = [];
      for (let j = 0; j < 2; j++) {
        let pp = guess[j];
        for (let it = 0; it < 60; it++) {
          const Om = Math.max(Math.abs(pp.im), 1e-3), Ck = theo(Om / U), F = Ck.re, G = Ck.im;
          const Mt = [[0, 0], [0, 0]], Ct = [[0, 0], [0, 0]], Kt = [[0, 0], [0, 0]];
          for (let r = 0; r < 2; r++) for (let c = 0; c < 2; c++) {
            Mt[r][c] = Ms[r][c] + Ma[r][c] / mu + U / mu * CaC[r][c] * G / Om;
            Ct[r][c] = U / mu * (CaNC[r][c] + CaC[r][c] * F) + 2 * U * U / mu * KaC[r][c] * G / Om;
            Kt[r][c] = Ks[r][c] + 2 * U * U / mu * KaC[r][c] * F;
          }
          // det(p^2 M + p C + K) quartic
          const a2 = (r, c) => [Mt[r][c], Ct[r][c], Kt[r][c]];
          const mulp = (x, y) => { const z = [0, 0, 0, 0, 0]; for (let i = 0; i < 3; i++) for (let k = 0; k < 3; k++) z[i + k] += x[i] * y[k]; return z; };
          const d1 = mulp(a2(0, 0), a2(1, 1)), d2 = mulp(a2(0, 1), a2(1, 0));
          const coeff = d1.map((v, i) => v - d2[i]);
          const rts = polyRoots(coeff);
          let best = rts[0]; rts.forEach(z => { if (cabs(csub(z, pp)) < cabs(csub(best, pp))) best = z; });
          const done = cabs(csub(best, pp)) < 1e-9; pp = it > 30 ? cscale(cadd(pp, best), 0.5) : best;
          if (done) break;
        }
        row.push(pp);
      }
      guess = row; res.push({ U, p: row });
    });
    return res;
  }
  window.FL = { C, el, sv, slider, header, Plot, cx, cadd, csub, cmul, cdiv, cscale, cabs, csqrt, polyRoots, theo, steadyRoots, steadyCritical, vg, pk };

  // ------------------------------------------------------------- airfoil drawing
  function airfoilPath(cxp, cyp, chord, alpha, a) {   // alpha nose up (radians), EA at x = a semi-chords
    const pts = [], n = 40, b = chord / 2;
    for (let i = 0; i <= n; i++) { const t = i / n * Math.PI; const x = -Math.cos(t); pts.push([x, 0.12 * (1 - x) * Math.sqrt(Math.max(0, 1 - x * x)) * 1.1]); }
    for (let i = n; i >= 0; i--) { const t = i / n * Math.PI; const x = -Math.cos(t); pts.push([x, -0.04 * (1 - x) * Math.sqrt(Math.max(0, 1 - x * x))]); }
    const ca = Math.cos(alpha), sa = Math.sin(alpha);
    return pts.map(([x, y], i) => {
      const X = (x - a) * b, Y = y * b;           // relative to EA
      const xr = X * ca + Y * sa, yr = -X * sa + Y * ca;   // nose up = leading edge (x<0) goes up
      return (i ? "L" : "M") + (cxp + xr).toFixed(1) + "," + (cyp - yr).toFixed(1);
    }).join("") + "Z";
  }

  // ============================================================= Figure 1: coalescence + animated section
  function figCoalescence() {
    const root = document.getElementById("fig-coalescence"); if (!root) return;
    header(root, "Two modes that meet", "Typical section with <b>steady</b> aerodynamics (μ = 10, r<sub>α</sub> = 0.5, R = 0.5, a = 0). Left: the eigenvalues as the airspeed grows. Right: the section oscillating in its least stable mode at the current speed.");
    const p = { xa: 0.05, ra: 0.5, R: 0.5, a: 0, mu: 10 };
    const row = el("div", { class: "fig-row" }, root);
    const left = el("div", {}, row), right = el("div", {}, row);
    const P = Plot(left, 360, 290, [-0.25, 0.25], [0, 1.15], "Re p (growth rate)", "Im p (ω/ω_α)");
    const W = 360, H = 290;
    const svg = sv("svg", { width: W, height: H, viewBox: `0 0 ${W} ${H}` }, right);
    sv("rect", { x: 0, y: 0, width: W, height: H, fill: "#fff", stroke: C.rule }, svg);
    sv("line", { x1: 20, x2: W - 20, y1: 150, y2: 150, stroke: C.rule, "stroke-dasharray": "3 3" }, svg);
    const flow = sv("g", {}, svg);
    for (let i = 0; i < 5; i++) sv("path", { d: `M10,${60 + i * 45} l26,0 m-6,-4 l6,4 l-6,4`, stroke: "#9db3d8", fill: "none", "stroke-width": 1.5 }, flow);
    const spring = sv("line", { x1: 0, y1: 0, x2: 0, y2: 0, stroke: C.muted, "stroke-width": 1.5 }, svg);
    const foil = sv("path", { fill: "#e9eef7", stroke: C.navy, "stroke-width": 1.8 }, svg);
    const ea = sv("circle", { r: 3.5, fill: C.orange }, svg);
    const trail = sv("path", { fill: "none", stroke: C.orange, "stroke-width": 1, opacity: 0.6 }, svg);
    const info = sv("text", { x: 14, y: H - 12, "font-size": 12, fill: C.ink }, svg);
    const controls = el("div", { class: "controls" }, root);
    const read = el("div", { class: "readout" }, root);
    let U = 0.8, crit, cur = null, t0 = performance.now(), hist = [];
    function compute() {
      crit = steadyCritical(p);
      P.clear();
      const Uend = Math.min(1.6, (isFinite(crit.UD) ? crit.UD : 1.6) * 1.02);
      const br = [[], []];
      for (let u = 0; u <= Uend; u += Uend / 300) {
        const r = steadyRoots(u, p).filter(z => z.im > -1e-12).sort((a, b) => b.im - a.im);
        r.slice(0, 2).forEach((z, j) => br[j].push([z.re, z.im]));
      }
      P.dots(br[0], { fill: C.navy, r: 1.3 }); P.dots(br[1], { fill: C.orange, r: 1.3 });
      const r = steadyRoots(U, p).filter(z => z.im >= -1e-12);
      r.forEach(z => sv("circle", { cx: P.x(P.clip(z.re, P.xr)), cy: P.y(P.clip(z.im, P.yr)), r: 6, fill: "none", stroke: C.red, "stroke-width": 2 }, P.layer));
      // least stable mode, eigenvector
      const all = steadyRoots(U, p); let z = all[0]; all.forEach(q => { if (q.re > z.re + 1e-12 || (Math.abs(q.re - z.re) < 1e-12 && q.im > z.im)) z = q; });
      if (z.im < 0) z = cx(z.re, -z.im);
      const p2 = cmul(z, z), f = 2 / p.mu, e = 0.5 + p.a;
      // (p^2 M + K - U^2 Ka) X = 0, first row: (p^2 + R^2) X_h + (p^2 x_a + U^2 f) X_a = 0
      const Xh = cdiv(cscale(cadd(cscale(p2, p.xa), cx(U * U * f)), -1), cadd(p2, cx(p.R * p.R)));
      cur = { p: z, Xh, Xa: cx(1, 0) };
      const phase = Math.atan2(Xh.im, Xh.re) * 180 / Math.PI;
      read.innerHTML = `<span>U<sub>F</sub> = <b class="num">${isFinite(crit.UF) ? crit.UF.toFixed(3) : "none"}</b></span>
        <span>U<sub>D</sub> = <b class="num">${isFinite(crit.UD) ? crit.UD.toFixed(3) : "∞"}</b></span>
        <span>phase(h/α) = <b class="num">${(Math.abs(z.re) < 1e-9 ? 0 : phase).toFixed(1)}°</b></span>
        <span class="status ${z.re > 1e-9 ? "bad" : "ok"}">${z.re > 1e-9 ? (Math.abs(z.im) < 1e-6 ? "DIVERGENCE" : "FLUTTER") : "stable (neutral)"}</span>`;
      t0 = performance.now(); hist = [];
    }
    slider(controls, "U", 0, 1.6, 0.005, U, v => v.toFixed(3), v => { U = v; compute(); });
    slider(controls, "x<sub>α</sub>", -0.2, 0.3, 0.005, p.xa, v => v.toFixed(3), v => { p.xa = v; compute(); });
    slider(controls, "R", 0.2, 0.95, 0.01, p.R, v => v.toFixed(2), v => { p.R = v; compute(); });
    compute();
    function frame(now) {
      if (cur && root.getBoundingClientRect().bottom > 0) {
        const omega = Math.max(cur.p.im, 0.05), tau = ((now - t0) / 1000) * 2.2;
        let gr = Math.exp(cur.p.re * tau); if (gr > 6) { t0 = now; gr = 1; hist = []; }
        const ph = cx(Math.cos(omega * tau), Math.sin(omega * tau));
        const amp = 0.14 * gr;
        const alpha = amp * ph.re;                                       // Re(Xa e^{i w t})
        const h = amp * cmul(cur.Xh, ph).re;                               // h/b
        const b = 120, cxp = 190, cyp = 150 + Math.max(-1.1, Math.min(1.1, h)) * b * 0.9;
        foil.setAttribute("d", airfoilPath(cxp, cyp, 2 * b, Math.max(-0.7, Math.min(0.7, alpha)), p.a));
        ea.setAttribute("cx", cxp); ea.setAttribute("cy", cyp);
        spring.setAttribute("x1", cxp); spring.setAttribute("x2", cxp); spring.setAttribute("y1", 22); spring.setAttribute("y2", cyp);
        hist.push([cxp + 120, cyp - Math.sin(-alpha) * 0]); if (hist.length > 1) {}
        info.textContent = `Re p = ${cur.p.re.toFixed(3)},  ω/ω_α = ${cur.p.im.toFixed(3)}`;
      }
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
    el("div", { class: "caption-note", html: "Drag U up to the coalescence: the two frequency branches meet, the mode shape becomes complex (plunge and pitch out of phase) and the oscillation grows. Move the CG forward (x<sub>α</sub> &lt; 0): flutter disappears and only divergence is left." }, root);
  }

  // ============================================================= Figure 2: work per cycle
  function figWork() {
    const root = document.getElementById("fig-work"); if (!root) return;
    header(root, "Where the energy comes from", "Harmonic pitch α = sin τ and plunge h = A sin(τ + ψ). The steady lift follows α; its work on the plunge over one cycle is W = π f A sin ψ.");
    const row = el("div", { class: "fig-row" }, root);
    const P = Plot(el("div", {}, row), 300, 270, [-1.3, 1.3], [-1.3, 1.3], "α / α₀", "h / (A b)");
    const P2 = Plot(el("div", {}, row), 360, 270, [0, 4 * Math.PI], [-1.6, 1.6], "τ = ω t", "signals");
    const controls = el("div", { class: "controls" }, root), read = el("div", { class: "readout" }, root);
    let psi = 0.5;
    function draw() {
      P.clear(); P2.clear();
      const ell = [], a = [], h = [], pw = []; let W = 0;
      for (let i = 0; i <= 400; i++) {
        const t = i / 400 * 4 * Math.PI, al = Math.sin(t), hh = Math.sin(t + psi), hd = Math.cos(t + psi);
        ell.push([al, hh]); a.push([t, al]); h.push([t, hh]); pw.push([t, al * hd]);
      }
      W = Math.PI * Math.sin(psi);
      P.line(ell, { stroke: W > 1e-6 ? C.red : W < -1e-6 ? C.green : C.navy, "stroke-width": 2.5, fill: W > 1e-6 ? "rgba(192,57,43,0.08)" : W < -1e-6 ? "rgba(46,139,87,0.08)" : "none" });
      sv("path", { d: `M${P.x(0)},${P.y(Math.sin(psi))} l0,0`, stroke: C.ink }, P.layer);
      P2.line(a, { stroke: C.navy }); P2.line(h, { stroke: C.orange }); P2.line(pw, { stroke: C.purple, "stroke-dasharray": "4 3", "stroke-width": 1.5 });
      P2.text(0.2, 1.42, "α", { fill: C.navy }); P2.text(0.8, 1.42, "h", { fill: C.orange }); P2.text(1.4, 1.42, "power ∝ α ḣ", { fill: C.purple });
      read.innerHTML = `<span>ψ = <b class="num">${(psi * 180 / Math.PI).toFixed(0)}°</b></span><span>W / (f A) = <b class="num">${W.toFixed(3)}</b></span>
      <span class="status ${W > 1e-6 ? "bad" : W < -1e-6 ? "ok" : "warn"}">${W > 1e-6 ? "air feeds the structure → amplification" : W < -1e-6 ? "structure feeds the air → damping" : "in phase: no net exchange"}</span>`;
    }
    slider(controls, "ψ", -Math.PI, Math.PI, 0.01, psi, v => (v * 180 / Math.PI).toFixed(0) + "°", v => { psi = v; draw(); });
    draw();
    el("div", { class: "caption-note", html: "The area of the Lissajous ellipse is the work per cycle. Zero area (straight line) = in-phase motion = no exchange: this is the situation below the flutter speed." }, root);
  }

  // ============================================================= Figure 3: Theodorsen
  function figTheodorsen() {
    const root = document.getElementById("fig-theodorsen"); if (!root) return;
    header(root, "The lift that lags", "Left: C(k) = F + iG in the complex plane. Right: lift coefficient of a flat plate pitching about mid-chord, α = α₀ sin ωt, at the selected reduced frequency (circulatory + apparent-mass parts).");
    const row = el("div", { class: "fig-row" }, root);
    const P = Plot(el("div", {}, row), 330, 270, [0.45, 1.02], [-0.21, 0.01], "F(k)", "G(k)");
    const P2 = Plot(el("div", {}, row), 330, 270, [-1.15, 1.15], [-8, 8], "α / α₀", "C_l / α₀");
    const controls = el("div", { class: "controls" }, root), read = el("div", { class: "readout" }, root);
    let k = 0.2, a = 0;
    const T = window.THEO, curve = T.k.map((kk, i) => [T.F[i], T.G[i]]);
    function draw() {
      P.clear(); P2.clear();
      P.line(curve, { stroke: C.navy });
      [0.05, 0.1, 0.2, 0.5, 1, 2].forEach(kk => { const c = theo(kk); sv("circle", { cx: P.x(c.re), cy: P.y(c.im), r: 2.5, fill: C.muted }, P.layer); P.text(c.re + 0.006, c.im - 0.006, "k=" + kk, { "font-size": 9, fill: C.muted }); });
      const c = theo(k);
      sv("line", { x1: P.x(1), y1: P.y(0), x2: P.x(c.re), y2: P.y(c.im), stroke: C.orange, "stroke-width": 1.5 }, P.layer);
      sv("circle", { cx: P.x(c.re), cy: P.y(c.im), r: 6, fill: C.orange }, P.layer);
      // hysteresis: Cl = Im[(2 pi C (1+(1/2-a) ik) + pi(ik - a (ik)^2)) e^{it}]
      const ik = cx(0, k);
      const circ = cscale(cmul(c, cadd(cx(1), cscale(ik, 0.5 - a))), 2 * Math.PI);
      const nc = cscale(csub(ik, cscale(cmul(ik, ik), a)), Math.PI);
      const amp = cadd(circ, nc), pts = [], st = [];
      for (let i = 0; i <= 200; i++) { const t = i / 200 * 2 * Math.PI; pts.push([Math.sin(t), amp.re * Math.sin(t) + amp.im * Math.cos(t)]); st.push([Math.sin(t), 2 * Math.PI * Math.sin(t)]); }
      P2.line(st, { stroke: C.muted, "stroke-dasharray": "4 3", "stroke-width": 1.5 });
      P2.line(pts, { stroke: C.orange, "stroke-width": 2.5, fill: "rgba(224,123,40,0.10)" });
      P2.text(-1.05, 7, "steady 2πα", { fill: C.muted, "font-size": 10 });
      read.innerHTML = `<span>k = <b class="num">${k.toFixed(3)}</b></span><span>|C| = <b class="num">${cabs(c).toFixed(3)}</b></span>
      <span>lag = <b class="num">${(-Math.atan2(c.im, c.re) * 180 / Math.PI).toFixed(2)}°</b></span><span>wake wavelength = <b class="num">${(2 * Math.PI / k).toFixed(1)} b</b></span>`;
    }
    slider(controls, "k", 0.01, 2, 0.005, k, v => v.toFixed(3), v => { k = v; draw(); });
    slider(controls, "a", -1, 1, 0.05, a, v => v.toFixed(2), v => { a = v; draw(); });
    draw();
  }

  // ============================================================= Figure 4: V-g vs p-k
  function figVgPk() {
    const root = document.getElementById("fig-vgpk"); if (!root) return;
    header(root, "Two ways to find the flutter point", "Typical section with Theodorsen aerodynamics. Dots: V-g method (required damping g, parametrised by k). Lines: p-k method (approximate true damping, tracked in U). Defaults: the book example (μ = 20, x<sub>α</sub> = 0.2, r<sub>α</sub> = 0.5, R = 0.3, a = −0.1).");
    const row = el("div", { class: "fig-row" }, root);
    const P1 = Plot(el("div", {}, row), 360, 280, [0, 3], [0, 1.6], "U = V/(b ω_α)", "ω / ω_α");
    const P2 = Plot(el("div", {}, row), 360, 280, [0, 3], [-1.0, 0.8], "U = V/(b ω_α)", "g");
    const controls = el("div", { class: "controls" }, root), read = el("div", { class: "readout" }, root);
    const p = { mu: 20, xa: 0.2, ra: 0.5, R: 0.3, a: -0.1 };
    let pending = null;
    function compute() {
      P1.clear(); P2.clear();
      const ks = []; for (let i = 0; i < 260; i++) ks.push(3.0 * Math.pow(0.006, i / 259));
      const V = vg(p, ks);
      const col = j => j ? C.orange : C.navy;
      [0, 1].forEach(j => {
        const pts = V.filter(o => o.j === j);
        P1.dots(pts.map(o => [o.U, o.W]), { fill: col(j), r: 1.6, opacity: 0.55 });
        P2.dots(pts.map(o => [o.U, o.g]), { fill: col(j), r: 1.6, opacity: 0.55 });
      });
      const Us = []; for (let u = 0.02; u <= 3.0001; u += 0.02) Us.push(u);
      const R = pk(p, Us);
      let UF = null, UD = null, WF = null;
      [0, 1].forEach(j => {
        const fr = R.map(o => [o.U, Math.abs(o.p[j].im)]), gg = R.map(o => [o.U, Math.abs(o.p[j].im) > 1e-3 ? 2 * o.p[j].re / Math.abs(o.p[j].im) : (o.p[j].re > 0 ? 9 : -9)]);
        P1.line(fr, { stroke: col(j) }); P2.line(gg, { stroke: col(j) });
        for (let i = 1; i < R.length; i++) {
          const a0 = R[i - 1].p[j], a1 = R[i].p[j];
          if (a0.re <= 0 && a1.re > 0) {
            const t = -a0.re / (a1.re - a0.re), u = R[i - 1].U + t * (R[i].U - R[i - 1].U);
            if (Math.abs(a1.im) > 0.02) { if (UF === null || u < UF) { UF = u; WF = Math.abs(a0.im + t * (a1.im - a0.im)); } }
            else if (UD === null || u < UD) UD = u;
            break;
          }
        }
      });
      if (UF) { P1.vline(UF); P2.vline(UF); }
      if (UD) { P1.vline(UD, { stroke: C.purple }); P2.vline(UD, { stroke: C.purple }); }
      read.innerHTML = `<span>flutter U<sub>F</sub> = <b class="num">${UF ? UF.toFixed(3) : "> 3"}</b>${WF ? `, ω/ω<sub>α</sub> = <b class="num">${WF.toFixed(3)}</b>` : ""}</span>
        <span>divergence U<sub>D</sub> = <b class="num">${UD ? UD.toFixed(3) : "> 3"}</b></span>`;
    }
    const later = () => { if (pending) cancelAnimationFrame(pending); pending = requestAnimationFrame(compute); };
    slider(controls, "μ", 5, 60, 1, p.mu, v => v.toFixed(0), v => { p.mu = v; later(); });
    slider(controls, "x<sub>α</sub>", -0.1, 0.4, 0.01, p.xa, v => v.toFixed(2), v => { p.xa = v; later(); });
    slider(controls, "R", 0.1, 0.9, 0.01, p.R, v => v.toFixed(2), v => { p.R = v; later(); });
    slider(controls, "a", -0.6, 0.3, 0.01, p.a, v => v.toFixed(2), v => { p.a = v; later(); });
    compute();
    el("div", { class: "caption-note", html: "Both methods cross g = 0 at the same speed (orange dashed line): Theodorsen is exact for harmonic motion. Elsewhere the V-g curves only show the damping that <i>would be needed</i>; they may even fold back. The purple line is divergence (a p-k root reaching zero frequency)." }, root);
  }

  function boot() { figCoalescence(); figWork(); figTheodorsen(); figVgPk(); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
})();
