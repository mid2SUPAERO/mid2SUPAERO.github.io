/* BDF bar solver - front end.
   Loads Pyodide + numpy, runs solver.py on the deck, and draws the results with Plotly. */
"use strict";

const PYODIDE_INDEX = "https://cdn.jsdelivr.net/pyodide/v0.27.7/full/";
const DEFAULT_EXAMPLE = "poutre_2travees_32elem.bdf";
const STORE_KEY = "bdf-solver-deck";

const $ = (id) => document.getElementById(id);
const S = { py: null, ready: false, out: null, sc: 0 };
const C = { navy: "#1f3a5f", accent: "#c8102e", blue: "#1f6fb2", green: "#2e8b57", grey: "#9aa3af", amber: "#b7791f" };
const PLOT_CFG = { responsive: true, displaylogo: false, modeBarButtonsToRemove: ["select2d", "lasso2d"] };

/* ------------------------------------------------------------------ utils */
const fmt = (v, d = 4) => (v === null || v === undefined || Number.isNaN(v)) ? "—"
  : (Math.abs(v) !== 0 && (Math.abs(v) < 1e-3 || Math.abs(v) >= 1e6)) ? v.toExponential(d) : (+v.toPrecision(d + 2)).toString();
const uF = () => $("uF").value.trim() || "F";
const uL = () => $("uL").value.trim() || "L";
const unitOf = (q) => ({ M1: `${uF()}·${uL()}`, M2: `${uF()}·${uL()}`, T: `${uF()}·${uL()}`, V1: uF(), V2: uF(), N: uF(),
  smax: `${uF()}/${uL()}²`, smin: `${uF()}/${uL()}²`, sax: `${uF()}/${uL()}²`, u1: uL(), u2: uL(), u3: uL(),
  r1: "rad", r2: "rad", r3: "rad" }[q] || "");
const qLabel = (q) => ({ M1: "M1", M2: "M2", V1: "V1", V2: "V2", N: "N", T: "T", smax: "σ max", smin: "σ min",
  u1: "T1", u2: "T2", u3: "T3", r1: "R1", r2: "R2", r3: "R3", sax: "σ axial" }[q] || q);
const compName = (by) => by === "mag" ? "|U|" : ["", "T1", "T2", "T3", "R1", "R2", "R3"][+by];
const norm = (v) => Math.hypot(v[0], v[1], v[2]);
const add = (a, b, s = 1) => [a[0] + s * b[0], a[1] + s * b[1], a[2] + s * b[2]];
function setStatus(text, kind) { const el = $("status"); el.textContent = text; el.className = "chip chip-" + kind; }
function download(name, text, type = "text/plain") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
function storeDeck(t) { try { localStorage.setItem(STORE_KEY, t); } catch (e) { /* storage unavailable */ } }
function loadStoredDeck() { try { return localStorage.getItem(STORE_KEY); } catch (e) { return null; } }

function empty(el, msg) { if (window.Plotly) Plotly.purge(el); el.innerHTML = ""; const d = document.createElement("div"); d.className = "empty"; d.textContent = msg; el.appendChild(d); }
function draw(el, traces, layout, cfg) { const e = el.querySelector(":scope > .empty"); if (e) e.remove(); Plotly.react(el, traces, layout, cfg); }

/* ----------------------------------------------------------------- python */
async function initPython() {
  try {
    S.py = await loadPyodide({ indexURL: PYODIDE_INDEX });
    setStatus("Loading numpy…", "wait");
    await S.py.loadPackage("numpy");
    const code = await (await fetch("solver.py", { cache: "no-cache" })).text();
    S.py.runPython(code);
    S.ready = true;
    $("btnRun").disabled = false;
    setStatus("Python ready", "ok");
    $("pyver").textContent = "Pyodide " + S.py.version;
    if ($("deck").value.trim()) run();
  } catch (err) {
    setStatus("Python failed to load", "err");
    showMessages([{ level: "error", text: "Could not start Python in the browser: " + err }]);
  }
}

function run() {
  if (!S.ready) return;
  const text = $("deck").value;
  storeDeck(text);
  setStatus("Solving…", "busy");
  $("btnRun").disabled = true;
  setTimeout(() => {
    const t0 = performance.now();
    let out;
    try {
      out = JSON.parse(S.py.globals.get("run_json")(text));
    } catch (err) {
      out = { ok: false, messages: [{ level: "error", text: String(err) }] };
    }
    const dt = performance.now() - t0;
    S.out = out;
    $("btnRun").disabled = false;
    setStatus(out.ok ? `Solved in ${dt.toFixed(0)} ms` : "Errors — see messages", out.ok ? "ok" : "err");
    showMessages(out.messages || []);
    if (out.model && !S.gidTouched) $("cGid").checked = out.model.counts.grids <= 40;
    if (out.model && !S.qTouched) $("qSel").value = out.model.elements.some(e => e.type === "CBAR") ? "M1" : "N";
    fillSubcases();
    renderAll();
  }, 30);
}

/* --------------------------------------------------------------- messages */
function showMessages(list) {
  const box = $("msgs");
  box.innerHTML = "";
  if (!list.length) { box.innerHTML = '<div class="msg info">No warnings.</div>'; return; }
  for (const m of list) {
    const d = document.createElement("div");
    d.className = "msg " + m.level;
    d.innerHTML = `<b>${m.level === "warning" ? "Warning" : m.level === "error" ? "Error" : "Info"}</b> — `;
    d.appendChild(document.createTextNode(m.text));
    box.appendChild(d);
  }
}

