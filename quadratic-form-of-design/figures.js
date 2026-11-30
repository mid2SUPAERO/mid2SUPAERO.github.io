/* Interactive figures for "The Geometry of Stiffness".
   Vanilla JS, no dependencies. Each figure mounts into a <div id="...">. */
(function () {
  "use strict";

  // ------------------------------------------------------------------ utils
  const C = {
    cream: "#faf8f4", ink: "#1c1c1c", muted: "#7a7a7a", orange: "#e07b28",
    navy: "#1f3b73", green: "#2e8b57", red: "#c0392b", purple: "#7b3fa0", rule: "#e4e0d8"
  };
  const SVGNS = "http://www.w3.org/2000/svg";

  function el(tag, attrs = {}, parent) {
    const e = document.createElement(tag);
    for (const k in attrs) {
      if (k === "html") e.innerHTML = attrs[k];
      else if (k === "text") e.textContent = attrs[k];
      else e.setAttribute(k, attrs[k]);
    }
    if (parent) parent.appendChild(e);
    return e;
  }
  function sv(tag, attrs = {}, parent) {
    const e = document.createElementNS(SVGNS, tag);
    for (const k in attrs) {
      if (k === "text") e.textContent = attrs[k];
      else e.setAttribute(k, attrs[k]);
    }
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
    return { input: r, set: (x) => { r.value = x; upd(); } };
  }
  function button(parent, text, onClick) {
    const b = el("button", { class: "btn", type: "button", text }, parent);
    b.addEventListener("click", onClick);
    return b;
  }
  function hidpi(canvas, w, h) {
    const r = window.devicePixelRatio || 1;
    canvas.width = w * r; canvas.height = h * r;
    canvas.style.width = w + "px"; canvas.style.height = h + "px";
    const ctx = canvas.getContext("2d");
    ctx.setTransform(r, 0, 0, r, 0, 0);
    return ctx;
  }
  // symmetric 2x2 eigen-decomposition [[a,b],[b,c]] -> ascending
  function eig2(a, b, c) {
    const tr = a + c, det = a * c - b * b;
    const disc = Math.sqrt(Math.max(0, tr * tr / 4 - det));
    const l1 = tr / 2 - disc, l2 = tr / 2 + disc;
    let v1;
    if (Math.abs(b) > 1e-12) v1 = [b, l1 - a];
    else v1 = a <= c ? [1, 0] : [0, 1];
    const n = Math.hypot(v1[0], v1[1]);
    v1 = [v1[0] / n, v1[1] / n];
    const v2 = [-v1[1], v1[0]];
    return { l: [l1, l2], v: [v1, v2] };
  }
  // generalised problem K phi = w2 M phi with M = diag(m2, m3)
  function genEig(K, m2, m3) {
    const s2 = 1 / Math.sqrt(m2), s3 = 1 / Math.sqrt(m3);
    const e = eig2(K[0][0] * s2 * s2, K[0][1] * s2 * s3, K[1][1] * s3 * s3);
    // mass-normalised modes phi = M^-1/2 psi
    const phi = e.v.map((p) => [p[0] * s2, p[1] * s3]);
    return { w2: e.l, phi };
  }
  const fmt = (x, d = 0) => x.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  function matrixHTML(M, d = 0) {
    return '<span class="mat"><table>' + M.map((r) =>
      "<tr>" + r.map((x) => "<td>" + fmt(x, d) + "</td>").join("") + "</tr>").join("") + "</table></span>";
  }
  // magma-like ramp (dark purple -> cream), t in [0,1]
  const RAMP = [[59, 31, 79], [107, 63, 114], [168, 96, 122], [227, 154, 120], [246, 216, 168]];
  function ramp(t, alpha = 1) {
    t = Math.min(1, Math.max(0, t)) * (RAMP.length - 1);
    const i = Math.min(RAMP.length - 2, Math.floor(t)), f = t - i;
    const c = RAMP[i].map((x, k) => Math.round(x + f * (RAMP[i + 1][k] - x)));
    return `rgba(${c[0]},${c[1]},${c[2]},${alpha})`;
  }
  function arrow(ctx, x0, y0, x1, y1, color, w = 2.5, head = 9) {
    const a = Math.atan2(y1 - y0, x1 - x0);
    ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = w;
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1 - head * 0.6 * Math.cos(a), y1 - head * 0.6 * Math.sin(a)); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x1, y1);
    ctx.lineTo(x1 - head * Math.cos(a - 0.4), y1 - head * Math.sin(a - 0.4));
    ctx.lineTo(x1 - head * Math.cos(a + 0.4), y1 - head * Math.sin(a + 0.4));
    ctx.closePath(); ctx.fill();
  }
  function svgArrowDefs(svg, id, color) {
    let defs = svg.querySelector("defs") || sv("defs", {}, svg);
    const m = sv("marker", { id, viewBox: "0 0 10 10", refX: 8, refY: 5, markerWidth: 7, markerHeight: 7, orient: "auto-start-reverse" }, defs);
    sv("path", { d: "M0,0 L10,5 L0,10 z", fill: color }, m);
  }
  // run animation only while visible
  function onVisible(node, start, stop) {
    if (!("IntersectionObserver" in window)) { start(); return; }
    new IntersectionObserver((es) => es.forEach((e) => (e.isIntersecting ? start() : stop())), { threshold: 0.05 }).observe(node);
  }

  // =================================================================
  // FIGURE 1 — Stiffness is the curvature of energy (3D bowl + level sets)
  // =================================================================
  function figBowl(root) {
    const st = { k1: 1000, k2: 1000, az: 0.75, el: 1.0, dragging: false, auto: true };
    const row = el("div", { class: "fig-row" }, root);
    const W = 430, H = 330;
    const cv = el("canvas", {}, row);
    const ctx = hidpi(cv, W, H);
    const S = 250;
    const svg = sv("svg", { width: S, height: S + 20, viewBox: `0 0 ${S} ${S + 20}` }, row);

    const ctr = el("div", { class: "controls" }, root);
    slider(ctr, "k<sub>1</sub>", 0, 2000, 10, st.k1, (v) => fmt(v) + " N/m", (v) => { st.k1 = v; draw(); });
    slider(ctr, "k<sub>2</sub>", 100, 2000, 10, st.k2, (v) => fmt(v) + " N/m", (v) => { st.k2 = v; draw(); });
    const bAuto = button(ctr, "⟳ auto-rotate", () => { st.auto = !st.auto; bAuto.classList.toggle("active", st.auto); });
    bAuto.classList.add("active");
    const out = el("div", { class: "readout" }, root);
    el("div", { class: "caption-note", html:
      "Left: height and colour = second variation δ²Π (dark low, light high); drag to rotate. Black curve: one level set. " +
      "Orange arrows: eigenvectors of <b>K</b><sub>R</sub> = principal directions of curvature. " +
      "Right: level sets ½ δd<sup>T</sup>K<sub>R</sub>δd = c, seen from above. Slide k<sub>1</sub> to 0 to remove the support." }, root);

    cv.addEventListener("pointerdown", (e) => { st.dragging = true; st.px = e.clientX; st.py = e.clientY; cv.setPointerCapture(e.pointerId); });
    cv.addEventListener("pointermove", (e) => {
      if (!st.dragging) return;
      st.az += (e.clientX - st.px) * 0.01; st.el = Math.min(1.3, Math.max(0.15, st.el + (e.clientY - st.py) * 0.006));
      st.px = e.clientX; st.py = e.clientY; drawBowl();
    });
    cv.addEventListener("pointerup", () => (st.dragging = false));
    cv.style.cursor = "grab"; cv.style.touchAction = "none";

    const R = 1.7, ZMAX = 1.5, LEVEL = 0.45;
    function K() { const a = st.k1 / 1000, b = st.k2 / 1000; return [[a + b, -b], [-b, b]]; }
    const zf = (Kh, x, y) => 0.5 * (Kh[0][0] * x * x + 2 * Kh[0][1] * x * y + Kh[1][1] * y * y);

    function proj(x, y, z) {
      const ca = Math.cos(st.az), sa = Math.sin(st.az), ce = Math.cos(st.el), se = Math.sin(st.el);
      const u = x * ca - y * sa, w = x * sa + y * ca;
      const sc = 92;
      return { x: W / 2 + sc * u, y: H * 0.58 - sc * (w * se) - sc * 1.0 * z * ce + 40, d: w * ce - z * se };
    }

    function drawBowl() {
      const Kh = K();
      ctx.clearRect(0, 0, W, H);
      const e = eig2(Kh[0][0], Kh[0][1], Kh[1][1]);
      // polar mesh in eigen-coordinates: smooth rim at height ZMAX (capped semi-axes)
      const a = e.l.map((l) => (l > 1e-4 ? Math.min(Math.sqrt(2 * ZMAX / l), R) : R));
      const NR = 14, NT = 40;
      const pt = (r, th) => {
        const u = r * a[0] * Math.cos(th), w = r * a[1] * Math.sin(th);
        const x = u * e.v[0][0] + w * e.v[1][0], y = u * e.v[0][1] + w * e.v[1][1];
        return { x, y, z: zf(Kh, x, y) };
      };
      const items = [];
      for (let i = 0; i < NR; i++) for (let j = 0; j < NT; j++) {
        const th0 = (2 * Math.PI * j) / NT, th1 = (2 * Math.PI * (j + 1)) / NT;
        const Q = [pt(i / NR, th0), pt((i + 1) / NR, th0), pt((i + 1) / NR, th1), pt(i / NR, th1)];
        const P = Q.map((q) => proj(q.x, q.y, q.z));
        const zm = (Q[0].z + Q[1].z + Q[2].z + Q[3].z) / 4;
        items.push({ type: "q", P, zm, d: (P[0].d + P[1].d + P[2].d + P[3].d) / 4 });
      }
      // level curve, depth-sorted with the surface (slightly lifted toward the viewer)
      const lev = [];
      if (e.l[0] > 1e-3) {
        for (let t = 0; t <= 120; t++) {
          const th = (2 * Math.PI * t) / 120;
          const u = Math.sqrt(2 * LEVEL / e.l[0]) * Math.cos(th), w = Math.sqrt(2 * LEVEL / e.l[1]) * Math.sin(th);
          const x = u * e.v[0][0] + w * e.v[1][0], y = u * e.v[0][1] + w * e.v[1][1];
          lev.push(Math.hypot(x, y) <= R * 1.001 ? proj(x, y, LEVEL) : null);
        }
      } else {
        for (const sgn of [-1, 1]) {
          const w = sgn * Math.sqrt(2 * LEVEL / e.l[1]);
          const tm = Math.sqrt(Math.max(0, R * R * (1 - (w * w) / (a[1] * a[1]))));
          for (let t = -tm; t <= tm + 1e-9; t += tm / 40 || 1) {
            lev.push(proj(t * e.v[0][0] + w * e.v[1][0], t * e.v[0][1] + w * e.v[1][1], LEVEL));
          }
          lev.push(null);
        }
      }
      for (let k = 0; k + 1 < lev.length; k++) {
        if (!lev[k] || !lev[k + 1]) continue;
        items.push({ type: "l", A: lev[k], B: lev[k + 1], d: (lev[k].d + lev[k + 1].d) / 2 - 0.05 });
      }
      items.sort((p, q) => q.d - p.d);
      for (const it of items) {
        if (it.type === "q") {
          ctx.beginPath(); ctx.moveTo(it.P[0].x, it.P[0].y);
          for (let k = 1; k < 4; k++) ctx.lineTo(it.P[k].x, it.P[k].y);
          ctx.closePath();
          ctx.fillStyle = ramp(it.zm / ZMAX, 0.96); ctx.fill();
          ctx.strokeStyle = "rgba(255,255,255,0.28)"; ctx.lineWidth = 0.5; ctx.stroke();
        } else {
          ctx.strokeStyle = C.ink; ctx.lineWidth = 2.2; ctx.beginPath();
          ctx.moveTo(it.A.x, it.A.y); ctx.lineTo(it.B.x, it.B.y); ctx.stroke();
        }
      }
      // principal axes at the minimum (drawn on top, like a cross-hair through the bottom)
      const o = proj(0, 0, 0);
      e.v.forEach((v, k) => {
        const Lk = Math.min(a[k] * 0.9, 1.25); const p = proj(Lk * v[0], Lk * v[1], zf(Kh, Lk * v[0], Lk * v[1]));
        arrow(ctx, o.x, o.y, p.x, p.y, C.orange, 2.6);
        ctx.fillStyle = C.orange; ctx.font = "bold 13px Georgia";
        ctx.fillText(String(k + 1), p.x + 5, p.y - 5);
      });
      ctx.fillStyle = C.red; ctx.beginPath(); ctx.arc(o.x, o.y, 5, 0, 7); ctx.fill();
      ctx.fillStyle = C.muted; ctx.font = "11px sans-serif";
      ctx.fillText("height: δ²Π  ·  drag to rotate", 10, H - 10);
    }

    function drawLevels() {
      const Kh = K(), e = eig2(Kh[0][0], Kh[0][1], Kh[1][1]);
      svg.innerHTML = "";
      svgArrowDefs(svg, "ah-or", C.orange);
      const c = S / 2, sc = S / (2 * 2.3);
      sv("rect", { x: 0, y: 0, width: S, height: S, fill: "#fff", stroke: C.rule }, svg);
      const cp = sv("clipPath", { id: "clip-lv" }, svg); sv("rect", { x: 0, y: 0, width: S, height: S }, cp);
      const g = sv("g", { "clip-path": "url(#clip-lv)" }, svg);
      sv("line", { x1: 0, y1: c, x2: S, y2: c, stroke: "#ccc" }, g);
      sv("line", { x1: c, y1: 0, x2: c, y2: S, stroke: "#ccc" }, g);
      [0.12, 0.45, 1.0, 1.8, 2.8].forEach((L, idx) => {
        let d = "";
        if (e.l[0] > 1e-3) {
          for (let t = 0; t <= 120; t++) {
            const th = (2 * Math.PI * t) / 120;
            const a = Math.sqrt(2 * L / e.l[0]) * Math.cos(th), b = Math.sqrt(2 * L / e.l[1]) * Math.sin(th);
            const x = a * e.v[0][0] + b * e.v[1][0], y = a * e.v[0][1] + b * e.v[1][1];
            d += (t ? "L" : "M") + (c + sc * x).toFixed(1) + "," + (c - sc * y).toFixed(1);
          }
        } else {
          for (const s of [-1, 1]) {
            const b = s * Math.sqrt(2 * L / e.l[1]);
            const p = (t) => [c + sc * (t * e.v[0][0] + b * e.v[1][0]), c - sc * (t * e.v[0][1] + b * e.v[1][1])];
            const A = p(-6), B = p(6);
            d += `M${A[0]},${A[1]}L${B[0]},${B[1]}`;
          }
        }
        sv("path", { d, fill: idx === 1 ? "rgba(224,123,40,0.08)" : "none", stroke: idx === 1 ? C.ink : ramp(0.15 + idx * 0.17), "stroke-width": idx === 1 ? 2 : 1.3 }, g);
      });
      e.v.forEach((v, k) => {
        const L = e.l[k] > 1e-3 ? Math.min(2.1, Math.sqrt(2 * 0.45 / e.l[k])) : 2.1;
        sv("line", { x1: c, y1: c, x2: c + sc * L * v[0], y2: c - sc * L * v[1], stroke: C.orange, "stroke-width": 2.4, "marker-end": "url(#ah-or)" }, g);
        sv("text", { x: c + sc * L * v[0] + 6, y: c - sc * L * v[1] - 4, fill: C.orange, "font-weight": 700, "font-family": "Georgia", text: k + 1 }, g);
      });
      sv("circle", { cx: c, cy: c, r: 4, fill: C.red }, g);
      sv("text", { x: S - 6, y: c - 6, "text-anchor": "end", "font-style": "italic", fill: C.muted, "font-family": "Georgia", text: "δd₂" }, svg);
      sv("text", { x: c + 6, y: 14, "font-style": "italic", fill: C.muted, "font-family": "Georgia", text: "δd₃" }, svg);
      sv("text", { x: S / 2, y: S + 15, "text-anchor": "middle", fill: C.muted, "font-size": 11, text: "level sets, top view" }, svg);

      const KR = [[st.k1 + st.k2, -st.k2], [-st.k2, st.k2]];
      const ee = eig2(KR[0][0], KR[0][1], KR[1][1]);
      const det = st.k1 * st.k2;
      let status;
      if (det > 1) status = '<span class="status ok">STABLE — positive definite: energy rises in every direction</span>';
      else status = '<span class="status bad">NEUTRAL — λ₁ = 0: a rigid-body mode costs no energy</span>';
      out.innerHTML =
        `<span><b>K</b><sub>R</sub> = ${matrixHTML(KR)} N/m</span>` +
        `<span class="num">λ₁ = ${fmt(ee.l[0])}, &nbsp;λ₂ = ${fmt(ee.l[1])} N/m</span>` +
        `<span class="num">det = k₁k₂ = ${fmt(det / 1e6, 2)}·10⁶</span>` + status;
    }
    function draw() { drawBowl(); drawLevels(); }
    draw();
    let raf = null, last = 0;
    const loop = (t) => { if (st.auto && !st.dragging) { st.az += Math.min(50, t - last) * 0.00025; drawBowl(); } last = t; raf = requestAnimationFrame(loop); };
    onVisible(root, () => { if (!raf) raf = requestAnimationFrame(loop); }, () => { cancelAnimationFrame(raf); raf = null; });
  }

  // =================================================================
  // FIGURE 2 — Reading x^T A x
  // =================================================================
  function figQuad(root) {
    const st = { a: 1, b: 0, c: 1 };
    const row = el("div", { class: "fig-row" }, root);
    const S = 280;
    const svg = sv("svg", { width: S, height: S, viewBox: `0 0 ${S} ${S}` }, row);
    const side = el("div", { style: "min-width:260px;max-width:340px" }, row);
    const ctr = el("div", { class: "controls", style: "flex-direction:column;align-items:flex-start" }, side);
    slider(ctr, "a<sub>11</sub>", -1, 3, 0.01, 1, (v) => fmt(v, 2), (v) => { st.a = v; draw(); });
    slider(ctr, "a<sub>12</sub>", -1.5, 1.5, 0.01, 0, (v) => fmt(v, 2), (v) => { st.b = v; draw(); });
    slider(ctr, "a<sub>22</sub>", -1, 3, 0.01, 1, (v) => fmt(v, 2), (v) => { st.c = v; draw(); });
    const presets = el("div", { class: "controls" }, side);
    const P = (t, a, b, c) => button(presets, t, () => { sA.set(a); sB.set(b); sC.set(c); });
    const [sA, sB, sC] = Array.from(ctr.querySelectorAll("input")).map((inp) => ({ set: (x) => { inp.value = x; inp.dispatchEvent(new Event("input")); } }));
    P("circle", 1, 0, 1); P("chain K_R (kN/m)", 2, -1, 1); P("valley", 1, -1, 1); P("saddle", 1, 1.2, 0.5);
    const out = el("div", { style: "margin-top:8px;line-height:1.7" }, side);
    svgArrowDefs(svg, "ah-g", C.green); svgArrowDefs(svg, "ah-p", C.purple);

    function draw() {
      const { a, b, c } = st;
      const e = eig2(a, b, c);
      [...svg.querySelectorAll(":scope > :not(defs)")].forEach((n) => n.remove());
      const o = S / 2, sc = S / 5.2;
      sv("line", { x1: 8, y1: o, x2: S - 8, y2: o, stroke: "#bbb" }, svg);
      sv("line", { x1: o, y1: 8, x2: o, y2: S - 8, stroke: "#bbb" }, svg);
      sv("text", { x: S - 10, y: o + 16, "text-anchor": "end", "font-style": "italic", fill: C.muted, "font-family": "Georgia", text: "x₁" }, svg);
      sv("text", { x: o + 8, y: 18, "font-style": "italic", fill: C.muted, "font-family": "Georgia", text: "x₂" }, svg);
      // implicit curve x^T A x = 1 via polar: r^2 (a cos^2 + 2b cs + c sin^2) = 1
      let d = "", pen = false;
      for (let t = 0; t <= 720; t++) {
        const th = (2 * Math.PI * t) / 720, cs = Math.cos(th), sn = Math.sin(th);
        const q = a * cs * cs + 2 * b * cs * sn + c * sn * sn;
        if (q <= 1e-3) { pen = false; continue; }
        const r = 1 / Math.sqrt(q);
        if (r > 2.5) { pen = false; continue; }
        d += (pen ? "L" : "M") + (o + sc * r * cs).toFixed(1) + "," + (o - sc * r * sn).toFixed(1); pen = true;
      }
      // negative branch x^T A x = -1 (dashed) for indefinite
      let dn = ""; pen = false;
      for (let t = 0; t <= 720; t++) {
        const th = (2 * Math.PI * t) / 720, cs = Math.cos(th), sn = Math.sin(th);
        const q = a * cs * cs + 2 * b * cs * sn + c * sn * sn;
        if (q >= -1e-3) { pen = false; continue; }
        const r = 1 / Math.sqrt(-q);
        if (r > 2.5) { pen = false; continue; }
        dn += (pen ? "L" : "M") + (o + sc * r * cs).toFixed(1) + "," + (o - sc * r * sn).toFixed(1); pen = true;
      }
      const closed = e.l[0] > 1e-3;
      sv("path", { d, fill: closed ? "rgba(31,59,115,0.08)" : "none", stroke: C.navy, "stroke-width": 2.6 }, svg);
      if (dn) sv("path", { d: dn, fill: "none", stroke: C.red, "stroke-width": 1.8, "stroke-dasharray": "5 4" }, svg);
      e.v.forEach((v, k) => {
        sv("line", { x1: o, y1: o, x2: o + sc * 1.6 * v[0], y2: o - sc * 1.6 * v[1], stroke: k ? C.purple : C.green, "stroke-width": 2.2, "marker-end": `url(#${k ? "ah-p" : "ah-g"})` }, svg);
      });
      let kind, note;
      const [l1, l2] = e.l, tol = 1e-3;
      if (l1 > tol && Math.abs(l1 - l2) < 0.02) { kind = "circle"; note = "no coupling, equal weights"; }
      else if (l1 > tol) { kind = "ellipse"; note = "positive definite: a bowl, a stable minimum"; }
      else if (Math.abs(l1) <= tol) { kind = "parallel lines"; note = "semi-definite, singular: a flat valley (rigid-body mode)"; }
      else if (l2 > tol) { kind = "hyperbola"; note = "indefinite: a saddle, unstable (negative stiffness)"; }
      else { kind = "nothing"; note = "negative definite: a hilltop"; }
      out.innerHTML =
        `<div><b>A</b> = ${matrixHTML([[a, b], [b, c]], 2)}</div>` +
        `<div class="num"><span style="color:${C.green}">λ₁ = ${fmt(l1, 2)}</span> &nbsp; <span style="color:${C.purple}">λ₂ = ${fmt(l2, 2)}</span></div>` +
        `<div class="num" style="font-family:Georgia">x<sup>T</sup>Ax = ${fmt(a, 2)}x₁² ${b < 0 ? "−" : "+"} ${fmt(Math.abs(2 * b), 2)}x₁x₂ + ${fmt(c, 2)}x₂²</div>` +
        `<div style="font-family:Georgia;font-size:18px;font-weight:700;color:${C.muted};margin-top:6px">${kind}</div><div style="color:${C.muted}">${note}</div>`;
    }
    draw();
  }

  // =================================================================
  // FIGURE 3 — The spring chain in motion (Lagrange's equations)
  // =================================================================
  function figChain(root) {
    const st = { k1: 1000, k2: 1000, m2: 1, m3: 1, mode: "step", t: 0, hist: [] };
    const W = 640, H = 150, HT = 130;
    const cv = el("canvas", {}, root); const ctx = hidpi(cv, W, H);
    const cv2 = el("canvas", {}, root); const ctx2 = hidpi(cv2, W, HT);
    const ctr = el("div", { class: "controls" }, root);
    const bs = {};
    [["step", "Step load F = 100 N"], ["m1", "Mode 1"], ["m2", "Mode 2"], ["pluck", "Pluck node 3"]].forEach(([k, t]) => {
      bs[k] = button(ctr, t, () => { st.mode = k; reset(); });
    });
    const ctr2 = el("div", { class: "controls" }, root);
    slider(ctr2, "k<sub>1</sub>", 200, 2000, 10, 1000, (v) => fmt(v) + " N/m", (v) => { st.k1 = v; reset(); });
    slider(ctr2, "k<sub>2</sub>", 200, 2000, 10, 1000, (v) => fmt(v) + " N/m", (v) => { st.k2 = v; reset(); });
    slider(ctr2, "m<sub>2</sub>", 0.2, 3, 0.05, 1, (v) => fmt(v, 2) + " kg", (v) => { st.m2 = v; reset(); });
    slider(ctr2, "m<sub>3</sub>", 0.2, 3, 0.05, 1, (v) => fmt(v, 2) + " kg", (v) => { st.m3 = v; reset(); });
    const out = el("div", { class: "readout" }, root);
    el("div", { class: "caption-note", html:
      "Motion computed exactly by modal superposition and played at ¼ speed; displacements drawn ×2.5. " +
      "Springs turn <span style='color:#2e8b57'>green</span> when stretched and <span style='color:#c0392b'>red</span> when compressed. " +
      "The bar on the right is the total energy T + (Π − Π<sub>min</sub>): it changes colour but never height." }, root);

    let sys;
    function reset() {
      Object.entries(bs).forEach(([k, b]) => b.classList.toggle("active", k === st.mode));
      const K = [[st.k1 + st.k2, -st.k2], [-st.k2, st.k2]];
      const ge = genEig(K, st.m2, st.m3);
      const F = st.mode === "step" ? 100 : 0;
      const det = K[0][0] * K[1][1] - K[0][1] * K[0][1];
      const dst = [(K[1][1] * 0 - K[0][1] * F) / det, (K[0][0] * F) / det];
      let d0;
      if (st.mode === "step") d0 = [0, 0];
      else if (st.mode === "m1" || st.mode === "m2") {
        const p = ge.phi[st.mode === "m1" ? 0 : 1]; const s = 0.18 / Math.max(Math.abs(p[0]), Math.abs(p[1]));
        d0 = [p[0] * s, p[1] * s];
      } else d0 = [0, 0.18];
      // q_r(0) = phi_r^T M (d0 - dst)
      const e0 = [d0[0] - dst[0], d0[1] - dst[1]];
      const q0 = ge.phi.map((p) => p[0] * st.m2 * e0[0] + p[1] * st.m3 * e0[1]);
      sys = { K, ge, F, dst, q0, w: ge.w2.map(Math.sqrt) };
      st.t = 0; st.hist = [];
      const f = sys.w.map((w) => w / 2 / Math.PI);
      out.innerHTML =
        `<span class="num">ω₁ = ${fmt(sys.w[0], 2)} rad/s (${fmt(f[0], 2)} Hz)</span>` +
        `<span class="num">ω₂ = ${fmt(sys.w[1], 2)} rad/s (${fmt(f[1], 2)} Hz)</span>` +
        `<span class="num">φ₁ = [1, ${fmt(ge.phi[0][1] / ge.phi[0][0], 3)}] &nbsp; φ₂ = [1, ${fmt(ge.phi[1][1] / ge.phi[1][0], 3)}]</span>` +
        (F ? `<span class="num">static: d₂ = ${fmt(dst[0], 3)} m, d₃ = ${fmt(dst[1], 3)} m</span>` : "");
    }
    function state(t) {
      const { ge, q0, w, dst } = sys;
      const d = [dst[0], dst[1]], v = [0, 0];
      for (let r = 0; r < 2; r++) {
        const c = Math.cos(w[r] * t), s = Math.sin(w[r] * t);
        d[0] += ge.phi[r][0] * q0[r] * c; d[1] += ge.phi[r][1] * q0[r] * c;
        v[0] -= ge.phi[r][0] * q0[r] * w[r] * s; v[1] -= ge.phi[r][1] * q0[r] * w[r] * s;
      }
      return { d, v };
    }
    function spring(x0, x1, y, strain) {
      const n = 12, amp = 9, L = x1 - x0, lead = 10;
      const g = Math.min(1, Math.abs(strain) * 6);
      ctx.strokeStyle = strain >= 0 ? `rgba(46,139,87,${0.45 + 0.55 * g})` : `rgba(192,57,43,${0.45 + 0.55 * g})`;
      ctx.lineWidth = 2.2; ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x0 + lead, y);
      for (let i = 0; i < n; i++) ctx.lineTo(x0 + lead + ((i + 0.5) * (L - 2 * lead)) / n, y + (i % 2 ? amp : -amp));
      ctx.lineTo(x1 - lead, y); ctx.lineTo(x1, y); ctx.stroke();
    }
    function frame(t) {
      const { d, v } = state(t);
      const X0 = 60, L0 = 190, sc = 250, y = 78;
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = "#d8cfc0"; ctx.fillRect(X0 - 16, y - 34, 16, 68);
      ctx.strokeStyle = C.ink; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(X0, y - 34); ctx.lineTo(X0, y + 34); ctx.stroke();
      const x2 = X0 + L0 + sc * d[0], x3 = X0 + 2 * L0 + sc * d[1];
      const r2 = 9 + 5 * Math.sqrt(st.m2), r3 = 9 + 5 * Math.sqrt(st.m3);
      spring(X0, x2 - r2, y, d[0]); spring(x2 + r2, x3 - r3, y, d[1] - d[0]);
      // rest positions
      ctx.setLineDash([3, 3]); ctx.strokeStyle = "#bbb"; ctx.lineWidth = 1;
      [X0 + L0, X0 + 2 * L0].forEach((x) => { ctx.beginPath(); ctx.moveTo(x, y + 24); ctx.lineTo(x, y + 44); ctx.stroke(); });
      ctx.setLineDash([]);
      ctx.fillStyle = C.ink;
      ctx.beginPath(); ctx.arc(x2, y, r2, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.arc(x3, y, r3, 0, 7); ctx.fill();
      ctx.font = "italic 13px Georgia"; ctx.fillStyle = C.ink;
      ctx.fillText("m₂", x2 - 8, y - r2 - 8); ctx.fillText("m₃", x3 - 8, y - r3 - 8);
      if (sys.F) { arrow(ctx, x3 + r3 + 2, y, x3 + r3 + 52, y, C.red, 2.6); ctx.fillStyle = C.red; ctx.fillText("F", x3 + r3 + 56, y + 5); }
      // energy bar
      const T = 0.5 * (st.m2 * v[0] * v[0] + st.m3 * v[1] * v[1]);
      const K = sys.K;
      const U = 0.5 * (K[0][0] * d[0] * d[0] + 2 * K[0][1] * d[0] * d[1] + K[1][1] * d[1] * d[1]);
      const Pi = U - sys.F * d[1];
      const Pmin = -0.5 * sys.F * sys.dst[1];
      const Etot = T + Pi - Pmin;
      const e0 = sys.E0 || (sys.E0 = Math.max(Etot, 1e-9));
      const bx = W - 46, bh = 104, by = 22;
      const hT = (bh * T) / e0, hP = (bh * (Pi - Pmin)) / e0;
      ctx.fillStyle = "#eee"; ctx.fillRect(bx, by, 22, bh);
      ctx.fillStyle = C.orange; ctx.fillRect(bx, by + bh - hT, 22, hT);
      ctx.fillStyle = C.purple; ctx.fillRect(bx, by + bh - hT - hP, 22, hP);
      ctx.font = "11px sans-serif"; ctx.fillStyle = C.orange; ctx.fillText("T", bx - 14, by + bh - 2);
      ctx.fillStyle = C.purple; ctx.fillText("Π", bx - 14, by + 10);
      // trace
      st.hist.push([t, d[0], d[1]]);
      const span = 1.6;
      while (st.hist.length && st.hist[0][0] < t - span) st.hist.shift();
      ctx2.clearRect(0, 0, W, HT);
      const yy = (v) => HT / 2 + 6 - v * 170;
      ctx2.strokeStyle = "#ddd"; ctx2.lineWidth = 1; ctx2.beginPath(); ctx2.moveTo(40, yy(0)); ctx2.lineTo(W - 10, yy(0)); ctx2.stroke();
      ctx2.fillStyle = C.muted; ctx2.font = "11px sans-serif"; ctx2.fillText("d(t)", 6, 14); ctx2.fillText("0", 26, yy(0) + 4);
      const tx = (tt) => 40 + ((tt - (t - span)) / span) * (W - 50);
      [[1, C.navy, "d₂"], [2, C.red, "d₃"]].forEach(([k, col, lab]) => {
        if (sys.F) { ctx2.setLineDash([4, 4]); ctx2.strokeStyle = col; ctx2.globalAlpha = 0.5; ctx2.beginPath(); ctx2.moveTo(40, yy(sys.dst[k - 1])); ctx2.lineTo(W - 10, yy(sys.dst[k - 1])); ctx2.stroke(); ctx2.setLineDash([]); ctx2.globalAlpha = 1; }
        ctx2.strokeStyle = col; ctx2.lineWidth = 2; ctx2.beginPath();
        st.hist.forEach((h, i) => (i ? ctx2.lineTo(tx(h[0]), yy(h[k])) : ctx2.moveTo(tx(h[0]), yy(h[k]))));
        ctx2.stroke();
        const lastH = st.hist[st.hist.length - 1];
        ctx2.fillStyle = col; ctx2.font = "italic 12px Georgia"; ctx2.fillText(lab, W - 26, yy(lastH[k]) - 6);
      });
    }
    reset();
    let raf = null, last = null;
    const loop = (now) => {
      if (last !== null) st.t += Math.min(0.05, (now - last) / 1000) * 0.25;
      last = now; frame(st.t); raf = requestAnimationFrame(loop);
    };
    onVisible(root, () => { last = null; if (!raf) raf = requestAnimationFrame(loop); }, () => { cancelAnimationFrame(raf); raf = null; });
    frame(0);
  }

  // =================================================================
  // FIGURE 4 — Mass is a metric: K/M as mass-weighted curvature
  // =================================================================
  function figMetric(root) {
    const st = { m2: 2, m3: 1, s: 0, playing: false, dir: 1 };
    const row = el("div", { class: "fig-row" }, root);
    const S = 360;
    const svg = sv("svg", { width: S, height: S, viewBox: `0 0 ${S} ${S}` }, row);
    const side = el("div", { style: "min-width:250px;max-width:330px" }, row);
    const ctr = el("div", { class: "controls", style: "flex-direction:column;align-items:flex-start" }, side);
    const sS = slider(ctr, "s", 0, 1, 0.005, 0, (v) => (v < 0.01 ? "d-space" : v > 0.99 ? "q = M½d" : fmt(v, 2)), (v) => { st.s = v; draw(); });
    slider(ctr, "m<sub>2</sub>", 0.25, 4, 0.05, 2, (v) => fmt(v, 2) + " kg", (v) => { st.m2 = v; draw(); });
    slider(ctr, "m<sub>3</sub>", 0.25, 4, 0.05, 1, (v) => fmt(v, 2) + " kg", (v) => { st.m3 = v; draw(); });
    const bp = button(ctr, "▶ morph d → q = M^½ d", () => { st.playing = !st.playing; bp.classList.toggle("active", st.playing); if (st.playing) go(); });
    const out = el("div", { style: "margin-top:10px;line-height:1.75" }, side);
    el("div", { class: "caption-note", html:
      "<span class='legend-line' style='border-color:#1f3b73'></span>potential energy level set ½d<sup>T</sup>Kd = 1 &nbsp; " +
      "<span class='legend-line' style='border-color:#2e8b57'></span>kinetic-energy metric level sets d<sup>T</sup>Md = const &nbsp; " +
      "<span class='legend-line' style='border-color:#e07b28;border-top-style:dashed'></span>vibration modes &nbsp; " +
      "<span class='legend-line' style='border-color:#aaa'></span>eigenvectors of K. " +
      "Modes sit exactly where a U-level and a T-level touch (∇U ∥ ∇T, i.e. Kφ = ω²Mφ). In mass-weighted coordinates (s = 1) the T-levels become circles and the modes become the axes of the U-ellipse." }, root);

    function draw() {
      const K = [[2, -1], [-1, 1]]; // kN/m, k1 = k2 = 1000 N/m
      const { m2, m3, s } = st;
      const ge = genEig(K, m2, m3);       // w2 in 1000 s^-2
      const eK = eig2(K[0][0], K[0][1], K[1][1]);
      const D = [Math.pow(m2, s / 2), Math.pow(m3, s / 2)];
      // bounding scale over s in {0,1}
      const pts = (fn) => { const a = []; for (let t = 0; t <= 160; t++) a.push(fn((2 * Math.PI * t) / 160)); return a; };
      const Uell = pts((th) => { const a = Math.sqrt(2 / eK.l[0]) * Math.cos(th), b = Math.sqrt(2 / eK.l[1]) * Math.sin(th); return [a * eK.v[0][0] + b * eK.v[1][0], a * eK.v[0][1] + b * eK.v[1][1]]; });
      const Tell = ge.w2.map((w2) => pts((th) => { const r = Math.sqrt(2 / w2); return [r * Math.cos(th) / Math.sqrt(m2), r * Math.sin(th) / Math.sqrt(m3)]; }));
      let mx = 0;
      [Uell, ...Tell].forEach((P) => P.forEach((p) => { mx = Math.max(mx, Math.abs(p[0]), Math.abs(p[1]), Math.abs(p[0] * Math.sqrt(m2)), Math.abs(p[1] * Math.sqrt(m3))); }));
      const o = S / 2, sc = (S / 2 - 14) / mx;
      const X = (p) => [o + sc * D[0] * p[0], o - sc * D[1] * p[1]];
      const path = (P) => P.map((p, i) => (i ? "L" : "M") + X(p).map((z) => z.toFixed(1)).join(",")).join("") + "Z";
      svg.innerHTML = "";
      sv("rect", { x: 0, y: 0, width: S, height: S, fill: "#fff", stroke: C.rule }, svg);
      sv("line", { x1: 6, y1: o, x2: S - 6, y2: o, stroke: "#ddd" }, svg); sv("line", { x1: o, y1: 6, x2: o, y2: S - 6, stroke: "#ddd" }, svg);
      eK.v.forEach((v) => { const A = X([-3 * mx * v[0], -3 * mx * v[1]]), B = X([3 * mx * v[0], 3 * mx * v[1]]); sv("line", { x1: A[0], y1: A[1], x2: B[0], y2: B[1], stroke: "#bbb", "stroke-width": 1 }, svg); });
      Tell.forEach((P, k) => sv("path", { d: path(P), fill: "none", stroke: C.green, "stroke-width": 1.8, "stroke-dasharray": k ? "6 4" : "" }, svg));
      sv("path", { d: path(Uell), fill: "rgba(31,59,115,0.07)", stroke: C.navy, "stroke-width": 2.6 }, svg);
      ge.phi.forEach((p, k) => {
        // scale mode to lie on U-ellipse: 1/2 p^T K p = 1
        const q = 0.5 * (K[0][0] * p[0] * p[0] + 2 * K[0][1] * p[0] * p[1] + K[1][1] * p[1] * p[1]);
        const a = Math.sqrt(1 / q); const P = [p[0] * a, p[1] * a];
        const A = X([-1.35 * P[0], -1.35 * P[1]]), B = X([1.35 * P[0], 1.35 * P[1]]);
        sv("line", { x1: A[0], y1: A[1], x2: B[0], y2: B[1], stroke: C.orange, "stroke-width": 2, "stroke-dasharray": "7 4" }, svg);
        [X(P), X([-P[0], -P[1]])].forEach((Q) => sv("circle", { cx: Q[0], cy: Q[1], r: 4.5, fill: C.orange }, svg));
        sv("text", { x: B[0] + 4, y: B[1] - 4, fill: C.orange, "font-weight": 700, "font-family": "Georgia", text: "φ" + (k + 1) }, svg);
      });
      sv("text", { x: S - 10, y: o + 16, "text-anchor": "end", "font-style": "italic", fill: C.muted, "font-family": "Georgia", text: s > 0.5 ? "q₂" : "d₂" }, svg);
      sv("text", { x: o + 8, y: 18, "font-style": "italic", fill: C.muted, "font-family": "Georgia", text: s > 0.5 ? "q₃" : "d₃" }, svg);

      const w2 = ge.w2.map((x) => x * 1000), lK = eK.l.map((x) => x * 1000);
      const r = ge.phi.map((p) => p[1] / p[0]);
      out.innerHTML =
        `<div>curvatures of U, eig(<b>K</b>): <span class="num">${fmt(lK[0], 0)}, ${fmt(lK[1], 0)}</span> N/m</div>` +
        `<div>“K/M”, eig(<b>M</b><sup>−½</sup><b>K</b><b>M</b><sup>−½</sup>) = ω²: <span class="num" style="color:${C.orange};font-weight:700">${fmt(w2[0], 0)}, ${fmt(w2[1], 0)}</span> s⁻²</div>` +
        `<div>f₁ = <span class="num">${fmt(Math.sqrt(w2[0]) / 2 / Math.PI, 2)}</span> Hz, &nbsp;f₂ = <span class="num">${fmt(Math.sqrt(w2[1]) / 2 / Math.PI, 2)}</span> Hz</div>` +
        `<div>modes: φ₁ = [1, ${fmt(r[0], 3)}], φ₂ = [1, ${fmt(r[1], 3)}]</div>` +
        `<div style="color:${C.muted}">${Math.abs(m2 - m3) < 1e-6 ? "Equal masses: the mass metric is round, so modes = eigenvectors of K." : "Unequal masses: modes ≠ eigenvectors of K (grey)."}</div>`;
    }
    function go() {
      const step = () => {
        if (!st.playing) return;
        let s = st.s + st.dir * 0.008;
        if (s >= 1) { s = 1; st.dir = -1; } if (s <= 0) { s = 0; st.dir = 1; }
        sS.set(s); requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }
    draw();
  }

  // =================================================================
  // FIGURE 5 — FEA: a bar is a chain of springs
  // =================================================================
  function figFEA(root) {
    const E = 210e9, rho = 7850, L = 1, c0 = Math.sqrt(E / rho);
    const st = { N: 6, n: 1, lumped: false };
    const W = 640, H1 = 190, H2 = 200;
    const svg1 = sv("svg", { width: W, height: H1, viewBox: `0 0 ${W} ${H1}` }, root);
    const H3 = 150;
    const cv3 = el("canvas", {}, root);
    const ctx3 = hidpi(cv3, W, H3);
    st.field = "u"; st.play = true; st.t = 0;
    const ipc = el("div", { class: "controls", style: "margin:2px 0 8px" }, root);
    el("span", { style: "color:#7a7a7a", text: "in-plane colour map:" }, ipc);
    const bU = button(ipc, "displacement u", () => { st.field = "u"; drawInPlane(); });
    const bE = button(ipc, "strain ε = du/dx", () => { st.field = "e"; drawInPlane(); });
    const bP = button(ipc, "❚❚ pause", () => { st.play = !st.play; bP.textContent = st.play ? "❚❚ pause" : "▶ play"; });
    const svg2 = sv("svg", { width: W, height: H2, viewBox: `0 0 ${W} ${H2}` }, root);
    const ctr = el("div", { class: "controls" }, root);
    const sN = slider(ctr, "elements", 1, 40, 1, st.N, (v) => fmt(v), (v) => { st.N = v; if (st.n > v) sn.set(v); sn.input.max = v; draw(); });
    const sn = slider(ctr, "mode", 1, st.N, 1, 1, (v) => fmt(v), (v) => { st.n = v; draw(); });
    const bC = button(ctr, "consistent mass", () => { st.lumped = false; draw(); });
    const bL = button(ctr, "lumped mass", () => { st.lumped = true; draw(); });
    const out = el("div", { class: "readout" }, root);
    el("div", { class: "caption-note", html:
      "Fixed–free steel bar, L = 1 m, E = 210 GPa, ρ = 7850 kg/m³. Each element is a spring k = EA/h; its mass is lumped on the nodes or spread consistently. " +
      "Top: exact mode (grey) and FE mode (orange, nodes on the exact curve). Bottom: ω<sub>FE</sub>/ω<sub>exact</sub> across the whole discrete spectrum." }, root);
    const wEx = (n) => ((2 * n - 1) * Math.PI) / (2 * L) * c0;
    const wFE = (n, N, lumped) => {
      const h = L / N, th = ((2 * n - 1) * Math.PI) / (2 * N);
      return lumped ? Math.sqrt((2 * c0 * c0) / (h * h) * (1 - Math.cos(th))) : Math.sqrt((6 * c0 * c0) / (h * h) * (1 - Math.cos(th)) / (2 + Math.cos(th)));
    };
    // diverging colormap (blue - light - red), v in [-1, 1]
    const CW = [[49, 54, 149], [69, 117, 180], [171, 217, 233], [247, 247, 247], [253, 174, 97], [215, 48, 39], [165, 0, 38]];
    function coolwarm(v) {
      const t = (Math.max(-1, Math.min(1, v)) + 1) / 2 * (CW.length - 1);
      const i = Math.min(CW.length - 2, Math.floor(t)), f = t - i;
      const c = CW[i].map((x, k) => Math.round(x + f * (CW[i + 1][k] - x)));
      return `rgb(${c[0]},${c[1]},${c[2]})`;
    }
    function drawInPlane() {
      bU.classList.toggle("active", st.field === "u"); bE.classList.toggle("active", st.field === "e");
      const { N, n } = st;
      const th = ((2 * n - 1) * Math.PI) / (2 * N);
      const phi = []; for (let j = 0; j <= N; j++) phi.push(Math.sin(j * th));
      const pmax = Math.max(...phi.map(Math.abs)) || 1;
      const eps = []; for (let e = 0; e < N; e++) eps.push((phi[e + 1] - phi[e]) * N);
      const emax = Math.max(...eps.map(Math.abs)) || 1;
      const a = Math.cos(2 * Math.PI * st.t / 2.0);            // one visual cycle every 2 s
      const x0 = 50, x1 = W - 70, yc = 52, hb = 40;
      const X = (x) => x0 + x * (x1 - x0);
      const amp = 0.06 * (x1 - x0);
      const uAt = (x) => { const s = x * N, e = Math.min(N - 1, Math.floor(s)), f = s - e; return phi[e] + f * (phi[e + 1] - phi[e]); };
      ctx3.clearRect(0, 0, W, H3);
      ctx3.fillStyle = "#d8cfc0"; ctx3.fillRect(x0 - 14, yc - 36, 14, 72);
      ctx3.strokeStyle = "#bbb"; ctx3.setLineDash([4, 4]); ctx3.lineWidth = 1;
      ctx3.strokeRect(x0, yc - hb / 2, x1 - x0, hb); ctx3.setLineDash([]);
      const S = 320;
      for (let i = 0; i < S; i++) {
        const xa = i / S, xb = (i + 1) / S, xm = (xa + xb) / 2;
        const val = st.field === "u" ? (uAt(xm) / pmax) * a : (eps[Math.min(N - 1, Math.floor(xm * N))] / emax) * a;
        const Xa = X(xa) + amp * uAt(xa) / pmax * a, Xb = X(xb) + amp * uAt(xb) / pmax * a;
        ctx3.fillStyle = coolwarm(val);
        ctx3.fillRect(Xa, yc - hb / 2, Xb - Xa + 0.6, hb);
      }
      // element boundaries (deformed mesh)
      ctx3.strokeStyle = "rgba(28,28,28,0.55)"; ctx3.lineWidth = N > 25 ? 0.5 : 1;
      for (let j = 0; j <= N; j++) {
        const Xj = X(j / N) + amp * phi[j] / pmax * a;
        ctx3.beginPath(); ctx3.moveTo(Xj, yc - hb / 2); ctx3.lineTo(Xj, yc + hb / 2); ctx3.stroke();
      }
      const Xe = X(1) + amp * phi[N] / pmax * a;
      ctx3.strokeStyle = C.ink; ctx3.lineWidth = 1.4; ctx3.strokeRect(X(0), yc - hb / 2, Xe - X(0), hb);
      // colour bar
      const cbx = x0, cby = 100, cbw = 260, cbh = 12;
      for (let i = 0; i < cbw; i++) { ctx3.fillStyle = coolwarm((i / (cbw - 1)) * 2 - 1); ctx3.fillRect(cbx + i, cby, 1.5, cbh); }
      ctx3.strokeStyle = "#888"; ctx3.lineWidth = 0.8; ctx3.strokeRect(cbx, cby, cbw, cbh);
      ctx3.fillStyle = C.ink; ctx3.font = "11px sans-serif"; ctx3.textAlign = "center";
      [[-1, "−1"], [-0.5, "−0.5"], [0, "0"], [0.5, "+0.5"], [1, "+1"]].forEach(([v, t]) => {
        const xx = cbx + ((v + 1) / 2) * cbw;
        ctx3.fillRect(xx - 0.5, cby + cbh, 1, 4); ctx3.fillText(t, xx, cby + cbh + 15);
      });
      ctx3.textAlign = "start"; ctx3.font = "12px sans-serif";
      ctx3.fillText(st.field === "u" ? "u(x,t) / max|u|" : "ε(x,t) / max|ε|", cbx + cbw + 14, cby + 6);
      ctx3.fillStyle = C.muted; ctx3.font = "11px sans-serif";
      ctx3.fillText(st.field === "u" ? "blue: toward the support · red: away from it" : "blue: compressed · red: stretched", cbx + cbw + 14, cby + 22);
      ctx3.fillStyle = C.muted; ctx3.font = "11px sans-serif";
      ctx3.fillText(`in-plane view of mode ${n}: axial motion exaggerated, slowed down to one cycle per 2 s`, x0, 14);
    }
    function draw() {
      bC.classList.toggle("active", !st.lumped); bL.classList.toggle("active", st.lumped);
      drawInPlane();
      const { N, n, lumped } = st;
      // top: mode shape
      svg1.innerHTML = "";
      const x0 = 50, x1 = W - 30, ym = H1 / 2 + 4, A = 62;
      const X = (x) => x0 + (x / L) * (x1 - x0);
      sv("rect", { x: x0 - 14, y: ym - 50, width: 14, height: 100, fill: "#d8cfc0" }, svg1);
      sv("line", { x1: x0, y1: ym, x2: x1, y2: ym, stroke: "#ddd" }, svg1);
      let d = "";
      for (let i = 0; i <= 300; i++) { const x = (L * i) / 300; d += (i ? "L" : "M") + X(x).toFixed(1) + "," + (ym - A * Math.sin(((2 * n - 1) * Math.PI * x) / (2 * L))).toFixed(1); }
      sv("path", { d, fill: "none", stroke: "#9a9a9a", "stroke-width": 2 }, svg1);
      const th = ((2 * n - 1) * Math.PI) / (2 * N);
      let dp = "";
      for (let j = 0; j <= N; j++) dp += (j ? "L" : "M") + X((L * j) / N).toFixed(1) + "," + (ym - A * Math.sin(j * th)).toFixed(1);
      sv("path", { d: dp, fill: "none", stroke: C.orange, "stroke-width": 2.4 }, svg1);
      for (let j = 0; j <= N; j++) sv("circle", { cx: X((L * j) / N), cy: ym - A * Math.sin(j * th), r: N > 25 ? 2.5 : 4, fill: j ? C.ink : C.red }, svg1);
      sv("text", { x: x0, y: 16, fill: C.muted, "font-size": 12, text: `mode ${n} of ${N}: axial displacement u(x)` }, svg1);
      // bottom: spectrum
      svg2.innerHTML = "";
      const px0 = 50, px1 = W - 20, py0 = 16, py1 = H2 - 30, ylo = 0.6, yhi = 1.25;
      const PX = (i) => px0 + (N === 1 ? 0.5 : (i - 1) / (N - 1)) * (px1 - px0);
      const PY = (r) => py1 - ((r - ylo) / (yhi - ylo)) * (py1 - py0);
      [0.7, 0.8, 0.9, 1.0, 1.1, 1.2].forEach((r) => {
        sv("line", { x1: px0, y1: PY(r), x2: px1, y2: PY(r), stroke: r === 1 ? C.ink : "#eee", "stroke-width": r === 1 ? 1 : 1 }, svg2);
        sv("text", { x: px0 - 6, y: PY(r) + 4, "text-anchor": "end", "font-size": 11, fill: C.muted, text: r.toFixed(1) }, svg2);
      });
      for (let i = 1; i <= N; i += Math.max(1, Math.round(N / 10))) sv("text", { x: PX(i), y: py1 + 14, "text-anchor": "middle", "font-size": 10, fill: C.muted, text: i }, svg2);
      sv("text", { x: (px0 + px1) / 2, y: H2 - 4, "text-anchor": "middle", "font-size": 11, fill: C.muted, text: "mode number" }, svg2);
      sv("text", { x: 12, y: 12, "font-size": 11, fill: C.muted, text: "ω_FE / ω_exact" }, svg2);
      [[false, C.orange, "consistent (from above)"], [true, C.purple, "lumped (from below)"]].forEach(([lp, col, lab], idx) => {
        let pd = "";
        for (let i = 1; i <= N; i++) pd += (i > 1 ? "L" : "M") + PX(i).toFixed(1) + "," + PY(wFE(i, N, lp) / wEx(i)).toFixed(1);
        sv("path", { d: pd, fill: "none", stroke: col, "stroke-width": lp === lumped ? 2.4 : 1.2, opacity: lp === lumped ? 1 : 0.5 }, svg2);
        for (let i = 1; i <= N; i++) sv("circle", { cx: PX(i), cy: PY(wFE(i, N, lp) / wEx(i)), r: i === n && lp === lumped ? 6 : 2.6, fill: col, opacity: lp === lumped ? 1 : 0.5 }, svg2);
        sv("text", { x: px0 + 8, y: py1 - 8 - 14 * (1 - idx), fill: col, "font-size": 11, text: lab }, svg2);
      });
      const we = wEx(n), wf = wFE(n, N, lumped), err = ((wf - we) / we) * 100;
      const dtc = (2 / wFE(N, N, lumped)) * 1e6;
      out.innerHTML =
        `<span class="num">f<sub>exact</sub> = ${fmt(we / 2 / Math.PI, 1)} Hz</span>` +
        `<span class="num">f<sub>FE</sub> = ${fmt(wf / 2 / Math.PI, 1)} Hz</span>` +
        `<span class="status ${Math.abs(err) < 1 ? "ok" : Math.abs(err) < 5 ? "warn" : "bad"}">error ${err >= 0 ? "+" : ""}${fmt(err, 2)} %</span>` +
        `<span class="num" style="color:${C.muted}">explicit Δt<sub>crit</sub> = 2/ω<sub>max</sub> = ${fmt(dtc, 2)} μs</span>`;
    }
    draw();
    let raf = null, last = null;
    const loop = (now) => {
      if (last !== null && st.play) st.t += Math.min(0.05, (now - last) / 1000);
      last = now; drawInPlane(); raf = requestAnimationFrame(loop);
    };
    onVisible(root, () => { last = null; if (!raf) raf = requestAnimationFrame(loop); }, () => { cancelAnimationFrame(raf); raf = null; });
  }

  // ------------------------------------------------------------------ mount
  const REG = { "fig-bowl": figBowl, "fig-quad": figQuad, "fig-chain": figChain, "fig-metric": figMetric, "fig-fea": figFEA };
  window.GS = { C, el, sv, slider, button, hidpi, eig2, genEig, fmt, matrixHTML, ramp, arrow, svgArrowDefs, onVisible,
    register: (id, fn) => { REG[id] = fn; } };
  function mount() {
    for (const id in REG) { const n = document.getElementById(id); if (n && !n.dataset.mounted) { n.dataset.mounted = 1; REG[id](n); } }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount); else mount();
})();
