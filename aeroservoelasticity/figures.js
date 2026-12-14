/* Interactive figures for "Taming Flutter" (Part 2 of 2).
   Needs fl-core.js (helpers window.FL) and data.js (window.THEO, LQR, WING, PLATE). */
(function () {
  "use strict";
  const { C, el, sv, slider, header, Plot, cx, cabs } = window.FL;

  function buttons(parent, labels, active, onClick) {
    const w = el("div", { class: "ctrl" }, parent), bs = [];
    labels.forEach((lab, i) => {
      const b = el("button", { class: "btn" + (i === active ? " active" : ""), html: lab }, w);
      b.addEventListener("click", () => { bs.forEach(x => x.classList.remove("active")); b.classList.add("active"); onClick(i); });
      bs.push(b);
    });
    return bs;
  }
  function visible(root) { const r = root.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; }
  function diverging(v) {           // -1..1 -> navy / cream / orange
    const t = Math.max(-1, Math.min(1, v));
    const a = [31, 59, 115], m = [250, 248, 244], b = [224, 123, 40];
    const c = t < 0 ? a.map((x, i) => m[i] + (x - m[i]) * (-t)) : b.map((x, i) => m[i] + (x - m[i]) * t);
    return `rgb(${c.map(Math.round).join(",")})`;
  }

  // ============================================================= Figure 1: flutter suppression
  function figLQR() {
    const root = document.getElementById("fig-lqr"); if (!root) return;
    const D = window.LQR;
    header(root, "A flap that fights back", "3-DOF section with flap (book example), 18-state Roger model, LQR gain designed at 320 ft/s. Top: roots at the selected airspeed with the frozen gain. Bottom: response to a 1° pitch disturbance.");
    const row = el("div", { class: "fig-row" }, root);
    const P = Plot(el("div", {}, row), 380, 280, [-160, 40], [0, 420], "Re s (1/s)", "Im s (rad/s)");
    const P2 = Plot(el("div", {}, row), 380, 280, [50, 450], [-80, 30], "V (ft/s)", "largest Re s");
    P2.line(D.loc.map(o => [o.V, o.mo]), { stroke: C.navy });
    P2.line(D.loc.map(o => [o.V, o.mc]), { stroke: C.orange });
    P2.text(60, 24, "open loop", { fill: C.navy }); P2.text(160, 24, "closed loop", { fill: C.orange });
    const base = P2.layer.cloneNode(true);
    const ctr = el("div", { class: "controls" }, root), read = el("div", { class: "readout" }, root);
    let iv = D.loc.findIndex(o => o.V === 320);
    function draw() {
      P.clear();
      D.loc.forEach(o => { o.o.forEach(z => sv("circle", { cx: P.x(z[0]), cy: P.y(z[1]), r: 1.1, fill: "#c9d3e6" }, P.layer)); });
      const o = D.loc[iv];
      o.o.forEach(z => sv("circle", { cx: P.x(Math.max(-160, Math.min(40, z[0]))), cy: P.y(z[1]), r: 5, fill: "none", stroke: C.navy, "stroke-width": 2 }, P.layer));
      o.c.forEach(z => sv("path", { d: `M${P.x(z[0]) - 5},${P.y(z[1]) - 5}l10,10m-10,0l10,-10`, stroke: C.orange, "stroke-width": 2.2 }, P.layer));
      sv("line", { x1: P.x(0), x2: P.x(0), y1: P.y(0), y2: P.y(420), stroke: C.red, "stroke-width": 1 }, P.layer);
      // marker on P2
      [...P2.layer.querySelectorAll(".mk")].forEach(n => n.remove());
      const mk = P2.vline(o.V, { class: "mk", stroke: C.muted });
      read.innerHTML = `<span>V = <b class="num">${o.V} ft/s</b></span>
        <span>open loop: <span class="status ${o.mo > 0 ? "bad" : "ok"}">${o.mo > 0 ? "unstable" : "stable"}</span></span>
        <span>closed loop: <span class="status ${o.mc > 0 ? "bad" : "ok"}">${o.mc > 0 ? "unstable" : "stable"}</span></span>
        <span style="color:${C.muted}">○ open loop &nbsp; × closed loop</span>`;
    }
    slider(ctr, "V", 0, D.loc.length - 1, 1, iv, v => D.loc[v].V + " ft/s", v => { iv = v; draw(); });
    draw();
    // ---- time response with animation
    const row2 = el("div", { class: "fig-row" }, root);
    const P3 = Plot(el("div", {}, row2), 380, 230, [0, 0.8], [-6, 6], "t (s)", "α (deg)");
    const W = 380, H = 230, svg = sv("svg", { width: W, height: H }, el("div", {}, row2));
    sv("rect", { x: 0, y: 0, width: W, height: H, fill: "#fff", stroke: C.rule }, svg);
    for (let i = 0; i < 4; i++) sv("path", { d: `M10,${45 + i * 45} l24,0 m-6,-4 l6,4 l-6,4`, stroke: "#9db3d8", fill: "none", "stroke-width": 1.5 }, svg);
    const wing = sv("path", { fill: "#e9eef7", stroke: C.navy, "stroke-width": 1.8 }, svg);
    const flapP = sv("path", { fill: "#fbe3cf", stroke: C.orange, "stroke-width": 1.8 }, svg);
    const lab = sv("text", { x: 12, y: H - 10, "font-size": 12, fill: C.ink }, svg);
    const ctr2 = el("div", { class: "controls" }, root);
    const Vs = Object.keys(D.sims).map(Number).sort((a, b) => a - b);
    let sv_ = 320, mode = 1, t0 = performance.now();
    function drawTime() {
      P3.clear(); const s = D.sims[sv_];
      P3.line(D.t.map((t, i) => [t, Math.max(-6, Math.min(6, s.oa[i]))]), { stroke: C.navy, "stroke-width": 1.5, opacity: mode ? 0.35 : 1 });
      P3.line(D.t.map((t, i) => [t, s.ca[i]]), { stroke: C.orange, opacity: mode ? 1 : 0.35 });
      P3.line(D.t.map((t, i) => [t, Math.max(-6, Math.min(6, s.cu[i]))]), { stroke: C.green, "stroke-width": 1.2, "stroke-dasharray": "4 3", opacity: mode ? 1 : 0 });
      P3.text(0.02, 5.2, "open", { fill: C.navy }); P3.text(0.12, 5.2, "closed", { fill: C.orange }); P3.text(0.25, 5.2, "flap command β_c", { fill: C.green });
      t0 = performance.now();
    }
    buttons(ctr2, Vs.map(v => v + " ft/s"), Vs.indexOf(320), i => { sv_ = Vs[i]; drawTime(); });
    buttons(ctr2, ["open loop", "closed loop"], 1, i => { mode = i; drawTime(); });
    drawTime();
    const b = 70, a = -0.4, chinge = 0.5;
    function section(h, al, be) {
      const cxp = 200, cyp = 115 + Math.max(-1, Math.min(1, h)) * 40;
      const ca = Math.cos(al), sa = Math.sin(al);
      const T = (x, y) => [cxp + ((x - a) * b) * ca + y * b * sa, cyp + ((x - a) * b) * sa - y * b * ca];
      const up = [], lo = [];
      for (let i = 0; i <= 30; i++) { const x = -1 + (chinge + 1) * (1 - Math.cos(i / 30 * Math.PI)) / 2; const tt = 0.13 * Math.sqrt(Math.max(0, 1 - x * x)) * (1 - 0.3 * x); up.push([x, tt]); lo.push([x, -tt * 0.4]); }
      const pw = up.concat(lo.reverse()).map((p, i) => (i ? "L" : "M") + T(p[0], p[1]).map(v => v.toFixed(1)).join(",")).join("") + "Z";
      const yh = 0.13 * Math.sqrt(1 - chinge * chinge) * (1 - 0.3 * chinge);
      const fp = [[0, yh], [1 - chinge, 0], [0, -yh * 0.4]].map(([dx, dy]) => {
        const cb = Math.cos(be), sb = Math.sin(be); return [chinge + dx * cb + dy * sb, -dx * sb + dy * cb];
      });
      const pf = fp.map((p, i) => (i ? "L" : "M") + T(p[0], p[1]).map(v => v.toFixed(1)).join(",")).join("") + "Z";
      return [pw, pf];
    }
    function frame(now) {
      if (visible(root)) {
        const s = D.sims[sv_], n = D.t.length;
        const i = Math.floor(((now - t0) / 1000 / 8) * 0.8 / (D.t[1] - D.t[0])) % n;   // 8x slow motion
        const al = (mode ? s.ca[i] : s.oa[i]) * Math.PI / 180, be = (mode ? s.cb[i] : s.ob[i]) * Math.PI / 180, h = (mode ? s.ch[i] : s.oh[i]);
        const clamp = v => Math.max(-0.6, Math.min(0.6, v));
        const [pw, pf] = section(h * 10, clamp(-al * 4), clamp(be * 4));
        wing.setAttribute("d", pw); flapP.setAttribute("d", pf);
        lab.textContent = `t = ${D.t[i].toFixed(3)} s (×1/8 speed, angles ×4)   α = ${(al * 180 / Math.PI).toFixed(2)}°`;
      }
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
    el("div", { class: "caption-note", html: "Slide V: the gain is stable around the design point and well beyond the open-loop flutter speed (303 ft/s), but not everywhere — a fixed gain must be scheduled with airspeed. The closed-loop eigenvalues at 320 ft/s reproduce the book to all printed digits." }, root);
  }

  // ============================================================= Figure 2: Roger fit of C(k)
  function solve(A, b) {           // Gaussian elimination, small dense
    const n = b.length, M = A.map((r, i) => r.concat([b[i]]));
    for (let c = 0; c < n; c++) {
      let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      [M[c], M[p]] = [M[p], M[c]];
      for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
    }
    return M.map((r, i) => r[n] / r[i]);
  }
  function figRFA() {
    const root = document.getElementById("fig-rfa"); if (!root) return;
    header(root, "Fitting a lag with poles", "Roger-type fit of Theodorsen's function: C(s′) ≈ P₀ + P₁ s′ + Σ P<sub>j</sub> s′/(s′+γ<sub>j</sub>), least squares on 0 ≤ k ≤ 2. Left: complex plane. Right: the corresponding indicial lift (Wagner-type step response).");
    const row = el("div", { class: "fig-row" }, root);
    const P = Plot(el("div", {}, row), 360, 270, [0.45, 1.02], [-0.21, 0.02], "Re C", "Im C");
    const P2 = Plot(el("div", {}, row), 360, 270, [0, 40], [0.4, 1.05], "s = Vt/b", "lift / steady lift");
    const ctr = el("div", { class: "controls" }, root), read = el("div", { class: "readout" }, root);
    const T = window.THEO; const idx = T.k.map((k, i) => i).filter(i => T.k[i] <= 2);
    let nl = 2, g1 = 0.1, spread = 4;
    function draw() {
      const g = []; for (let j = 0; j < nl; j++) g.push(g1 * Math.pow(spread, j));
      const nb = 2 + nl, AtA = Array.from({ length: nb }, () => Array(nb).fill(0)), Atb = Array(nb).fill(0);
      const basis = k => { const re = [1, 0], im = [0, k]; g.forEach(gg => { const d = k * k + gg * gg; re.push(k * k / d); im.push(k * gg / d); }); return [re, im]; };
      const add = (row, y) => { for (let i = 0; i < nb; i++) { Atb[i] += row[i] * y; for (let j = 0; j < nb; j++) AtA[i][j] += row[i] * row[j]; } };
      add([1, 0].concat(g.map(() => 0)), 1);     // k = 0 point
      idx.forEach(i => { const [re, im] = basis(T.k[i]); add(re, T.F[i]); add(im, T.G[i]); });
      for (let i = 0; i < nb; i++) AtA[i][i] += 1e-12;
      const x = solve(AtA, Atb);
      let err = 0, nrm = 0; const fit = [];
      idx.forEach(i => { const [re, im] = basis(T.k[i]); const fr = re.reduce((s, v, j) => s + v * x[j], 0), fi = im.reduce((s, v, j) => s + v * x[j], 0);
        fit.push([fr, fi]); err += (fr - T.F[i]) ** 2 + (fi - T.G[i]) ** 2; nrm += T.F[i] ** 2 + T.G[i] ** 2; });
      P.clear(); P2.clear();
      P.line(idx.map(i => [T.F[i], T.G[i]]), { stroke: C.navy, "stroke-width": 3, opacity: 0.5 });
      P.line(fit, { stroke: C.orange, "stroke-dasharray": "5 3" });
      // step response of the fit: P0 + sum Pj e^{-g s}  (+ impulse from P1 not shown)
      const st = [], wag = [];
      for (let s = 0; s <= 40; s += 0.2) { st.push([s, x[0] + g.reduce((a, gg, j) => a + x[2 + j] * Math.exp(-gg * s), 0)]); wag.push([s, 1 - 0.165 * Math.exp(-0.0455 * s) - 0.335 * Math.exp(-0.3 * s)]); }
      P2.line(wag, { stroke: C.navy, "stroke-width": 3, opacity: 0.5 }); P2.line(st, { stroke: C.orange, "stroke-dasharray": "5 3" });
      P2.text(14, 0.5, "Wagner (Jones)", { fill: C.navy }); P2.text(14, 0.45, "this fit", { fill: C.orange });
      read.innerHTML = `<span>lags γ = <b class="num">${g.map(v => v.toFixed(3)).join(", ") || "none"}</b></span><span>relative error = <b class="num">${Math.sqrt(err / nrm).toFixed(4)}</b></span><span>aero states per column = <b class="num">${nl}</b></span>`;
    }
    slider(ctr, "lags", 0, 4, 1, nl, v => v.toFixed(0), v => { nl = v; draw(); });
    slider(ctr, "γ₁", 0.02, 0.6, 0.005, g1, v => v.toFixed(3), v => { g1 = v; draw(); });
    slider(ctr, "spacing", 1.5, 8, 0.1, spread, v => "×" + v.toFixed(1), v => { spread = v; draw(); });
    draw();
    el("div", { class: "caption-note", html: "Each pole −γ in s′ = sb/V is an exponential lag in time. Two well-placed lags already reproduce C(k) to about 1 %; this is why four lags per column are enough for the book's flap model." }, root);
  }

  // ============================================================= Figure 3: discrete vortex wake (live simulation)
  function figWake() {
    const root = document.getElementById("fig-wake"); if (!root) return;
    header(root, "Watching the wake", "Live discrete-vortex simulation (10 bound vortices, Kelvin's theorem at every step, wake convected with the flow). The lift is compared with Theodorsen's harmonic solution.");
    const Wd = 760, Hd = 210;
    const svg = sv("svg", { width: Wd, height: Hd, viewBox: `0 0 ${Wd} ${Hd}` }, el("div", { class: "fig-row" }, root));
    sv("rect", { x: 0, y: 0, width: Wd, height: Hd, fill: "#fff", stroke: C.rule }, svg);
    const plate = sv("line", { stroke: C.ink, "stroke-width": 4, "stroke-linecap": "round" }, svg);
    const vg = sv("g", {}, svg);
    const P = Plot(el("div", { class: "fig-row" }, root), 760, 200, [0, 60], [-9, 9], "s = Vt/b (semi-chords travelled)", "C_l");
    const ctr = el("div", { class: "controls" }, root), read = el("div", { class: "readout" }, root);
    const M = 10, dx = 2 / M, NW = 400;
    const xi = [], xc = []; for (let j = 0; j < M; j++) { xi.push(-1 + dx * j + dx / 4); xc.push(-1 + dx * j + 3 * dx / 4); }
    let k = 0.4, amp = 3 * Math.PI / 180, motion = 0, st;
    const K = (x, x0) => 1 / (2 * Math.PI * (x - x0));
    // system matrix (M+1): unknowns G1..GM, Gs (new shed vortex at 1 + dx/4)
    function reset() {
      const n = M + 1, A = []; const xs = 1 + dx / 4;
      for (let i = 0; i < M; i++) { const r = []; for (let j = 0; j < M; j++) r.push(K(xc[i], xi[j])); r.push(K(xc[i], xs)); A.push(r); }
      A.push(Array(n).fill(1));
      st = { A, s: 0, G1: Array(M).fill(0), wake: [], cl: [], th: [] };
    }
    function motionAt(s) { // returns alpha, alphadot, h, hdot (b, V units)
      const w = k;
      if (motion === 0) return [amp * Math.sin(w * s), amp * w * Math.cos(w * s), 0, 0];
      const H0 = 0.3; return [0, 0, H0 * Math.sin(w * s), H0 * w * Math.cos(w * s)];
    }
    function step() {
      const s = st.s + dx, [al, ald, h, hd] = motionAt(s);
      st.wake.forEach(v => v.x += dx);                     // convect existing wake
      if (st.wake.length > NW) st.wake.shift();
      const rhs = [];
      for (let i = 0; i < M; i++) {
        let w = hd + xc[i] * ald + al;                     // downwash (down +), pitch about mid-chord
        st.wake.forEach(v => { w -= K(xc[i], v.x) * v.g; });
        rhs.push(w);
      }
      rhs.push(st.G1.reduce((a, b) => a + b, 0) - 0);     // Kelvin: sum(G1) + Gs = previous sum(G1)
      const sol = solve(st.A.map(r => r.slice()), rhs);
      const G1 = sol.slice(0, M), Gs = sol[M];
      // lift coefficient: Cl = L/(q 2b) with rho=V=b=1 -> L = sum G + d/ds sum_{j} dx sum_{k<=j} G_k
      let cum = 0, cumOld = 0, L = 0;
      for (let j = 0; j < M; j++) { cum += G1[j]; cumOld += st.G1[j]; L += G1[j] + (cum - cumOld); }
      st.wake.push({ x: 1 + dx / 4, g: Gs });
      st.G1 = G1; st.s = s;
      st.cl.push([s, L]);
      // Theodorsen harmonic reference (pitch about mid-chord, a=0; or plunge)
      const ik = cx(0, k), Ck = window.FL.theo(k);
      let ampc;
      if (motion === 0) { const c1 = window.FL.cscale(window.FL.cmul(Ck, window.FL.cadd(cx(1), window.FL.cscale(ik, 0.5))), 2 * Math.PI); ampc = window.FL.cscale(window.FL.cadd(c1, window.FL.cscale(ik, Math.PI)), amp); }
      else { const H0 = 0.3; ampc = window.FL.cscale(window.FL.cadd(window.FL.cscale(window.FL.cmul(Ck, ik), 2 * Math.PI), cx(-Math.PI * k * k, 0)), H0); }
      st.th.push([s, ampc.re * Math.sin(k * s) + ampc.im * Math.cos(k * s)]);
    }
    function render() {
      const sx = 60, sy = 105, sc = 30;
      const [al, , h] = motionAt(st.s);
      plate.setAttribute("x1", sx + (-1) * sc * Math.cos(al)); plate.setAttribute("y1", sy + h * sc - (1) * sc * Math.sin(al) * 1);
      plate.setAttribute("x2", sx + (1) * sc * Math.cos(al)); plate.setAttribute("y2", sy + h * sc + sc * Math.sin(al));
      while (vg.firstChild) vg.removeChild(vg.firstChild);
      const gm = Math.max(1e-6, ...st.wake.map(v => Math.abs(v.g)));
      st.wake.forEach(v => { const X = sx + v.x * sc; if (X > Wd - 5) return;
        sv("circle", { cx: X, cy: sy, r: 1 + 4 * Math.sqrt(Math.abs(v.g) / gm), fill: v.g > 0 ? C.orange : C.navy, opacity: 0.8 }, vg); });
      P.xr = [Math.max(0, st.s - 60), Math.max(60, st.s)];
      const ymax = Math.max(1, ...st.th.map(p => Math.abs(p[1]))) * 1.4; P.yr = [-ymax, ymax];
      P.drawAxes(); P.clear();
      P.line(st.th, { stroke: C.navy, "stroke-width": 3, opacity: 0.45 });
      P.line(st.cl, { stroke: C.orange, "stroke-width": 1.8 });
      read.innerHTML = `<span style="color:${C.orange}">● clockwise</span> <span style="color:${C.navy}">● counter-clockwise</span>
        <span>wake wavelength 2π/k = <b class="num">${(2 * Math.PI / k).toFixed(1)} b</b></span><span>thick blue: Theodorsen, orange: vortex simulation (start-up transient = Wagner effect)</span>`;
    }
    slider(ctr, "k", 0.05, 1.5, 0.01, k, v => v.toFixed(2), v => { k = v; reset(); });
    buttons(ctr, ["pitch ±3°", "plunge ±0.3 b"], 0, i => { motion = i; reset(); });
    reset();
    let last = 0;
    function frame(now) {
      if (visible(root) && now - last > 30) { step(); step(); render(); last = now; if (st.s > 400) reset(); }
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }

  // ============================================================= Figure 4: composite wing modes + tailoring
  function figWing() {
    const root = document.getElementById("fig-wing"); if (!root) return;
    const D = window.WING;
    header(root, "A wing that twists when it bends", "Composite box-beam wing (25° sweep, taper 0.8). Left: animated natural modes in an oblique view, coloured by vertical displacement. Right: strip-theory p-k flutter speed when only the thick ply of the skin is rotated.");
    const row = el("div", { class: "fig-row" }, root);
    const Wd = 420, Hd = 300, svg = sv("svg", { width: Wd, height: Hd }, el("div", {}, row));
    sv("rect", { x: 0, y: 0, width: Wd, height: Hd, fill: "#fff", stroke: C.rule }, svg);
    const g = sv("g", {}, svg); const lab = sv("text", { x: 12, y: Hd - 12, "font-size": 12, fill: C.ink }, svg);
    const P = Plot(el("div", {}, row), 360, 300, [-90, 90], [100, 400], "angle of the thick ply (deg)", "flutter speed (ft/s)");
    P.line(D.tail.filter(t => t.vf).map(t => [t.th, t.vf]), { stroke: C.navy });
    P.dots(D.tail.filter(t => t.vf).map(t => [t.th, t.vf]), { fill: C.navy, r: 3 });
    const mk = sv("circle", { r: 7, fill: "none", stroke: C.orange, "stroke-width": 2.5 }, P.svg);
    const ctr = el("div", { class: "controls" }, root), read = el("div", { class: "readout" }, root);
    let m = 1, it = D.tail.findIndex(t => t.th === -40), t0 = performance.now();
    buttons(ctr, D.f.map((f, i) => `mode ${i + 1} · ${f.toFixed(1)} Hz`), m, i => { m = i; });
    slider(ctr, "ply", 0, D.tail.length - 1, 1, it, v => D.tail[v].th + "°", v => { it = v; upd(); });
    function upd() {
      const t = D.tail[it]; mk.setAttribute("cx", P.x(t.th)); mk.setAttribute("cy", P.y(t.vf || 100));
      read.innerHTML = `<span>thick ply at <b class="num">${t.th}°</b></span><span>V<sub>F</sub> = <b class="num">${t.vf ? t.vf.toFixed(0) + " ft/s" : "> 600 ft/s"}</b></span><span>f<sub>1..3</sub> = <b class="num">${t.f.slice(0, 3).join(", ")} Hz</b></span><span style="color:${C.muted}">book laminate: −40°</span>`;
    }
    upd();
    const tanL = Math.tan(D.sweep * Math.PI / 180), span = D.span, cr = D.cr, ct = D.ct;
    function proj(x, y, z) { return [40 + (y * 1.0 + x * 0.45) * 4.6, 230 - (y * 0.40 - x * 0.35) * 4.6 - z * 4.6]; }
    function frame(now) {
      if (visible(root)) {
        while (g.firstChild) g.removeChild(g.firstChild);
        const ph = Math.sin((now - t0) / 1000 * 2 * Math.PI * 0.6), sc = 22 * ph;
        const ny = D.s.length, nx = 6, H = D.H[m], A = D.A[m];
        for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
          const quad = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]].map(([ii, jj]) => {
            const eta = D.s[jj], y = eta * span, c = cr + (ct - cr) * eta, xle = y * tanL, xr = -0.5 + ii / (nx - 1);
            const x = xle + c * (0.5 + xr) - 0.5 * cr;
            const w = H[jj] - xr * A[jj] * (c / cr);                 // h(up) - x alpha, normalised
            return { p: proj(x, y, w * sc), w };
          });
          const wm = quad.reduce((a, q) => a + q.w, 0) / 4;
          sv("path", { d: quad.map((q, k) => (k ? "L" : "M") + q.p[0].toFixed(1) + "," + q.p[1].toFixed(1)).join("") + "Z", fill: diverging(wm * ph * 1.8), stroke: "#b9b2a5", "stroke-width": 0.4 }, g);
        }
        lab.textContent = `mode ${m + 1}: ${D.f[m].toFixed(1)} Hz (root clamped at left)`;
      }
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
    el("div", { class: "caption-note", html: "Because of the elastic coupling K, every mode mixes bending and twist. Rotating a single ply changes the flutter speed from 135 to 370 ft/s: plies at +40° and −40° give the same |K| but opposite signs, and differ by 50 %." }, root);
  }

  // ============================================================= Figure 5: piezo plate modes
  function figPlate() {
    const root = document.getElementById("fig-plate"); if (!root) return;
    const D = window.PLATE;
    header(root, "Bending a plate with electricity", "6 × 12 in [105/±45]<sub>s</sub> plate-wing with four pairs of PZT patches (dashed). Rayleigh–Ritz modes animated; the patches bend the plate locally when a voltage is applied.");
    const Wd = 760, Hd = 300, svg = sv("svg", { width: Wd, height: Hd }, el("div", { class: "fig-row" }, root));
    sv("rect", { x: 0, y: 0, width: Wd, height: Hd, fill: "#fff", stroke: C.rule }, svg);
    const g = sv("g", {}, svg);
    const ctr = el("div", { class: "controls" }, root);
    let m = 1, t0 = performance.now();
    buttons(ctr, D.f.map((f, i) => `mode ${i + 1} · ${f} Hz`), m, i => { m = i; });
    // oblique projection: span along screen x, chord into depth
    function proj(x, y, z) { return [50 + y * 48 + x * 14, 235 - x * 22 - z * 45]; }
    function frame(now) {
      if (visible(root)) {
        while (g.firstChild) g.removeChild(g.firstChild);
        const ph = Math.sin((now - t0) / 1000 * 2 * Math.PI * 0.7);
        const F = D.modes[m], nx = D.nx, ny = D.ny;
        const X = i => i / (nx - 1) * D.c, Y = j => j / (ny - 1) * D.L;
        for (let i = nx - 2; i >= 0; i--) for (let j = 0; j < ny - 1; j++) {
          const q = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]].map(([ii, jj]) => ({ p: proj(X(ii), Y(jj), F[jj][ii] * ph), w: F[jj][ii] }));
          const wm = q.reduce((a, v) => a + v.w, 0) / 4;
          sv("path", { d: q.map((v, k) => (k ? "L" : "M") + v.p[0].toFixed(1) + "," + v.p[1].toFixed(1)).join("") + "Z", fill: diverging(wm * ph), stroke: "#c8c1b4", "stroke-width": 0.3 }, g);
        }
        D.patches.forEach(([x0, x1, y0, y1]) => {
          const zAt = (x, y) => { const fi = x / D.c * (D.nx - 1), fj = y / D.L * (D.ny - 1), i0 = Math.min(D.nx - 2, Math.floor(fi)), j0 = Math.min(D.ny - 2, Math.floor(fj)), u = fi - i0, v = fj - j0;
            return ((1 - u) * (1 - v) * F[j0][i0] + u * (1 - v) * F[j0][i0 + 1] + (1 - u) * v * F[j0 + 1][i0] + u * v * F[j0 + 1][i0 + 1]) * ph; };
          const pts = [];
          [[x0, y0, x1, y0], [x1, y0, x1, y1], [x1, y1, x0, y1], [x0, y1, x0, y0]].forEach(([xa, ya, xb, yb]) => { for (let t = 0; t < 1; t += 0.125) { const x = xa + (xb - xa) * t, y = ya + (yb - ya) * t; pts.push(proj(x, y, zAt(x, y))); } });
          sv("path", { d: pts.map((p, k) => (k ? "L" : "M") + p.join(",")).join("") + "Z", fill: "none", stroke: C.ink, "stroke-dasharray": "4 3", "stroke-width": 1 }, g);
        });
        sv("text", { x: 20, y: 30, "font-size": 12, fill: C.ink, text: `mode ${m + 1}: ${D.f[m]} Hz — root clamped at left, flow from the bottom-left` }, g);
      }
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
    el("div", { class: "caption-note", html: "Natural frequencies 35.1, 124.6, 222.2 Hz against 34.9, 122.3, 220.8 Hz in the book. Mode 2, the first torsion mode, is the one that flutters." }, root);
  }

  function boot() { figLQR(); figRFA(); figWake(); figWing(); figPlate(); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
})();