function fillSubcases() {
  const sel = $("scSel");
  sel.innerHTML = "";
  const scs = (S.out && S.out.subcases) || [];
  scs.forEach((sc, i) => {
    const o = document.createElement("option");
    o.value = i;
    o.textContent = `${sc.id}${sc.label ? " — " + sc.label : ""}${sc.ok ? "" : " (failed)"}`;
    sel.appendChild(o);
  });
  S.sc = Math.min(S.sc, Math.max(0, scs.length - 1));
  sel.value = S.sc;
  sel.disabled = scs.length <= 1;
}
const curSC = () => (S.out && S.out.subcases && S.out.subcases[S.sc]) || null;

/* ------------------------------------------------------------- geometry */
function gridMap() { const m = {}; for (const g of S.out.model.grids) m[g[0]] = [g[1], g[2], g[3]]; return m; }

function chooseView(selId) {
  const v = $(selId).value;
  if (v !== "auto") return v;
  const mo = S.out.model;
  if (!mo.plane) return "3D";
  const k = { XY: 2, XZ: 1, YZ: 0 }[mo.plane];
  const sc = curSC();
  if (sc && sc.ok) {
    let inP = 0, outP = 0;
    for (const d of sc.disp) {
      outP = Math.max(outP, Math.abs(d[1 + k]));
      for (let j = 0; j < 3; j++) if (j !== k) inP = Math.max(inP, Math.abs(d[1 + j]));
    }
    if (outP > 1e-6 * Math.max(inP, 1e-300) && outP > 0) return "3D";
  }
  if (sc && sc.loads) {
    for (const l of sc.loads) {
      const vec = l.vec || l.pa;
      if (vec && Math.abs(vec[k]) > 1e-9 * (norm(vec) || 1)) return "3D";
    }
  }
  return mo.plane;
}
const AX = { XY: [0, 1], XZ: [0, 2], YZ: [1, 2] };
const AXN = ["X", "Y", "Z"];

function layout2D(view, title) {
  const [a, b] = AX[view];
  return {
    margin: { l: 60, r: 20, t: title ? 34 : 12, b: 50 }, title: title ? { text: title, font: { size: 13 } } : undefined,
    xaxis: { title: `${AXN[a]} [${uL()}]`, zeroline: false, scaleanchor: "y", scaleratio: 1 },
    yaxis: { title: `${AXN[b]} [${uL()}]`, zeroline: false },
    showlegend: false, hovermode: "closest", plot_bgcolor: "#fff", paper_bgcolor: "#fff",
  };
}
function layout3D(title) {
  return {
    margin: { l: 0, r: 0, t: title ? 34 : 0, b: 0 }, title: title ? { text: title, font: { size: 13 } } : undefined,
    scene: { aspectmode: "data", xaxis: { title: `X [${uL()}]` }, yaxis: { title: `Y [${uL()}]` }, zaxis: { title: `Z [${uL()}]` },
    },
    showlegend: false, hovermode: "closest", paper_bgcolor: "#fff",
  };
}
// generic line trace in 2D or 3D from a list of polylines (arrays of [x,y,z])
function lineTrace(view, polylines, style, extra = {}) {
  const X = [], Y = [], Z = [];
  for (const pl of polylines) { for (const p of pl) { X.push(p[0]); Y.push(p[1]); Z.push(p[2]); } X.push(null); Y.push(null); Z.push(null); }
  if (view === "3D") return Object.assign({ type: "scatter3d", mode: "lines", x: X, y: Y, z: Z, line: style, hoverinfo: "skip" }, extra);
  const [a, b] = AX[view];
  const A = [X, Y, Z];
  return Object.assign({ type: "scatter", mode: "lines", x: A[a], y: A[b], line: style, hoverinfo: "skip" }, extra);
}
function pointTrace(view, pts, extra = {}) {
  if (view === "3D") return Object.assign({ type: "scatter3d", x: pts.map(p => p[0]), y: pts.map(p => p[1]), z: pts.map(p => p[2]) }, extra);
  const [a, b] = AX[view];
  return Object.assign({ type: "scatter", x: pts.map(p => p[a]), y: pts.map(p => p[b]) }, extra);
}
function arrowTraces(view, arrows, color) {
  // arrows: [{tail:[x,y,z], tip:[x,y,z]}]
  if (!arrows.length) return [];
  const shafts = lineTrace(view, arrows.map(a => [a.tail, a.tip]), { color, width: 2 });
  if (view === "3D") {
    const head = {
      type: "cone", anchor: "tip", showscale: false, colorscale: [[0, color], [1, color]], sizemode: "absolute",
      x: arrows.map(a => a.tip[0]), y: arrows.map(a => a.tip[1]), z: arrows.map(a => a.tip[2]),
      u: arrows.map(a => a.tip[0] - a.tail[0]), v: arrows.map(a => a.tip[1] - a.tail[1]), w: arrows.map(a => a.tip[2] - a.tail[2]),
      sizeref: 0.25 * Math.max(...arrows.map(a => norm(add(a.tip, a.tail, -1)))), hoverinfo: "skip",
    };
    return [shafts, head];
  }
  const [a, b] = AX[view];
  const heads = [];
  for (const ar of arrows) {
    const d = [ar.tip[a] - ar.tail[a], ar.tip[b] - ar.tail[b]];
    const L = Math.hypot(d[0], d[1]);
    if (L === 0) continue;
    const u = [d[0] / L, d[1] / L], n = [-u[1], u[0]], h = 0.28 * L, w = 0.12 * L;
    const base = [ar.tip[a] - h * u[0], ar.tip[b] - h * u[1]];
    heads.push([[base[0] + w * n[0], base[1] + w * n[1]], [ar.tip[a], ar.tip[b]], [base[0] - w * n[0], base[1] - w * n[1]]]);
  }
  const hx = [], hy = [];
  for (const h of heads) { for (const p of h) { hx.push(p[0]); hy.push(p[1]); } hx.push(null); hy.push(null); }
  return [shafts, { type: "scatter", mode: "lines", x: hx, y: hy, line: { color, width: 2 }, hoverinfo: "skip" }];
}

