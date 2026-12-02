/* fem.js — a small Q8 plane-stress finite element solver and the interactive figures of
   "The Finite Element Method, step by step". Vanilla JS, no dependencies.
   The numerics mirror notebooks/q8fem.py exactly (same numbering, same loads, same recovery). */
(function () {
  "use strict";

  // ============================================================== numerics
  const GAUSS = {
    1: [[0], [2]],
    2: [[-0.5773502691896257, 0.5773502691896257], [1, 1]],
    3: [[-0.7745966692414834, 0, 0.7745966692414834], [0.5555555555555556, 0.8888888888888888, 0.5555555555555556]],
    4: [[-0.8611363115940526, -0.3399810435848563, 0.3399810435848563, 0.8611363115940526],
        [0.3478548451374538, 0.6521451548625461, 0.6521451548625461, 0.3478548451374538]],
    5: [[-0.906179845938664, -0.5384693101056831, 0, 0.5384693101056831, 0.906179845938664],
        [0.2369268850561891, 0.4786286704993665, 0.5688888888888889, 0.4786286704993665, 0.2369268850561891]],
  };
  const XIN = [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, -1], [1, 0], [0, 1], [-1, 0]];
  const RING = [0, 4, 1, 5, 2, 6, 3, 7];

  function shapeQ8(xi, eta) {
    const N = new Array(8), dN = new Array(8);
    for (let i = 0; i < 8; i++) {
      const a = XIN[i][0], b = XIN[i][1];
      if (i < 4) {
        N[i] = 0.25 * (1 + a * xi) * (1 + b * eta) * (a * xi + b * eta - 1);
        dN[i] = [0.25 * a * (1 + b * eta) * (2 * a * xi + b * eta), 0.25 * b * (1 + a * xi) * (a * xi + 2 * b * eta)];
      } else if (a === 0) {
        N[i] = 0.5 * (1 - xi * xi) * (1 + b * eta);
        dN[i] = [-xi * (1 + b * eta), 0.5 * b * (1 - xi * xi)];
      } else {
        N[i] = 0.5 * (1 + a * xi) * (1 - eta * eta);
        dN[i] = [0.5 * a * (1 - eta * eta), -eta * (1 + a * xi)];
      }
    }
    return { N, dN };
  }
  function Dmat(E, nu) {
    const c = E / (1 - nu * nu);
    return [[c, c * nu, 0], [c * nu, c, 0], [0, 0, c * (1 - nu) / 2]];
  }
  function jac(xy, dN) {
    const J = [[0, 0], [0, 0]];
    for (let i = 0; i < 8; i++) { J[0][0] += dN[i][0] * xy[i][0]; J[0][1] += dN[i][0] * xy[i][1]; J[1][0] += dN[i][1] * xy[i][0]; J[1][1] += dN[i][1] * xy[i][1]; }
    return J;
  }
  function Bmat(xy, xi, eta) {
    const { N, dN } = shapeQ8(xi, eta);
    const J = jac(xy, dN), det = J[0][0] * J[1][1] - J[0][1] * J[1][0];
    const iJ = [[J[1][1] / det, -J[0][1] / det], [-J[1][0] / det, J[0][0] / det]];
    const B = [new Float64Array(16), new Float64Array(16), new Float64Array(16)];
    for (let i = 0; i < 8; i++) {
      const dx = iJ[0][0] * dN[i][0] + iJ[0][1] * dN[i][1];
      const dy = iJ[1][0] * dN[i][0] + iJ[1][1] * dN[i][1];
      B[0][2 * i] = dx; B[1][2 * i + 1] = dy; B[2][2 * i] = dy; B[2][2 * i + 1] = dx;
    }
    return { B, det, N };
  }
  function keQ8(xy, D, t, ngp = 3) {
    const [g, w] = GAUSS[ngp];
    const K = Array.from({ length: 16 }, () => new Float64Array(16));
    for (let a = 0; a < ngp; a++) for (let b = 0; b < ngp; b++) {
      const { B, det } = Bmat(xy, g[a], g[b]);
      const f = det * t * w[a] * w[b];
      const DB = [0, 1, 2].map((r) => { const row = new Float64Array(16); for (let c = 0; c < 16; c++) row[c] = D[r][0] * B[0][c] + D[r][1] * B[1][c] + D[r][2] * B[2][c]; return row; });
      for (let i = 0; i < 16; i++) for (let j = 0; j < 16; j++) K[i][j] += (B[0][i] * DB[0][j] + B[1][i] * DB[1][j] + B[2][i] * DB[2][j]) * f;
    }
    return K;
  }
  function meshQ8(L, h, nx, ny) {
    const idx = new Map(), nodes = [];
    for (let lev = 0; lev <= 2 * ny; lev++) {
      const y = -h / 2 + (lev * h) / (2 * ny);
      for (let c = 0; c <= 2 * nx; c += lev % 2 === 0 ? 1 : 2) { idx.set(lev + "," + c, nodes.length); nodes.push([(c * L) / (2 * nx), y]); }
    }
    const el = [];
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const b = 2 * j, m = b + 1, tp = b + 2, l = 2 * i, c = l + 1, r = l + 2, I = (a, q) => idx.get(a + "," + q);
      el.push([I(b, l), I(b, r), I(tp, r), I(tp, l), I(b, c), I(m, r), I(tp, c), I(m, l)]);
    }
    return { nodes, el };
  }
  const xyOf = (nodes, c) => c.map((n) => nodes[n]);
  const edofs = (c) => c.flatMap((n) => [2 * n, 2 * n + 1]);

  function tipShearLoads(nodes, el, P, h, t) {
    const f = new Float64Array(2 * nodes.length);
    const [g, w] = GAUSS[3];
    for (const c of el) {
      const side = [c[0], c[7], c[3]];
      if (!side.every((n) => Math.abs(nodes[n][0]) < 1e-12)) continue;
      const ys = side.map((n) => nodes[n][1]);
      for (let k = 0; k < 3; k++) {
        const s = g[k], Ns = [s * (s - 1) / 2, 1 - s * s, s * (s + 1) / 2];
        const y = Ns[0] * ys[0] + Ns[1] * ys[1] + Ns[2] * ys[2];
        const dyds = (s - 0.5) * ys[0] - 2 * s * ys[1] + (s + 0.5) * ys[2];
        const tau = (3 * P) / (2 * h * t) * (1 - (4 * y * y) / (h * h));
        for (let q = 0; q < 3; q++) f[2 * side[q] + 1] += -Ns[q] * tau * t * dyds * w[k];
      }
    }
    return f;
  }

  // banded Cholesky solve of K u = f with homogeneous Dirichlet dofs
  function solveFE(P0) {
    const { L, h, t, E, nu, P, nx, ny } = P0;
    const t0 = performance.now();
    const { nodes, el } = meshQ8(L, h, nx, ny);
    const n = 2 * nodes.length, D = Dmat(E, nu);
    const fixed = new Uint8Array(n);
    nodes.forEach((p, i) => { if (Math.abs(p[0] - L) < 1e-12) { fixed[2 * i] = 1; fixed[2 * i + 1] = 1; } });
    let bw = 0;
    for (const c of el) { const d = edofs(c); bw = Math.max(bw, Math.max(...d) - Math.min(...d)); }
    const W = bw + 1, A = new Float64Array(n * W);
    const KE = el.map((c) => keQ8(xyOf(nodes, c), D, t, 3));
    el.forEach((c, e) => {
      const d = edofs(c), K = KE[e];
      for (let i = 0; i < 16; i++) for (let j = 0; j < 16; j++) {
        const I = d[i], J = d[j];
        if (J > I || fixed[I] || fixed[J]) continue;
        A[I * W + (I - J)] += K[i][j];
      }
    });
    for (let i = 0; i < n; i++) if (fixed[i]) A[i * W] = 1;
    const f = tipShearLoads(nodes, el, P, h, t);
    const b = Float64Array.from(f, (v, i) => (fixed[i] ? 0 : v));
    // Cholesky in place
    for (let j = 0; j < n; j++) {
      const iMax = Math.min(n - 1, j + bw);
      for (let i = j; i <= iMax; i++) {
        let s = A[i * W + (i - j)];
        for (let m = Math.max(0, i - bw); m < j; m++) s -= A[i * W + (i - m)] * A[j * W + (j - m)];
        if (i === j) A[j * W] = Math.sqrt(s); else A[i * W + (i - j)] = s / A[j * W];
      }
    }
    const y = new Float64Array(n);
    for (let i = 0; i < n; i++) { let s = b[i]; for (let m = Math.max(0, i - bw); m < i; m++) s -= A[i * W + (i - m)] * y[m]; y[i] = s / A[i * W]; }
    const u = new Float64Array(n);
    for (let i = n - 1; i >= 0; i--) { let s = y[i]; for (let m = i + 1; m <= Math.min(n - 1, i + bw); m++) s -= A[m * W + (m - i)] * u[m]; u[i] = s / A[i * W]; }
    // reactions = internal forces - external forces on fixed dofs
    const fint = new Float64Array(n);
    el.forEach((c, e) => { const d = edofs(c), ue = d.map((q) => u[q]), K = KE[e]; for (let i = 0; i < 16; i++) { let s = 0; for (let j = 0; j < 16; j++) s += K[i][j] * ue[j]; fint[d[i]] += s; } });
    let Rx = 0, Ry = 0; for (let i = 0; i < n; i++) if (fixed[i]) { if (i % 2) Ry += fint[i] - f[i]; else Rx += fint[i] - f[i]; }
    // stresses at 2x2 Gauss points, extrapolation, averaging
    const a = 1 / Math.sqrt(3), gp = [[-a, -a], [a, -a], [a, a], [-a, a]];
    const Sgp = el.map((c) => { const xy = xyOf(nodes, c), ue = edofs(c).map((q) => u[q]); return gp.map(([s1, s2]) => { const { B } = Bmat(xy, s1, s2); const eps = [0, 1, 2].map((r) => B[r].reduce((acc, v, k) => acc + v * ue[k], 0)); return [0, 1, 2].map((r) => D[r][0] * eps[0] + D[r][1] * eps[1] + D[r][2] * eps[2]); }); });
    const r3 = Math.sqrt(3), Nb = (r, s) => [(1 - r) * (1 - s) / 4, (1 + r) * (1 - s) / 4, (1 + r) * (1 + s) / 4, (1 - r) * (1 + s) / 4];
    const Ex = [[-r3, -r3], [r3, -r3], [r3, r3], [-r3, r3]].map(([r, s]) => Nb(r, s));
    const Snod = Sgp.map((S) => {
      const out = Ex.map((row) => [0, 1, 2].map((k) => row.reduce((acc, v, g2) => acc + v * S[g2][k], 0)));
      [[0, 1], [1, 2], [2, 3], [3, 0]].forEach(([p, q]) => out.push([0, 1, 2].map((k) => 0.5 * (out[p][k] + out[q][k]))));
      return out;
    });
    const acc = nodes.map(() => [0, 0, 0]), cnt = new Float64Array(nodes.length);
    el.forEach((c, e) => c.forEach((nn, k) => { for (let q = 0; q < 3; q++) acc[nn][q] += Snod[e][k][q]; cnt[nn]++; }));
    const Savg = acc.map((s, i) => s.map((v) => v / cnt[i]));
    const tip = nodes.findIndex((p) => Math.abs(p[0]) < 1e-12 && Math.abs(p[1]) < 1e-12);
    const corners = nodes.map((p, i) => i).filter((i) => Math.abs(nodes[i][0] - L) < 1e-12 && Math.abs(Math.abs(nodes[i][1]) - h / 2) < 1e-12);
    return { nodes, el, u, f, Rx, Ry, Sgp, Snod, Savg, tip, tipDefl: u[2 * tip + 1], ndof: n, bw,
      sCorner: Math.max(...corners.map((i) => Savg[i][0])), ms: performance.now() - t0 };
  }
  const timoshenkoTip = ({ P, L, h, t, E, nu }) => { const I = (t * h ** 3) / 12; return (P * L ** 3) / (3 * E * I) + ((4 + 5 * nu) * P * h * h * L) / (24 * E * I); };
  const PROB = { L: 1, h: 0.2, t: 0.02, E: 210e9, nu: 0.3, P: 10e3 };

  // ============================================================== UI helpers
  const C = { ink: "#1c1c1c", muted: "#7a7a7a", orange: "#e07b28", navy: "#1f3b73", green: "#2e8b57", red: "#c0392b", purple: "#7b3fa0", rule: "#e4e0d8", blue: "#3a6ea5" };
  const NS = "http://www.w3.org/2000/svg";
  function el(tag, attrs = {}, parent) { const e = document.createElement(tag); for (const k in attrs) { if (k === "html") e.innerHTML = attrs[k]; else if (k === "text") e.textContent = attrs[k]; else e.setAttribute(k, attrs[k]); } if (parent) parent.appendChild(e); return e; }
  function sv(tag, attrs = {}, parent) { const e = document.createElementNS(NS, tag); for (const k in attrs) { if (k === "text") e.textContent = attrs[k]; else e.setAttribute(k, attrs[k]); } if (parent) parent.appendChild(e); return e; }
  function svg(root, W, H) { return sv("svg", { width: W, height: H, viewBox: `0 0 ${W} ${H}`, style: "max-width:100%;height:auto" }, root); }
  function marker(s, id, color) { let d = s.querySelector("defs") || sv("defs", {}, s); const m = sv("marker", { id, viewBox: "0 0 10 10", refX: 8, refY: 5, markerWidth: 7, markerHeight: 7, orient: "auto-start-reverse" }, d); sv("path", { d: "M0,0 L10,5 L0,10 z", fill: color }, m); }
  function slider(parent, label, min, max, step, value, fmtf, on) {
    const w = el("div", { class: "ctrl" }, parent); el("label", { html: label }, w);
    const r = el("input", { type: "range", min, max, step, value }, w); const v = el("span", { class: "val" }, w);
    const upd = () => { v.textContent = fmtf(+r.value); on(+r.value); }; r.addEventListener("input", upd); v.textContent = fmtf(+value);
    return { input: r, set: (x) => { r.value = x; upd(); } };
  }
  function button(parent, text, on) { const b = el("button", { class: "btn", type: "button", text }, parent); b.addEventListener("click", on); return b; }
  function hidpi(cv, W, H) { const r = window.devicePixelRatio || 1; cv.width = W * r; cv.height = H * r; cv.style.width = W + "px"; cv.style.maxWidth = "100%"; const c = cv.getContext("2d"); c.setTransform(r, 0, 0, r, 0, 0); return c; }
  const fmt = (x, d = 0) => Number(x).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  const sub = (i) => String(i).split("").map((c) => "₀₁₂₃₄₅₆₇₈₉"[+c]).join("");
  function arrow(ctx, x0, y0, x1, y1, color, w = 2, head = 8) {
    const a = Math.atan2(y1 - y0, x1 - x0); ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = w;
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1 - head * 0.6 * Math.cos(a), y1 - head * 0.6 * Math.sin(a)); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x1 - head * Math.cos(a - 0.4), y1 - head * Math.sin(a - 0.4)); ctx.lineTo(x1 - head * Math.cos(a + 0.4), y1 - head * Math.sin(a + 0.4)); ctx.closePath(); ctx.fill();
  }
  // grey (compression) - white - orange (tension), like the video
  const DIV = [[60, 60, 60], [150, 150, 150], [236, 236, 236], [250, 246, 240], [246, 190, 130], [224, 123, 40], [150, 70, 10]];
  function divcol(v) { const t = (Math.max(-1, Math.min(1, v)) + 1) / 2 * (DIV.length - 1); const i = Math.min(DIV.length - 2, Math.floor(t)), f = t - i; const c = DIV[i].map((x, k) => Math.round(x + f * (DIV[i + 1][k] - x))); return `rgb(${c})`; }
  const SEQ = [[250, 246, 240], [200, 216, 235], [110, 150, 200], [31, 59, 115]];
  function seqcol(v) { const t = Math.max(0, Math.min(1, v)) * (SEQ.length - 1); const i = Math.min(SEQ.length - 2, Math.floor(t)), f = t - i; const c = SEQ[i].map((x, k) => Math.round(x + f * (SEQ[i + 1][k] - x))); return `rgb(${c})`; }
  const MAGMA = [[59, 31, 79], [107, 63, 114], [168, 96, 122], [227, 154, 120], [246, 216, 168]];
  function magma(t, a = 1) { t = Math.max(0, Math.min(1, t)) * (MAGMA.length - 1); const i = Math.min(MAGMA.length - 2, Math.floor(t)), f = t - i; const c = MAGMA[i].map((x, k) => Math.round(x + f * (MAGMA[i + 1][k] - x))); return `rgba(${c},${a})`; }
  function onVisible(node, start, stop) { if (!("IntersectionObserver" in window)) { start(); return; } new IntersectionObserver((es) => es.forEach((e) => (e.isIntersecting ? start() : stop())), { threshold: 0.05 }).observe(node); }
  function colorbar(s, x, y, w, h, lo, hi, label, f) {
    for (let i = 0; i < 60; i++) sv("rect", { x: x + (i * w) / 60, y, width: w / 60 + 0.5, height: h, fill: f(i / 59) }, s);
    sv("rect", { x, y, width: w, height: h, fill: "none", stroke: "#999" }, s);
    sv("text", { x, y: y + h + 13, "font-size": 11, fill: C.muted, text: lo }, s);
    sv("text", { x: x + w, y: y + h + 13, "font-size": 11, fill: C.muted, "text-anchor": "end", text: hi }, s);
    sv("text", { x: x + w / 2, y: y - 4, "font-size": 11, fill: C.ink, "text-anchor": "middle", text: label }, s);
  }

  // ============================================================== F1: mesh and numbering
  function figMesh(root) {
    const W = 640, H = 230, s = svg(root, W, H); marker(s, "m1-r", C.red);
    const { nodes, el: E } = meshQ8(1, 0.2, 2, 1);
    const X = (x) => 70 + x * 480, Y = (y) => 115 - y * 480;
    const out = el("div", { class: "readout" }, root);
    const polys = E.map((c, e) => sv("polygon", { points: RING.map((k) => `${X(nodes[c[k]][0])},${Y(nodes[c[k]][1])}`).join(" "), fill: e ? "rgba(224,123,40,0.12)" : "rgba(31,59,115,0.10)", stroke: C.ink, "stroke-width": 1.4 }, s));
    E.forEach((c, e) => sv("text", { x: X(nodes[c[0]][0] + 0.25), y: Y(0) + 5, "text-anchor": "middle", fill: C.muted, "font-size": 13, text: `element ${e + 1}` }, s));
    sv("rect", { x: X(1), y: Y(0.1) - 20, width: 14, height: 136, fill: "#d8cfc0" }, s);
    sv("line", { x1: X(1), y1: Y(0.1) - 20, x2: X(1), y2: Y(-0.1) + 20, stroke: C.ink, "stroke-width": 2 }, s);
    sv("line", { x1: X(0) - 40, y1: Y(0.1) - 6, x2: X(0) - 40, y2: Y(-0.1) + 6, stroke: C.red, "stroke-width": 2.5, "marker-end": "url(#m1-r)" }, s);
    sv("text", { x: X(0) - 58, y: Y(0) + 5, fill: C.red, "font-weight": 700, "font-style": "italic", "font-family": "Georgia", text: "P" }, s);
    const shared = new Set([2, 6, 10]);
    const circles = nodes.map(([x, y], i) => {
      const corner = [0, 2, 4, 8, 10, 12].includes(i);
      const c = sv("circle", { cx: X(x), cy: Y(y), r: 6, fill: corner ? C.ink : "#fff", stroke: shared.has(i) ? C.purple : C.ink, "stroke-width": shared.has(i) ? 2.5 : 1.6 }, s);
      sv("text", { x: X(x) + 7, y: Y(y) + (y > 0 ? -8 : y < 0 ? 18 : -8), "font-size": 12, "font-weight": 700, fill: shared.has(i) ? C.purple : C.ink, text: i + 1 }, s);
      return c;
    });
    sv("text", { x: 20, y: H - 12, "font-size": 11, fill: C.muted, text: "● corner node   ○ mid-side node   purple: shared by both elements   hover an element" }, s);
    const show = (e) => {
      polys.forEach((p, k) => p.setAttribute("stroke-width", k === e ? 3 : 1.4));
      out.innerHTML = e === null ? `<span><b>13 nodes × 2 unknowns = 26</b> displacements to find (sideways u and up-down v at every node)</span>`
        : `<span>element ${e + 1}: corners ${[0, 1, 2, 3].map((k) => E[e][k] + 1).join(", ")} · mid-sides ${[4, 5, 6, 7].map((k) => E[e][k] + 1).join(", ")} → 8 nodes, 16 unknowns</span>`;
    };
    polys.forEach((p, e) => { p.addEventListener("mouseenter", () => show(e)); p.addEventListener("mouseleave", () => show(null)); });
    show(null);
  }

  // ============================================================== F2: 1-D interpolation
  function figSF1D(root) {
    const st = { u1: 0.3, u2: 0.8, u3: 0.9, quad: false };
    const W = 620, H = 240, s = svg(root, W, H);
    const ctr = el("div", { class: "controls" }, root);
    const bL = button(ctr, "linear (2 nodes)", () => { st.quad = false; draw(); });
    const bQ = button(ctr, "quadratic (3 nodes, one Q8 edge)", () => { st.quad = true; draw(); });
    slider(ctr, "u₁", -1, 1, 0.01, st.u1, (v) => fmt(v, 2), (v) => { st.u1 = v; draw(); });
    const s2 = slider(ctr, "u₂", -1, 1, 0.01, st.u2, (v) => fmt(v, 2), (v) => { st.u2 = v; draw(); });
    slider(ctr, "u₃", -1, 1, 0.01, st.u3, (v) => fmt(v, 2), (v) => { st.u3 = v; draw(); });
    const X = (x) => 60 + (x + 1) * 250, Y = (y) => 125 - y * 85;
    function draw() {
      bL.classList.toggle("active", !st.quad); bQ.classList.toggle("active", st.quad);
      s.innerHTML = "";
      sv("line", { x1: X(-1), y1: Y(0), x2: X(1), y2: Y(0), stroke: "#bbb" }, s);
      const xs = st.quad ? [-1, 0, 1] : [-1, 1], us = st.quad ? [st.u1, st.u2, st.u3] : [st.u1, st.u3];
      const Nf = st.quad ? [(x) => x * (x - 1) / 2, (x) => 1 - x * x, (x) => x * (x + 1) / 2] : [(x) => (1 - x) / 2, (x) => (1 + x) / 2];
      const cols = [C.navy, C.green, C.purple];
      Nf.forEach((N, k) => {
        let d = "", dd = ""; for (let i = 0; i <= 100; i++) { const x = -1 + i / 50; d += (i ? "L" : "M") + X(x) + "," + Y(N(x)); dd += (i ? "L" : "M") + X(x) + "," + Y(us[k] * N(x)); }
        sv("path", { d, fill: "none", stroke: cols[k], "stroke-width": 1.2, opacity: 0.5 }, s);
        sv("path", { d: dd, fill: "none", stroke: cols[k], "stroke-width": 1.4, "stroke-dasharray": "4 3" }, s);
      });
      let d = ""; for (let i = 0; i <= 100; i++) { const x = -1 + i / 50; d += (i ? "L" : "M") + X(x) + "," + Y(Nf.reduce((a, N, k) => a + us[k] * N(x), 0)); }
      sv("path", { d, fill: "none", stroke: C.orange, "stroke-width": 3 }, s);
      xs.forEach((x, k) => { sv("line", { x1: X(x), y1: Y(0), x2: X(x), y2: Y(us[k]), stroke: cols[k], "stroke-width": 2 }, s); sv("circle", { cx: X(x), cy: Y(us[k]), r: 6, fill: cols[k] }, s); });
      sv("text", { x: 14, y: 20, "font-size": 12, fill: C.muted, text: "thin: shape functions Nᵢ · dashed: uᵢNᵢ · orange: u(ξ) = Σ Nᵢuᵢ (connecting the dots)" }, s);
      sv("text", { x: X(1) + 8, y: Y(0) + 4, "font-size": 12, "font-style": "italic", fill: C.muted, text: "ξ" }, s);
      s2.input.parentNode.style.display = st.quad ? "" : "none";
    }
    draw();
  }

  // ============================================================== F3: Q8 tents (3-D)
  function figTent(root) {
    const st = { k: 0, az: -2.3, el: 0.62, sum: false, drag: false };
    const W = 460, H = 320, cv = el("canvas", {}, root), ctx = hidpi(cv, W, H);
    const ctr = el("div", { class: "controls" }, root);
    const bs = [];
    for (let k = 0; k < 8; k++) bs.push(button(ctr, `N${sub(k + 1)}${k < 4 ? "" : " (mid)"}`, () => { st.k = k; st.sum = false; draw(); }));
    const bS = button(ctr, "Σ Nᵢ = 1", () => { st.sum = true; draw(); });
    const note = el("div", { class: "caption-note" }, root);
    cv.addEventListener("pointerdown", (e) => { st.drag = true; st.px = e.clientX; st.py = e.clientY; cv.setPointerCapture(e.pointerId); });
    cv.addEventListener("pointermove", (e) => { if (!st.drag) return; st.az += (e.clientX - st.px) * 0.01; st.el = Math.min(1.4, Math.max(0.2, st.el + (e.clientY - st.py) * 0.006)); st.px = e.clientX; st.py = e.clientY; draw(); });
    cv.addEventListener("pointerup", () => (st.drag = false)); cv.style.cursor = "grab"; cv.style.touchAction = "none";
    const proj = (x, y, z) => { const ca = Math.cos(st.az), sa = Math.sin(st.az), ce = Math.cos(st.el), se = Math.sin(st.el), u = x * ca - y * sa, w = x * sa + y * ca; return { x: W / 2 + 105 * u, y: H * 0.56 - 80 * w * se - 105 * z * ce, d: w * ce - z * se }; };
    const val = (x, y) => { const { N } = shapeQ8(x, y); return st.sum ? N.reduce((a, b) => a + b, 0) : N[st.k]; };
    function draw() {
      bs.forEach((b, k) => b.classList.toggle("active", !st.sum && k === st.k)); bS.classList.toggle("active", st.sum);
      ctx.clearRect(0, 0, W, H);
      const n = 24, q = [];
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        const xs = [-1 + (2 * i) / n, -1 + (2 * (i + 1)) / n], ys = [-1 + (2 * j) / n, -1 + (2 * (j + 1)) / n];
        const P = [[xs[0], ys[0]], [xs[1], ys[0]], [xs[1], ys[1]], [xs[0], ys[1]]].map(([x, y]) => proj(x, y, val(x, y)));
        const zm = val((xs[0] + xs[1]) / 2, (ys[0] + ys[1]) / 2);
        q.push({ P, zm, d: (P[0].d + P[1].d + P[2].d + P[3].d) / 4 });
      }
      q.sort((a, b) => b.d - a.d);
      for (const it of q) { ctx.beginPath(); ctx.moveTo(it.P[0].x, it.P[0].y); for (let k = 1; k < 4; k++) ctx.lineTo(it.P[k].x, it.P[k].y); ctx.closePath(); ctx.fillStyle = magma((it.zm + 0.25) / 1.25, 0.95); ctx.fill(); ctx.strokeStyle = "rgba(255,255,255,0.3)"; ctx.lineWidth = 0.5; ctx.stroke(); }
      // reference square and nodes
      ctx.strokeStyle = "rgba(0,0,0,0.35)"; ctx.setLineDash([3, 3]); ctx.beginPath();
      [[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]].forEach(([x, y], i) => { const p = proj(x, y, 0); i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); }); ctx.stroke(); ctx.setLineDash([]);
      XIN.forEach(([x, y], k) => { const p = proj(x, y, 0), on = !st.sum && k === st.k; ctx.fillStyle = on ? C.orange : C.ink; ctx.beginPath(); ctx.arc(p.x, p.y, on ? 5 : 3.5, 0, 7); ctx.fill(); ctx.font = "bold 11px sans-serif"; ctx.fillText(k + 1, p.x + 5, p.y + 12); });
      ctx.fillStyle = C.muted; ctx.font = "11px sans-serif"; ctx.fillText("reference square ξ, η ∈ [−1, 1] · drag to rotate", 10, H - 8);
      note.innerHTML = st.sum ? "All eight tents add up to exactly one everywhere: a flat roof (partition of unity). A rigid translation is reproduced exactly."
        : st.k < 4 ? `Corner tent N${sub(st.k + 1)} = ¼(1+ξξᵢ)(1+ηηᵢ)(ξξᵢ+ηηᵢ−1): one at its node, zero at the seven others. It dips slightly below zero near the mid-sides — normal for quadratic elements.`
          : `Mid-side tent N${sub(st.k + 1)} = ½(1−ξ²)(1+ηηᵢ) or ½(1+ξξᵢ)(1−η²): a quadratic arch along its edge, zero at the other nodes.`;
    }
    draw();
  }

  // ============================================================== F4: Gauss quadrature
  function figGauss(root) {
    const st = { n: 2, d: 3, c: 0.35 };
    const W = 620, H = 250, s = svg(root, W, H);
    const ctr = el("div", { class: "controls" }, root);
    slider(ctr, "points n", 1, 5, 1, st.n, (v) => fmt(v), (v) => { st.n = v; draw(); });
    slider(ctr, "degree", 0, 11, 1, st.d, (v) => fmt(v), (v) => { st.d = v; draw(); });
    slider(ctr, "shift c", -1, 1, 0.05, st.c, (v) => fmt(v, 2), (v) => { st.c = v; draw(); });
    const out = el("div", { class: "readout" }, root);
    function draw() {
      const { n, d, c } = st, f = (x) => Math.pow(x + c, d);
      const exact = (Math.pow(1 + c, d + 1) - Math.pow(c - 1, d + 1)) / (d + 1);
      const [g, w] = GAUSS[n], quad = g.reduce((a, x, i) => a + w[i] * f(x), 0);
      let mx = 0; for (let i = 0; i <= 200; i++) mx = Math.max(mx, Math.abs(f(-1 + i / 100)));
      const X = (x) => 60 + (x + 1) * 250, Y = (y) => 125 - (y / (mx || 1)) * 95;
      s.innerHTML = "";
      sv("line", { x1: X(-1), y1: Y(0), x2: X(1), y2: Y(0), stroke: "#bbb" }, s);
      let pd = `M${X(-1)},${Y(0)}`; for (let i = 0; i <= 200; i++) { const x = -1 + i / 100; pd += `L${X(x)},${Y(f(x))}`; } pd += `L${X(1)},${Y(0)}Z`;
      sv("path", { d: pd, fill: "rgba(31,59,115,0.12)", stroke: C.navy, "stroke-width": 2 }, s);
      g.forEach((x, i) => { sv("line", { x1: X(x), y1: Y(0), x2: X(x), y2: Y(f(x)), stroke: C.orange, "stroke-width": 2 + 4 * w[i] }, s); sv("circle", { cx: X(x), cy: Y(f(x)), r: 5, fill: C.orange }, s); sv("text", { x: X(x), y: Y(0) + 16, "text-anchor": "middle", "font-size": 10, fill: C.muted, text: `w=${w[i].toFixed(3)}` }, s); });
      sv("text", { x: 14, y: 18, "font-size": 12, fill: C.muted, text: `f(x) = (x + c)^${d} on [−1, 1]; orange: the ${n} Gauss point${n > 1 ? "s" : ""}, line width ∝ weight` }, s);
      const err = Math.abs(quad - exact) / Math.max(1e-14, Math.abs(exact));
      const isExact = d <= 2 * n - 1;
      out.innerHTML = `<span class="num">exact ∫ = ${exact.toPrecision(8)}</span><span class="num">Gauss Σ wᵢ f(xᵢ) = ${quad.toPrecision(8)}</span>` +
        `<span class="status ${isExact ? "ok" : "bad"}">${isExact ? "EXACT" : "not exact"}: degree ${d} ${isExact ? "≤" : ">"} 2n − 1 = ${2 * n - 1}${isExact ? "" : ` (relative error ${err.toExponential(1)})`}</span>`;
    }
    draw();
  }

  // ============================================================== F5: Jacobian mapping
  function figJacobian(root) {
    const st = { dx: 0, dy: 0, bow: 0 };
    const W = 640, H = 270, s = svg(root, W, H);
    const ctr = el("div", { class: "controls" }, root);
    slider(ctr, "move corner 3 in x", -0.45, 0.2, 0.01, 0, (v) => fmt(v, 2), (v) => { st.dx = v; draw(); });
    slider(ctr, "in y", -0.25, 0.15, 0.01, 0, (v) => fmt(v, 2), (v) => { st.dy = v; draw(); });
    slider(ctr, "bend top edge", -0.1, 0.1, 0.005, 0, (v) => fmt(v, 3), (v) => { st.bow = v; draw(); });
    const out = el("div", { class: "readout" }, root);
    function draw() {
      const xy = [[0, -0.1], [0.5, -0.1], [0.5 + st.dx, 0.1 + st.dy], [0, 0.1], [0.25, -0.1], [0.5 + st.dx / 2, st.dy / 2], [0.25 + st.dx / 2, 0.1 + st.dy / 2 + st.bow], [0, 0]];
      s.innerHTML = "";
      // reference square
      const RX = (x) => 90 + x * 60, RY = (y) => 130 - y * 60;
      const PX = (x) => 330 + x * 520, PY = (y) => 130 - y * 520;
      const n = 12; let minDet = Infinity, maxDet = -Infinity;
      const cells = [];
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        const xi = -1 + (2 * (i + 0.5)) / n, eta = -1 + (2 * (j + 0.5)) / n;
        const { dN } = shapeQ8(xi, eta), J = jac(xy, dN), det = J[0][0] * J[1][1] - J[0][1] * J[1][0];
        minDet = Math.min(minDet, det); maxDet = Math.max(maxDet, det); cells.push({ i, j, det });
      }
      const map = (xi, eta) => { const { N } = shapeQ8(xi, eta); return [N.reduce((a, v, k) => a + v * xy[k][0], 0), N.reduce((a, v, k) => a + v * xy[k][1], 0)]; };
      const ref = 0.025;
      cells.forEach(({ i, j, det }) => {
        const col = det <= 0 ? "rgba(192,57,43,0.75)" : seqcol(det / (2 * ref));
        const xs = [-1 + (2 * i) / n, -1 + (2 * (i + 1)) / n], ys = [-1 + (2 * j) / n, -1 + (2 * (j + 1)) / n];
        sv("rect", { x: RX(xs[0]), y: RY(ys[1]), width: RX(xs[1]) - RX(xs[0]), height: RY(ys[0]) - RY(ys[1]), fill: col, stroke: "#fff", "stroke-width": 0.4 }, s);
        const pts = []; for (let k = 0; k <= 4; k++) pts.push(map(xs[0] + (k / 4) * (xs[1] - xs[0]), ys[0])); for (let k = 0; k <= 4; k++) pts.push(map(xs[1], ys[0] + (k / 4) * (ys[1] - ys[0])));
        for (let k = 0; k <= 4; k++) pts.push(map(xs[1] - (k / 4) * (xs[1] - xs[0]), ys[1])); for (let k = 0; k <= 4; k++) pts.push(map(xs[0], ys[1] - (k / 4) * (ys[1] - ys[0])));
        sv("polygon", { points: pts.map(([x, y]) => `${PX(x)},${PY(y)}`).join(" "), fill: col, stroke: "#fff", "stroke-width": 0.4 }, s);
      });
      sv("rect", { x: RX(-1), y: RY(1), width: 120, height: 120, fill: "none", stroke: C.ink, "stroke-width": 1.2 }, s);
      let d = ""; for (let k = 0; k <= 80; k++) { const t = k / 20; let xi, eta; if (t <= 1) { xi = -1 + 2 * t; eta = -1; } else if (t <= 2) { xi = 1; eta = -1 + 2 * (t - 1); } else if (t <= 3) { xi = 1 - 2 * (t - 2); eta = 1; } else { xi = -1; eta = 1 - 2 * (t - 3); } const [x, y] = map(xi, eta); d += (k ? "L" : "M") + PX(x) + "," + PY(y); }
      sv("path", { d, fill: "none", stroke: C.ink, "stroke-width": 1.4 }, s);
      xy.forEach(([x, y], k) => { sv("circle", { cx: PX(x), cy: PY(y), r: 4, fill: k < 4 ? C.ink : "#fff", stroke: C.ink }, s); sv("circle", { cx: RX(XIN[k][0]), cy: RY(XIN[k][1]), r: 3.5, fill: k < 4 ? C.ink : "#fff", stroke: C.ink }, s); });
      sv("text", { x: RX(0), y: 40, "text-anchor": "middle", "font-size": 12, fill: C.muted, text: "reference square (ξ, η)" }, s);
      sv("text", { x: PX(0.25), y: 40, "text-anchor": "middle", "font-size": 12, fill: C.muted, text: "real element (x, y)" }, s);
      sv("path", { d: `M${RX(1) + 20},130 C ${RX(1) + 60},100 ${PX(0) - 60},100 ${PX(0) - 18},120`, fill: "none", stroke: C.orange, "stroke-width": 2 }, s);
      sv("text", { x: (RX(1) + PX(0)) / 2, y: 98, "text-anchor": "middle", "font-size": 14, "font-style": "italic", "font-family": "Georgia", fill: C.orange, text: "J" }, s);
      colorbar(s, 40, H - 34, 200, 10, "0", "2 × undistorted", "det J (red: negative, element invalid)", (t) => seqcol(t));
      const ok = minDet > 0;
      out.innerHTML = `<span class="num">det J from ${fmt(minDet, 4)} to ${fmt(maxDet, 4)} (undistorted: ${ref} = area / 4)</span>` +
        `<span class="status ${ok ? "ok" : "bad"}">${ok ? "valid element: the map is one-to-one" : "INVALID: det J ≤ 0 somewhere, the element folds over itself"}</span>`;
    }
    draw();
  }

  // ============================================================== F6: a column of Ke
  function figKeColumn(root) {
    const st = { node: 4, dir: 1 };
    const { nodes, el: E } = meshQ8(1, 0.2, 2, 1);
    const xy = xyOf(nodes, E[0]), D = Dmat(PROB.E, PROB.nu), Ke = keQ8(xy, D, PROB.t, 3);
    const W = 640, H = 260, cv = el("canvas", {}, root), ctx = hidpi(cv, W, H);
    const ctr = el("div", { class: "controls" }, root);
    const nb = [];
    for (let k = 0; k < 8; k++) nb.push(button(ctr, `node ${k + 1}`, () => { st.node = k; draw(); }));
    const bx = button(ctr, "→ sideways (u)", () => { st.dir = 0; draw(); }), by = button(ctr, "↑ up-down (v)", () => { st.dir = 1; draw(); });
    const out = el("div", { class: "readout" }, root);
    const X = (x) => 170 + x * 600, Y = (y) => 130 - y * 600;
    function draw() {
      nb.forEach((b, k) => b.classList.toggle("active", k === st.node)); bx.classList.toggle("active", st.dir === 0); by.classList.toggle("active", st.dir === 1);
      const j = 2 * st.node + st.dir, col = Ke.map((r) => r[j]);
      ctx.clearRect(0, 0, W, H);
      const amp = 0.05, ue = new Array(16).fill(0); ue[j] = amp;
      const edge = (def) => { ctx.beginPath(); for (let k = 0; k <= 80; k++) { const t = k / 20; let xi, eta; if (t <= 1) { xi = -1 + 2 * t; eta = -1; } else if (t <= 2) { xi = 1; eta = -1 + 2 * (t - 1); } else if (t <= 3) { xi = 1 - 2 * (t - 2); eta = 1; } else { xi = -1; eta = 1 - 2 * (t - 3); } const { N } = shapeQ8(xi, eta); let x = 0, y = 0; for (let q = 0; q < 8; q++) { x += N[q] * (xy[q][0] + (def ? ue[2 * q] : 0)); y += N[q] * (xy[q][1] + (def ? ue[2 * q + 1] : 0)); } k ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y)); } ctx.closePath(); };
      edge(false); ctx.fillStyle = "rgba(31,59,115,0.06)"; ctx.fill(); ctx.strokeStyle = "#999"; ctx.setLineDash([4, 3]); ctx.lineWidth = 1; ctx.stroke(); ctx.setLineDash([]);
      edge(true); ctx.fillStyle = "rgba(224,123,40,0.12)"; ctx.fill(); ctx.strokeStyle = C.orange; ctx.lineWidth = 2; ctx.stroke();
      const mx = Math.max(...col.map(Math.abs));
      for (let q = 0; q < 8; q++) {
        const px = X(xy[q][0] + ue[2 * q]), py = Y(xy[q][1] + ue[2 * q + 1]);
        const fx = col[2 * q] / mx, fy = col[2 * q + 1] / mx, len = 70;
        if (Math.hypot(fx, fy) > 1e-3) arrow(ctx, px, py, px + fx * len, py - fy * len, q === st.node ? C.purple : "rgba(123,63,160,0.75)", q === st.node ? 3 : 2);
        ctx.fillStyle = q === st.node ? C.orange : C.ink; ctx.beginPath(); ctx.arc(px, py, q === st.node ? 6 : 4, 0, 7); ctx.fill();
        ctx.font = "bold 11px sans-serif"; ctx.fillText(q + 1, X(xy[q][0]) + (xy[q][0] > 0.4 ? 8 : -16), Y(xy[q][1]) + (xy[q][1] > 0 ? -8 : xy[q][1] < 0 ? 18 : 4));
      }
      ctx.fillStyle = C.muted; ctx.font = "11px sans-serif"; ctx.fillText("element 1 · orange: imposed unit displacement (exaggerated) · purple: forces needed to hold this shape = one column of Kₑ", 10, H - 10);
      let sx = 0, sy = 0, mom = 0; for (let q = 0; q < 8; q++) { sx += col[2 * q]; sy += col[2 * q + 1]; mom += xy[q][0] * col[2 * q + 1] - xy[q][1] * col[2 * q]; }
      out.innerHTML = `<span class="num">column ${j + 1} of Kₑ: pull K${sub(j + 1)},${sub(j + 1)} = ${fmt(Ke[j][j] / 1e6, 1)} MN/m on the moved dof</span>` +
        `<span class="num">Σ Fx = ${fmt(sx, 3)} N · Σ Fy = ${fmt(sy, 3)} N · Σ M = ${fmt(mom, 3)} N·m</span><span class="status ok">self-equilibrated: the element stays in balance</span>`;
    }
    draw();
  }

  // ============================================================== F7: assembly 26 x 26
  function figAssembly(root) {
    const st = { bc: false, mag: false };
    const { nodes, el: E } = meshQ8(1, 0.2, 2, 1), D = Dmat(PROB.E, PROB.nu);
    const n = 26, K = Array.from({ length: n }, () => new Float64Array(n)), own = Array.from({ length: n }, () => new Uint8Array(n));
    E.forEach((c, e) => { const d = edofs(c), Ke = keQ8(xyOf(nodes, c), D, PROB.t, 3); for (let i = 0; i < 16; i++) for (let j = 0; j < 16; j++) { K[d[i]][d[j]] += Ke[i][j]; own[d[i]][d[j]] |= 1 << e; } });
    const fixed = new Set([4, 7, 12].flatMap((q) => [2 * q, 2 * q + 1]));
    const W = 720, H = 420, s = svg(root, W, H);
    const ctr = el("div", { class: "controls" }, root);
    const b1 = button(ctr, "which element contributes", () => { st.mag = false; draw(); });
    const b2 = button(ctr, "magnitude |Kᵢⱼ|", () => { st.mag = true; draw(); });
    const b3 = button(ctr, "apply supports (nodes 5, 8, 13)", () => { st.bc = !st.bc; draw(); });
    const out = el("div", { class: "readout" }, root);
    const cs = 14, x0 = 120, y0 = 30;
    const kmax = Math.max(...K.flatMap((r) => Array.from(r).map(Math.abs)));
    function draw() {
      b1.classList.toggle("active", !st.mag); b2.classList.toggle("active", st.mag); b3.classList.toggle("active", st.bc);
      s.innerHTML = "";
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        const o = own[i][j]; let fill = "#fff";
        if (st.mag) { const v = Math.abs(K[i][j]) / kmax; if (v > 1e-12) fill = magma(0.1 + 0.9 * Math.max(0, 1 + Math.log10(v) / 4)); }
        else fill = o === 3 ? "rgba(123,63,160,0.75)" : o === 1 ? "rgba(31,59,115,0.55)" : o === 2 ? "rgba(224,123,40,0.6)" : "#fff";
        if (st.bc && (fixed.has(i) || fixed.has(j))) fill = "#e9e6e0";
        const r = sv("rect", { x: x0 + j * cs, y: y0 + i * cs, width: cs, height: cs, fill, stroke: "#eee", "stroke-width": 0.5 }, s);
        r.addEventListener("mouseenter", () => { out.innerHTML = `<span>K<sub>${i + 1},${j + 1}</sub>: force ${i % 2 ? "v" : "u"} at node ${(i >> 1) + 1} due to a unit ${j % 2 ? "v" : "u"} at node ${(j >> 1) + 1} = <span class="num">${fmt(K[i][j] / 1e6, 2)} MN/m</span></span>`; });
      }
      for (let q = 0; q <= 13; q++) { sv("line", { x1: x0 + 2 * q * cs, y1: y0, x2: x0 + 2 * q * cs, y2: y0 + n * cs, stroke: "#aaa", "stroke-width": 0.6 }, s); sv("line", { x1: x0, y1: y0 + 2 * q * cs, x2: x0 + n * cs, y2: y0 + 2 * q * cs, stroke: "#aaa", "stroke-width": 0.6 }, s); }
      for (let q = 0; q < 13; q++) { sv("text", { x: x0 + (2 * q + 1) * cs, y: y0 - 6, "text-anchor": "middle", "font-size": 10, fill: C.muted, text: q + 1 }, s); sv("text", { x: x0 - 6, y: y0 + (2 * q + 1) * cs + 4, "text-anchor": "end", "font-size": 10, fill: C.muted, text: q + 1 }, s); }
      const lx = x0 + n * cs + 24;
      [["element 1", "rgba(31,59,115,0.55)"], ["element 2", "rgba(224,123,40,0.6)"], ["both (nodes 3, 7, 11)", "rgba(123,63,160,0.75)"], ["removed by supports", "#e9e6e0"]].forEach(([t, c], k) => {
        if (st.mag && k < 3) return;
        sv("rect", { x: lx, y: y0 + 10 + k * 22, width: 14, height: 14, fill: c, stroke: "#ccc" }, s); sv("text", { x: lx + 20, y: y0 + 22 + k * 22, "font-size": 12, fill: C.ink, text: t }, s);
      });
      sv("text", { x: lx, y: y0 + 120, "font-size": 12, fill: C.muted, text: "each square: a 2×2 block" }, s);
      sv("text", { x: lx, y: y0 + 136, "font-size": 12, fill: C.muted, text: "(u and v of one node)" }, s);
      sv("text", { x: lx, y: y0 + 166, "font-size": 12, fill: C.ink, text: st.bc ? "20 × 20 system left" : "26 × 26, symmetric" }, s);
      sv("text", { x: lx, y: y0 + 182, "font-size": 12, fill: C.ink, text: st.bc ? "positive definite" : "singular: 3 rigid-body modes" }, s);
      if (!out.innerHTML) out.innerHTML = "<span>Hover a cell to read its meaning.</span>";
    }
    draw();
  }

  // ============================================================== F8: consistent loads
  function figLoads(root) {
    const W = 640, H = 230, s = svg(root, W, H); marker(s, "ld-r", C.red);
    const x0 = 120, yT = 30, yB = 190, ym = (yT + yB) / 2;
    sv("line", { x1: x0, y1: yT, x2: x0, y2: yB, stroke: C.ink, "stroke-width": 3 }, s);
    let d = `M${x0},${yT}`; for (let i = 0; i <= 60; i++) { const y = yT + (i / 60) * (yB - yT), eta = (2 * (y - yT)) / (yB - yT) - 1; d += `L${x0 - 70 * (1 - eta * eta)},${y}`; } d += `L${x0},${yB}Z`;
    sv("path", { d, fill: "rgba(192,57,43,0.12)", stroke: C.red, "stroke-width": 1.5 }, s);
    for (let i = 1; i < 10; i++) { const y = yT + (i / 10) * (yB - yT), eta = (2 * (y - yT)) / (yB - yT) - 1, l = 70 * (1 - eta * eta); sv("line", { x1: x0 - l, y1: y - 6, x2: x0 - l, y2: y + 6, stroke: C.red, "stroke-width": 1.2, "marker-end": "url(#ld-r)" }, s); }
    sv("text", { x: x0 - 90, y: ym + 4, "text-anchor": "end", "font-style": "italic", "font-family": "Georgia", fill: C.red, text: "τ(y)" }, s);
    [[yT, "9", 1], [ym, "6", 8], [yB, "1", 1]].forEach(([y, lab, w]) => {
      sv("circle", { cx: x0, cy: y, r: 6, fill: lab === "6" ? "#fff" : C.ink, stroke: C.ink, "stroke-width": 1.6 }, s);
      sv("text", { x: x0 + 12, y: y + 4, "font-weight": 700, "font-size": 12, text: "node " + lab }, s);
      sv("rect", { x: 240, y: y - 9, width: w * 24, height: 18, fill: C.orange }, s);
      sv("text", { x: 246 + w * 24, y: y + 5, "font-size": 13, text: `${w} part${w > 1 ? "s" : ""} → ${w / 10} P = ${fmt((w * PROB.P) / 10)} N` }, s);
    });
    sv("text", { x: 240, y: 14, "font-size": 12, fill: C.muted, text: "fᵢ = ∫ Nᵢ τ t ds along the free edge" }, s);
  }

  // ============================================================== F9: solve and stress
  const MESHES = [[2, 1], [4, 2], [8, 4], [16, 8], [32, 16]];
  const cache = {};
  const getRun = (k) => cache[k] || (cache[k] = solveFE({ ...PROB, nx: MESHES[k][0], ny: MESHES[k][1] }));
  function figSolve(root) {
    const st = { k: 0, field: "avg", scale: 40, gp: false };
    const W = 680, H = 300, cv = el("canvas", {}, root), ctx = hidpi(cv, W, H);
    const c1 = el("div", { class: "controls" }, root);
    const mb = MESHES.map(([nx, ny], k) => button(c1, `${nx}×${ny}`, () => { st.k = k; draw(); }));
    const c2 = el("div", { class: "controls" }, root);
    const fb = {};
    [["avg", "σx averaged"], ["elem", "σx per element"], ["txy", "τxy averaged"], ["disp", "|u|"]].forEach(([k, t]) => (fb[k] = button(c2, t, () => { st.field = k; draw(); })));
    const bg = button(c2, "show 2×2 stress points", () => { st.gp = !st.gp; draw(); });
    slider(c2, "deformation ×", 0, 120, 1, st.scale, (v) => fmt(v), (v) => { st.scale = v; draw(); });
    const out = el("div", { class: "readout" }, root);
    function draw() {
      mb.forEach((b, k) => b.classList.toggle("active", k === st.k)); Object.entries(fb).forEach(([k, b]) => b.classList.toggle("active", k === st.field)); bg.classList.toggle("active", st.gp);
      const r = getRun(st.k), { nodes, el: E, u, Snod, Savg } = r;
      const X = (x) => 60 + x * 520, Y = (y) => 120 - y * 520;
      ctx.clearRect(0, 0, W, H);
      const lim = st.field === "txy" ? 7.5e6 : st.field === "disp" ? 1.25e-3 : 9e7;
      const nsub = Math.max(3, Math.round(24 / MESHES[st.k][0]));
      E.forEach((c, e) => {
        const xy = xyOf(nodes, c), ue = edofs(c).map((q) => u[q]);
        const nv = c.map((nn, k) => st.field === "avg" ? Savg[nn][0] : st.field === "elem" ? Snod[e][k][0] : st.field === "txy" ? Savg[nn][2] : Math.hypot(u[2 * nn], u[2 * nn + 1]));
        const P = (xi, eta) => { const { N } = shapeQ8(xi, eta); let x = 0, y = 0, v = 0; for (let q = 0; q < 8; q++) { x += N[q] * (xy[q][0] + st.scale * ue[2 * q]); y += N[q] * (xy[q][1] + st.scale * ue[2 * q + 1]); v += N[q] * nv[q]; } return [X(x), Y(y), v]; };
        for (let i = 0; i < nsub; i++) for (let j = 0; j < nsub; j++) {
          const a = -1 + (2 * i) / nsub, b = -1 + (2 * j) / nsub, h2 = 2 / nsub;
          const p = [P(a, b), P(a + h2, b), P(a + h2, b + h2), P(a, b + h2)], m = P(a + h2 / 2, b + h2 / 2);
          ctx.beginPath(); ctx.moveTo(p[0][0], p[0][1]); for (let q = 1; q < 4; q++) ctx.lineTo(p[q][0], p[q][1]); ctx.closePath();
          ctx.fillStyle = st.field === "disp" ? seqcol(m[2] / lim) : divcol(m[2] / lim); ctx.fill(); ctx.strokeStyle = ctx.fillStyle; ctx.lineWidth = 0.6; ctx.stroke();
        }
        ctx.beginPath();
        for (let k = 0; k <= 80; k++) { const t = k / 20; let xi, eta; if (t <= 1) { xi = -1 + 2 * t; eta = -1; } else if (t <= 2) { xi = 1; eta = -1 + 2 * (t - 1); } else if (t <= 3) { xi = 1 - 2 * (t - 2); eta = 1; } else { xi = -1; eta = 1 - 2 * (t - 3); } const q = P(xi, eta); k ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); }
        ctx.strokeStyle = "rgba(0,0,0,0.6)"; ctx.lineWidth = E.length > 100 ? 0.3 : 0.8; ctx.stroke();
        if (st.gp) { const a = 1 / Math.sqrt(3); [[-a, -a], [a, -a], [a, a], [-a, a]].forEach(([s1, s2]) => { const q = P(s1, s2); ctx.fillStyle = C.ink; ctx.beginPath(); ctx.arc(q[0], q[1], E.length > 100 ? 1.2 : 3, 0, 7); ctx.fill(); }); }
      });
      if (E.length <= 2) nodes.forEach((p, i) => { const x = X(p[0] + st.scale * u[2 * i]), y = Y(p[1] + st.scale * u[2 * i + 1]); ctx.fillStyle = [0, 2, 4, 8, 10, 12].includes(i) ? C.ink : "#fff"; ctx.strokeStyle = C.ink; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(x, y, 4, 0, 7); ctx.fill(); ctx.stroke(); });
      ctx.fillStyle = "#d8cfc0"; ctx.fillRect(X(1), Y(0.1) - 18, 12, 0.2 * 520 + 36); ctx.fillStyle = C.ink; ctx.fillRect(X(1), Y(0.1) - 18, 2, 0.2 * 520 + 36);
      arrow(ctx, X(0) - 30, Y(0.1), X(0) - 30, Y(-0.1), C.red, 2.5); ctx.fillStyle = C.red; ctx.font = "italic bold 14px Georgia"; ctx.fillText("P", X(0) - 50, Y(0) + 5);
      // colour bar
      const cbx = 60, cby = H - 30, cbw = 260;
      for (let i = 0; i < cbw; i++) { const v = (i / (cbw - 1)) * 2 - 1; ctx.fillStyle = st.field === "disp" ? seqcol(i / (cbw - 1)) : divcol(v); ctx.fillRect(cbx + i, cby, 1.5, 10); }
      ctx.strokeStyle = "#999"; ctx.lineWidth = 0.8; ctx.strokeRect(cbx, cby, cbw, 10);
      ctx.fillStyle = C.ink; ctx.font = "11px sans-serif";
      const lab = st.field === "disp" ? ["0", "1.25 mm", "|u|"] : st.field === "txy" ? ["−7.5", "+7.5 MPa", "τxy"] : ["−90 (compression)", "+90 MPa (tension)", "σx"];
      ctx.fillText(lab[0], cbx, cby + 23); ctx.textAlign = "end"; ctx.fillText(lab[1], cbx + cbw, cby + 23); ctx.textAlign = "start"; ctx.fillText(lab[2], cbx + cbw + 10, cby + 9);
      const ex = timoshenkoTip(PROB), eb = (PROB.P * PROB.L ** 3) / (3 * PROB.E * (PROB.t * PROB.h ** 3) / 12);
      out.innerHTML = `<span class="num"><b>${r.ndof}</b> unknowns (${r.ndof - 2 * (2 * MESHES[st.k][1] + 1)} after supports)</span>` +
        `<span class="num">tip deflection <b>${fmt(-r.tipDefl * 1e3, 4)} mm</b></span>` +
        `<span class="num" style="color:#7a7a7a">Timoshenko–Goodier ${fmt(ex * 1e3, 4)} · Euler–Bernoulli ${fmt(eb * 1e3, 4)} mm</span>` +
        `<span class="num">Σ wall reactions: ${fmt(r.Ry, 2)} N (= P) · ${fmt(r.Rx, 4)} N</span>` +
        `<span class="num" style="color:#7a7a7a">solved in ${fmt(r.ms, 0)} ms in your browser (banded Cholesky, half-bandwidth ${r.bw})</span>`;
    }
    onVisible(root, () => draw(), () => {});
    draw();
  }

  // ============================================================== F10: convergence
  function figConvergence(root) {
    const W = 680, H = 260, s = svg(root, W, H);
    const out = el("div", { class: "readout" }, root);
    let done = false;
    function draw() {
      if (done) return; done = true;
      const R = MESHES.map((_, k) => getRun(k));
      const nd = R.map((r) => r.ndof), tip = R.map((r) => -r.tipDefl), chg = tip.slice(1).map((v, i) => (Math.abs(v - tip[i]) / v) * 100);
      const panel = (x0, w, title, xs, ys, ymin, ymax, col, ref, labels, fmtY) => {
        const lx = (v) => x0 + ((Math.log10(v) - Math.log10(20)) / (Math.log10(5000) - Math.log10(20))) * w;
        const ly = (v) => 200 - ((v - ymin) / (ymax - ymin)) * 150;
        sv("text", { x: x0, y: 22, "font-size": 12, "font-weight": 700, fill: C.ink, text: title }, s);
        sv("rect", { x: x0, y: 45, width: w, height: 160, fill: "#fff", stroke: C.rule }, s);
        if (ref) { sv("line", { x1: x0, y1: ly(ref[0]), x2: x0 + w, y2: ly(ref[0]), stroke: C.ink, "stroke-dasharray": "5 4" }, s); sv("text", { x: x0 + w - 4, y: ly(ref[0]) - 5, "text-anchor": "end", "font-size": 10, fill: C.muted, text: ref[1] }, s); }
        let d = ""; xs.forEach((x, i) => { d += (i ? "L" : "M") + lx(x) + "," + ly(ys[i]); });
        sv("path", { d, fill: "none", stroke: col, "stroke-width": 2 }, s);
        xs.forEach((x, i) => { sv("circle", { cx: lx(x), cy: ly(ys[i]), r: 4, fill: col }, s); if (labels) sv("text", { x: lx(x) + 5, y: ly(ys[i]) - 7, "font-size": 10, fill: C.ink, text: fmtY(ys[i]) }, s); });
        nd.forEach((x) => sv("text", { x: lx(x), y: 220, "text-anchor": "middle", "font-size": 9, fill: C.muted, text: x }, s));
        sv("text", { x: x0 + w / 2, y: 236, "text-anchor": "middle", "font-size": 10, fill: C.muted, text: "unknowns (log)" }, s);
      };
      panel(20, 190, "tip deflection: change to next mesh", nd.slice(0, 4), chg, 0, 5, C.navy, null, true, (v) => fmt(v, 2) + " %");
      panel(250, 190, "tip deflection [mm]", nd, tip.map((v) => v * 1e3), 1.15, 1.23, C.orange, [timoshenkoTip(PROB) * 1e3, "Timoshenko–Goodier"], false);
      panel(480, 190, "σx at the wall corner [MPa]", nd, R.map((r) => r.sCorner / 1e6), 65, 100, C.red, [75, "beam theory Mc/I"], true, (v) => fmt(v, 1));
      out.innerHTML = `<span>From ${nd[0]} to ${nd[4]} unknowns: changes ${chg.map((c) => fmt(c, 2) + " %").join(", ")}. The deflection settles; the corner stress keeps rising (a singularity of the perfectly rigid wall).</span>`;
    }
    onVisible(root, () => draw(), () => {});
  }

  // ============================================================== mount
  window.FEM = { solveFE, keQ8, meshQ8, shapeQ8, Dmat, PROB, timoshenkoTip };
  const REG = { "fig-mesh": figMesh, "fig-sf1d": figSF1D, "fig-tent": figTent, "fig-gauss": figGauss, "fig-jacobian": figJacobian,
    "fig-kecol": figKeColumn, "fig-assembly": figAssembly, "fig-loads": figLoads, "fig-solve": figSolve, "fig-conv": figConvergence };
  function mount() { for (const id in REG) { const n = document.getElementById(id); if (n && !n.dataset.mounted) { n.dataset.mounted = 1; REG[id](n); } } }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount); else mount();
})();
