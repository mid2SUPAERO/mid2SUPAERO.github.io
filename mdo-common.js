/* Shared helpers for the MDO articles: DOM, sliders, canvas plots, contours, colour maps. Vanilla JS, no dependencies. */
(function () {
  "use strict";
  const C = { cream: "#faf8f4", ink: "#1c1c1c", muted: "#7a7a7a", orange: "#e07b28", navy: "#1f3b73",
              green: "#2e8b57", red: "#c0392b", purple: "#7b3fa0", blue: "#2f7fc1", rule: "#e4e0d8", grid: "#ece7dd" };
  const SVGNS = "http://www.w3.org/2000/svg";

  function el(tag, attrs = {}, parent) {
    const e = document.createElement(tag);
    for (const k in attrs) { if (k === "html") e.innerHTML = attrs[k]; else if (k === "text") e.textContent = attrs[k]; else e.setAttribute(k, attrs[k]); }
    if (parent) parent.appendChild(e); return e;
  }
  function slider(parent, label, min, max, step, value, fmt, onInput) {
    const w = el("div", { class: "ctrl" }, parent);
    el("label", { html: label }, w);
    const r = el("input", { type: "range", min, max, step, value }, w);
    const v = el("span", { class: "val" }, w);
    const upd = () => { v.textContent = fmt(+r.value); onInput(+r.value); };
    r.addEventListener("input", upd); v.textContent = fmt(+value);
    return { input: r, set: (x) => { r.value = x; upd(); }, get: () => +r.value };
  }
  function button(parent, text, onClick) { const b = el("button", { class: "btn", type: "button", text }, parent); b.addEventListener("click", onClick); return b; }
  function hidpi(canvas, w, h) {
    const r = window.devicePixelRatio || 1; canvas.width = w * r; canvas.height = h * r;
    canvas.style.width = w + "px"; canvas.style.height = h + "px";
    const ctx = canvas.getContext("2d"); ctx.setTransform(r, 0, 0, r, 0, 0); return ctx;
  }
  // figure shell: title, subtitle, row container, controls
  function shell(id, title, sub) {
    const root = document.getElementById(id); root.classList.add("fig");
    el("div", { class: "fig-title", text: title }, root); el("div", { class: "fig-sub", html: sub }, root);
    return root;
  }

  // magma-like colour map (t in [0,1]) -> [r,g,b]
  const MAGMA = [[0.001,0.000,0.014],[0.079,0.046,0.208],[0.232,0.059,0.437],[0.390,0.100,0.502],[0.550,0.161,0.506],[0.716,0.215,0.475],[0.868,0.288,0.409],[0.967,0.439,0.360],[0.995,0.624,0.427],[0.996,0.808,0.569],[0.987,0.991,0.749]];
  function magma(t) {
    t = Math.max(0, Math.min(1, t)) * (MAGMA.length - 1); const i = Math.min(MAGMA.length - 2, Math.floor(t)), f = t - i;
    return [0, 1, 2].map(k => Math.round(255 * (MAGMA[i][k] * (1 - f) + MAGMA[i + 1][k] * f)));
  }
  // soft blue map used for fuel burn (low = dark blue, high = pale)
  function blues(t) { t = Math.max(0, Math.min(1, t)); const a = [31, 59, 115], b = [247, 244, 236]; return [0, 1, 2].map(k => Math.round(a[k] * (1 - t) + b[k] * t)); }

  /* Plot: a canvas with data coordinates */
  class Plot {
    constructor(canvas, W, H, xr, yr, m) {
      this.ctx = hidpi(canvas, W, H); this.W = W; this.H = H; this.xr = xr; this.yr = yr;
      this.m = Object.assign({ l: 46, r: 12, t: 12, b: 34 }, m || {});
      this.canvas = canvas;
    }
    X(x) { return this.m.l + (x - this.xr[0]) / (this.xr[1] - this.xr[0]) * (this.W - this.m.l - this.m.r); }
    Y(y) { return this.H - this.m.b - (y - this.yr[0]) / (this.yr[1] - this.yr[0]) * (this.H - this.m.t - this.m.b); }
    invX(px) { return this.xr[0] + (px - this.m.l) / (this.W - this.m.l - this.m.r) * (this.xr[1] - this.xr[0]); }
    invY(py) { return this.yr[0] + (this.H - this.m.b - py) / (this.H - this.m.t - this.m.b) * (this.yr[1] - this.yr[0]); }
    clear() { this.ctx.clearRect(0, 0, this.W, this.H); }
    clip(on) { const c = this.ctx; if (on) { c.save(); c.beginPath(); c.rect(this.m.l, this.m.t, this.W - this.m.l - this.m.r, this.H - this.m.t - this.m.b); c.clip(); } else c.restore(); }
    axes(o = {}) {
      const c = this.ctx, { l, r, t, b } = this.m;
      c.save(); c.strokeStyle = C.grid; c.fillStyle = C.muted; c.font = "11px -apple-system, Helvetica, Arial, sans-serif"; c.lineWidth = 1;
      const xt = o.xticks || ticks(this.xr[0], this.xr[1], 6), yt = o.yticks || ticks(this.yr[0], this.yr[1], 5);
      c.textAlign = "center"; c.textBaseline = "top";
      xt.forEach(v => { const px = this.X(v); if (o.grid !== false) { c.beginPath(); c.moveTo(px, t); c.lineTo(px, this.H - b); c.stroke(); } c.fillText(o.xfmt ? o.xfmt(v) : fmtTick(v), px, this.H - b + 4); });
      c.textAlign = "right"; c.textBaseline = "middle";
      yt.forEach(v => { const py = this.Y(v); if (o.grid !== false) { c.beginPath(); c.moveTo(l, py); c.lineTo(this.W - r, py); c.stroke(); } c.fillText(o.yfmt ? o.yfmt(v) : fmtTick(v), l - 5, py); });
      c.strokeStyle = "#bbb"; c.strokeRect(l, t, this.W - l - r, this.H - t - b);
      c.fillStyle = C.ink; c.font = "12px -apple-system, Helvetica, Arial, sans-serif"; c.textAlign = "center"; c.textBaseline = "alphabetic";
      if (o.xlabel) c.fillText(o.xlabel, l + (this.W - l - r) / 2, this.H - 4);
      if (o.ylabel) { c.save(); c.translate(11, t + (this.H - t - b) / 2); c.rotate(-Math.PI / 2); c.fillText(o.ylabel, 0, 0); c.restore(); }
      c.restore();
    }
    line(xs, ys, color, w, dash) {
      const c = this.ctx; c.save(); c.strokeStyle = color || C.navy; c.lineWidth = w || 2; if (dash) c.setLineDash(dash);
      c.beginPath(); xs.forEach((x, i) => { const px = this.X(x), py = this.Y(ys[i]); i ? c.lineTo(px, py) : c.moveTo(px, py); }); c.stroke(); c.restore();
    }
    dots(xs, ys, color, rad) { const c = this.ctx; c.save(); c.fillStyle = color || C.navy; xs.forEach((x, i) => { c.beginPath(); c.arc(this.X(x), this.Y(ys[i]), rad || 3, 0, 7); c.fill(); }); c.restore(); }
    star(x, y, color, size) {
      const c = this.ctx, px = this.X(x), py = this.Y(y), s = size || 9; c.save(); c.fillStyle = color || C.red; c.strokeStyle = "#fff"; c.lineWidth = 1.5; c.beginPath();
      for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? s * 0.45 : s; c.lineTo(px + rr * Math.cos(a), py + rr * Math.sin(a)); } c.closePath(); c.fill(); c.stroke(); c.restore();
    }
    arrow(x0, y0, x1, y1, color, w) {
      const c = this.ctx, ax = this.X(x0), ay = this.Y(y0), bx = this.X(x1), by = this.Y(y1); c.save(); c.strokeStyle = c.fillStyle = color; c.lineWidth = w || 2;
      c.beginPath(); c.moveTo(ax, ay); c.lineTo(bx, by); c.stroke(); const a = Math.atan2(by - ay, bx - ax), h = 8;
      c.beginPath(); c.moveTo(bx, by); c.lineTo(bx - h * Math.cos(a - 0.4), by - h * Math.sin(a - 0.4)); c.lineTo(bx - h * Math.cos(a + 0.4), by - h * Math.sin(a + 0.4)); c.closePath(); c.fill(); c.restore();
    }
    text(s, x, y, color, align, font) { const c = this.ctx; c.save(); c.fillStyle = color || C.ink; c.font = font || "12px -apple-system, Helvetica, Arial, sans-serif"; c.textAlign = align || "left"; c.fillText(s, this.X(x), this.Y(y)); c.restore(); }
    /* heat map of fn(x,y) -> t in [0,1]; cmap returns [r,g,b] */
    heat(fn, cmap, res) {
      const { l, r, t, b } = this.m, pw = this.W - l - r, ph = this.H - t - b, st = res || 3, c = this.ctx;
      for (let i = 0; i < pw; i += st) for (let j = 0; j < ph; j += st) {
        const x = this.invX(l + i + st / 2), y = this.invY(t + j + st / 2), col = cmap(fn(x, y)); c.fillStyle = `rgb(${col[0]},${col[1]},${col[2]})`; c.fillRect(l + i, t + j, st, st);
      }
    }
    /* iso-lines of fn(x,y) by marching squares on an n x n grid */
    contour(fn, levels, color, w, n) {
      n = n || 90; const c = this.ctx; c.save(); c.strokeStyle = color || "rgba(0,0,0,.35)"; c.lineWidth = w || 1;
      const xs = [], ys = [], v = []; for (let i = 0; i <= n; i++) xs.push(this.xr[0] + (this.xr[1] - this.xr[0]) * i / n); for (let j = 0; j <= n; j++) ys.push(this.yr[0] + (this.yr[1] - this.yr[0]) * j / n);
      for (let i = 0; i <= n; i++) { v.push([]); for (let j = 0; j <= n; j++) v[i].push(fn(xs[i], ys[j])); }
      levels.forEach(L => { c.beginPath(); for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        const a = v[i][j] - L, bb = v[i + 1][j] - L, cc = v[i + 1][j + 1] - L, d = v[i][j + 1] - L, pts = [];
        const lerp = (p, q, x1, y1, x2, y2) => { const tt = p / (p - q); return [x1 + tt * (x2 - x1), y1 + tt * (y2 - y1)]; };
        if (a * bb < 0) pts.push(lerp(a, bb, xs[i], ys[j], xs[i + 1], ys[j])); if (bb * cc < 0) pts.push(lerp(bb, cc, xs[i + 1], ys[j], xs[i + 1], ys[j + 1]));
        if (cc * d < 0) pts.push(lerp(cc, d, xs[i + 1], ys[j + 1], xs[i], ys[j + 1])); if (d * a < 0) pts.push(lerp(d, a, xs[i], ys[j + 1], xs[i], ys[j]));
        for (let k = 0; k + 1 < pts.length; k += 2) { c.moveTo(this.X(pts[k][0]), this.Y(pts[k][1])); c.lineTo(this.X(pts[k + 1][0]), this.Y(pts[k + 1][1])); } }
        c.stroke(); }); c.restore();
    }
    onPointer(cb) {
      const f = (e) => { const r = this.canvas.getBoundingClientRect(); const p = e.touches ? e.touches[0] : e; cb(this.invX(p.clientX - r.left), this.invY(p.clientY - r.top), e); };
      let down = false; this.canvas.style.touchAction = "none"; this.canvas.style.cursor = "crosshair";
      this.canvas.addEventListener("pointerdown", (e) => { down = true; this.canvas.setPointerCapture(e.pointerId); f(e); });
      this.canvas.addEventListener("pointermove", (e) => { if (down) f(e); }); this.canvas.addEventListener("pointerup", () => { down = false; });
    }
  }
  function ticks(a, b, n) {
    const span = b - a, raw = span / n, mag = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / mag, step = (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * mag, out = [];
    for (let v = Math.ceil(a / step - 1e-9) * step; v <= b + 1e-9; v += step) out.push(+v.toFixed(10)); return out;
  }
  function fmtTick(v) { const a = Math.abs(v); if (a !== 0 && (a >= 1e4 || a < 1e-2)) return v.toExponential(0); return String(+v.toFixed(3)); }
  // small dense linear algebra (Gaussian elimination with partial pivoting)
  function solve(A, b) {
    const n = b.length, M = A.map((r, i) => r.slice().concat([b[i]]));
    for (let i = 0; i < n; i++) { let p = i; for (let k = i + 1; k < n; k++) if (Math.abs(M[k][i]) > Math.abs(M[p][i])) p = k; [M[i], M[p]] = [M[p], M[i]];
      for (let k = i + 1; k < n; k++) { const f = M[k][i] / M[i][i]; for (let j = i; j <= n; j++) M[k][j] -= f * M[i][j]; } }
    const x = new Array(n).fill(0); for (let i = n - 1; i >= 0; i--) { let s = M[i][n]; for (let j = i + 1; j < n; j++) s -= M[i][j] * x[j]; x[i] = s / M[i][i]; } return x;
  }
  function eig2(a, b, c) { // symmetric [[a,b],[b,c]] ascending
    const tr = a + c, det = a * c - b * b, disc = Math.sqrt(Math.max(0, tr * tr / 4 - det)); return [tr / 2 - disc, tr / 2 + disc];
  }
  window.MDO = { C, el, slider, button, hidpi, shell, magma, blues, Plot, ticks, solve, eig2 };
})();