/* --------------------------------------------------------------- model */
function renderModel() {
  const el = $("plotModel");
  if (!S.out || !S.out.model) { empty(el, "Run a deck to see the model."); return; }
  const mo = S.out.model, G = gridMap(), view = chooseView("viewSel"), sc = curSC();
  const span = mo.span || 1;
  const traces = [];
  const bars = mo.elements.filter(e => e.type === "CBAR"), rods = mo.elements.filter(e => e.type === "CROD");
  traces.push(lineTrace(view, bars.map(e => [G[e.ga], G[e.gb]]), { color: C.navy, width: 4 }));
  if (rods.length) traces.push(lineTrace(view, rods.map(e => [G[e.ga], G[e.gb]]), { color: C.green, width: 3 }));
  // hinges (pin flags)
  const hinge = [];
  for (const e of mo.elements) if (e.rel && e.rel.length) {
    if (e.rel.some(r => r < 6)) hinge.push(add(G[e.ga], e.ex, 0.025 * span));
    if (e.rel.some(r => r >= 6)) hinge.push(add(G[e.gb], e.ex, -0.025 * span));
  }
  if (hinge.length) traces.push(pointTrace(view, hinge, { mode: "markers", marker: { size: 9, color: "#fff", line: { color: C.navy, width: 2 } },
    hovertext: hinge.map(() => "pin flag (released DOF)"), hoverinfo: "text" }));
  // element hover: internal forces at the ends
  if (sc && sc.ok) {
    const EF = {}; for (const r of sc.eforces) EF[r.eid] = r;
    const mid = [], txt = [];
    for (const e of mo.elements) {
      const r = EF[e.eid]; if (!r) continue;
      mid.push(add(G[e.ga], add(G[e.gb], G[e.ga], -1), 0.5));
      let t = `<b>${e.type} ${e.eid}</b> (grids ${e.ga} → ${e.gb})<br>N = ${fmt(r.N_A)} ${uF()}   σ axial = ${fmt(r.sax_A)}`;
      if (e.type === "CBAR") t += `<br>M1: A ${fmt(r.M1_A)}  B ${fmt(r.M1_B)}<br>M2: A ${fmt(r.M2_A)}  B ${fmt(r.M2_B)}` +
        `<br>V1 (A) ${fmt(r.V1_A)}   V2 (A) ${fmt(r.V2_A)}   T ${fmt(r.T_A)}<br>σ max ${fmt(Math.max(r.smax_A, r.smax_B))}   σ min ${fmt(Math.min(r.smin_A, r.smin_B))}`;
      txt.push(t);
    }
    traces.push(pointTrace(view, mid, { mode: "markers", marker: { size: view === "3D" ? 4 : 10, color: "rgba(31,111,178,0.25)", symbol: "square" },
      hovertext: txt, hoverinfo: "text" }));
  }
  // grids
  const gp = mo.grids.map(g => [g[1], g[2], g[3]]);
  const ghover = mo.grids.map(g => `GRID ${g[0]}<br>(${fmt(g[1])}, ${fmt(g[2])}, ${fmt(g[3])})` +
    (sc && sc.spc_by_grid && sc.spc_by_grid[g[0]] ? `<br>SPC ${sc.spc_by_grid[g[0]]}` : ""));
  traces.push(pointTrace(view, gp, { mode: $("cGid").checked ? "markers+text" : "markers", text: mo.grids.map(g => String(g[0])),
    textposition: "top right", textfont: { size: 10, color: "#555" }, marker: { size: view === "3D" ? 3 : 6, color: C.navy },
    hovertext: ghover, hoverinfo: "text" }));
  if ($("cEid").checked) {
    const mid = mo.elements.map(e => add(G[e.ga], add(G[e.gb], G[e.ga], -1), 0.5));
    traces.push(pointTrace(view, mid, { mode: "text", text: mo.elements.map(e => String(e.eid)), textfont: { size: 10, color: C.blue },
      textposition: "bottom center", hoverinfo: "skip" }));
  }
  // SPCs
  let spcNote = "";
  if ($("cSpc").checked && sc && sc.spc_by_grid) {
    let ids = Object.keys(sc.spc_by_grid).filter(g => sc.spc_by_grid[g].length);
    const cnt = {};
    for (const g of ids) cnt[sc.spc_by_grid[g]] = (cnt[sc.spc_by_grid[g]] || 0) + 1;
    const common = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a])[0];
    if (common && cnt[common] > 0.5 * mo.counts.grids && ids.length > 4) {
      spcNote = `  ·  SPC ${common} on ${cnt[common]} grids (not marked)`;
      ids = ids.filter(g => sc.spc_by_grid[g] !== common);
    }
    const pts = ids.map(g => G[g]);
    traces.push(pointTrace(view, pts, { mode: "markers+text", marker: { symbol: view === "3D" ? "diamond" : "triangle-up", size: 12,
      color: C.accent, opacity: 0.85 }, text: ids.map(g => sc.spc_by_grid[g]), textposition: "bottom center",
      textfont: { size: 10, color: C.accent }, hovertext: ids.map(g => `GRID ${g}: SPC ${sc.spc_by_grid[g]}`), hoverinfo: "text" }));
  }
  // loads
  if ($("cLoad").checked && sc && sc.loads) traces.push(...loadTraces(view, sc.loads, G, span));
  // element axes
  if ($("cAxes").checked) {
    const ys = [], zs = [];
    for (const e of bars) {
      const m = add(G[e.ga], add(G[e.gb], G[e.ga], -1), 0.5);
      ys.push({ tail: m, tip: add(m, e.ey, 0.05 * span) });
      zs.push({ tail: m, tip: add(m, e.ez, 0.05 * span) });
    }
    traces.push(...arrowTraces(view, ys, C.green), ...arrowTraces(view, zs, C.blue));
  }
  const title = (S.out.title ? S.out.title + " — " : "") + `${mo.counts.grids} grids, ${mo.counts.elements} elements` +
    (view === "3D" ? "" : ` (view ${view})`) + spcNote + ($("cAxes").checked ? "  ·  green: y elem, blue: z elem" : "");
  draw(el, traces, view === "3D" ? layout3D(title) : layout2D(view, title), PLOT_CFG);
}

