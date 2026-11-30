/* Mechanical schemes, quadratic-form expander and 1-D topology optimisation.
   Uses the helpers exported by figures.js as window.GS. */
(function () {
  "use strict";
  const { C, el, sv, slider, button, eig2, fmt, svgArrowDefs, register } = window.GS;

  // ------------------------------------------------------------ SVG drawing helpers
  function spring(g, x0, x1, y, color = "#2a7f9e", n = 10, amp = 7) {
    const lead = Math.min(10, (x1 - x0) * 0.15), L = x1 - x0;
    let d = `M${x0},${y}L${x0 + lead},${y}`;
    for (let i = 0; i < n; i++) d += `L${x0 + lead + ((i + 0.5) * (L - 2 * lead)) / n},${y + (i % 2 ? amp : -amp)}`;
    d += `L${x1 - lead},${y}L${x1},${y}`;
    return sv("path", { d, fill: "none", stroke: color, "stroke-width": 2.2, "stroke-linejoin": "round" }, g);
  }
  function wall(g, x, y, h = 70) {
    sv("rect", { x: x - 14, y: y - h / 2, width: 14, height: h, fill: "#d8cfc0" }, g);
    for (let i = 0; i < 7; i++) sv("line", { x1: x - 14, y1: y - h / 2 + 4 + i * (h - 8) / 6, x2: x - 4, y2: y - h / 2 + 12 + i * (h - 8) / 6, stroke: "#a99b84", "stroke-width": 1 }, g);
    sv("line", { x1: x, y1: y - h / 2, x2: x, y2: y + h / 2, stroke: C.ink, "stroke-width": 2 }, g);
  }
  const txt = (g, x, y, t, o = {}) => sv("text", Object.assign({ x, y, "font-family": "Georgia, serif", "font-size": 14, fill: C.ink, text: t }, o), g);
  const line = (g, x1, y1, x2, y2, o = {}) => sv("line", Object.assign({ x1, y1, x2, y2, stroke: C.ink, "stroke-width": 1.5 }, o), g);
  const dot = (g, x, y, r, fill = C.ink, o = {}) => sv("circle", Object.assign({ cx: x, cy: y, r, fill }, o), g);
  function newSvg(root, W, H, id) {
    const s = sv("svg", { width: W, height: H, viewBox: `0 0 ${W} ${H}`, style: "max-width:100%;height:auto" }, root);
    ["ink", "red", "navy", "orange", "green", "purple", "muted"].forEach((c) => svgArrowDefs(s, `${id}-${c}`, C[c] || "#7a7a7a"));
    return s;
  }
  const arr = (g, id, c, x1, y1, x2, y2, w = 2.2) => line(g, x1, y1, x2, y2, { stroke: C[c] || c, "stroke-width": w, "marker-end": `url(#${id}-${c})` });

  // ================================================================ S1  the model
  register("fig-model", (root) => {
    const id = "s1", W = 660, H = 210, s = newSvg(root, W, H, id);
    const y = 110, X = [70, 290, 510];
    wall(s, X[0], y, 80);
    spring(s, X[0] + 6, X[1] - 16, y); spring(s, X[1] + 16, X[2] - 16, y);
    dot(s, X[0], y, 6, "#fff", { stroke: C.ink, "stroke-width": 2 });
    dot(s, X[1], y, 16); dot(s, X[2], y, 16);
    txt(s, (X[0] + X[1]) / 2 - 8, y - 18, "k₁", { "font-style": "italic" });
    txt(s, (X[1] + X[2]) / 2 - 8, y - 18, "k₂", { "font-style": "italic" });
    X.forEach((x, i) => txt(s, x - 4, y + 38, String(i + 1), { "font-weight": 700 }));
    txt(s, X[1] - 12, y + 58, "m₂", { "font-style": "italic", fill: C.muted }); txt(s, X[2] - 12, y + 58, "m₃", { "font-style": "italic", fill: C.muted });
    X.forEach((x, i) => { arr(s, id, "navy", x, 46, x + 46, 46, 2); line(s, x, 40, x, 52, { stroke: C.navy }); txt(s, x + 10, 36, `d${"₁₂₃"[i]}`, { "font-style": "italic", fill: C.navy }); });
    arr(s, id, "red", X[2] + 18, y, X[2] + 90, y, 2.8); txt(s, X[2] + 96, y + 5, "F", { "font-style": "italic", fill: C.red, "font-weight": 700 });
    txt(s, X[0] - 30, y + 64, "d₁ = 0 (clamped)", { "font-size": 12, fill: C.muted });
    arr(s, id, "muted", 30, H - 14, 70, H - 14, 1.4); txt(s, 74, H - 10, "x", { "font-style": "italic", fill: C.muted, "font-size": 12 });
  });

  // ================================================================ S2  free-body diagrams
  register("fig-fbd", (root) => {
    const id = "s2", W = 660, H = 220, s = newSvg(root, W, H, id);
    const panel = (cx, title, left, right, rightColor, eq1, eq2) => {
      sv("rect", { x: cx - 150, y: 14, width: 300, height: 196, rx: 6, fill: "#fff", stroke: C.rule }, s);
      txt(s, cx, 36, title, { "text-anchor": "middle", "font-weight": 700, "font-size": 14 });
      const y = 98;
      spring(s, cx - 140, cx - 60, y, "rgba(42,127,158,0.35)", 5, 6); spring(s, cx + 60, cx + 140, y, title.includes("3") ? "rgba(0,0,0,0)" : "rgba(42,127,158,0.35)", 5, 6);
      line(s, cx - 60, y - 16, cx - 60, y + 16, { stroke: C.muted, "stroke-dasharray": "3 3" });
      if (!title.includes("3")) line(s, cx + 60, y - 16, cx + 60, y + 16, { stroke: C.muted, "stroke-dasharray": "3 3" });
      dot(s, cx, y, 16);
      arr(s, id, "navy", cx - 18, y, cx - 100, y, 2.6); txt(s, cx - 128, y - 14, left, { "font-size": 13, fill: C.navy });
      arr(s, id, rightColor, cx + 18, y, cx + 100, y, 2.6); txt(s, cx + 40, y - 14, right, { "font-size": 13, fill: C[rightColor] });
      txt(s, cx, 160, eq1, { "text-anchor": "middle", "font-size": 13 });
      txt(s, cx, 186, eq2, { "text-anchor": "middle", "font-size": 13, fill: C.orange, "font-weight": 700 });
    };
    panel(165, "node 2 (cut free)", "k₁(d₂ − d₁)", "k₂(d₃ − d₂)", "navy", "−k₁(d₂−d₁) + k₂(d₃−d₂) = 0", "⇔  ∂Π/∂d₂ = 0");
    panel(495, "node 3 (cut free)", "k₂(d₃ − d₂)", "F", "red", "−k₂(d₃−d₂) + F = 0", "⇔  ∂Π/∂d₃ = 0");
  });

  // ================================================================ S3  column j of K = unit displacement (interactive)
  register("fig-unit", (root) => {
    const id = "s3", W = 660, H = 200;
    const s = newSvg(root, W, H, id);
    const ctr = el("div", { class: "controls" }, root);
    const side = el("div", { class: "readout" }, root);
    let j = 1;
    const bs = [0, 1, 2].map((k) => button(ctr, `impose d${"₁₂₃"[k]} = 1, others 0`, () => { j = k; draw(); }));
    const col = [["k₁", "−k₁", "0"], ["−k₁", "k₁+k₂", "−k₂"], ["0", "−k₂", "k₂"]];
    const sign = [[1, -1, 0], [-1, 1, -1], [0, -1, 1]];
    function draw() {
      bs.forEach((b, k) => b.classList.toggle("active", k === j));
      [...s.querySelectorAll(":scope > :not(defs)")].forEach((n) => n.remove());
      const y = 118, X0 = [90, 320, 550], sh = 56;
      const X = X0.map((x, k) => x + (k === j ? sh : 0));
      X0.forEach((x) => line(s, x, y + 22, x, y + 40, { stroke: "#bbb", "stroke-dasharray": "3 3" }));
      const c1 = j === 0 ? C.red : j === 1 ? C.green : "#2a7f9e";
      const c2 = j === 1 ? C.red : j === 2 ? C.green : "#2a7f9e";
      spring(s, X[0] + 10, X[1] - 14, y, c1); spring(s, X[1] + 14, X[2] - 14, y, c2);
      X.forEach((x, k) => dot(s, x, y, k === 0 ? 10 : 14, k === j ? C.orange : C.ink));
      X.forEach((x, k) => {
        const sg = sign[j][k];
        const ya = y - 40;
        line(s, x, ya + 6, x, y - 16, { stroke: C.purple, "stroke-width": 1, "stroke-dasharray": "2 2" });
        if (sg) arr(s, id, "purple", x, ya, x + sg * 58, ya, 2.8);
        else dot(s, x, ya, 3, C.purple);
        txt(s, x + sg * 30, ya - 9, `${col[j][k]}`, { "text-anchor": "middle", fill: C.purple, "font-weight": 700, "font-size": 14 });
        txt(s, X0[k] - 4, y + 54, String(k + 1), { "font-weight": 700 });
      });
      arr(s, id, "orange", X0[j], y + 30, X0[j] + sh, y + 30, 2); txt(s, X0[j] + sh + 6, y + 34, "d = 1", { "font-size": 12, fill: C.orange, "font-style": "italic" });
      txt(s, 14, H - 10, "green: stretched · red: compressed · purple: nodal forces needed to hold this shape", { "font-size": 11, fill: C.muted, "font-family": "sans-serif" });
      const rows = [0, 1, 2].map((r) => "<tr>" + [0, 1, 2].map((c) =>
        `<td style="${c === j ? "background:#fbe5d0;color:#7b3fa0;font-weight:700" : ""}">${col[c][r]}</td>`).join("") + "</tr>").join("");
      side.innerHTML = `<span><b>K</b> = <span class="mat"><table>${rows}</table></span></span>` +
        `<span>The forces are column ${j + 1} of <b>K</b>. They sum to zero: with no support, the springs can only push the nodes against each other.</span>`;
    }
    draw();
  });

  // ================================================================ S4  assembly
  register("fig-assembly", (root) => {
    const id = "s4", W = 660, H = 220, s = newSvg(root, W, H, id);
    const cs = 44, y0 = 50;
    const blue = "rgba(31,59,115,0.16)", orng = "rgba(224,123,40,0.22)";
    function grid(x0, title, cells) {
      txt(s, x0 + 1.5 * cs, y0 - 26, title, { "text-anchor": "middle", "font-size": 12, "font-family": "sans-serif", fill: C.muted });
      ["d₁", "d₂", "d₃"].forEach((t, k) => { txt(s, x0 + k * cs + cs / 2, y0 - 6, t, { "text-anchor": "middle", "font-size": 11, fill: C.muted, "font-style": "italic" }); txt(s, x0 - 8, y0 + k * cs + cs / 2 + 4, t, { "text-anchor": "end", "font-size": 11, fill: C.muted, "font-style": "italic" }); });
      for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
        const cell = cells[r][c];
        const x = x0 + c * cs, y = y0 + r * cs;
        if (cell && cell.both) {
          sv("polygon", { points: `${x},${y} ${x + cs},${y} ${x},${y + cs}`, fill: blue }, s);
          sv("polygon", { points: `${x + cs},${y} ${x + cs},${y + cs} ${x},${y + cs}`, fill: orng }, s);
        } else sv("rect", { x, y, width: cs, height: cs, fill: cell ? cell.fill : "#fff" }, s);
        sv("rect", { x, y, width: cs, height: cs, fill: "none", stroke: "#cfc8bb" }, s);
        txt(s, x + cs / 2, y + cs / 2 + 5, cell ? cell.t : "0", { "text-anchor": "middle", "font-size": cell && cell.both ? 12 : 14, fill: cell ? C.ink : "#bbb" });
      }
    }
    const A = [[{ t: "k₁", fill: blue }, { t: "−k₁", fill: blue }, null], [{ t: "−k₁", fill: blue }, { t: "k₁", fill: blue }, null], [null, null, null]];
    const B = [[null, null, null], [null, { t: "k₂", fill: orng }, { t: "−k₂", fill: orng }], [null, { t: "−k₂", fill: orng }, { t: "k₂", fill: orng }]];
    const G = [[A[0][0], A[0][1], null], [A[1][0], { t: "k₁+k₂", both: true }, B[1][2]], [null, B[2][1], B[2][2]]];
    grid(40, "spring 1 (nodes 1–2)", A);
    txt(s, 40 + 3 * cs + 22, y0 + 1.5 * cs + 8, "+", { "font-size": 26, "text-anchor": "middle" });
    grid(250, "spring 2 (nodes 2–3)", B);
    txt(s, 250 + 3 * cs + 22, y0 + 1.5 * cs + 8, "=", { "font-size": 26, "text-anchor": "middle" });
    grid(460, "global K (energies add)", G);
    txt(s, W / 2, H - 14, "Each spring writes its 2×2 block k[1 −1; −1 1] at its own two degrees of freedom; overlaps add.", { "text-anchor": "middle", "font-size": 12, "font-family": "sans-serif", fill: C.muted });
  });

  // ================================================================ S5  supports
  register("fig-supports", (root) => {
    const id = "s5", W = 660, H = 330, s = newSvg(root, W, H, id);
    // free-free
    txt(s, 20, 26, "(a) free–free: a rigid-body motion costs nothing", { "font-weight": 700, "font-size": 14 });
    let y = 86; const X = [60, 200, 340], sh = 46;
    X.forEach((x) => dot(s, x, y, 9, "#fff", { stroke: "#bbb", "stroke-dasharray": "3 3", "stroke-width": 1.5 }));
    spring(s, X[0] + sh + 10, X[1] + sh - 12, y); spring(s, X[1] + sh + 12, X[2] + sh - 12, y);
    X.forEach((x) => { dot(s, x + sh, y, 11); arr(s, id, "orange", x + 6, y - 26, x + sh, y - 26, 2.2); });
    txt(s, 410, 70, "d = [1, 1, 1]ᵀ: no spring is stretched", { "font-size": 13 });
    txt(s, 410, 92, "U = 0,  K d = 0,  det K = 0", { "font-size": 13, fill: C.red, "font-weight": 700 });
    txt(s, 410, 114, "→ K d = f has no unique solution", { "font-size": 13, fill: C.muted });
    line(s, 20, 146, W - 20, 146, { stroke: C.rule });
    // clamped
    txt(s, 20, 174, "(b) clamped at node 1: delete row 1 and column 1", { "font-weight": 700, "font-size": 14 });
    y = 250; const Y = [70, 200, 330];
    wall(s, Y[0], y, 60); spring(s, Y[0] + 6, Y[1] - 12, y); spring(s, Y[1] + 12, Y[2] - 12, y);
    dot(s, Y[0], y, 6, "#fff", { stroke: C.ink, "stroke-width": 2 }); dot(s, Y[1], y, 12); dot(s, Y[2], y, 12);
    const cs = 34, gx = 420, gy = 196;
    const M = [["k₁", "−k₁", "0"], ["−k₁", "k₁+k₂", "−k₂"], ["0", "−k₂", "k₂"]];
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
      const del = r === 0 || c === 0;
      sv("rect", { x: gx + c * cs * 1.5, y: gy + r * cs, width: cs * 1.5, height: cs, fill: del ? "#f3efe8" : "rgba(46,139,87,0.14)", stroke: "#cfc8bb" }, s);
      txt(s, gx + c * cs * 1.5 + cs * 0.75, gy + r * cs + cs / 2 + 5, M[r][c], { "text-anchor": "middle", "font-size": 13, fill: del ? "#b9b2a6" : C.ink });
    }
    line(s, gx - 6, gy + cs / 2, gx + 4.5 * cs + 6, gy + cs / 2, { stroke: C.red, "stroke-width": 2 });
    line(s, gx + 0.75 * cs, gy - 6, gx + 0.75 * cs, gy + 3 * cs + 6, { stroke: C.red, "stroke-width": 2 });
    const t1 = txt(s, gx + 4.9 * cs, gy + 1.6 * cs + 4, "→ K", { "font-size": 15, "font-weight": 700 });
    sv("tspan", { "baseline-shift": "sub", "font-size": 10, text: "R" }, t1);
    const t2 = txt(s, 60, 310, "det K", { "font-size": 13, fill: C.green, "font-weight": 700 });
    sv("tspan", { "baseline-shift": "sub", "font-size": 9, text: "R" }, t2);
    sv("tspan", { text: " = k₁k₂ > 0: positive definite, stable" }, t2);
  });

  // ================================================================ S6  bar -> springs and masses
  register("fig-discretize", (root) => {
    const id = "s6", W = 660, H = 300, s = newSvg(root, W, H, id);
    const x0 = 80, x1 = 600, N = 4, h = (x1 - x0) / N;
    // (a) continuous bar
    txt(s, 14, 24, "(a) continuous bar", { "font-size": 13, "font-weight": 700 });
    wall(s, x0, 58, 56);
    sv("rect", { x: x0, y: 44, width: x1 - x0, height: 28, fill: "url(#s6grad)", stroke: C.ink, "stroke-width": 1.2 }, s);
    const defs = s.querySelector("defs"); const gr = sv("linearGradient", { id: "s6grad", x1: 0, x2: 0, y1: 0, y2: 1 }, defs);
    sv("stop", { offset: "0", "stop-color": "#e8dfd1" }, gr); sv("stop", { offset: "1", "stop-color": "#cdbfa8" }, gr);
    txt(s, (x0 + x1) / 2, 63, "E, A, ρ — length L", { "text-anchor": "middle", "font-size": 13, "font-style": "italic" });
    // (b) mesh
    txt(s, 14, 112, "(b) mesh of linear elements", { "font-size": 13, "font-weight": 700 });
    wall(s, x0, 146, 56);
    for (let e = 0; e < N; e++) {
      sv("rect", { x: x0 + e * h, y: 132, width: h, height: 28, fill: e % 2 ? "#e8dfd1" : "#ddd0bb", stroke: C.ink, "stroke-width": 1 }, s);
      txt(s, x0 + e * h + h / 2, 151, `e${e + 1}`, { "text-anchor": "middle", "font-size": 12, fill: C.muted });
    }
    for (let j = 0; j <= N; j++) dot(s, x0 + j * h, 146, 4.5, j ? C.ink : C.red);
    line(s, x0 + h, 172, x0 + 2 * h, 172, { stroke: C.muted, "stroke-width": 1, "marker-end": `url(#${id}-muted)`, "marker-start": `url(#${id}-muted)` });
    txt(s, x0 + 1.5 * h, 188, "h = L/N", { "text-anchor": "middle", "font-size": 12, "font-style": "italic", fill: C.muted });
    // (c) springs and lumped masses
    txt(s, 14, 216, "(c) the same thing: springs k = EA/h, lumped masses", { "font-size": 13, "font-weight": 700 });
    const y = 256; wall(s, x0, y, 50);
    for (let e = 0; e < N; e++) spring(s, x0 + e * h + (e ? 12 : 4), x0 + (e + 1) * h - 12, y, "#2a7f9e", 8, 6);
    for (let j = 1; j <= N; j++) {
      const r = j === N ? 8.5 : 12;
      dot(s, x0 + j * h, y, r);
      txt(s, x0 + j * h, y + 32, j === N ? "ρAh/2" : "ρAh", { "text-anchor": "middle", "font-size": 12, "font-style": "italic", fill: C.muted });
    }
    txt(s, x0 + h / 2, y - 16, "EA/h", { "text-anchor": "middle", "font-size": 12, "font-style": "italic" });
  });

  // ================================================================ quadratic-form expander
  function jacobiEig(A) {
    const n = A.length, a = A.map((r) => r.slice());
    for (let sweep = 0; sweep < 60; sweep++) {
      let off = 0; for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) off += a[i][j] * a[i][j];
      if (off < 1e-20) break;
      for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) {
        if (Math.abs(a[p][q]) < 1e-15) continue;
        const th = (a[q][q] - a[p][p]) / (2 * a[p][q]);
        const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
        for (let k = 0; k < n; k++) { const akp = a[k][p], akq = a[k][q]; a[k][p] = c * akp - s * akq; a[k][q] = s * akp + c * akq; }
        for (let k = 0; k < n; k++) { const apk = a[p][k], aqk = a[q][k]; a[p][k] = c * apk - s * aqk; a[q][k] = s * apk + c * aqk; }
      }
    }
    return a.map((r, i) => r[i]).sort((x, y) => x - y);
  }
  register("fig-qcalc", (root) => {
    const PRE = {
      "4×4 recipe": [[3, 2, 0, 5], [2, -1, 4, -3], [0, 4, -2, -4], [5, -3, -4, 7]],
      "3×3 recipe": [[3, 2, 0], [2, -1, 4], [0, 4, -2]],
      "chain K_R": [[2, -1], [-1, 1]],
      "full chain K": [[1, -1, 0], [-1, 2, -1], [0, -1, 1]],
    };
    let A = PRE["4×4 recipe"].map((r) => r.slice());
    const row = el("div", { class: "fig-row", style: "justify-content:flex-start" }, root);
    const left = el("div", {}, row);
    const pre = el("div", { class: "controls" }, root);
    Object.keys(PRE).forEach((k) => button(pre, k, () => { A = PRE[k].map((r) => r.slice()); build(); }));
    const out = el("div", { style: "line-height:1.9;margin-top:6px" }, root);
    function build() {
      left.innerHTML = "";
      const n = A.length;
      const tb = el("table", { style: "border-collapse:separate;border-spacing:4px;border-left:2px solid #1c1c1c;border-right:2px solid #1c1c1c;border-radius:4px" }, left);
      for (let i = 0; i < n; i++) {
        const tr = el("tr", {}, tb);
        for (let j = 0; j < n; j++) {
          const td = el("td", {}, tr);
          const inp = el("input", { type: "number", step: "1", value: A[i][j], style: `width:52px;text-align:right;font:14px Georgia;padding:2px 4px;border:1px solid #cfc8bb;border-radius:3px;background:${i === j ? "#e9f4ec" : "#f3ebf7"}` }, td);
          inp.dataset.i = i; inp.dataset.j = j;
          inp.addEventListener("input", () => {
            const v = parseFloat(inp.value); if (!isFinite(v)) return;
            A[i][j] = v; A[j][i] = v;
            const mirror = tb.querySelector(`input[data-i="${j}"][data-j="${i}"]`); if (mirror && mirror !== inp) mirror.value = inp.value;
            show();
          });
        }
      }
      el("div", { class: "caption-note", text: "Edit any entry: its mirror updates too (only the symmetric part of A matters)." }, left);
      show();
    }
    const sub = (k) => "₁₂₃₄"[k];
    function show() {
      const n = A.length, terms = [];
      for (let i = 0; i < n; i++) terms.push({ c: A[i][i], t: `x${sub(i)}²`, col: C.green });
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) terms.push({ c: 2 * A[i][j], t: `x${sub(i)}x${sub(j)}`, col: C.purple });
      const poly = terms.map((T, k) => {
        const sgn = T.c < 0 ? " − " : k ? " + " : "";
        const mag = Math.abs(T.c) === 1 ? "" : fmt(Math.abs(T.c), Number.isInteger(T.c) ? 0 : 2);
        return `<span style="color:${T.col};${T.c === 0 ? "opacity:.35" : ""}">${sgn}${mag}${T.t}</span>`;
      }).join("");
      const ev = jacobiEig(A), tol = 1e-9;
      const pos = ev.filter((x) => x > tol).length, neg = ev.filter((x) => x < -tol).length, zer = n - pos - neg;
      let cls, col;
      if (pos === n) { cls = "positive definite: a convex bowl, unique minimum"; col = "ok"; }
      else if (neg === 0) { cls = `positive semi-definite (${zer} zero eigenvalue${zer > 1 ? "s" : ""}): a flat valley`; col = "warn"; }
      else if (pos === 0 && zer === 0) { cls = "negative definite: a hilltop"; col = "bad"; }
      else { cls = `indefinite (${pos} +, ${neg} −${zer ? `, ${zer} zero` : ""}): a saddle`; col = "bad"; }
      const H = A.map((r) => r.map((x) => 2 * x));
      out.innerHTML =
        `<div style="font-family:Georgia;font-size:16px"><b>x</b><sup>T</sup><b>A</b><b>x</b> = ${poly}</div>` +
        `<div style="color:${C.muted};font-size:12px"><span style="color:${C.green}">green</span>: diagonal a<sub>ii</sub>x<sub>i</sub>² · <span style="color:${C.purple}">purple</span>: couplings 2a<sub>ij</sub>x<sub>i</sub>x<sub>j</sub> (a<sub>ij</sub> and a<sub>ji</sub> share the work)</div>` +
        `<div>Hessian ∇²(x<sup>T</sup>Ax) = 2A = ${GSmat(H)} &nbsp;⇒&nbsp; A = ½·Hessian</div>` +
        `<div class="num">eigenvalues of A: ${ev.map((x) => fmt(x, 3)).join(", ")}</div>` +
        `<div class="status ${col}">${cls}</div>`;
    }
    const GSmat = (M) => window.GS.matrixHTML(M, 0);
    build();
  });

  // ================================================================ code tabs
  register("code-tabs", (root) => {
    const SETS = {
      quad: {
        Python: `import numpy as np

A = np.array([[3, 2, 0], [2, -1, 4], [0, 4, -2]])
x = np.array([1.0, 2.0, -1.0])

Q = x @ A @ x                 # quadratic form x^T A x
Q = np.dot(x, A @ x)          # same scalar
grad = 2 * A @ x              # gradient (A symmetric)
H = 2 * A                     # Hessian, constant
convex = np.all(np.linalg.eigvalsh(A) > 0)`,
        MATLAB: `A = [3 2 0; 2 -1 4; 0 4 -2];
x = [1; 2; -1];

Q    = x' * A * x;            % quadratic form
Q    = dot(x, A*x);           % same scalar
grad = 2 * A * x;             % gradient (A symmetric)
H    = 2 * A;                 % Hessian, constant
convex = all(eig(A) > 0);`,
        Julia: `using LinearAlgebra

A = [3 2 0; 2 -1 4; 0 4 -2]
x = [1.0, 2.0, -1.0]

Q = x' * A * x                # quadratic form
Q = dot(x, A*x)               # recommended scalar form
grad = 2A * x                 # gradient (A symmetric)
H = 2A                        # Hessian, constant
convex = isposdef(Symmetric(A))`,
        SymPy: `import sympy as sy
x1, x2, x3, x4 = sy.symbols('x1 x2 x3 x4')
A = sy.Matrix([[3, 2, 0, 5], [2, -1, 4, -3],
               [0, 4, -2, -4], [5, -3, -4, 7]])
x = sy.Matrix([x1, x2, x3, x4])
f = sy.expand((x.T*A*x)[0])     # expand the quadratic form
H = sy.hessian(f, [x1, x2, x3, x4])
print(f)
print(H/2 == A)                 # recover A = Hessian/2  -> True`,
      },
      compliance: {
        Python: `import numpy as np
from scipy.sparse import csr_matrix

C = u.T @ K @ u            # compliance as a quadratic form
C = f @ u                  # same scalar, since K u = f
K = csr_matrix(K)          # sparse FEM matrix
C = u @ (K @ u)            # never form u.T @ K explicitly

# element-wise compliance and SIMP sensitivity
ce = np.einsum('ei,ij,ej->e', ue, Ke0, ue)   # u_e^T K_e0 u_e
C  = np.sum((Emin + rho**p*(E0-Emin)) * ce)
dC = -p * rho**(p-1) * (E0-Emin) * ce`,
        MATLAB: `C = u' * K * u;            % compliance as a quadratic form
C = f' * u;                % same scalar, since K u = f
C = u' * (K*u);            % sparse FEM: multiply first

% element-wise compliance and SIMP sensitivity
ce = sum((U(edof)*KE0).*U(edof), 2);
C  = sum((Emin + rho.^p*(E0-Emin)).*ce);
dC = -p*rho.^(p-1)*(E0-Emin).*ce;`,
        Julia: `using LinearAlgebra, SparseArrays

C = u' * K * u             # compliance as a quadratic form
C = dot(f, u)              # same scalar, since K u = f
K = sparse(K)              # sparse FEM matrix

# element-wise compliance and SIMP sensitivity
ce = [ue[e]' * Ke0 * ue[e] for e in 1:ne]
C  = sum(@. (Emin + rho^p*(E0-Emin)) * ce)
dC = @. -p*rho^(p-1)*(E0-Emin)*ce`,
      },
    };
    const tabs = SETS[root.dataset.set] || SETS.quad;
    const bar = el("div", { class: "controls" }, root);
    const pre = el("pre", { style: "background:#fff;border:1px solid #e4e0d8;border-radius:4px;padding:10px 12px;font-size:12.5px;line-height:1.45;overflow:auto;margin:4px 0 0" }, root);
    const bs = {};
    const show = (k) => { pre.textContent = tabs[k]; Object.entries(bs).forEach(([n, b]) => b.classList.toggle("active", n === k)); };
    Object.keys(tabs).forEach((k) => (bs[k] = button(bar, k, () => show(k))));
    show("Python");
  });

  // ================================================================ 1-D topology optimisation (SIMP + OC)
  register("fig-topo", (root) => {
    const W = 660, NE = 40, L = 1, h = L / NE, E0 = 1, Emin = 1e-9, A0 = 1, rmin = 1e-3, ETA = 0.3;
    const st = { p: 3, vf: 0.5, load: "dist", rho: null, it: 0, hist: [], running: false };
    const svg = sv("svg", { width: W, height: 330, viewBox: `0 0 ${W} 330`, style: "max-width:100%;height:auto" }, root);
    svgArrowDefs(svg, "tp-red", C.red);
    const c1 = el("div", { class: "controls" }, root);
    const lb = {};
    [["tip", "tip load"], ["dist", "uniform axial load (self-weight)"], ["mid", "load at mid-span"], ["two", "two loads"]].forEach(([k, t]) => (lb[k] = button(c1, t, () => { st.load = k; reset(); })));
    const c2 = el("div", { class: "controls" }, root);
    slider(c2, "p", 1, 4, 0.5, st.p, (v) => fmt(v, 1), (v) => { st.p = v; reset(); });
    slider(c2, "V*", 0.2, 0.9, 0.05, st.vf, (v) => fmt(v * 100) + " %", (v) => { st.vf = v; reset(); });
    const bRun = button(c2, "▶ optimise", () => { st.running = !st.running; bRun.textContent = st.running ? "❚❚ pause" : "▶ optimise"; if (st.running) loop(); });
    button(c2, "↺ reset", () => reset());
    const out = el("div", { class: "readout" }, root);

    function loads() {
      const f = new Array(NE + 1).fill(0);
      if (st.load === "tip") f[NE] = 1;
      else if (st.load === "mid") f[NE / 2] = 1;
      else if (st.load === "two") { f[Math.round(NE * 0.3)] = 1; f[NE] = 0.5; }
      else { for (let j = 1; j <= NE; j++) f[j] = h; f[NE] = h / 2; }
      return f;
    }
    function solve(rho, f) {
      // K u = f, node 0 clamped; tridiagonal (Thomas)
      const k = rho.map((r) => ((Emin + Math.pow(r, st.p) * (E0 - Emin)) * A0) / h);
      const n = NE, a = new Array(n).fill(0), b = new Array(n).fill(0), c = new Array(n).fill(0), d = new Array(n).fill(0);
      for (let i = 0; i < n; i++) {           // unknown u_{i+1}
        b[i] = k[i] + (i + 1 < n ? k[i + 1] : 0);
        if (i > 0) a[i] = -k[i];
        if (i + 1 < n) c[i] = -k[i + 1];
        d[i] = f[i + 1];
      }
      for (let i = 1; i < n; i++) { const m = a[i] / b[i - 1]; b[i] -= m * c[i - 1]; d[i] -= m * d[i - 1]; }
      const u = new Array(n + 1).fill(0);
      u[n] = d[n - 1] / b[n - 1];
      for (let i = n - 2; i >= 0; i--) u[i + 1] = (d[i] - c[i] * u[i + 2]) / b[i];
      return u;
    }
    function analysis(rho) {
      const f = loads(), u = solve(rho, f);
      const ce = rho.map((_, e) => ((A0 * E0) / h) * (u[e + 1] - u[e]) ** 2);          // u_e^T k0 u_e
      const C = f.reduce((s, fi, i) => s + fi * u[i], 0);
      const dc = rho.map((r, e) => -st.p * Math.pow(r, st.p - 1) * (E0 - Emin) / E0 * ce[e]);
      return { f, u, C, dc };
    }
    function analytic() {
      // statically determinate: N_e = sum of loads beyond element e; optimum rho ∝ |N|^(2/(p+1)) clipped
      const f = loads(), Nf = [];
      for (let e = 0; e < NE; e++) { let s = 0; for (let j = e + 1; j <= NE; j++) s += f[j]; Nf.push(Math.abs(s)); }
      const g = Nf.map((x) => Math.pow(x, 2 / (st.p + 1)));
      let lo = 0, hi = 1e6;
      for (let it = 0; it < 100; it++) {
        const m = (lo + hi) / 2, v = g.reduce((s, x) => s + Math.min(1, Math.max(rmin, m * x)), 0) / NE;
        v > st.vf ? (hi = m) : (lo = m);
      }
      return g.map((x) => Math.min(1, Math.max(rmin, lo * x)));
    }
    function ocStep() {
      const { C, dc } = analysis(st.rho);
      let l1 = 0, l2 = 1e9; const move = 0.2; let rn;
      while ((l2 - l1) / (l1 + l2) > 1e-6) {
        const lm = 0.5 * (l1 + l2);
        rn = st.rho.map((r, e) => Math.max(rmin, Math.max(r - move, Math.min(1, Math.min(r + move, r * Math.pow(Math.max(0, -dc[e]) / lm, ETA))))));
        rn.reduce((s, x) => s + x, 0) / NE > st.vf ? (l1 = lm) : (l2 = lm);
      }
      const ch = Math.max(...rn.map((x, e) => Math.abs(x - st.rho[e])));
      st.rho = rn; st.it++; st.hist.push(C);
      return ch;
    }
    function reset() {
      Object.entries(lb).forEach(([k, b]) => b.classList.toggle("active", k === st.load));
      st.rho = new Array(NE).fill(st.vf); st.it = 0; st.hist = [];
      st.ana = analytic();
      draw();
    }
    function draw() {
      const A = analysis(st.rho);
      svg.querySelectorAll(":scope > :not(defs)").forEach((n) => n.remove());
      const x0 = 60, x1 = W - 30, X = (x) => x0 + (x / L) * (x1 - x0), yc = 84, Hmax = 70;
      // bar
      sv("rect", { x: x0 - 14, y: yc - 44, width: 14, height: 88, fill: "#d8cfc0" }, svg);
      sv("line", { x1: x0, y1: yc - 44, x2: x0, y2: yc + 44, stroke: C.ink, "stroke-width": 2 }, svg);
      st.rho.forEach((r, e) => {
        const g = Math.round(240 - 215 * r);
        sv("rect", { x: X(e * h), y: yc - (Hmax * r) / 2, width: X(h) - X(0) + 0.4, height: Hmax * r, fill: `rgb(${g},${g},${g})` }, svg);
      });
      // analytic optimum outline
      let d = "";
      st.ana.forEach((r, e) => { d += `${e ? "L" : "M"}${X(e * h)},${yc - (Hmax * r) / 2}L${X((e + 1) * h)},${yc - (Hmax * r) / 2}`; });
      sv("path", { d, fill: "none", stroke: C.orange, "stroke-width": 1.6, "stroke-dasharray": "5 3" }, svg);
      // loads
      A.f.forEach((fi, j) => {
        if (!fi) return;
        const big = st.load !== "dist" || j === NE;
        const len = st.load === "dist" ? 14 : 36 * Math.abs(fi);
        const x = X(j * h), yy = yc - Hmax / 2 - 10;
        if (st.load === "dist" && j % 2) return;
        sv("line", { x1: x, y1: yy, x2: x + Math.sign(fi) * len, y2: yy, stroke: C.red, "stroke-width": big ? 2.4 : 1.6, "marker-end": "url(#tp-red)" }, svg);
      });
      sv("text", { x: x0, y: 16, "font-size": 12, fill: C.muted, text: "density ρₑ (thickness and grey level) · dashed orange: analytic optimum ρ ∝ |N(x)|^(2/(p+1))" }, svg);
      // sensitivities
      const y2 = 160, H2 = 56;
      const mx = Math.max(...A.dc.map((x) => -x)) || 1;
      sv("text", { x: x0, y: y2 - 6, "font-size": 12, fill: C.muted, text: "−∂C/∂ρₑ = p ρₑ^(p−1) uₑᵀ k₀ uₑ   (normalised)" }, svg);
      A.dc.forEach((v, e) => sv("rect", { x: X(e * h) + 1, y: y2 + H2 * (1 - -v / mx), width: X(h) - X(0) - 2, height: (H2 * -v) / mx, fill: C.orange, opacity: 0.8 }, svg));
      sv("line", { x1: x0, y1: y2 + H2, x2: x1, y2: y2 + H2, stroke: "#bbb" }, svg);
      // history
      const y3 = 244, H3 = 70, hx1 = x0 + 260;
      sv("text", { x: x0, y: y3 - 6, "font-size": 12, fill: C.muted, text: "compliance C = fᵀu vs iteration" }, svg);
      sv("rect", { x: x0, y: y3, width: hx1 - x0, height: H3, fill: "#fff", stroke: C.rule }, svg);
      if (st.hist.length > 1) {
        const cmax = Math.max(...st.hist), cmin = Math.min(...st.hist), n = Math.max(30, st.hist.length);
        let pd = "";
        st.hist.forEach((c, i) => { pd += `${i ? "L" : "M"}${x0 + (i / (n - 1)) * (hx1 - x0)},${y3 + H3 - 6 - ((c - cmin) / (cmax - cmin || 1)) * (H3 - 12)}`; });
        sv("path", { d: pd, fill: "none", stroke: C.navy, "stroke-width": 2 }, svg);
      }
      const vol = st.rho.reduce((s, x) => s + x, 0) / NE;
      const fa = analysis(st.ana).C;
      out.innerHTML =
        `<span class="num">iteration ${st.it}</span><span class="num">C = ${A.C.toPrecision(5)}</span>` +
        `<span class="num">analytic optimum C* = ${fa.toPrecision(5)}</span><span class="num">volume = ${fmt(vol * 100, 1)} %</span>`;
    }
    function loop() {
      if (!st.running) return;
      const ch = ocStep(); draw();
      if (ch < 1e-4 || st.it >= 120) { st.running = false; bRun.textContent = "▶ optimise"; return; }
      setTimeout(() => requestAnimationFrame(loop), 70);
    }
    reset();
  });
})();
