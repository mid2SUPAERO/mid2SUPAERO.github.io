/* BDFPlot - canvas plotter for diagrams along a path (N, V, M, T, displacements, stresses). No dependencies.
 *
 *   const P = BDFPlot.create(container, { onHover })
 *   P.set({ title, xlabel, ylabel, series: [{ name, color, x, y, fill }], marks: [{ x, y, label }], guides: [{ x, label }], invertY })
 *   P.fit(); P.png(width, height) -> Promise<Uint8Array>; P.canvas(width, height) -> canvas
 *
 * NaN in y breaks a curve (jumps between elements are drawn as vertical lines when x repeats).
 * Mouse: drag = box zoom, Shift+drag = pan, wheel = zoom at cursor, double-click = fit.
 * Axis and tick logic adapted from BinView's plotter (MIT, polynomialconsultant).
 */
const BDFPlot = (() => {
  "use strict";
  function niceStep(span, n) {
    const raw = span / Math.max(1, n), p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p;
    return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p;
  }
  function ticks(lo, hi, n) {
    if (!(hi > lo)) return [lo];
    const s = niceStep(hi - lo, n), out = [];
    for (let v = Math.ceil(lo / s) * s; v <= hi + s * 1e-9; v += s) out.push(Math.abs(v) < s * 1e-9 ? 0 : v);
    return out;
  }
  function axisExp(lo, hi) {
    const m = Math.max(Math.abs(lo), Math.abs(hi));
    if (!m || (m >= 1e-2 && m < 1e5)) return 0;
    return 3 * Math.floor(Math.log10(m) / 3);
  }
  function fmtTick(v, exp, step) {
    const s = v / Math.pow(10, exp), st = step / Math.pow(10, exp);
    return s.toFixed(Math.max(0, Math.min(6, -Math.floor(Math.log10(st) + 1e-9))));
  }
  const SUP = { "-": "⁻", 0: "⁰", 1: "¹", 2: "²", 3: "³", 4: "⁴", 5: "⁵", 6: "⁶", 7: "⁷", 8: "⁸", 9: "⁹" };
  const sup = (n) => String(n).split("").map((c) => SUP[c] ?? c).join("");
  const fmtNum = (v) => (v === 0 ? "0" : Math.abs(v) >= 1e-3 && Math.abs(v) < 1e6 ? String(+v.toPrecision(5)) : v.toExponential(3));

  function theme(el) {
    const cs = getComputedStyle(el), v = (n, d) => (cs.getPropertyValue(n) || "").trim() || d;
    return { bg: v("--plot-bg", "#ffffff"), fg: v("--plot-fg", "#1d2433"), mute: v("--plot-mute", "#6b7280"), grid: v("--plot-grid", "#e5e7eb"), acc: v("--acc", "#1e88e5") };
  }

  function create(host, opts = {}) {
    const cv = document.createElement("canvas");
    cv.style.cssText = "width:100%;height:100%;display:block;cursor:crosshair";
    host.appendChild(cv);
    let D = { series: [], marks: [], guides: [] }, V = null, hover = null, drag = null;

    function extent() {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const s of D.series) for (let i = 0; i < s.x.length; i++) {
        const y = s.y[i];
        if (!Number.isFinite(y)) continue;
        x0 = Math.min(x0, s.x[i]); x1 = Math.max(x1, s.x[i]); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
      if (!Number.isFinite(x0)) return { x0: 0, x1: 1, y0: -1, y1: 1 };
      if (D.series.some((s) => s.fill)) { y0 = Math.min(y0, 0); y1 = Math.max(y1, 0); }
      const sp = y1 - y0, m = Math.max(Math.abs(y0), Math.abs(y1));
      if (sp <= 1e-9 * m || sp === 0) { const d = m ? m * 0.5 : 1; y0 -= d; y1 += d; }
      else { y0 -= sp * 0.08; y1 += sp * 0.08; }
      if (x1 === x0) { x0 -= 0.5; x1 += 0.5; }
      return { x0, x1, y0, y1 };
    }
    function layout(W, H, ctx) {
      return { l: 74, r: 18, t: D.title ? 34 : 14, b: 46, W, H, ctx };
    }
    function draw(target, W, H, scale = 1) {
      const ctx = target.getContext("2d"), T = theme(host);
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.fillStyle = T.bg; ctx.fillRect(0, 0, W, H);
      const L = layout(W, H), pw = W - L.l - L.r, ph = H - L.t - L.b;
      if (pw < 20 || ph < 20) return L;
      const v = V || extent();
      const inv = !!D.invertY;
      const X = (x) => L.l + (x - v.x0) / (v.x1 - v.x0) * pw;
      const Y = (y) => { const f = (y - v.y0) / (v.y1 - v.y0); return inv ? L.t + f * ph : L.t + ph - f * ph; };
      ctx.font = "12px system-ui, sans-serif"; ctx.textBaseline = "middle";
      // grid + ticks
      const ex = axisExp(v.x0, v.x1), ey = axisExp(v.y0, v.y1);
      const tx = ticks(v.x0, v.x1, Math.max(2, pw / 90)), ty = ticks(v.y0, v.y1, Math.max(2, ph / 45));
      const sx = tx.length > 1 ? tx[1] - tx[0] : 1, sy = ty.length > 1 ? ty[1] - ty[0] : 1;
      ctx.strokeStyle = T.grid; ctx.lineWidth = 1; ctx.fillStyle = T.mute;
      ctx.textAlign = "center";
      for (const t of tx) { const x = Math.round(X(t)) + 0.5; ctx.beginPath(); ctx.moveTo(x, L.t); ctx.lineTo(x, L.t + ph); ctx.stroke(); ctx.fillText(fmtTick(t, ex, sx), x, L.t + ph + 13); }
      ctx.textAlign = "right";
      for (const t of ty) { const y = Math.round(Y(t)) + 0.5; ctx.beginPath(); ctx.moveTo(L.l, y); ctx.lineTo(L.l + pw, y); ctx.stroke(); ctx.fillText(fmtTick(t, ey, sy), L.l - 6, y); }
      // zero line and guides
      if (v.y0 < 0 && v.y1 > 0) { ctx.strokeStyle = T.mute; ctx.beginPath(); ctx.moveTo(L.l, Math.round(Y(0)) + 0.5); ctx.lineTo(L.l + pw, Math.round(Y(0)) + 0.5); ctx.stroke(); }
      ctx.save(); ctx.beginPath(); ctx.rect(L.l, L.t, pw, ph); ctx.clip();
      ctx.setLineDash([3, 4]); ctx.strokeStyle = T.mute; ctx.fillStyle = T.mute; ctx.textAlign = "left"; ctx.font = "10.5px system-ui, sans-serif";
      for (const g of D.guides || []) { const x = Math.round(X(g.x)) + 0.5; ctx.beginPath(); ctx.moveTo(x, L.t); ctx.lineTo(x, L.t + ph); ctx.stroke(); if (g.label) ctx.fillText(g.label, x + 3, L.t + 8); }
      ctx.setLineDash([]);
      // series
      for (const s of D.series) {
        const col = s.color || T.acc;
        if (s.fill) {
          ctx.fillStyle = col; ctx.globalAlpha = 0.16; let open = false;
          for (let i = 0; i <= s.x.length; i++) {
            const ok = i < s.x.length && Number.isFinite(s.y[i]);
            if (ok && !open) { ctx.beginPath(); ctx.moveTo(X(s.x[i]), Y(0)); open = true; }
            if (ok) ctx.lineTo(X(s.x[i]), Y(s.y[i]));
            if (!ok && open) { ctx.lineTo(X(s.x[i - 1]), Y(0)); ctx.closePath(); ctx.fill(); open = false; }
          }
          ctx.globalAlpha = 1;
        }
        ctx.strokeStyle = col; ctx.lineWidth = s.width || 2; ctx.lineJoin = "round"; ctx.beginPath(); let pen = false;
        for (let i = 0; i < s.x.length; i++) {
          if (!Number.isFinite(s.y[i])) { pen = false; continue; }
          if (pen) ctx.lineTo(X(s.x[i]), Y(s.y[i])); else ctx.moveTo(X(s.x[i]), Y(s.y[i]));
          pen = true;
        }
        ctx.stroke();
      }
      // marks
      ctx.font = "600 11.5px system-ui, sans-serif";
      for (const m of D.marks || []) {
        const x = X(m.x), y = Y(m.y);
        ctx.fillStyle = m.color || T.fg; ctx.beginPath(); ctx.arc(x, y, 3.5, 0, 2 * Math.PI); ctx.fill();
        const up = inv ? m.y < 0 : m.y >= 0, tw = ctx.measureText(m.label).width;
        const lx = Math.min(Math.max(x - tw / 2, L.l + 2), L.l + pw - tw - 2), ly = y + (up ? -11 : 11);
        ctx.fillStyle = T.bg; ctx.globalAlpha = 0.85; ctx.fillRect(lx - 2, ly - 7, tw + 4, 14); ctx.globalAlpha = 1;
        ctx.fillStyle = T.fg; ctx.textAlign = "left"; ctx.fillText(m.label, lx, ly);
      }
      // hover
      if (hover && target === cv) {
        const x = Math.round(X(hover.x)) + 0.5;
        ctx.strokeStyle = T.fg; ctx.globalAlpha = 0.5; ctx.beginPath(); ctx.moveTo(x, L.t); ctx.lineTo(x, L.t + ph); ctx.stroke(); ctx.globalAlpha = 1;
        const lines = [`x = ${fmtNum(hover.x)}`];
        for (const s of D.series) { const yv = interp(s, hover.x); if (yv != null) { lines.push(`${s.name}: ${fmtNum(yv)}`); ctx.fillStyle = s.color || T.acc; ctx.beginPath(); ctx.arc(x, Y(yv), 3, 0, 2 * Math.PI); ctx.fill(); } }
        ctx.font = "12px system-ui, sans-serif";
        const w = Math.max(...lines.map((t) => ctx.measureText(t).width)) + 14, h = lines.length * 16 + 8;
        const bx = x + 12 + w > L.l + pw ? x - 12 - w : x + 12, by = L.t + 6;
        ctx.fillStyle = T.bg; ctx.strokeStyle = T.grid; ctx.fillRect(bx, by, w, h); ctx.strokeRect(bx + 0.5, by + 0.5, w, h);
        ctx.fillStyle = T.fg; ctx.textAlign = "left";
        lines.forEach((t, i) => ctx.fillText(t, bx + 7, by + 12 + i * 16));
      }
      if (drag && drag.box && target === cv) { ctx.strokeStyle = T.acc; ctx.setLineDash([4, 3]); ctx.strokeRect(drag.x0, drag.y0, drag.x - drag.x0, drag.y - drag.y0); ctx.setLineDash([]); }
      ctx.restore();
      // frame, labels
      ctx.strokeStyle = T.mute; ctx.strokeRect(L.l + 0.5, L.t + 0.5, pw, ph);
      ctx.fillStyle = T.fg; ctx.textAlign = "center"; ctx.font = "12.5px system-ui, sans-serif";
      ctx.fillText((D.xlabel || "") + (ex ? `  ×10${sup(ex)}` : ""), L.l + pw / 2, H - 12);
      ctx.save(); ctx.translate(16, L.t + ph / 2); ctx.rotate(-Math.PI / 2);
      ctx.fillText((D.ylabel || "") + (ey ? `  ×10${sup(ey)}` : "") + (inv ? "  (axis down)" : ""), 0, 0); ctx.restore();
      if (D.title) { ctx.font = "600 14px system-ui, sans-serif"; ctx.textAlign = "left"; ctx.fillText(D.title, L.l, 17); }
      // legend
      if (D.series.length > 1) {
        ctx.font = "12px system-ui, sans-serif"; ctx.textAlign = "left";
        let lx = L.l + pw - 8, ly = L.t + ph - 10;
        for (const s of [...D.series].reverse()) {
          const tw = ctx.measureText(s.name).width; lx = L.l + pw - tw - 30;
          ctx.fillStyle = T.bg; ctx.globalAlpha = 0.8; ctx.fillRect(lx - 4, ly - 8, tw + 30, 16); ctx.globalAlpha = 1;
          ctx.fillStyle = s.color || T.acc; ctx.fillRect(lx, ly - 2, 16, 4); ctx.fillStyle = T.fg; ctx.fillText(s.name, lx + 22, ly); ly -= 17;
        }
      }
      L.X = X; L.Y = Y; L.v = v; L.pw = pw; L.ph = ph;
      return L;
    }
    function interp(s, x) {
      let best = null;
      for (let i = 0; i < s.x.length - 1; i++) {
        const a = s.x[i], b = s.x[i + 1];
        if (!Number.isFinite(s.y[i]) || !Number.isFinite(s.y[i + 1])) continue;
        if (x >= Math.min(a, b) && x <= Math.max(a, b)) { best = b === a ? s.y[i + 1] : s.y[i] + (s.y[i + 1] - s.y[i]) * (x - a) / (b - a); }
      }
      return best;
    }
    let lastL = null;
    function render() {
      const r = host.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
      const W = Math.max(50, r.width), H = Math.max(50, r.height);
      if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
      lastL = draw(cv, W, H, dpr);
    }
    const ro = new ResizeObserver(() => render()); ro.observe(host);
    const pos = (e) => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const toData = (p) => {
      const L = lastL, v = L.v, fx = (p.x - L.l) / L.pw, fy = (p.y - L.t) / L.ph;
      return { x: v.x0 + fx * (v.x1 - v.x0), y: D.invertY ? v.y0 + fy * (v.y1 - v.y0) : v.y1 - fy * (v.y1 - v.y0) };
    };
    cv.addEventListener("mousemove", (e) => {
      if (!lastL || !lastL.v) return;
      const p = pos(e);
      if (drag) {
        if (drag.pan) {
          const a = toData(drag.last), b = toData(p);
          V = { x0: V.x0 - (b.x - a.x), x1: V.x1 - (b.x - a.x), y0: V.y0 - (b.y - a.y), y1: V.y1 - (b.y - a.y) };
          drag.last = p;
        } else { drag.x = p.x; drag.y = p.y; drag.box = Math.abs(p.x - drag.x0) > 4 || Math.abs(p.y - drag.y0) > 4; }
      }
      hover = { x: toData(p).x };
      render();
      if (opts.onHover) opts.onHover(hover.x);
    });
    cv.addEventListener("mouseleave", () => { hover = null; render(); if (opts.onHover) opts.onHover(null); });
    cv.addEventListener("mousedown", (e) => { const p = pos(e); V = V || lastL.v; drag = { x0: p.x, y0: p.y, x: p.x, y: p.y, pan: e.shiftKey || e.button === 1, last: p }; });
    window.addEventListener("mouseup", () => {
      if (drag && drag.box && !drag.pan) {
        const a = toData({ x: drag.x0, y: drag.y0 }), b = toData({ x: drag.x, y: drag.y });
        V = { x0: Math.min(a.x, b.x), x1: Math.max(a.x, b.x), y0: Math.min(a.y, b.y), y1: Math.max(a.y, b.y) };
      }
      drag = null; render();
    });
    cv.addEventListener("dblclick", () => { V = null; render(); });
    cv.addEventListener("wheel", (e) => {
      e.preventDefault();
      if (!lastL || !lastL.v) return;
      const c = toData(pos(e)), k = e.deltaY > 0 ? 1.2 : 1 / 1.2, v = V || lastL.v;
      V = e.shiftKey ? { ...v, y0: c.y + (v.y0 - c.y) * k, y1: c.y + (v.y1 - c.y) * k } : { ...v, x0: c.x + (v.x0 - c.x) * k, x1: c.x + (v.x1 - c.x) * k };
      render();
    }, { passive: false });

    return {
      set(d) { D = { series: [], marks: [], guides: [], ...d }; V = null; render(); },
      fit() { V = null; render(); },
      render,
      canvas(W = 1400, H = 700) { const c = document.createElement("canvas"); c.width = W; c.height = H; const keep = hover; hover = null; draw(c, W, H, 1); hover = keep; return c; },
      async png(W, H) { const c = this.canvas(W, H); const b = await new Promise((r) => c.toBlob(r, "image/png")); return new Uint8Array(await b.arrayBuffer()); },
      get data() { return D; },
    };
  }
  return { create, ticks, fmtNum };
})();
if (typeof module !== "undefined") module.exports = BDFPlot;