function loadTraces(view, loads, G, span) {
  const out = [];
  const forces = loads.filter(l => l.type === "force" || l.type === "conc");
  const dists = loads.filter(l => l.type === "dist");
  const fmax = Math.max(1e-300, ...forces.map(l => norm(l.vec)));
  const arrows = forces.map(l => {
    const tip = l.type === "force" ? G[l.g] : l.x;
    return { tail: add(tip, l.vec, -0.12 * span / fmax), tip, txt: fmt(norm(l.vec), 3) };
  });
  const qmax = Math.max(1e-300, ...dists.map(l => Math.max(norm(l.pa), norm(l.pb))));
  const darrows = [], topLine = [];
  let lastTip = null;
  const step = span / 36;
  for (const l of dists) {
    const n = Math.max(1, Math.round(norm(add(l.xb, l.xa, -1)) / step)), line = [];
    for (let i = 0; i <= n; i++) {
      const s = i / n, p = add(l.xa, add(l.xb, l.xa, -1), s);
      const q = add(l.pa, add(l.pb, l.pa, -1), s);
      if (norm(q) === 0) { line.push(p); continue; }
      const tail = add(p, q, -0.06 * span / qmax);
      if (i > 0 || !lastTip || norm(add(p, lastTip, -1)) > 1e-9 * span) darrows.push({ tail, tip: p });
      if (i === n) lastTip = p;
      line.push(tail);
    }
    topLine.push(line);
  }
  out.push(...arrowTraces(view, arrows, C.accent));
  if (arrows.length) out.push(pointTrace(view, arrows.map(a => a.tail), { mode: "text", text: arrows.map(a => a.txt),
    textposition: "top center", textfont: { size: 10, color: C.accent }, hoverinfo: "skip" }));
  out.push(...arrowTraces(view, darrows, C.amber));
  if (topLine.length) out.push(lineTrace(view, topLine, { color: C.amber, width: 1.5 }));
  const moms = loads.filter(l => l.type === "moment");
  if (moms.length) out.push(pointTrace(view, moms.map(l => G[l.g]), { mode: "markers+text", marker: { symbol: "circle-open", size: 18, color: C.accent },
    text: moms.map(l => "M " + fmt(norm(l.vec), 3)), textposition: "top left", textfont: { size: 10, color: C.accent },
    hovertext: moms.map(l => `MOMENT (${l.vec.map(v => fmt(v, 3)).join(", ")})`), hoverinfo: "text" }));
  return out;
}

/* ------------------------------------------------------------ deformed */
let autoScale = 1;
function computeAutoScale() {
  const sc = curSC();
  if (!sc || !sc.ok) return 1;
  let umax = 0;
  for (const f of Object.values(sc.fields)) for (const u of f.u) umax = Math.max(umax, norm(u));
  return umax > 0 ? 0.12 * S.out.model.span / umax : 1;
}
function renderDeformed() {
  const el = $("plotDef"), sc = curSC();
  if (!sc || !sc.ok) { empty(el, sc ? "No results for this subcase (singular model)." : "Run a deck to see the deformed shape."); return; }
  const view = chooseView("viewSel2");
  const s = autoScale * Math.pow(10, +$("scale").value);
  $("scaleVal").textContent = "× " + fmt(s, 3);
  const traces = [];
  const polyU = [], polyD = [];
  for (const f of Object.values(sc.fields)) {
    polyU.push(f.xyz);
    polyD.push(f.xyz.map((p, i) => add(p, f.u[i], s)));
  }
  if ($("cUndef").checked) traces.push(lineTrace(view, polyU, { color: C.grey, width: 2, dash: "dot" }));
  traces.push(lineTrace(view, polyD, { color: C.navy, width: 3 }));
  const G = gridMap(), by = $("colorBy").value;
  const pts = [], col = [], hov = [];
  for (const d of sc.disp) {
    const u = [d[1], d[2], d[3]];
    pts.push(add(G[d[0]], u, s));
    col.push(by === "mag" ? norm(u) : d[+by]);
    hov.push(`GRID ${d[0]}<br>T1 ${fmt(d[1])}<br>T2 ${fmt(d[2])}<br>T3 ${fmt(d[3])}<br>R1 ${fmt(d[4])}<br>R2 ${fmt(d[5])}<br>R3 ${fmt(d[6])}`);
  }
  traces.push(pointTrace(view, pts, { mode: "markers", hovertext: hov, hoverinfo: "text",
    marker: { size: view === "3D" ? 4 : 8, color: col, colorscale: by === "mag" ? "Viridis" : "RdBu", reversescale: by !== "mag",
      showscale: true, colorbar: { title: { text: compName(by) + ` [${+by > 3 ? "rad" : uL()}]`, side: "right" }, thickness: 12 } } }));
  let imax = 0;
  col.forEach((c, i) => { if (Math.abs(c) > Math.abs(col[imax])) imax = i; });
  const title = `Deformed shape, scale × ${fmt(s, 3)}  ·  max |${compName(by).replace(/\|/g, "")}| = ${fmt(Math.abs(col[imax]))} ${+by > 3 ? "rad" : uL()} at grid ${sc.disp[imax][0]}`;
  draw(el, traces, view === "3D" ? layout3D(title) : layout2D(view, title), PLOT_CFG);
}

/* ------------------------------------------------------------ diagrams */
function parseFilter(txt, ids) {
  txt = (txt || "").trim();
  if (!txt || txt.toLowerCase() === "all") return ids;
  const keep = new Set();
  for (const part of txt.split(/[,\s]+/)) {
    const m = part.match(/^(\d+)\s*[-:]\s*(\d+)$/);
    if (m) { for (let i = +m[1]; i <= +m[2]; i++) keep.add(i); }
    else if (/^\d+$/.test(part)) keep.add(+part);
  }
  return ids.filter(i => keep.has(i));
}
function fieldValues(f, q) {
  if (q[0] === "u") { const k = +q[1] - 1; return f.u.map(u => u[k]); }
  if (q[0] === "r") { const k = +q[1] - 1; return f.r.map(u => u[k]); }
  return f[q];
}
function renderDiagrams() {
  const el = $("plotDiag"), sc = curSC();
  if (!sc || !sc.ok) { empty(el, sc ? "No results for this subcase." : "Run a deck to see diagrams."); $("diagNote").textContent = ""; return; }
  const q = $("qSel").value, xs = $("xSel").value, pos = $("posSel").value, sign = $("cFlip").checked ? -1 : 1;
  const ids = parseFilter($("eFilter").value, S.out.model.elements.map(e => e.eid));
  if ($("cOnStruct").checked) return renderOnStructure(q, ids, pos, sign);
  const k = { X: 0, Y: 1, Z: 2 }[xs];
  let sOff = 0;
  const segs = [], centers = [];
  let vmax = { v: -Infinity }, vmin = { v: Infinity };
  for (const id of ids) {
    const f = sc.fields[id];
    if (!f) continue;
    const vals = fieldValues(f, q).map(v => (v === null ? NaN : sign * v));
    const absc = xs === "S" ? f.s.map(s => s + sOff) : f.xyz.map(p => p[k]);
    if (xs === "S") sOff += f.s[f.s.length - 1];
    let X, Y;
    if (pos === "exact") { X = absc; Y = vals; }
    else if (pos === "ends") { X = [absc[0], absc[absc.length - 1]]; Y = [vals[0], vals[vals.length - 1]]; }
    else { X = [0.5 * (absc[0] + absc[absc.length - 1])]; Y = [0.5 * (vals[0] + vals[vals.length - 1])]; }
    if (pos === "center") centers.push([X[0], Y[0], id]); else segs.push([X, Y, id]);
    X.forEach((x, i) => { if (Y[i] > vmax.v) vmax = { v: Y[i], x, id }; if (Y[i] < vmin.v) vmin = { v: Y[i], x, id }; });
  }
  const traces = [];
  if (pos === "center") {
    centers.sort((a, b) => a[0] - b[0]);
    traces.push({ type: "scatter", mode: "lines+markers", x: centers.map(c => c[0]), y: centers.map(c => c[1]),
      line: { color: C.blue, width: 2 }, marker: { size: 6 }, text: centers.map(c => "elem " + c[2]),
      hovertemplate: "%{text}<br>x = %{x:.4g}<br>" + qLabel(q) + " = %{y:.5g}<extra></extra>" });
  } else {
    const X = [], Y = [], T = [];
    for (const [sx, sy, id] of segs) { sx.forEach((x, i) => { X.push(x); Y.push(sy[i]); T.push("elem " + id); }); X.push(null); Y.push(null); T.push(""); }
    traces.push({ type: "scatter", mode: "lines", x: X, y: Y, text: T, line: { color: C.navy, width: 2.5 },
      fill: q[0] === "u" ? "none" : "tozeroy", fillcolor: "rgba(31,58,95,0.08)",
      hovertemplate: "%{text}<br>x = %{x:.4g}<br>" + qLabel(q) + " = %{y:.5g}<extra></extra>" });
    if (pos === "ends") traces[0].mode = "lines+markers";
  }
  if (Number.isFinite(vmax.v)) traces.push({ type: "scatter", mode: "markers+text", x: [vmax.x, vmin.x], y: [vmax.v, vmin.v],
    text: [`max ${fmt(vmax.v)} (elem ${vmax.id})`, `min ${fmt(vmin.v)} (elem ${vmin.id})`], textposition: ["top center", "bottom center"],
    textfont: { size: 11, color: C.accent }, marker: { color: C.accent, size: 8 }, hoverinfo: "skip" });
  const xt = xs === "S" ? `length along elements [${uL()}]` : `${xs} [${uL()}]`;
  draw(el, traces, {
    margin: { l: 75, r: 20, t: 34, b: 50 }, title: { text: `${qLabel(q)} — ${({ exact: "exact inside elements", ends: "element ends", center: "at element center" })[pos]}`, font: { size: 13 } },
    xaxis: { title: xt, zeroline: false }, yaxis: { title: `${qLabel(q)} [${unitOf(q)}]`, zeroline: true, zerolinecolor: "#999" },
    showlegend: false, hovermode: "closest", plot_bgcolor: "#fff", paper_bgcolor: "#fff",
  }, PLOT_CFG);
  $("diagNote").textContent = diagNote(q, pos);
}
function diagNote(q, pos) {
  const conv = { M1: "M1 = E I1 v″ (positive = sagging for a beam along +X with y up).", M2: "M2 = E I2 w″.",
    V1: "V1 = dM1/dx.", V2: "V2 = dM2/dx.", N: "N > 0 in tension.", T: "Torque about the element x axis.",
    smax: "σ = N/A − M1·y/I1 − M2·z/I2 at the stress points; N/A only if the PBAR defines no C/D/E/F point.", smin: "Same as σ max, smallest value.",
    sax: "Axial stress N/A, always available.",
    r1: "Global rotation R1 along the elements.", r2: "Global rotation R2 along the elements.", r3: "Global rotation R3 along the elements (slope of the deflection in a planar XY model).",
    u1: "Global displacement T1 along the elements.", u2: "Global displacement T2 along the elements.", u3: "Global displacement T3 along the elements." }[q];
  const p = { exact: "Values from end forces + element loads: the beam-theory solution between nodes.",
    ends: "Straight lines between element end values (what the FORCE table gives).",
    center: "Mean of the two end values, one point per element, as Patran's Position = At Center: on coarse meshes it can miss the maximum." }[pos];
  return conv + " " + p;
}
function renderOnStructure(q, ids, pos, sign) {
  const el = $("plotDiag"), sc = curSC(), mo = S.out.model, G = gridMap();
  const view = chooseView("viewSel");
  const E = {}; for (const e of mo.elements) E[e.eid] = e;
  let vabs = 0;
  for (const id of ids) { const f = sc.fields[id]; if (f) for (const v of fieldValues(f, q)) if (v !== null && Number.isFinite(v)) vabs = Math.max(vabs, Math.abs(v)); }
  const scale = vabs > 0 ? 0.12 * mo.span / vabs : 0;
  const traces = [lineTrace(view, mo.elements.map(e => [G[e.ga], G[e.gb]]), { color: C.navy, width: 3 })];
  const polys = [], labels = [];
  for (const id of ids) {
    const f = sc.fields[id], e = E[id];
    if (!f) continue;
    let dir = (q === "M2" || q === "V2") ? e.ez : e.ey;
    if (view !== "3D") {  // use the in-plane normal if the chosen axis is out of the view plane
      const [a, b] = AX[view];
      if (Math.hypot(dir[a], dir[b]) < 0.3) { const n = [0, 0, 0]; n[a] = -e.ex[b]; n[b] = e.ex[a]; dir = n; }
    }
    let vals = fieldValues(f, q).map(v => (v === null || !Number.isFinite(v)) ? 0 : sign * v);
    let base = f.xyz;
    if (pos === "ends") { base = [f.xyz[0], f.xyz[f.xyz.length - 1]]; vals = [vals[0], vals[vals.length - 1]]; }
    if (pos === "center") { const m = 0.5 * (vals[0] + vals[vals.length - 1]); vals = [m, m]; base = [f.xyz[0], f.xyz[f.xyz.length - 1]]; }
    const off = base.map((p, i) => add(p, dir, -scale * vals[i]));      // positive drawn on the -y side (tension side for sagging)
    polys.push([base[0], ...off, base[base.length - 1], base[0]]);
    let im = 0; vals.forEach((v, i) => { if (Math.abs(v) > Math.abs(vals[im])) im = i; });
    if (Math.abs(vals[im]) >= 0.98 * vabs) labels.push({ p: off[im], t: fmt(vals[im], 3) });
  }
  if (view === "3D") traces.push(lineTrace(view, polys, { color: C.accent, width: 2 }));
  else {
    const [a, b] = AX[view];
    for (const pl of polys) traces.push({ type: "scatter", mode: "lines", x: pl.map(p => p[a]), y: pl.map(p => p[b]), fill: "toself",
      fillcolor: "rgba(200,16,46,0.15)", line: { color: C.accent, width: 1.5 }, hoverinfo: "skip" });
  }
  if (labels.length) traces.push(pointTrace(view, labels.map(l => l.p), { mode: "text", text: labels.map(l => l.t), textfont: { color: C.accent, size: 11 }, hoverinfo: "skip" }));
  const title = `${qLabel(q)} on the structure [${unitOf(q)}], max |value| = ${fmt(vabs)}  ·  positive values drawn on the −y${q.endsWith("2") ? "" : ""} side of each element`;
  draw(el, traces, view === "3D" ? layout3D(title) : layout2D(view, title), PLOT_CFG);
  $("diagNote").textContent = diagNote(q, pos) + " On the structure, plane-1 quantities are offset along −y elem, plane-2 along −z elem.";
}

/* -------------------------------------------------------------- tables */
let lastTable = null;
function renderTables() {
  const wrap = $("tableWrap"), sc = curSC();
  if (!sc || !sc.ok) { wrap.innerHTML = `<div class="empty">${sc ? "No results for this subcase." : "Run a deck to see tables."}</div>`; lastTable = null; return; }
  const t = $("tSel").value;
  let head, rows;
  if (t === "disp") { head = ["Grid", "T1", "T2", "T3", "R1", "R2", "R3"]; rows = sc.disp; }
  else if (t === "spcf") { head = ["Grid", "F1", "F2", "F3", "M1", "M2", "M3"]; rows = sc.spcf; }
  else if (t === "ef") {
    head = ["Elem", "Type", "N (A)", "T", "M1 (A)", "M1 (B)", "M2 (A)", "M2 (B)", "V1 (A)", "V1 (B)", "V2 (A)", "V2 (B)", "σ max", "σ min"];
    rows = sc.eforces.map(r => [r.eid, r.type, r.N_A, r.T_A, r.M1_A, r.M1_B, r.M2_A, r.M2_B, r.V1_A, r.V1_B, r.V2_A, r.V2_B,
      maxN(r.smax_A, r.smax_B), minN(r.smin_A, r.smin_B)]);
  } else if (t === "stress") {
    head = ["Elem", "Type", "σ axial", "SA-MAX", "SA-MIN", "SB-MAX", "SB-MIN", "Content"];
    rows = sc.eforces.map(r => [r.eid, r.type, r.sax_A, r.smax_A, r.smin_A, r.smax_B, r.smin_B, r.stress]);
  } else {
    head = ["", "FX", "FY", "FZ", "MX", "MY", "MZ"];
    rows = [["Applied loads", ...sc.applied], ["SPC forces", ...sc.reactions], ["Sum (should be ~0)", ...sc.applied.map((v, i) => v + sc.reactions[i])]];
  }
  lastTable = { head, rows, name: t };
  const ncol = head.length, best = new Array(ncol).fill(-1), bestv = new Array(ncol).fill(-1);
  if (t !== "eq") rows.forEach((r, i) => r.forEach((v, j) => { if (j > 0 && typeof v === "number" && Math.abs(v) > bestv[j] && Math.abs(v) > 0) { bestv[j] = Math.abs(v); best[j] = i; } }));
  const MAXR = 3000;
  let html = "<table class='res'><thead><tr>" + head.map(h => `<th>${h}</th>`).join("") + "</tr></thead><tbody>";
  rows.slice(0, MAXR).forEach((r, i) => {
    html += "<tr>" + r.map((v, j) => `<td class="${best[j] === i ? "hi" : ""}">${typeof v === "number" && j > 0 ? fmtT(v) : (v === null ? "—" : v)}</td>`).join("") + "</tr>";
  });
  html += "</tbody></table>";
  if (rows.length > MAXR) html += `<p class="note small">Showing ${MAXR} of ${rows.length} rows — download the CSV for all.</p>`;
  wrap.innerHTML = html;
}
const fmtT = (v) => v === null || v === undefined || Number.isNaN(v) ? "—" : (v === 0 ? "0" : v.toExponential(5));
const maxN = (a, b) => (a === null || b === null || a === undefined) ? null : Math.max(a, b);
const minN = (a, b) => (a === null || b === null || a === undefined) ? null : Math.min(a, b);
function tableCsv() {
  if (!lastTable) return;
  const lines = [lastTable.head.join(",")].concat(lastTable.rows.map(r => r.map(v => v === null ? "" : v).join(",")));
  const sc = curSC();
  download(`${lastTable.name}_subcase${sc ? sc.id : 1}.csv`, lines.join("\n"), "text/csv");
}

/* -------------------------------------------------------------- summary */
function renderSummary() {
  const box = $("summary"), sc = curSC();
  box.innerHTML = "";
  if (!S.out || !S.out.model) return;
  const k = (key, val, bad) => { const d = document.createElement("div"); d.className = "kpi" + (bad ? " bad" : "");
    d.innerHTML = `<div class="k">${key}</div><div class="v">${val}</div>`; box.appendChild(d); };
  const mo = S.out.model;
  k("Grids / elements", `${mo.counts.grids} / ${mo.counts.elements}`);
  if (!sc) return;
  if (!sc.ok) { k("Status", "singular", true); k("Mechanisms", (sc.mechanisms || []).length, true); return; }
  k("f-set / s-set", `${sc.n_f} / ${sc.n_s}`);
  k("EPSILON", sc.epsilon.toExponential(2), Math.abs(sc.epsilon) > 1e-6);
  let um = 0, where = "";
  for (const d of sc.disp) { const u = norm([d[1], d[2], d[3]]); if (u > um) { um = u; where = `grid ${d[0]}`; } }
  for (const [id, f] of Object.entries(sc.fields)) f.u.forEach((u, i) => {   // the maximum can be inside an element
    const m = norm(u); if (m > um * (1 + 1e-9)) { um = m; where = `elem ${id}, x = ${fmt(f.xyz[i][0], 4)}`; } });
  k("max |U|", `${fmt(um)} ${uL()} (${where})`);
  let mm = 0, me = 0;
  for (const [id, f] of Object.entries(sc.fields)) for (let i = 0; i < f.M1.length; i++) { const m = Math.hypot(f.M1[i], f.M2[i]); if (m > mm) { mm = m; me = id; } }
  if (mm > 0) k("max |M|", `${fmt(mm)} ${uF()}·${uL()} (elem ${me})`);
  let sm = 0, se = 0;
  for (const r of sc.eforces) for (const v of [r.smax_A, r.smin_A, r.smax_B, r.smin_B]) if (v !== null && Math.abs(v) > sm) { sm = Math.abs(v); se = r.eid; }
  if (sm > 0) k("max |σ|", `${fmt(sm)} ${uF()}/${uL()}² (elem ${se})`);
  k("Strain energy", `${fmt(sc.energy_exact)} ${uF()}·${uL()}`);
  const res = Math.max(...sc.applied.map((v, i) => Math.abs(v + sc.reactions[i])));
  const ref = Math.max(1e-300, ...sc.applied.map(Math.abs));
  k("Equilibrium", res <= 1e-6 * ref ? "OK" : fmt(res), res > 1e-6 * ref);
  if (sc.autospc && sc.autospc.length) k("AUTOSPC", `${sc.autospc.length} DOF`);
}

/* ---------------------------------------------------------------- report */
function renderReport() {
  $("report").textContent = S.out ? (S.out.report || (S.out.messages || []).map(m => m.level.toUpperCase() + ": " + m.text).join("\n")) : "";
}

/* ---------------------------------------------------------------- render */
function activeTab() { return document.querySelector(".tab.active").dataset.tab; }
function renderAll() {
  autoScale = computeAutoScale();
  renderSummary();
  renderActive();
  renderReport();
}
function renderActive() {
  if (!S.out) return;
  const t = activeTab();
  if (t === "model") renderModel();
  else if (t === "deformed") renderDeformed();
  else if (t === "diagrams") renderDiagrams();
  else if (t === "tables") renderTables();
  else renderReport();
}

/* ------------------------------------------------------------------ init */
async function loadExample(name) {
  try {
    const txt = await (await fetch("examples/" + name, { cache: "no-cache" })).text();
    $("deck").value = txt;
    updateDeckInfo();
    if (S.ready) run();
  } catch (err) {
    showMessages([{ level: "error", text: "Could not load the example: " + err }]);
  }
}
function updateDeckInfo() {
  const t = $("deck").value;
  $("deckInfo").textContent = t ? `${t.split("\n").length} lines` : "";
}
function readFile(file) {
  const r = new FileReader();
  r.onload = () => { $("deck").value = r.result; updateDeckInfo(); if (S.ready) run(); };
  r.readAsText(file);
}

window.addEventListener("DOMContentLoaded", () => {
  // tabs
  document.querySelectorAll(".tab").forEach(b => b.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach(x => x.classList.toggle("active", x === b));
    document.querySelectorAll(".tabpane").forEach(p => p.classList.toggle("active", p.id === "pane-" + b.dataset.tab));
    renderActive();
  }));
  $("btnRun").addEventListener("click", run);
  $("deck").addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); run(); }
    if (e.key === "Tab") {           // insert a real tab (fixed-format decks)
      e.preventDefault();
      const t = e.target, s = t.selectionStart;
      t.value = t.value.slice(0, s) + "\t" + t.value.slice(t.selectionEnd);
      t.selectionStart = t.selectionEnd = s + 1;
    }
  });
  $("deck").addEventListener("input", updateDeckInfo);
  $("exampleSel").addEventListener("change", (e) => { if (e.target.value) loadExample(e.target.value); e.target.value = ""; });
  $("fileInput").addEventListener("change", (e) => { if (e.target.files[0]) readFile(e.target.files[0]); e.target.value = ""; });
  const dz = $("dropZone");
  dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("drag"); });
  dz.addEventListener("dragleave", () => dz.classList.remove("drag"));
  dz.addEventListener("drop", (e) => { e.preventDefault(); dz.classList.remove("drag"); if (e.dataTransfer.files[0]) readFile(e.dataTransfer.files[0]); });
  $("scSel").addEventListener("change", (e) => { S.sc = +e.target.value; renderAll(); });
  for (const id of ["viewSel", "cGid", "cEid", "cSpc", "cLoad", "cAxes"]) $(id).addEventListener("change", renderModel);
  $("cGid").addEventListener("change", () => { S.gidTouched = true; });
  for (const id of ["viewSel2", "colorBy", "cUndef"]) $(id).addEventListener("change", renderDeformed);
  $("scale").addEventListener("input", renderDeformed);
  $("btnAuto").addEventListener("click", () => { $("scale").value = 0; renderDeformed(); });
  for (const id of ["qSel", "xSel", "posSel", "cOnStruct", "cFlip"]) $(id).addEventListener("change", renderDiagrams);
  $("qSel").addEventListener("change", () => { S.qTouched = true; });
  $("eFilter").addEventListener("change", renderDiagrams);
  $("tSel").addEventListener("change", renderTables);
  $("btnCsv").addEventListener("click", tableCsv);
  for (const id of ["uF", "uL"]) $(id).addEventListener("change", () => { if (S.out) renderAll(); });
  $("btnF06").addEventListener("click", () => S.out && download("results_f06.txt", S.out.report || ""));
  $("btnJson").addEventListener("click", () => S.out && download("results.json", JSON.stringify(S.out), "application/json"));
  $("btnHelp").addEventListener("click", () => $("help").showModal());
  $("btnCloseHelp").addEventListener("click", () => $("help").close());

  // initial deck: ?example=..., else the last deck used, else the BE2 example
  const params = new URLSearchParams(location.search);
  const ex = params.get("example");
  const stored = loadStoredDeck();
  if (ex) loadExample(ex.endsWith(".bdf") ? ex : ex + ".bdf");
  else if (stored && stored.trim()) { $("deck").value = stored; updateDeckInfo(); }
  else loadExample(DEFAULT_EXAMPLE);
  ["plotModel", "plotDef", "plotDiag"].forEach(id => empty($(id), "Results appear here after Run."));
  initPython();
});
