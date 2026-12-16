/* BDF solver - user interface. Uses BDFEngine, BDFUnits, BDFInsights, BDFPlot, BDFView3D, BDFReport, BDFPptx, BDFTemplate.
 * CAE layout after BinView (MIT, polynomialconsultant): ribbon, model explorer and entity browser on the left,
 * tabbed views in the centre, result / insights / statistics / probe on the right, status bar below.
 */
(() => {
  "use strict";
  const APP_VERSION = "3.0.1";
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const fmtN = (v, d = 4) => BDFUnits.fmtNum(v, d);
  const hyp = (a, b, c = 0) => Math.hypot(a, b, c);
  const store = { get(k, d) { try { const v = localStorage.getItem("bdfsolver." + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem("bdfsolver." + k, JSON.stringify(v)); } catch { /* storage unavailable */ } } };

  // ====================================================================== state
  const S = {
    name: "untitled.bdf", deck: "", files: new Map(), result: null, solvedText: null, stale: false, auto: store.get("auto", true),
    unitsKey: "auto", unitsDisplay: store.get("unitsDisplay", {}), U: BDFUnits.create("model"), unitsGuess: null,
    sub: 0, mode: 0, q3d: "auto", deform: 1, autoScale: true, sel: null, hl: null, measure: null, measurePts: [],
    props: {}, rangeMode: "auto", rlo: null, rhi: null, path: 0, pq: "auto", allSubs: false,
    report: store.get("report", { title: "", subtitle: "", author: "" }), logos: { supplier: null, customer: null }, template: null, templateBuf: null, templateName: "",
    theme: store.get("theme", "dark"), tab: "3d",
  };
  const V = BDFView3D.create($("#h3d"), { onPick: onPick3D });
  const P = BDFPlot.create($("#hplot"), {});

  // ====================================================================== result quantities
  const QD = {
    none: { label: "Model (property colours)" },
    umag: { label: "Displacement |u|", q: "length", f: (F, i) => hyp(...F.u[i]), g: (d) => hyp(d[0], d[1], d[2]) },
    ux: { label: "Displacement X", q: "length", f: (F, i) => F.u[i][0], g: (d) => d[0] },
    uy: { label: "Displacement Y", q: "length", f: (F, i) => F.u[i][1], g: (d) => d[1] },
    uz: { label: "Displacement Z", q: "length", f: (F, i) => F.u[i][2], g: (d) => d[2] },
    rmag: { label: "Rotation |θ|", q: "angle", f: (F, i) => hyp(...F.r[i]), g: (d) => hyp(d[3], d[4], d[5]) },
    rx: { label: "Rotation X", q: "angle", f: (F, i) => F.r[i][0], g: (d) => d[3] },
    ry: { label: "Rotation Y", q: "angle", f: (F, i) => F.r[i][1], g: (d) => d[4] },
    rz: { label: "Rotation Z", q: "angle", f: (F, i) => F.r[i][2], g: (d) => d[5] },
    N: { label: "Axial force N", q: "force", f: (F, i) => F.N[i], forces: true },
    V1: { label: "Shear force V1 (plane 1)", q: "force", f: (F, i) => F.V1[i], forces: true },
    V2: { label: "Shear force V2 (plane 2)", q: "force", f: (F, i) => F.V2[i], forces: true },
    M1: { label: "Bending moment M1 (plane 1)", q: "moment", f: (F, i) => F.M1[i], forces: true },
    M2: { label: "Bending moment M2 (plane 2)", q: "moment", f: (F, i) => F.M2[i], forces: true },
    Mmag: { label: "Bending moment √(M1²+M2²)", q: "moment", f: (F, i) => hyp(F.M1[i], F.M2[i]), forces: true },
    T: { label: "Torque T", q: "moment", f: (F, i) => F.T[i], forces: true },
    smax: { label: "Max stress (SA/SB-MAX)", q: "stress", f: (F, i) => F.smax[i], forces: true },
    smin: { label: "Min stress (SA/SB-MIN)", q: "stress", f: (F, i) => F.smin[i], forces: true },
    sabs: { label: "Max |stress|", q: "stress", f: (F, i) => Math.max(Math.abs(F.smax[i]), Math.abs(F.smin[i])), forces: true },
    sax: { label: "Axial stress N/A", q: "stress", f: (F, i) => F.sax[i], forces: true },
    energy: { label: "Element strain energy", q: "energy", e: (F) => F.energy, forces: true },
  };
  const PLOTQ = ["N", "V1", "V2", "M1", "M2", "T", "ux", "uy", "uz", "umag", "rx", "ry", "rz", "smax", "smin", "sax"];

  // ====================================================================== helpers
  function toast(text, bad = false) {
    const t = document.createElement("div"); t.className = "toast" + (bad ? " bad" : ""); t.textContent = text; document.body.appendChild(t);
    setTimeout(() => t.remove(), bad ? 6000 : 3200);
  }
  function download(name, data, type = "text/plain") {
    const b = data instanceof Blob ? data : new Blob([data], { type }), a = document.createElement("a");
    a.href = URL.createObjectURL(b); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  const canvasBlob = (cv) => new Promise((r) => cv.toBlob(r, "image/png"));
  const baseName = (n) => n.replace(/^.*[\\/]/, "").replace(/\.[^.]+$/, "");
  const sub = () => (S.result && S.result.subcases ? S.result.subcases[S.sub] : null);
  const isEig = (sc) => sc && (sc.analysis === "MODES" || sc.analysis === "BUCK");
  const modeOf = (sc) => (isEig(sc) && sc.ok && sc.modes ? sc.modes[Math.min(S.mode, sc.modes.length - 1)] : null);
  function active(sc = sub()) {      // the displacement/forces set shown: a static subcase or one mode
    if (!sc || !sc.ok) return null;
    if (!isEig(sc)) return { disp: sc.disp, disp0: sc.disp0, fields: sc.fields, eforces: sc.eforces, tag: `Subcase ${sc.id}` };
    const m = modeOf(sc); if (!m) return null;
    const e = sc.eigen[m.mode - 1];
    return { disp: m.disp, disp0: m.disp0, fields: m.fields, eforces: m.eforces, tag: `Subcase ${sc.id} · mode ${m.mode}`, eig: e };
  }
  const PALETTE = ["#60a5fa", "#f59e0b", "#34d399", "#f472b6", "#a78bfa", "#fb7185", "#22d3ee", "#facc15", "#4ade80", "#c084fc", "#f97316", "#2dd4bf"];
  const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  function propStyle(pid, k) {
    if (!S.props[pid]) S.props[pid] = { color: PALETTE[k % PALETTE.length], visible: true };
    return S.props[pid];
  }
  const qLabel = (q) => (S.U.label(q) ? ` [${S.U.label(q)}]` : "");

  // ====================================================================== deck & solve
  function setDeck(text, name, files) {
    S.deck = text; S.name = name || S.name;
    if (files) S.files = files;
    $("#deck").value = text;
    $("#deck-name").textContent = S.name;
    editorSync();
    S.sel = null; S.hl = null; S.sub = 0; S.mode = 0; S.props = {}; S.measurePts = []; S.q3d = "auto"; S.pq = "auto"; S.path = 0; S.autoScale = true;
    if (V) { V.setPicked(null); V.highlight({}); V.setMeasure([]); }
    solve(true);
  }
  function resolver(name) {
    const key = name.replace(/^.*[\\/]/, "").toLowerCase();
    for (const [n, t] of S.files) if (n.toLowerCase() === key) return t;
    return null;
  }
  let solveTimer = 0;
  function solve(refit = false) {
    clearTimeout(solveTimer);
    setStatus("busy", "Solving…");
    setTimeout(() => {
      const t0 = performance.now();
      let r;
      try { r = BDFEngine.run(S.deck, { resolver }); }
      catch (err) { r = { ok: false, messages: [{ level: "error", text: "Unexpected error: " + err.message }], version: BDFEngine.VERSION }; }
      const dt = performance.now() - t0;
      const hadModel = !!(S.result && S.result.model);
      S.result = r; S.solvedText = S.deck; S.stale = false;
      $("#deck-dirty").hidden = true;
      if (r.model) {
        S.unitsGuess = BDFUnits.guess(r.model);
        applyUnits();
        if (S.sub >= (r.subcases || []).length) S.sub = 0;
      }
      $("#f-time").textContent = `solved in ${dt < 10 ? dt.toFixed(1) : Math.round(dt)} ms`;
      const nErr = r.messages.filter((m) => m.level === "error").length;
      if (r.ok) setStatus("ok", `Solved · ${r.subcases.length} subcase${r.subcases.length > 1 ? "s" : ""}`);
      else if (r.model && r.subcases && r.subcases.some((s) => s.ok)) setStatus("bad", `${nErr} error${nErr > 1 ? "s" : ""} · partial results`);
      else setStatus("bad", `${nErr} error${nErr > 1 ? "s" : ""}`);
      const first = r.messages.find((m) => m.level === "error") || r.messages.find((m) => m.level === "warning");
      $("#msg").textContent = first ? first.text : "Ready.";
      store.set("deck", { name: S.name, text: S.deck.length < 400000 ? S.deck : "" });
      refreshAll(refit || !hadModel);
    }, 15);
  }
  function setStatus(kind, text) { const s = $("#status"); s.className = "status " + kind; s.querySelector("span").textContent = text; }
  function markStale() {
    S.stale = S.deck !== S.solvedText;
    $("#deck-dirty").hidden = !S.stale;
    if (S.stale) setStatus("stale", S.auto ? "Edited · solving soon" : "Edited · press Solve");
    if (S.stale && S.auto && S.deck.length < 300000) { clearTimeout(solveTimer); solveTimer = setTimeout(() => solve(false), 650); }
    draw3D();
  }

  // ====================================================================== units
  function applyUnits() {
    const key = S.unitsKey === "auto" ? (S.unitsGuess ? S.unitsGuess.key : "model") : S.unitsKey;
    S.U = BDFUnits.create(key, S.unitsDisplay);
    $("#f-units").textContent = key === "model" ? "model units" : BDFUnits.SYSTEMS.find((s) => s.key === key).label.split("(")[0].trim();
    buildUnitsMenu();
  }
  function buildUnitsMenu() {
    const m = $("#m-units"), sysKey = S.U.system.key;
    const opts = [`<option value="auto"${S.unitsKey === "auto" ? " selected" : ""}>Automatic${S.unitsGuess ? ` → ${S.unitsGuess.key}` : ""}</option>`]
      .concat(BDFUnits.SYSTEMS.map((s) => `<option value="${s.key}"${S.unitsKey === s.key ? " selected" : ""}>${esc(s.label)}</option>`));
    let h = `<div class="mh">Model unit system</div><div style="padding:2px 10px 6px"><select id="u-sys" style="width:100%">${opts.join("")}</select>
      <div class="muted" style="font-size:11.5px;margin-top:4px">${S.unitsGuess ? esc("Guess: " + S.unitsGuess.why) : "Nastran has no units: the deck must use one consistent system."}</div></div>
      <div class="mh">Display units</div>`;
    const disp = S.U.display();
    for (const q of BDFUnits.DISPLAY_QUANTITIES) {
      const ch = S.U.choices(q);
      if (!ch.length) continue;
      h += `<div class="row"><span>${esc(BDFUnits.QNAME[q])}</span><select data-q="${q}">${ch.map((c) => `<option${c === disp[q] ? " selected" : ""}>${esc(c)}</option>`).join("")}</select></div>`;
    }
    if (sysKey === "model") h += `<div class="muted" style="padding:4px 10px 8px;font-size:11.5px">Pick a system to convert forces, stresses and lengths.</div>`;
    m.innerHTML = h;
    $("#u-sys", m).onchange = (e) => { S.unitsKey = e.target.value; applyUnits(); refreshAll(false); };
    for (const s of $$("select[data-q]", m)) s.onchange = (e) => { S.unitsDisplay[e.target.dataset.q] = e.target.value; store.set("unitsDisplay", S.unitsDisplay); applyUnits(); refreshAll(false); };
  }

  // ====================================================================== refresh
  function refreshAll(refit) {
    buildSubSelect(); buildTree(); buildEntities(); buildProps(); buildCards(); buildQ3d(); buildPaths();
    buildScene(refit); buildStats(); buildPlot(); buildTableSelect(); buildTable(); buildF06(); buildResKV(); renderProbe();
    const r = S.result;
    $("#f-counts").textContent = r && r.model ? `${r.model.counts.grids} grids · ${r.model.counts.elements} elements · ${r.model.counts.dof} DOF` : "";
  }

  // ---------------------------------------------------------------- subcase / mode
  function buildSubSelect() {
    const r = S.result, sel = $("#subsel");
    const subs = (r && r.subcases) || [];
    sel.innerHTML = subs.map((s, i) => `<option value="${i}">${s.id} · ${s.analysis}${s.label ? " · " + esc(s.label) : ""}${s.ok ? "" : " (failed)"}</option>`).join("") || "<option>–</option>";
    sel.value = String(S.sub);
    const sc = sub();
    $("#moderow").hidden = !isEig(sc);
    if (isEig(sc) && sc.ok) {
      const ms = $("#modesel");
      ms.innerHTML = sc.eigen.map((e, i) => `<option value="${i}">${e.mode} · ${sc.analysis === "BUCK" ? "λ = " + fmtN(e.eigenvalue, 5) : S.U.fmt("frequency", e.cycles, 5)}${sc.modes[i] && Object.keys(sc.modes[i].fields || {}).length ? "" : " (shape only)"}</option>`).join("");
      S.mode = Math.min(S.mode, sc.eigen.length - 1); ms.value = String(S.mode);
    }
  }
  $("#subsel").onchange = (e) => { S.sub = +e.target.value; S.mode = 0; S.q3d = S.q3d; refreshResult(true); };
  $("#modesel").onchange = (e) => { S.mode = +e.target.value; refreshResult(false); };
  function refreshResult(rebuildQ) {
    buildSubSelect(); if (rebuildQ) buildQ3d(); buildScene(false); buildStats(); buildPlot(); buildTableSelect(); buildTable(); buildResKV(); renderProbe(); markTree();
  }
  function buildResKV() {
    const sc = sub(), k = $("#reskv");
    if (!sc) { k.innerHTML = ""; return; }
    const rows = [];
    if (!sc.ok) rows.push(["Status", "failed"]);
    else if (sc.analysis === "STATICS") {
      rows.push(["SPC / LOAD", `${sc.spc ?? "–"} / ${sc.load ?? "–"}`], ["Free DOFs", `${sc.n_f} (s-set ${sc.n_s})`], ["EPSILON", fmtN(sc.epsilon, 2)],
        ["Strain energy", S.U.fmt("energy", sc.energy_exact)], ["Σ applied F", sc.applied.slice(0, 3).map((v) => fmtN(S.U.conv("force", v), 4)).join(", ") + (S.U.label("force") ? " " + S.U.label("force") : "")]);
    } else {
      const e = active(sc) && active(sc).eig;
      rows.push(["SPC / METHOD", `${sc.spc ?? "–"} / ${sc.method ?? "–"}`], ["Roots", String(sc.eigen.length)]);
      if (e) {
        if (sc.analysis === "MODES") rows.push(["Frequency", S.U.fmt("frequency", e.cycles, 6)], ["Eigenvalue", fmtN(e.eigenvalue, 6)], ["Gen. mass", fmtN(e.genmass, 4)]);
        else rows.push(["Load factor", fmtN(e.eigenvalue, 6)], ["Static subcase", String(sc.statsub)]);
      }
    }
    k.innerHTML = rows.map(([a, b]) => `<span>${esc(a)}</span><span title="${esc(b)}">${esc(b)}</span>`).join("");
  }

  // ---------------------------------------------------------------- tree
  const TI = { grp: "#i-folder", grid: "#i-grid", elem: "#i-line", res: "#i-result", mode: "#i-wave" };
  let treeOpen = store.get("treeOpen", { model: true, elements: true, results: true });
  function buildTree() {
    const r = S.result, t = $("#tree");
    if (!r || !r.model) { t.innerHTML = `<div class="tree-empty">${r ? "The deck could not be read: see the Insights panel." : "Open a deck, drop a .bdf/.dat file here, or pick one of the examples."}</div>`; return; }
    const m = r.model, items = [];
    const node = (key, d, icon, label, tag, act, kids, extra = "") => items.push({ key, d, icon, label, tag, act, kids, extra });
    const byType = {};
    for (const e of m.elements) ((byType[e.type] ||= {})[e.pid] ||= []).push(e.eid);
    node("model", 0, TI.grp, r.title || S.name, "", "list:grids", true);
    if (treeOpen.model) {
      node("grids", 1, TI.grid, "Grids", m.counts.grids, "list:grids");
      node("elements", 1, TI.grp, "Elements", m.counts.elements, "list:elements", true);
      if (treeOpen.elements) for (const [type, pids] of Object.entries(byType)) {
        node("t-" + type, 2, TI.elem, type, Object.values(pids).reduce((a, b) => a + b.length, 0), "type:" + type, true);
        if (treeOpen["t-" + type]) Object.entries(pids).forEach(([pid, eids]) => {
          const st = propStyle(+pid, Object.keys(S.props).length);
          node("p-" + pid, 3, null, `PID ${pid} · ${(m.props.find((p) => p.pid === +pid) || {}).card || ""}`, eids.length, "pid:" + pid, false, `<span class="sw" style="background:${st.color}"></span>`);
        });
      }
      node("props", 1, TI.grp, "Properties", m.props.length, "list:props");
      node("mats", 1, TI.grp, "Materials", m.mats.length, "list:mats");
      if (m.coords.length) node("coords", 1, TI.grp, "Coordinate systems", m.coords.length, "list:coords");
      if (m.rbe2.length) node("rbe2", 1, TI.grp, "RBE2", m.rbe2.length, "list:rbe2");
      if (m.masses.length) node("masses", 1, TI.grp, "Masses", m.masses.length, "list:masses");
      node("sets", 1, TI.grp, "SPC / load sets", m.sets.spc.length + m.sets.load.length, "list:sets");
    }
    node("results", 0, TI.grp, "Results", (r.subcases || []).length, "", true);
    if (treeOpen.results) (r.subcases || []).forEach((sc, i) => {
      node("s-" + i, 1, TI.res, `Subcase ${sc.id} · ${sc.analysis}${sc.ok ? "" : " ✖"}`, (sc.label || "").length > 16 ? sc.label.slice(0, 15) + "…" : sc.label || "", "sub:" + i, isEig(sc) && sc.ok);
      if (isEig(sc) && sc.ok && treeOpen["s-" + i]) sc.eigen.forEach((e, k) =>
        node(`m-${i}-${k}`, 2, TI.mode, `Mode ${e.mode}`, sc.analysis === "BUCK" ? "λ " + fmtN(e.eigenvalue, 4) : S.U.fmt("frequency", e.cycles, 4), `mode:${i}:${k}`));
    });
    t.innerHTML = items.map((n) => `<div class="tn${n.kids ? " grp" : ""}" style="--d:${n.d}" data-key="${n.key}" data-act="${n.act}">
      <span class="chev">${n.kids ? (treeOpen[n.key] ? "▼" : "▶") : ""}</span>${n.extra}${n.icon ? `<svg class="i"><use href="${n.icon}"/></svg>` : ""}<span class="lbl">${esc(n.label)}</span><span class="tag">${esc(n.tag)}</span></div>`).join("");
    $("#tree-cnt").textContent = `${m.counts.dof} DOF`;
    markTree();
  }
  function markTree() {
    for (const n of $$(".tn")) n.classList.toggle("on", n.dataset.act === "sub:" + S.sub && !isEig(sub()) || n.dataset.act === `mode:${S.sub}:${S.mode}` || n.dataset.act === entKind);
  }
  $("#tree").addEventListener("click", (e) => {
    const n = e.target.closest(".tn"); if (!n) return;
    const key = n.dataset.key, act = n.dataset.act;
    if (e.target.closest(".chev") && n.classList.contains("grp") || (!act && n.classList.contains("grp"))) { treeOpen[key] = !treeOpen[key]; store.set("treeOpen", treeOpen); buildTree(); return; }
    const [k, a, b] = act.split(":");
    if (k === "list") { entKind = act; buildEntities(); markTree(); }
    else if (k === "type" || k === "pid") {
      const els = S.result.model.elements.filter((x) => (k === "type" ? x.type === a : x.pid === +a)).map((x) => x.eid);
      S.hl = { elems: els }; V && V.highlight(S.hl); entKind = "list:elements"; entFilter = k === "type" ? a : ""; buildEntities();
      if (n.classList.contains("grp") && !treeOpen[key]) { treeOpen[key] = true; buildTree(); }
    } else if (k === "sub") { S.sub = +a; S.mode = 0; if (n.classList.contains("grp")) treeOpen[key] = true; buildTree(); refreshResult(true); }
    else if (k === "mode") { S.sub = +a; S.mode = +b; refreshResult(false); }
  });

  // ---------------------------------------------------------------- entity browser
  let entKind = "list:grids", entFilter = "";
  function entityRows() {
    const r = S.result; if (!r || !r.model) return [];
    const m = r.model, L = S.U;
    const tiny = 1e-9 * (m.span || 1), xyz = (p) => p.map((v) => fmtN(L.conv("length", Math.abs(v) < tiny ? 0 : v), 5)).join(", ");
    switch (entKind) {
      case "list:grids": return m.grids.map((g) => ({ kind: "grid", id: g[0], txt: xyz(g.slice(1)) + (m.cd[g[0]] ? ` · CD ${m.cd[g[0]]}` : "") }));
      case "list:elements": return m.elements.map((e) => ({ kind: "elem", id: e.eid, txt: `${e.type} ${e.ga}–${e.gb} · PID ${e.pid}` }));
      case "list:props": return m.props.map((p) => ({ kind: "prop", id: p.pid, txt: `${p.card} · A ${fmtN(L.conv("area", p.A))}` }));
      case "list:mats": return m.mats.map((x) => ({ kind: "mat", id: x.mid, txt: `E ${L.fmt("stress", x.E)} · ν ${x.nu ?? "–"}` }));
      case "list:coords": return m.coords.map((c) => ({ kind: "coord", id: c.cid, txt: `CORD2${c.kind} · RID ${c.rid}` }));
      case "list:rbe2": return m.rbe2.map((x) => ({ kind: "rbe2", id: x.eid, txt: `GN ${x.gn} → ${x.gms.length} grid(s) · CM ${x.cm}` }));
      case "list:masses": return m.masses.map((x) => ({ kind: "mass", id: x.eid, txt: `${x.type} on grid ${x.g} · ${L.fmt("mass", x.mass)}` }));
      case "list:sets": return [...m.sets.spc.map((s) => ({ kind: "set", id: s, txt: "SPC set" })), ...m.sets.load.map((s) => ({ kind: "set", id: s, txt: "Load set" }))];
      default: return [];
    }
  }
  function buildEntities() {
    const names = { "list:grids": "Grids", "list:elements": "Elements", "list:props": "Properties", "list:mats": "Materials", "list:coords": "Coordinate systems", "list:rbe2": "RBE2", "list:masses": "Masses", "list:sets": "Sets" };
    $("#ent-title").textContent = names[entKind] || "Entities";
    $("#ent-q").value = entFilter;
    const q = entFilter.trim().toUpperCase(), all = entityRows();
    const rows = !q ? all : all.filter((r) => String(r.id) === q || (isNaN(+q) && r.txt.toUpperCase().includes(q)) || String(r.id).startsWith(q));
    $("#ent-cnt").textContent = rows.length === all.length ? String(all.length) : `${rows.length} / ${all.length}`;
    $("#ents").innerHTML = rows.slice(0, 3000).map((r) => `<div class="er${S.sel && S.sel.kind === r.kind && S.sel.id === r.id ? " on" : ""}" data-kind="${r.kind}" data-id="${r.id}"><span>${r.id}</span><span class="nm">${esc(r.txt)}</span></div>`).join("");
  }
  $("#ent-q").addEventListener("input", (e) => { entFilter = e.target.value; buildEntities(); });
  $("#ents").addEventListener("click", (e) => { const r = e.target.closest(".er"); if (r) select({ kind: r.dataset.kind, id: +r.dataset.id }, true); });

  // ---------------------------------------------------------------- selection & probe
  function select(sel, zoom = false) {
    S.sel = sel;
    const hl = { grids: [], elems: [] };
    if (sel && sel.kind === "grid") hl.grids = [sel.id];
    if (sel && sel.kind === "elem") hl.elems = [sel.id];
    if (sel && sel.kind === "rbe2") { const r = S.result.model.rbe2.find((x) => x.eid === sel.id); if (r) hl.grids = [r.gn, ...r.gms]; }
    if (sel && sel.kind === "mass") { const r = S.result.model.masses.find((x) => x.eid === sel.id); if (r) hl.grids = [r.g]; }
    if (sel && sel.kind === "prop") hl.elems = S.result.model.elements.filter((x) => x.pid === sel.id).map((x) => x.eid);
    S.hl = hl;
    if (V) { V.highlight(hl); if (!sel || !sel.p) V.setPicked(null); }
    for (const r of $$(".er")) r.classList.toggle("on", !!sel && r.dataset.kind === sel.kind && +r.dataset.id === sel.id);
    for (const r of $$("#twrap tr[data-id]")) r.classList.toggle("on", !!sel && r.dataset.kind === sel.kind && +r.dataset.id === sel.id);
    renderProbe();
    if (sel && sel.kind === "elem" && S.tab === "plot") buildPaths();
  }
  function onPick3D(hit) {
    if (S.measure) {
      if (hit && hit.kind === "grid") {
        const g = scene.grids.find((x) => x.id === hit.id);
        S.measurePts = S.measurePts.length >= 2 ? [g] : [...S.measurePts, g];
        V.setMeasure(S.measurePts); renderProbe();
      }
      return;
    }
    if (!hit) { select(null); return; }
    const sel = { kind: hit.kind, id: hit.id, p: hit.p, index: hit.index };
    select(sel);
    if (hit.kind === "elem" && hit.value != null && qdef().q) V.setPicked({ p: hit.p, text: `${fmtN(hit.value, 4)} ${S.U.label(qdef().q)}`.trim() });
    else V.setPicked({ p: hit.p, text: hit.kind === "grid" ? `grid ${hit.id}` : `element ${hit.id}` });
  }
  function renderProbe() {
    const box = $("#probe"), r = S.result, sel = S.sel, L = S.U;
    if (S.measure) {
      const p = S.measurePts;
      $("#probe-t").textContent = "measure";
      if (p.length < 2) { box.innerHTML = `<div class="muted">Click two grids in the 3D view (${p.length}/2).</div>`; return; }
      const d0 = p[1].p.map((v, i) => v - p[0].p[i]);
      const rows = [["From / to", `grid ${p[0].id} → ${p[1].id}`], ["Distance", L.fmt("length", hyp(...d0), 6)], ["ΔX, ΔY, ΔZ", d0.map((v) => fmtN(L.conv("length", v), 5)).join(", ") + unitSfx("length")]];
      if (p[0].d && p[1].d) rows.push(["Change of length", L.fmt("length", relDisp(p), 5)], ["Strain", fmtN(relDisp(p) / (hyp(...d0) || 1), 4)]);
      box.innerHTML = kv(rows);
      return;
    }
    if (!sel || !r || !r.model) { $("#probe-t").textContent = ""; box.innerHTML = `<div class="muted">Click a grid or an element in the 3D view, a table row or an entity.</div>`; return; }
    const m = r.model, A = active();
    $("#probe-t").textContent = `${sel.kind === "elem" ? "element" : sel.kind} ${sel.id}`;
    const rows = [];
    if (sel.kind === "grid") {
      const g = m.grids.find((x) => x[0] === sel.id); if (!g) { box.innerHTML = ""; return; }
      rows.push(["Position (basic)", g.slice(1).map((v) => fmtN(L.conv("length", v), 6)).join(", ") + unitSfx("length")]);
      if (m.cd[sel.id] || m.cp[sel.id]) rows.push(["CP / CD", `${m.cp[sel.id] || 0} / ${m.cd[sel.id] || 0}`]);
      const conn = m.elements.filter((e) => e.ga === sel.id || e.gb === sel.id).map((e) => e.eid);
      rows.push(["Elements", conn.join(", ") || "none"]);
      const sc = sub();
      if (sc && sc.spc_by_grid && sc.spc_by_grid[sel.id]) rows.push(["Constrained", sc.spc_by_grid[sel.id]]);
      if (A) {
        const d = A.disp.find((x) => x[0] === sel.id);
        if (d) {
          rows.push(["T1 T2 T3 (CD)", d.slice(1, 4).map((v) => fmtN(L.conv("length", v), 4)).join(", ") + unitSfx("length")]);
          rows.push(["R1 R2 R3 (CD)", d.slice(4, 7).map((v) => fmtN(L.conv("angle", v), 4)).join(", ") + unitSfx("angle")]);
          const d0 = A.disp0.find((x) => x[0] === sel.id); rows.push(["|u|", L.fmt("length", hyp(d0[1], d0[2], d0[3]), 5)]);
        }
        if (!isEig(sub())) {
          const q = sc.spcf.find((x) => x[0] === sel.id);
          if (q) { rows.push(["SPC F1 F2 F3", q.slice(1, 4).map((v) => fmtN(L.conv("force", v), 4)).join(", ") + unitSfx("force")]); rows.push(["SPC M1 M2 M3", q.slice(4, 7).map((v) => fmtN(L.conv("moment", v), 4)).join(", ") + unitSfx("moment")]); }
        }
      }
    } else if (sel.kind === "elem") {
      const e = m.elements.find((x) => x.eid === sel.id); if (!e) { box.innerHTML = ""; return; }
      const p = m.props.find((x) => x.pid === e.pid) || {}, mt = m.mats.find((x) => x.mid === p.mid) || {};
      rows.push(["Type / PID", `${e.type} / ${e.pid} (${p.card || ""})`], ["Grids A → B", `${e.ga} → ${e.gb}`], ["Length", L.fmt("length", e.L, 6)],
        ["A", fmtN(L.conv("area", e.A), 5) + unitSfx("area")]);
      if (e.type !== "CROD") rows.push(["I1 / I2", `${fmtN(L.conv("inertia", e.I1), 4)} / ${fmtN(L.conv("inertia", e.I2), 4)}${unitSfx("inertia")}`]);
      rows.push(["J", fmtN(L.conv("inertia", e.J), 4) + unitSfx("inertia")], ["E", L.fmt("stress", e.E)]);
      if (e.rel && e.rel.length) rows.push(["Pin flags", e.rel.map((k) => (k < 6 ? "A" + (k + 1) : "B" + (k - 5))).join(" ")]);
      rows.push(["x axis", e.ex.map((v) => fmtN(v, 3)).join(", ")], ["y axis (plane 1)", e.ey.map((v) => fmtN(v, 3)).join(", ")]);
      if (A) {
        const f = A.eforces.find((x) => x.eid === sel.id);
        if (f) {
          rows.push(["", ""], ["N  A / B", `${fmtN(L.conv("force", f.N_A))} / ${fmtN(L.conv("force", f.N_B))}${unitSfx("force")}`]);
          if (e.type !== "CROD") {
            rows.push(["M1 A / B", `${fmtN(L.conv("moment", f.M1_A))} / ${fmtN(L.conv("moment", f.M1_B))}${unitSfx("moment")}`],
              ["M2 A / B", `${fmtN(L.conv("moment", f.M2_A))} / ${fmtN(L.conv("moment", f.M2_B))}${unitSfx("moment")}`],
              ["V1 / V2 (A)", `${fmtN(L.conv("force", f.V1_A))} / ${fmtN(L.conv("force", f.V2_A))}${unitSfx("force")}`]);
          }
          rows.push(["Torque", L.fmt("moment", f.T_B)], ["σ max / min (A)", `${fmtN(L.conv("stress", f.smax_A))} / ${fmtN(L.conv("stress", f.smin_A))}${unitSfx("stress")}`],
            ["σ max / min (B)", `${fmtN(L.conv("stress", f.smax_B))} / ${fmtN(L.conv("stress", f.smin_B))}${unitSfx("stress")}`]);
          if (!isEig(sub())) rows.push(["Strain energy", L.fmt("energy", f.energy)]);
        }
        const F = A.fields && A.fields[sel.id];
        if (F && sel.index != null) {
          const i = Math.max(0, Math.min(F.s.length - 2, Math.floor(sel.index))), t = sel.index - i, at = (a) => a[i] + t * (a[i + 1] - a[i]);
          rows.push(["", ""], ["At x =", L.fmt("length", at(F.s), 5)]);
          for (const [k, q] of [["N", "force"], ["M1", "moment"], ["M2", "moment"], ["V1", "force"], ["V2", "force"], ["smax", "stress"], ["smin", "stress"]])
            if (e.type !== "CROD" || k === "N" || k === "smax") rows.push([k, L.fmt(q, at(F[k]), 5)]);
          rows.push(["|u|", L.fmt("length", hyp(at(F.u.map((u) => u[0])), at(F.u.map((u) => u[1])), at(F.u.map((u) => u[2]))), 5)]);
        }
      }
    } else {
      const map = { prop: m.props.find((x) => x.pid === sel.id), mat: m.mats.find((x) => x.mid === sel.id), coord: m.coords.find((x) => x.cid === sel.id), rbe2: m.rbe2.find((x) => x.eid === sel.id), mass: m.masses.find((x) => x.eid === sel.id) };
      const o = map[sel.kind];
      if (o) for (const [k, v] of Object.entries(o)) rows.push([k, Array.isArray(v) ? v.map((x) => (typeof x === "number" ? fmtN(x, 5) : JSON.stringify(x))).join(", ") : typeof v === "number" ? fmtN(v, 6) : v && typeof v === "object" ? JSON.stringify(v) : String(v ?? "–")]);
    }
    box.innerHTML = kv(rows);
  }
  function relDisp(p) {
    const a = p[0], b = p[1];
    if (!a.d || !b.d) return 0;
    const d0 = b.p.map((v, i) => v - a.p[i]), L0 = hyp(...d0), du = b.d.map((v, i) => v - a.d[i]);
    return (d0[0] * du[0] + d0[1] * du[1] + d0[2] * du[2]) / (L0 || 1);
  }
  const unitSfx = (q) => (S.U.label(q) ? " " + S.U.label(q) : "");
  const kv = (rows) => `<div class="kv">${rows.map(([a, b]) => (a === "" ? `<span style="grid-column:1/-1;border-top:1px solid var(--line);margin:3px 0"></span>` : `<span>${esc(a)}</span><span title="${esc(b)}">${esc(b)}</span>`)).join("")}</div>`;

  // ---------------------------------------------------------------- insights
  let cards = [];
  function buildCards() {
    const r = S.result, box = $("#cards");
    if (!r) { box.innerHTML = ""; return; }
    try { cards = r.model ? BDFInsights.compute(r, S.U) : r.messages.filter((m) => m.level !== "info").map((m) => ({ level: m.level === "error" ? "bad" : "warn", title: m.level === "error" ? "Error" : "Warning", value: "", detail: m.text, evidence: [] })); }
    catch (err) { cards = [{ level: "bad", title: "Insights failed", value: "", detail: err.message, evidence: [] }]; }
    const infos = r.messages.filter((m) => m.level === "info");
    if (infos.length) cards.push({ level: "info", title: "Solver notes", value: String(infos.length), detail: infos.map((m) => "• " + m.text).join("\n"), evidence: [] });
    box.innerHTML = cards.map((c, i) => `<div class="card ${c.level}"><div class="ct">${esc(c.title)}<small>${esc(c.value)}</small></div>
      ${c.subcase != null ? `<div class="sc">Subcase ${c.subcase}</div>` : ""}<div class="cd">${esc(c.detail)}</div>
      ${c.evidence && c.evidence.length ? `<div class="ev">${c.evidence.map((e, k) => `<button data-c="${i}" data-k="${k}">${esc(e.label)}</button>`).join("")}</div>` : ""}</div>`).join("");
    const worst = cards.find((c) => c.level === "bad") ? "bad" : cards.find((c) => c.level === "warn") ? "warn" : "ok";
    const n = cards.filter((c) => c.level === "bad" || c.level === "warn").length;
    const b = $("#ins-badge"); b.className = "badge " + worst; b.textContent = n ? String(n) : "✓";
  }
  $("#cards").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-c]"); if (!b) return;
    const c = cards[+b.dataset.c], ev = c.evidence[+b.dataset.k];
    if (c.subcase != null) { const i = S.result.subcases.findIndex((s) => s.id === c.subcase); if (i >= 0 && i !== S.sub) { S.sub = i; S.mode = 0; refreshResult(true); } }
    select({ kind: ev.kind, id: ev.id }); setTab("3d");
    const all = c.evidence.filter((x) => x.kind === ev.kind).map((x) => x.id);
    V.highlight(ev.kind === "grid" ? { grids: all } : { elems: all });
  });

  // ---------------------------------------------------------------- properties & display
  function buildProps() {
    const r = S.result, box = $("#props");
    if (!r || !r.model) { box.innerHTML = ""; return; }
    const pids = [...new Set(r.model.elements.map((e) => e.pid))];
    pids.forEach((p, k) => propStyle(p, k));
    box.innerHTML = pids.map((pid) => {
      const st = S.props[pid], p = r.model.props.find((x) => x.pid === pid) || {}, n = r.model.elements.filter((e) => e.pid === pid).length;
      return `<div class="prow"><input type="checkbox" data-pid="${pid}"${st.visible ? " checked" : ""}><input type="color" data-pidc="${pid}" value="${st.color}"><span>PID ${pid} <small>${esc(p.card || "")}</small></span><small>${n}</small></div>`;
    }).join("");
  }
  $("#props").addEventListener("change", (e) => {
    const t = e.target;
    if (t.dataset.pid) S.props[+t.dataset.pid].visible = t.checked;
    if (t.dataset.pidc) S.props[+t.dataset.pidc].color = t.value;
    buildScene(false); buildTree();
  });
  $("#rng").onchange = (e) => { S.rangeMode = e.target.value; $("#rng-user").hidden = S.rangeMode !== "user"; buildScene(false); };
  for (const id of ["#rlo", "#rhi"]) $(id).onchange = () => { S.rlo = parseFloat($("#rlo").value); S.rhi = parseFloat($("#rhi").value); buildScene(false); };

  // ====================================================================== 3D scene
  let scene = { grids: [] }, sceneRange = null;
  function buildQ3d() {
    const sc = sub(), A = active(sc), sel = $("#q3d");
    let keys = ["none"];
    if (A) {
      const hasF = A.fields && Object.keys(A.fields).length;
      keys = ["none", "umag", "ux", "uy", "uz", "rmag", "rx", "ry", "rz"];
      const bars = S.result.model.elements.some((e) => e.type !== "CROD");
      if (hasF) keys.push(...(bars ? ["N", "V1", "V2", "M1", "M2", "Mmag", "T", "smax", "smin", "sabs", "sax"] : ["N", "T", "sax"]));
      if (hasF && !isEig(sc)) keys.push("energy");
    }
    if (S.q3d === "auto" || !keys.includes(S.q3d)) S.q3d = keys.includes("umag") ? "umag" : "none";
    sel.innerHTML = keys.map((k) => `<option value="${k}"${k === S.q3d ? " selected" : ""}>${esc(QD[k].label)}${QD[k].q ? esc(qLabel(QD[k].q)) : ""}</option>`).join("");
  }
  const qdef = () => QD[S.q3d] || QD.none;
  $("#q3d").onchange = (e) => { S.q3d = e.target.value; buildScene(false); buildStats(); };

  function buildScene(refit) {
    if (!V) return;
    const r = S.result;
    if (!r || !r.model) { V.setScene({ grids: [] }); scene = { grids: [] }; return; }
    const m = r.model, sc = sub(), A = active(sc), Q = qdef(), L = S.U;
    const gx = new Map(m.grids.map((g) => [g[0], g.slice(1)]));
    const gd = new Map(A ? A.disp0.map((d) => [d[0], d.slice(1)]) : []);
    const nE = m.elements.length, stride = nE > 1500 ? 5 : nE > 400 ? 2 : 1;
    const lines = [], vis = (e) => (S.props[e.pid] ? S.props[e.pid].visible : true);
    let lo = Infinity, hi = -Infinity;
    const conv = Q.q ? (v) => L.conv(Q.q, v) : (v) => v;
    for (const e of m.elements) {
      if (!vis(e)) continue;
      const F = A && A.fields ? A.fields[e.eid] : null, col = hexRgb(propStyle(e.pid, 0).color);
      let pts, disp = null, vals = null;
      if (F) {
        const idx = []; for (let i = 0; i < F.s.length; i += stride) idx.push(i); if (idx[idx.length - 1] !== F.s.length - 1) idx.push(F.s.length - 1);
        pts = idx.map((i) => F.xyz[i]); disp = idx.map((i) => F.u[i]);
        if (Q.f) vals = idx.map((i) => conv(Q.f(F, i)));
        else if (Q.e) { const v = conv(Q.e(F)); vals = idx.map(() => v); }
      } else {
        pts = [gx.get(e.ga), gx.get(e.gb)];
        if (A) {
          const da = gd.get(e.ga) || [0, 0, 0, 0, 0, 0], db = gd.get(e.gb) || [0, 0, 0, 0, 0, 0];
          disp = [da.slice(0, 3), db.slice(0, 3)];
          if (Q.g) vals = [conv(Q.g(da)), conv(Q.g(db))];
        }
      }
      if (vals && Q.forces) { const z = zeroLevel(Q.q); vals = vals.map((v) => (Math.abs(v) < z ? 0 : v)); }
      if (vals) for (const v of vals) { if (v < lo) lo = v; if (v > hi) hi = v; }
      lines.push({ eid: e.eid, type: e.type, pts, disp, vals, color: col });
    }
    // grids carry their displacement; grids without elements are still drawn
    const grids = m.grids.map((g) => ({ id: g[0], p: g.slice(1), d: A ? (gd.get(g[0]) || [0, 0, 0]).slice(0, 3) : null }));
    // symbols
    const spc = [];
    if (sc && sc.spc_by_grid) for (const [g, c] of Object.entries(sc.spc_by_grid)) spc.push({ id: +g, comps: c });
    const loads = [], dist = [];
    const lsc = sc && !isEig(sc) ? sc : sc && sc.statsub != null ? r.subcases.find((s) => s.id === sc.statsub) : null;
    if (lsc && lsc.loads) for (const l of lsc.loads) {
      if (l.type === "force" || l.type === "moment") loads.push({ id: l.g, vec: l.vec, kind: l.type });
      else if (l.type === "dist") dist.push({ xa: l.xa, xb: l.xb, pa: l.pa, pb: l.pb });
      else if (l.type === "conc") loads.push({ p: l.x, vec: l.vec, kind: "force" });
    }
    const masses = m.masses.map((x) => ({ id: x.g }));
    const gget = (id) => grids.find((g) => g.id === id) || { p: [0, 0, 0] };
    const rbe2 = m.rbe2.map((x) => ({ a: gget(x.gn), b: x.gms.map(gget) }));
    scene = { grids, lines, spc, loads, dist, masses, rbe2, span: m.span, plane: m.plane };
    V.setScene(scene);
    // colour range
    let range = null;
    if (Q.q && Number.isFinite(lo)) {
      if (S.rangeMode === "sym") { const a = Math.max(Math.abs(lo), Math.abs(hi)); range = { lo: -a, hi: a }; }
      else if (S.rangeMode === "user" && Number.isFinite(S.rlo) && Number.isFinite(S.rhi) && S.rhi > S.rlo) range = { lo: S.rlo, hi: S.rhi };
      else range = { lo, hi };
      if (range.hi - range.lo <= 1e-12 * Math.max(Math.abs(range.hi), Math.abs(range.lo), 1e-300)) { const d = Math.abs(range.hi) * 1e-3 || 1; range = { lo: range.lo - d, hi: range.hi + d }; }
    }
    sceneRange = range && { lo, hi };
    if (S.rangeMode !== "user" && range) { $("#rlo").value = +range.lo.toPrecision(5); $("#rhi").value = +range.hi.toPrecision(5); }
    // deformation scale
    let umax = 0;
    for (const g of grids) if (g.d) umax = Math.max(umax, hyp(...g.d));
    for (const l of lines) if (l.disp) for (const d of l.disp) umax = Math.max(umax, hyp(...d));
    if (S.autoScale) S.deform = umax > 0 ? +(0.08 * (m.span || 1) / umax).toPrecision(3) : 1;
    $("#def").value = A ? S.deform : 0;
    $("#def-auto").classList.toggle("on", S.autoScale);
    V.setStyle({ deform: A ? S.deform : 0, range: Q.q ? range : null, fringe: !!Q.q, legend: Q.q ? { title: Q.label, unit: L.label(Q.q) } : null, caption: caption(sc, A, umax) });
    V.highlight(S.hl || {});
    let along = 0, tot = 0;            // how much of the motion points along the line of sight
    const vz = V.camera().R[2];
    for (const g of grids) if (g.d) { const d = g.d; along += (d[0] * vz[0] + d[1] * vz[1] + d[2] * vz[2]) ** 2; tot += d[0] ** 2 + d[1] ** 2 + d[2] ** 2; }
    for (const l of lines) if (l.disp) for (const d of l.disp) { along += (d[0] * vz[0] + d[1] * vz[1] + d[2] * vz[2]) ** 2; tot += d[0] ** 2 + d[1] ** 2 + d[2] ** 2; }
    const hidden = tot > 0 && along > 0.5 * tot;
    if (refit) {
      let view = m.plane === "XY" ? "xy" : m.plane === "XZ" ? "xz" : m.plane === "YZ" ? "yz" : "iso";
      if (m.plane && A) {        // planar model deflecting out of its plane: an isometric view shows it
        const k = { XY: 2, XZ: 1, YZ: 0 }[m.plane];
        let out = 0, t2 = 0;
        for (const g of grids) if (g.d) { out += g.d[k] ** 2; t2 += g.d[0] ** 2 + g.d[1] ** 2 + g.d[2] ** 2; }
        if (t2 > 0 && out > 0.3 * t2) view = m.plane === "XY" ? "isoz" : "iso";
      }
      V.view(view);
    } else if (hidden) {         // e.g. a buckling or mode shape normal to the current view: turn the camera
      V.view(m.plane === "XY" ? "isoz" : "iso");
      toast("View turned: this shape moves along the line of sight.");
    }
  }
  /* values below this are round-off (e.g. a moment of 1e-12 N·mm in a truss-like load case) */
  function zeroLevel(q) {
    const r = S.result, sc = sub(), m = r.model;
    const ld = sc && !isEig(sc) ? sc : sc && sc.statsub != null ? r.subcases.find((x) => x.id === sc.statsub) : null;
    const F = ld && ld.applied ? Math.max(Math.hypot(...ld.applied.slice(0, 3)), Math.hypot(...ld.reactions.slice(0, 3)), Math.hypot(...ld.applied.slice(3)) / (m.span || 1)) : 0;
    if (!F) return 0;
    const Amin = Math.min(...m.elements.map((e) => e.A || Infinity));
    const ref = { force: F, moment: F * (m.span || 1), stress: F / (Number.isFinite(Amin) ? Amin : 1), energy: 0 }[q] || 0;
    return 1e-9 * S.U.conv(q, ref);
  }
  function caption(sc, A, umax) {
    const r = S.result;
    if (!sc) return r && r.model ? `${r.title || S.name}\nModel only` : "";
    let a = `${r.title ? r.title + " · " : ""}Subcase ${sc.id} · ${sc.analysis}${sc.label ? " · " + sc.label : ""}`;
    if (!sc.ok) return a + "\nNo results (see Insights)";
    if (A && A.eig) a += sc.analysis === "MODES" ? ` · mode ${A.eig.mode}: ${S.U.fmt("frequency", A.eig.cycles, 5)}` : ` · mode ${A.eig.mode}: λ = ${fmtN(A.eig.eigenvalue, 5)}`;
    let b = A ? `Deformation ×${fmtN(S.deform, 3)}` + (isEig(sc) ? " (normalized shape)" : ` · max |u| = ${S.U.fmt("length", umax)}`) : "";
    if (S.stale) b += "  ·  results of the previous solve";
    return a + "\n" + b;
  }
  function draw3D() { if (V && S.result && S.result.model) V.setStyle({ caption: caption(sub(), active(), currentUmax()) }); }
  function currentUmax() { let u = 0; for (const g of scene.grids || []) if (g.d) u = Math.max(u, hyp(...g.d)); return u; }

  // toolbar
  $("#def").onchange = (e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v)) { S.deform = v; S.autoScale = false; $("#def-auto").classList.remove("on"); V.setStyle({ deform: v, caption: caption(sub(), active(), currentUmax()) }); } };
  $("#def-auto").onclick = () => { S.autoScale = true; buildScene(false); };
  $("#anim").onclick = () => toggleAnim();
  function toggleAnim() { const on = !V.animating; V.animate(on, isEig(sub()) ? "mode" : "ramp"); $("#anim").classList.toggle("on", on); }
  for (const b of $$("#tb3d [data-v]")) b.onclick = () => V.view(b.dataset.v);
  $("#fit").onclick = () => V.fit();
  const toggles = { "#t-ghost": "ghost", "#t-grids": "grids", "#t-gid": "gridLabels", "#t-eid": "elemLabels", "#t-sym": "symbols" };
  for (const [id, k] of Object.entries(toggles)) $(id).onclick = () => { const on = !V.style[k]; V.setStyle({ [k]: on }); $(id).classList.toggle("on", on); };
  $("#t-measure").onclick = () => { S.measure = !S.measure; S.measurePts = []; V.setMeasure([]); $("#t-measure").classList.toggle("on", S.measure); renderProbe(); $("#acc-probe").classList.remove("closed"); };
  $("#lw").oninput = (e) => V.setStyle({ width: +e.target.value });
  $("#bands").onchange = (e) => V.setStyle({ bands: +e.target.value });
  $("#shot3d").onclick = async () => { const r = $("#h3d").getBoundingClientRect(); const c = V.canvas(Math.round(r.width * 2), Math.round(r.height * 2)); download(`${baseName(S.name)}_3d.png`, await canvasBlob(c)); };

  // ---------------------------------------------------------------- statistics
  function buildStats() {
    const box = $("#stats"), Q = qdef();
    $("#stat-q").textContent = Q.q ? Q.label : "";
    if (!Q.q || !scene.lines) { box.innerHTML = `<div class="muted">Pick a result in the 3D toolbar.</div>`; return; }
    let mx = null, mn = null;
    for (const l of scene.lines) if (l.vals) l.vals.forEach((v, i) => {
      if (!mx || v > mx.v) mx = { v, eid: l.eid, i, n: l.vals.length };
      if (!mn || v < mn.v) mn = { v, eid: l.eid, i, n: l.vals.length };
    });
    if (!mx) { box.innerHTML = `<div class="muted">No values.</div>`; return; }
    const u = S.U.label(Q.q), at = (x) => (x.n > 2 ? ` · ${Math.round(100 * x.i / (x.n - 1))} % of L` : "");
    box.innerHTML = [["max", mx], ["min", mn]].map(([k, x]) => `<div class="stat" data-eid="${x.eid}"><b>${k}</b><span>element ${x.eid}${at(x)}</span><span>${fmtN(x.v, 5)} ${esc(u)}</span></div>`).join("")
      + `<div class="muted" style="font-size:11.5px">Values along the elements (${scene.lines[0] && scene.lines[0].vals && scene.lines[0].vals.length > 2 ? "exact internal forces, integrated deflection" : "grid values"}). Click to locate.</div>`;
  }
  $("#stats").addEventListener("click", (e) => { const s = e.target.closest(".stat"); if (s) { select({ kind: "elem", id: +s.dataset.eid }); setTab("3d"); } });

  // ====================================================================== diagrams
  let paths = [];
  function chains(m) {
    const adj = new Map(), byE = new Map(m.elements.map((e) => [e.eid, e]));
    for (const e of m.elements) for (const g of [e.ga, e.gb]) { if (!adj.has(g)) adj.set(g, []); adj.get(g).push(e.eid); }
    const used = new Set(), out = [];
    const walk = (g0, e0) => {
      const seq = []; let g = g0, eid = e0;
      while (eid != null && !used.has(eid)) {
        used.add(eid); const e = byE.get(eid), rev = e.gb === g; seq.push({ eid, rev });
        g = rev ? e.ga : e.gb;
        const nxt = (adj.get(g) || []).filter((x) => !used.has(x));
        eid = adj.get(g).length === 2 && nxt.length === 1 ? nxt[0] : null;
      }
      return { start: g0, end: g, seq };
    };
    const ends = [...adj.keys()].filter((g) => adj.get(g).length !== 2).sort((a, b) => a - b);
    for (const g of ends) for (const eid of adj.get(g)) if (!used.has(eid)) out.push(walk(g, eid));
    for (const e of m.elements) if (!used.has(e.eid)) out.push(walk(e.ga, e.eid));        // closed loops
    return out.sort((a, b) => b.seq.length - a.seq.length);
  }
  function buildPaths() {
    const r = S.result, sel = $("#path");
    if (!r || !r.model) { sel.innerHTML = ""; paths = []; return; }
    paths = chains(r.model).map((c) => ({ ...c, label: `Grids ${c.start} → ${c.end} (${c.seq.length} element${c.seq.length > 1 ? "s" : ""})` }));
    if (S.sel && S.sel.kind === "elem") paths.unshift({ seq: [{ eid: S.sel.id, rev: false }], label: `Selected element ${S.sel.id}`, sel: true });
    if (S.path >= paths.length) S.path = 0;
    sel.innerHTML = paths.map((p, i) => `<option value="${i}">${esc(p.label)}</option>`).join("");
    sel.value = String(S.path);
    buildPlot();
  }
  $("#path").onchange = (e) => { S.path = +e.target.value; buildPlot(); };
  function plotQuantities() {
    const r = S.result, sc = sub(), A = active(sc);
    if (!A) return [];
    const hasF = A.fields && Object.keys(A.fields).length;
    return PLOTQ.filter((k) => hasF || ["ux", "uy", "uz", "umag", "rx", "ry", "rz"].includes(k)).filter((k) => {
      if (!r.model.elements.some((e) => e.type !== "CROD") && ["V1", "V2", "M1", "M2", "smin"].includes(k)) return false;
      return true;
    });
  }
  function defaultPQ() {
    const m = S.result.model, sc = sub();
    if (isEig(sc)) return m.plane === "XY" ? "uy" : m.plane === "XZ" ? "uz" : "umag";
    if (!m.elements.some((e) => e.type !== "CROD")) return "N";
    return m.plane === "XZ" ? "M2" : "M1";
  }
  function buildPlot() {
    const r = S.result, box = $("#pq");
    if (!r || !r.model || !paths.length) { P.set({ series: [], title: "No result" }); box.innerHTML = ""; return; }
    const qs = plotQuantities();
    if (!qs.length) { P.set({ series: [], title: "No result for this subcase" }); box.innerHTML = ""; return; }
    if (S.pq === "auto" || !qs.includes(S.pq)) S.pq = qs.includes(defaultPQ()) ? defaultPQ() : qs[0];
    const sc = sub(), eig = isEig(sc);
    box.innerHTML = `<label>Quantity <select id="pqs">${qs.map((k) => `<option value="${k}"${k === S.pq ? " selected" : ""}>${esc(QD[k].label)}</option>`).join("")}</select></label>
      <label title="${eig ? "Overlay the modes that have element results" : "Overlay every static subcase"}"><input type="checkbox" id="allsubs"${S.allSubs ? " checked" : ""}> ${eig ? "all modes" : "all subcases"}</label>`;
    $("#pqs").onchange = (e) => { S.pq = e.target.value; buildPlot(); };
    $("#allsubs").onchange = (e) => { S.allSubs = e.target.checked; buildPlot(); };
    const path = paths[S.path], Q = QD[S.pq], L = S.U;
    const sets = [];
    if (S.allSubs && eig) sc.modes.forEach((md, k) => { if (Object.keys(md.fields || {}).length || ["ux", "uy", "uz", "umag", "rx", "ry", "rz"].includes(S.pq)) sets.push({ name: `mode ${md.mode}`, A: { fields: md.fields, disp0: md.disp0 } }); });
    else if (S.allSubs) r.subcases.forEach((s) => { if (s.ok && !isEig(s)) sets.push({ name: `subcase ${s.id}`, A: active(s) }); });
    else sets.push({ name: active().tag, A: active() });
    const em = new Map(r.model.elements.map((e) => [e.eid, e])), gx = new Map(r.model.grids.map((g) => [g[0], g.slice(1)]));
    const series = [], guides = [];
    sets.slice(0, 12).forEach((set, k) => {
      const xs = [], ys = []; let s0 = 0;
      for (const { eid, rev } of path.seq) {
        const e = em.get(eid), F = set.A.fields && set.A.fields[eid];
        if (k === 0) guides.push({ x: s0, label: String(rev ? e.gb : e.ga) });
        if (F) {
          const n = F.s.length;
          for (let j = 0; j < n; j++) { const i = rev ? n - 1 - j : j; xs.push(s0 + (rev ? e.L - F.s[i] : F.s[i])); ys.push(L.conv(Q.q, Q.f(F, i))); }
        } else {
          const d = new Map(set.A.disp0.map((x) => [x[0], x.slice(1)])), a = d.get(rev ? e.gb : e.ga), b = d.get(rev ? e.ga : e.gb);
          if (!Q.g) continue;
          xs.push(s0, s0 + e.L); ys.push(L.conv(Q.q, Q.g(a)), L.conv(Q.q, Q.g(b)));
        }
        xs.push(s0 + e.L); ys.push(NaN);      // break between elements (jumps stay visible)
        s0 += e.L;
      }
      if (k === 0 && path.seq.length) { const last = path.seq[path.seq.length - 1], e = em.get(last.eid); guides.push({ x: s0, label: String(last.rev ? e.ga : e.gb) }); }
      series.push({ name: set.name, color: PALETTE[k % PALETTE.length], x: xs.map((x) => L.conv("length", x)), y: ys, fill: sets.length === 1 });
    });
    for (const g of guides) g.x = L.conv("length", g.x);
    const marks = [];
    if (series.length === 1) {
      const s = series[0]; let imax = -1, imin = -1;
      s.y.forEach((v, i) => { if (!Number.isFinite(v)) return; if (imax < 0 || v > s.y[imax]) imax = i; if (imin < 0 || v < s.y[imin]) imin = i; });
      const u = L.label(Q.q);
      if (imax >= 0 && s.y[imax] !== 0) marks.push({ x: s.x[imax], y: s.y[imax], label: `${fmtN(s.y[imax], 4)} ${u}`.trim() });
      if (imin >= 0 && imin !== imax && s.y[imin] !== 0 && Math.abs(s.y[imin] - s.y[imax]) > 1e-9 * Math.abs(s.y[imax])) marks.push({ x: s.x[imin], y: s.y[imin], label: `${fmtN(s.y[imin], 4)} ${u}`.trim() });
    }
    let corner = null;
    for (let k = 1; k < path.seq.length; k++) { const a = em.get(path.seq[k - 1].eid), b = em.get(path.seq[k].eid); if (Math.abs(a.ex[0] * b.ex[0] + a.ex[1] * b.ex[1] + a.ex[2] * b.ex[2]) < 0.999 || path.seq[k].rev !== path.seq[k - 1].rev) { corner = path.seq[k - 1].rev ? a.ga : a.gb; break; } }
    const note = ["V1", "V2", "M1", "M2", "T"].includes(S.pq) && corner != null ? ` · signs follow each element's axes (axes change at grid ${corner})` : ["V1", "V2"].includes(S.pq) ? " · sign follows the element x axis" : "";
    P.set({ title: `${Q.label} – ${path.label}${note}`, xlabel: `Distance along the path${qLabel("length")}`, ylabel: Q.label.replace(/ \(.*\)$/, "") + qLabel(Q.q), series, marks, guides, invertY: $("#inv").checked });
  }
  $("#inv").onchange = () => buildPlot();
  $("#shotplot").onclick = async () => { const r = $("#hplot").getBoundingClientRect(); const c = P.canvas(Math.round(r.width * 2), Math.round(r.height * 2)); download(`${baseName(S.name)}_${S.pq}.png`, await canvasBlob(c)); };
  $("#csvplot").onclick = () => {
    const d = P.data; if (!d.series.length) return;
    const lines = ["series,x,y"];
    for (const s of d.series) s.x.forEach((x, i) => { if (Number.isFinite(s.y[i])) lines.push(`${s.name},${x},${s.y[i]}`); });
    download(`${baseName(S.name)}_${S.pq}.csv`, lines.join("\n"), "text/csv");
  };

  // ====================================================================== tables
  let tableSpec = null, tsort = { col: 0, dir: 1 };
  function tableList() {
    const r = S.result, sc = sub(), out = [];
    if (!r || !r.model) return out;
    if (sc && sc.ok) {
      if (sc.analysis === "STATICS") out.push(["disp", "Displacements (CD frames)"], ["spcf", "SPC forces"], ["ef", "Element forces"], ["stress", "Bar and rod stresses"], ["energy", "Strain energy"], ["eq", "Equilibrium"]);
      else out.push(["eig", sc.analysis === "BUCK" ? "Buckling load factors" : "Eigenvalues"], ["disp", "Mode shape (CD frames)"], ["ef", "Element forces of the mode"]);
      if (S.sel && S.sel.kind === "elem" && active() && active().fields[S.sel.id]) out.push(["along", `Along element ${S.sel.id}`]);
    }
    out.push(["grids", "Model: grids"], ["elements", "Model: elements"], ["props", "Model: properties"], ["mats", "Model: materials"]);
    return out;
  }
  let tkey = "disp";
  function buildTableSelect() {
    const l = tableList(), sel = $("#tsel");
    if (!l.some(([k]) => k === tkey)) tkey = l.length ? l[0][0] : "";
    sel.innerHTML = l.map(([k, t]) => `<option value="${k}"${k === tkey ? " selected" : ""}>${esc(t)}</option>`).join("");
  }
  $("#tsel").onchange = (e) => { tkey = e.target.value; tsort = { col: 0, dir: 1 }; buildTable(); };
  function makeTable(key, sc = sub(), A = active(sc)) {
    const r = S.result, L = S.U, m = r && r.model;
    if (!m) return null;
    const U = (q) => L.label(q), c = (q) => (v) => L.conv(q, v);
    const t = { head: [], q: [], rows: [], kind: null };
    const col = (name, q) => { t.head.push(name + (q && U(q) ? ` [${U(q)}]` : "")); t.q.push(q); };
    switch (key) {
      case "disp": t.kind = "grid"; col("Grid"); ["T1", "T2", "T3"].forEach((n) => col(n, "length")); ["R1", "R2", "R3"].forEach((n) => col(n, "angle"));
        t.rows = A.disp.map((d) => [d[0], ...d.slice(1, 4).map(c("length")), ...d.slice(4).map(c("angle"))]); break;
      case "spcf": t.kind = "grid"; col("Grid"); ["F1", "F2", "F3"].forEach((n) => col(n, "force")); ["M1", "M2", "M3"].forEach((n) => col(n, "moment"));
        t.rows = sc.spcf.map((d) => [d[0], ...d.slice(1, 4).map(c("force")), ...d.slice(4).map(c("moment"))]); break;
      case "ef": t.kind = "elem"; col("Element"); col("Type"); col("N", "force"); col("V1", "force"); col("V2", "force"); col("M1 A", "moment"); col("M1 B", "moment"); col("M2 A", "moment"); col("M2 B", "moment"); col("Torque", "moment");
        t.rows = A.eforces.map((e) => [e.eid, e.type, c("force")(e.N_A), c("force")(e.V1_A), c("force")(e.V2_A), ...[e.M1_A, e.M1_B, e.M2_A, e.M2_B, e.T_B].map(c("moment"))]); break;
      case "stress": t.kind = "elem"; col("Element"); col("End"); ["S1", "S2", "S3", "S4"].forEach((n) => col(n, "stress")); col("Axial", "stress"); col("Max", "stress"); col("Min", "stress");
        for (const e of A.eforces) for (const end of ["A", "B"]) {
          const s = e["S_" + end] || [];
          t.rows.push([e.eid, end, ...[0, 1, 2, 3].map((i) => (s[i] == null ? "" : c("stress")(s[i]))), c("stress")(e.N_B / (m.elements.find((x) => x.eid === e.eid).A || 1)), c("stress")(e["smax_" + end]), c("stress")(e["smin_" + end])]);
        } break;
      case "energy": { t.kind = "elem"; col("Element"); col("Type"); col("Energy", "energy"); col("Share %"); col("Density", "energy");
        const tot = A.eforces.reduce((s, e) => s + e.energy, 0) || 1, em = new Map(m.elements.map((e) => [e.eid, e]));
        t.rows = A.eforces.map((e) => [e.eid, e.type, c("energy")(e.energy), 100 * e.energy / tot, c("energy")(e.energy / (em.get(e.eid).L || 1)) / (L.factor("length") || 1)]);
        t.head[4] = "Per length" + (U("energy") ? ` [${U("energy")}/${U("length")}]` : ""); break; }
      case "eq": col("Resultant (basic, about origin)"); ["FX", "FY", "FZ"].forEach((n) => col(n, "force")); ["MX", "MY", "MZ"].forEach((n) => col(n, "moment"));
        const cv = (v) => [...v.slice(0, 3).map(c("force")), ...v.slice(3).map(c("moment"))];
        t.rows = [["Applied loads", ...cv(sc.applied)], ["SPC forces", ...cv(sc.reactions)], ["Sum", ...cv(sc.applied.map((v, i) => v + sc.reactions[i]))]]; break;
      case "eig": col("Mode"); col(sc.analysis === "BUCK" ? "Load factor" : "Eigenvalue"); col("Radians"); col("Frequency", "frequency"); col("Gen. mass"); col("Gen. stiffness");
        t.rows = sc.eigen.map((e) => [e.mode, e.eigenvalue, e.radians, c("frequency")(e.cycles), e.genmass, e.genstiff]); break;
      case "along": { const F = A.fields[S.sel.id]; col("x", "length"); col("N", "force"); col("V1", "force"); col("V2", "force"); col("M1", "moment"); col("M2", "moment"); col("T", "moment"); col("ux", "length"); col("uy", "length"); col("uz", "length"); col("σ max", "stress"); col("σ min", "stress");
        t.rows = F.s.map((s, i) => [c("length")(s), ...[F.N[i], F.V1[i], F.V2[i]].map(c("force")), ...[F.M1[i], F.M2[i], F.T[i]].map(c("moment")), ...F.u[i].map(c("length")), c("stress")(F.smax[i]), c("stress")(F.smin[i])]); break; }
      case "grids": t.kind = "grid"; col("Grid"); ["X", "Y", "Z"].forEach((n) => col(n, "length")); col("CP"); col("CD");
        t.rows = m.grids.map((g) => [g[0], ...g.slice(1).map(c("length")), m.cp[g[0]] || 0, m.cd[g[0]] || 0]); break;
      case "elements": t.kind = "elem"; col("Element"); col("Type"); col("PID"); col("GA"); col("GB"); col("Length", "length"); col("A", "area"); col("I1", "inertia"); col("I2", "inertia"); col("J", "inertia"); col("Pins");
        t.rows = m.elements.map((e) => [e.eid, e.type, e.pid, e.ga, e.gb, c("length")(e.L), c("area")(e.A), c("inertia")(e.I1), c("inertia")(e.I2), c("inertia")(e.J), (e.rel || []).map((k) => (k < 6 ? "A" + (k + 1) : "B" + (k - 5))).join(" ")]); break;
      case "props": col("PID"); col("Card"); col("MID"); col("A", "area"); col("I1", "inertia"); col("I2", "inertia"); col("J", "inertia"); col("Section");
        t.rows = m.props.map((p) => [p.pid, p.card, p.mid, c("area")(p.A), p.I1 == null ? "" : c("inertia")(p.I1), p.I2 == null ? "" : c("inertia")(p.I2), c("inertia")(p.J || 0), p.dims ? `${p.dims.type} ${p.dims.dims.join(" ")}` : ""]); break;
      case "mats": col("MID"); col("E", "stress"); col("G", "stress"); col("ν"); col("ρ", "density");
        t.rows = m.mats.map((x) => [x.mid, c("stress")(x.E), c("stress")(x.G), x.nu ?? "", c("density")(x.rho)]); break;
      default: return null;
    }
    return t;
  }
  const cellTxt = (v) => (typeof v === "number" ? (Number.isInteger(v) && Math.abs(v) < 1e9 ? String(v) : fmtN(v, 6)) : String(v ?? ""));
  function buildTable() {
    const wrap = $("#twrap");
    let t = null;
    try { t = tkey && S.result && S.result.model ? makeTable(tkey) : null; } catch (err) { t = null; }
    tableSpec = t;
    if (!t) { wrap.innerHTML = `<div class="tree-empty">No table for this selection.</div>`; $("#tinfo").textContent = ""; return; }
    const rows = [...t.rows];
    if (tsort.col != null) rows.sort((a, b) => { const x = a[tsort.col], y = b[tsort.col]; return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y))) * tsort.dir; });
    const mx = t.head.map((_, j) => { let best = -1, bv = 0; if (j === 0 || !t.q[j]) return -1; rows.forEach((r, i) => { const v = r[j]; if (typeof v === "number" && Math.abs(v) > bv) { bv = Math.abs(v); best = i; } }); return best; });
    $("#tinfo").textContent = `${rows.length} row${rows.length > 1 ? "s" : ""}${t.kind ? " · click a row to locate it" : ""} · largest |value| per column highlighted`;
    wrap.innerHTML = `<table class="dt"><thead><tr>${t.head.map((h, j) => `<th data-j="${j}">${esc(h)}${tsort.col === j ? (tsort.dir > 0 ? " ▲" : " ▼") : ""}</th>`).join("")}</tr></thead><tbody>${rows.slice(0, 20000).map((r, i) =>
      `<tr${t.kind ? ` data-kind="${t.kind}" data-id="${r[0]}"` : ""}${S.sel && t.kind === S.sel.kind && r[0] === S.sel.id ? ' class="on"' : ""}>${r.map((v, j) => `<td${mx[j] === i ? ' class="mx"' : ""}>${esc(cellTxt(v))}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  }
  $("#twrap").addEventListener("click", (e) => {
    const th = e.target.closest("th"); if (th) { const j = +th.dataset.j; tsort = { col: j, dir: tsort.col === j ? -tsort.dir : 1 }; buildTable(); return; }
    const tr = e.target.closest("tr[data-id]"); if (tr) select({ kind: tr.dataset.kind, id: +tr.dataset.id });
  });
  $("#tcsv").onclick = () => {
    if (!tableSpec) return;
    const q = (s) => (/[",\n]/.test(String(s)) ? `"${String(s).replace(/"/g, '""')}"` : String(s));
    download(`${baseName(S.name)}_${tkey}.csv`, [tableSpec.head.map(q).join(","), ...tableSpec.rows.map((r) => r.map(q).join(","))].join("\n"), "text/csv");
  };

  // ====================================================================== F06
  function buildF06() {
    const r = S.result;
    if (!r) { $("#f06").textContent = ""; return; }
    const msgs = r.messages.map((m) => ` *** ${m.level.toUpperCase()}: ${m.text}`).join("\n");
    $("#f06").textContent = (msgs ? msgs + "\n\n" : "") + (r.report || "");
  }
  $("#f06dl").onclick = () => S.result && download(baseName(S.name) + ".f06", $("#f06").textContent);

  // ====================================================================== deck editor
  const ta = $("#deck");
  function editorSync() {
    const lines = ta.value.split("\n"), n = lines.length;
    let g = ""; for (let i = 1; i <= n; i++) g += i + "\n";
    $("#gutter").textContent = g;
    ta.style.height = (n * 1.5 + 2) + "em";
    ta.style.width = Math.max(60, Math.max(...lines.slice(0, 20000).map((l) => l.length)) + 4) + "ch";
    $("#deck-info").textContent = ` · ${n} lines`;
  }
  ta.addEventListener("input", () => { S.deck = ta.value; editorSync(); markStale(); });
  ta.addEventListener("keyup", cursorInfo); ta.addEventListener("click", cursorInfo);
  function cursorInfo() {
    const before = ta.value.slice(0, ta.selectionStart), ln = before.split("\n").length, col = before.length - before.lastIndexOf("\n");
    const line = ta.value.split("\n")[ln - 1] || "";
    const large = /^\s*[A-Z0-9]*\*/i.test(line) || line.startsWith("*");
    const field = line.includes(",") ? line.slice(0, col - 1).split(",").length - 1 : col <= 8 ? 0 : large ? 1 + Math.floor((col - 9) / 16) : Math.floor((col - 1) / 8);
    $("#deck-pos").textContent = `Ln ${ln}, Col ${col} · field ${field}`;
  }
  ta.addEventListener("keydown", (e) => {
    if (e.key === "Tab") { e.preventDefault(); const s = ta.selectionStart; ta.setRangeText("        ".slice(0, 8 - ((s - ta.value.lastIndexOf("\n", s - 1) - 1) % 8)), s, ta.selectionEnd, "end"); ta.dispatchEvent(new Event("input")); }
  });
  $("#deck-run").onclick = () => solve(false);

  // ====================================================================== tabs, panels, keys
  function setTab(v) {
    S.tab = v;
    for (const t of $$(".tab")) t.classList.toggle("on", t.dataset.view === v);
    for (const s of $$(".view")) s.hidden = s.id !== "v-" + v;
    if (v === "3d" && V) V.draw();
    if (v === "plot") { buildPaths(); P.render(); }
    if (v === "table") { buildTableSelect(); buildTable(); }
  }
  for (const t of $$(".tab")) t.onclick = () => setTab(t.dataset.view);
  for (const a of $$(".acc .ah")) a.onclick = () => a.parentElement.classList.toggle("closed");
  $("#b-left").onclick = () => { document.body.classList.toggle("hide-left"); setTimeout(() => V && V.draw(), 30); };
  $("#b-right").onclick = () => { document.body.classList.toggle("hide-right"); setTimeout(() => V && V.draw(), 30); };
  function applyTheme() { document.body.classList.toggle("theme-light", S.theme === "light"); document.body.classList.toggle("theme-dark", S.theme !== "light"); V && V.draw(); P.render(); }
  $("#b-theme").onclick = () => { S.theme = S.theme === "light" ? "dark" : "light"; store.set("theme", S.theme); applyTheme(); };
  $("#b-run").onclick = () => solve(false);
  function setAuto(on) { S.auto = on; store.set("auto", on); $("#b-auto span").textContent = "Auto: " + (on ? "on" : "off"); $("#b-auto").classList.toggle("open", on); }
  $("#b-auto").onclick = () => setAuto(!S.auto);
  // menus
  for (const [b, m] of [["#b-examples", "#m-examples"], ["#b-session", "#m-session"], ["#b-units", "#m-units"], ["#b-help", "#m-help"]]) {
    $(b).addEventListener("click", (e) => {
      if (e.target.closest(".menu")) return;
      const menu = $(m), open = menu.hidden;
      for (const x of $$(".menu")) x.hidden = true; for (const x of $$(".rb")) x.classList.remove("open");
      menu.hidden = !open; $(b).classList.toggle("open", open);
    });
    $(m).addEventListener("click", (e) => e.stopPropagation());
  }
  document.addEventListener("mousedown", (e) => { if (!e.target.closest(".rb")) { for (const x of $$(".menu")) x.hidden = true; for (const x of $$(".rb")) if (x.id !== "b-auto") x.classList.remove("open"); } });
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); solve(false); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); download(S.name, S.deck); return; }
    if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
    if (e.key === "f" || e.key === "F") V && V.fit();
    else if (e.key === "a" || e.key === "A") toggleAnim();
    else if (e.key === "Escape") { select(null); S.measure && $("#t-measure").click(); }
    else if (/^[1-5]$/.test(e.key)) setTab(["deck", "3d", "plot", "table", "f06"][+e.key - 1]);
  });

  // ====================================================================== files, examples, sessions
  const EXAMPLE_INFO = {
    "poutre_2travees_8elem.bdf": "BE 2 · two-span beam, distributed load, 8 CBAR",
    "poutre_2travees_2elem.bdf": "BE 2 · two-span beam, 1 element per span",
    "poutre_2travees_32elem.bdf": "BE 2 · two-span beam, 32 CBAR",
    "be2_1elem_fixed.bdf": "BE 2 · single element, clamped",
    "be2_beam_modes.bdf": "BE 2 · modes of the two-span beam (SOL 103)",
    "portique_L_2elem.bdf": "BE 2 · L-frame, 2 elements, 2 subcases",
    "portique_L_raffine.bdf": "BE 2 · L-frame, refined mesh",
    "portal_hinge_subcases.bdf": "Portal frame with a hinge (pin flags)",
    "treillis_3barres.bdf": "BE 1 · three-bar truss (CBAR)",
    "treillis_3barres_petitchamp.bdf": "BE 1 · three-bar truss, small field",
    "treillis_3barres_variante.bdf": "BE 1 · three-bar truss, variant",
    "truss_crod.bdf": "Two-bar truss with CROD (AUTOSPC)",
    "cantilever_large_field.bdf": "Cantilever in large-field format",
    "cantilever_tip_mass_rbe2.bdf": "Cantilever, RBE2 and tip CONM2, modes",
    "euler_column_buckling.bdf": "Euler column buckling (SOL 105)",
    "frame3d_torsion.bdf": "3D frame with torsion",
    "svanberg_cbar_modes.bdf": "CoFE · Svanberg CBAR modes",
    "svanberg_cbeam_static.bdf": "CoFE · Svanberg CBEAM statics",
    "ten_bar_truss_buckling.bdf": "CoFE · ten-bar truss buckling",
    "ten_bar_truss_modes.bdf": "CoFE · ten-bar truss modes",
    "truss_72_bar_modes.bdf": "CoFE · 72-bar truss modes",
    "truss_random_coordinate_systems.bdf": "CoFE · truss in 100 random CORD2R/C/S",
  };
  function buildExamples() {
    const names = Object.keys(BDF_EXAMPLES).sort((a, b) => (EXAMPLE_INFO[a] || "~" + a).localeCompare(EXAMPLE_INFO[b] || "~" + b));
    const groups = { "BE": [], "Other": [], "CoFE": [] };
    for (const n of names) { const d = EXAMPLE_INFO[n] || n; (d.startsWith("BE") ? groups.BE : d.startsWith("CoFE") ? groups.CoFE : groups.Other).push(n); }
    $("#m-examples").innerHTML = Object.entries({ "ISAE-SUPAERO BE 1 and BE 2": groups.BE, "Features": groups.Other, "CoFE verification (Nastran results)": groups.CoFE })
      .map(([h, l]) => (l.length ? `<div class="mh">${esc(h)}</div>` + l.map((n) => `<button class="mi" data-ex="${esc(n)}"><span>${esc((EXAMPLE_INFO[n] || n).replace(/^(BE \d|CoFE) · /, ""))}</span><small>${esc(n.replace(/\.bdf$/, ""))}</small></button>`).join("") : "")).join("");
    $("#m-examples").onclick = (e) => { const b = e.target.closest("[data-ex]"); if (!b) return; $("#m-examples").hidden = true; $("#b-examples").classList.remove("open"); setDeck(BDF_EXAMPLES[b.dataset.ex], b.dataset.ex, new Map()); };
  }
  async function openFiles(list) {
    const files = [...list]; if (!files.length) return;
    const js = files.find((f) => /\.json$/i.test(f.name));
    if (js) { loadSession(JSON.parse(await js.text())); return; }
    const texts = await Promise.all(files.map(async (f) => [f.name, await f.text()]));
    const map = new Map(texts);
    const main = texts.find(([, t]) => /^\s*BEGIN\s+BULK/im.test(t)) || texts.find(([, t]) => /^\s*SOL\s/im.test(t)) || texts.sort((a, b) => b[1].length - a[1].length)[0];
    setDeck(main[1], main[0], map);
    if (texts.length > 1) toast(`${main[0]} opened; ${texts.length - 1} other file(s) available to INCLUDE.`);
  }
  $("#b-open").onclick = () => $("#file").click();
  $("#file").onchange = (e) => { openFiles(e.target.files); e.target.value = ""; };
  $("#b-save").onclick = () => download(S.name, S.deck);
  let dragN = 0;
  window.addEventListener("dragenter", (e) => { e.preventDefault(); dragN++; document.body.classList.add("dragging"); });
  window.addEventListener("dragleave", () => { if (--dragN <= 0) { dragN = 0; document.body.classList.remove("dragging"); } });
  window.addEventListener("dragover", (e) => e.preventDefault());
  window.addEventListener("drop", (e) => { e.preventDefault(); dragN = 0; document.body.classList.remove("dragging"); openFiles(e.dataTransfer.files); });

  function sessionJSON() {
    return {
      app: "bdf-solver", version: APP_VERSION, saved: new Date().toISOString(), name: S.name, deck: S.deck, files: [...S.files],
      units: { key: S.unitsKey, display: S.unitsDisplay },
      ui: { sub: S.sub, mode: S.mode, q3d: S.q3d, deform: S.deform, autoScale: S.autoScale, camera: V && V.camera(), style: V && (({ ghost, grids, gridLabels, elemLabels, symbols, width, bands }) => ({ ghost, grids, gridLabels, elemLabels, symbols, width, bands }))(V.style),
        path: S.path, pq: S.pq, allSubs: S.allSubs, inv: $("#inv").checked, tab: S.tab, theme: S.theme, rangeMode: S.rangeMode, rlo: S.rlo, rhi: S.rhi, props: S.props, tkey },
      report: { ...S.report, logos: S.logos },
    };
  }
  function loadSession(js) {
    if (!js || js.app !== "bdf-solver") { toast("Not a BDF solver session file.", true); return; }
    S.unitsKey = js.units ? js.units.key : "auto"; S.unitsDisplay = (js.units && js.units.display) || {};
    S.report = { title: "", subtitle: "", author: "", ...(js.report || {}) }; S.logos = (js.report && js.report.logos) || { supplier: null, customer: null };
    const u = js.ui || {};
    S.name = js.name || "session.bdf"; S.deck = js.deck || ""; S.files = new Map(js.files || []);
    $("#deck").value = S.deck; $("#deck-name").textContent = S.name; editorSync();
    Object.assign(S, { sub: u.sub || 0, mode: u.mode || 0, q3d: u.q3d || "auto", deform: u.deform || 1, autoScale: u.autoScale !== false, path: u.path || 0, pq: u.pq || "auto", allSubs: !!u.allSubs, rangeMode: u.rangeMode || "auto", rlo: u.rlo, rhi: u.rhi, props: u.props || {} });
    $("#inv").checked = !!u.inv; $("#rng").value = S.rangeMode; $("#rng-user").hidden = S.rangeMode !== "user";
    if (u.theme) { S.theme = u.theme; applyTheme(); }
    if (u.tkey) tkey = u.tkey;
    if (V && u.style) { V.setStyle(u.style); for (const [id, k] of Object.entries(toggles)) $(id).classList.toggle("on", !!V.style[k]); $("#lw").value = V.style.width; $("#bands").value = V.style.bands; }
    solve(false);
    setTimeout(() => { if (V && u.camera) V.setCamera(u.camera); setTab(u.tab || "3d"); }, 120);
    toast(`Session ${S.name} restored.`);
  }
  $("#m-session").addEventListener("click", (e) => {
    const b = e.target.closest("[data-act]"); if (!b) return;
    $("#m-session").hidden = true; $("#b-session").classList.remove("open");
    if (b.dataset.act === "session-save") download(baseName(S.name) + "_session.json", JSON.stringify(sessionJSON()), "application/json");
    else $("#file-session").click();
  });
  $("#file-session").onchange = async (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) try { loadSession(JSON.parse(await f.text())); } catch (err) { toast("Could not read the session: " + err.message, true); } };

  // ====================================================================== report
  const dlg = $("#dlg-report");
  $("#b-report").onclick = () => {
    if (!S.result || !S.result.model) { toast("Solve a deck first.", true); return; }
    $("#rp-title").value = S.report.title || S.result.title || baseName(S.name);
    $("#rp-sub").value = S.report.subtitle || ""; $("#rp-author").value = S.report.author || "";
    $("#rp-pages").innerHTML = S.result.subcases.map((sc, i) => `<label class="ck"><input type="checkbox" data-sc="${i}"${sc.ok ? " checked" : " disabled"}> Subcase ${sc.id} · ${sc.analysis}${sc.label ? " · " + esc(sc.label) : ""}</label>`).join("");
    $("#rp-logos").textContent = [S.logos.supplier && "left", S.logos.customer && "right"].filter(Boolean).join(" + ");
    $("#rp-tplname").textContent = S.templateName || "built-in"; $("#rp-msg").textContent = "";
    dlg.showModal();
  };
  for (const b of $$("[data-close]", dlg)) b.onclick = () => dlg.close();
  let logoSlot = null;
  $("#rp-logo1").onclick = () => { logoSlot = "supplier"; $("#file-img").click(); };
  $("#rp-logo2").onclick = () => { logoSlot = "customer"; $("#file-img").click(); };
  $("#file-img").onchange = (e) => {
    const f = e.target.files[0]; e.target.value = ""; if (!f) return;
    const rd = new FileReader(); rd.onload = () => { S.logos[logoSlot] = { name: f.name, data: rd.result }; $("#rp-logos").textContent = [S.logos.supplier && "left", S.logos.customer && "right"].filter(Boolean).join(" + "); }; rd.readAsDataURL(f);
  };
  $("#rp-tpl").onclick = () => $("#file-tpl").click();
  $("#file-tpl").onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = ""; if (!f) return;
    try { S.template = await BDFTemplate.parsePPTX(f); S.templateBuf = await f.arrayBuffer(); S.templateName = f.name; $("#rp-tplname").textContent = f.name; $("#rp-slides").checked = true; }
    catch (err) { toast("Could not read the template: " + err.message, true); }
  };
  function reportProject() {
    S.report = { title: $("#rp-title").value, subtitle: $("#rp-sub").value, author: $("#rp-author").value };
    store.set("report", S.report);
    return { ...S.report, subtitle: S.report.subtitle || "Finite element results", supplier: S.logos.supplier, customer: S.logos.customer };
  }
  /* pages: for each chosen subcase, the 3D view (each mode for eigen subcases, up to 6), the diagram, and tables. */
  function reportPages() {
    const keep = { sub: S.sub, mode: S.mode, q3d: S.q3d, autoScale: S.autoScale, deform: S.deform };
    const chosen = $$("#rp-pages input[data-sc]:checked").map((x) => +x.dataset.sc);
    const pages = [], L = S.U;
    const asRows = (t, max = 60) => t.rows.slice(0, max).map((r) => r.map(cellTxt));
    const withState = (st, fn) => () => {
      const k = { sub: S.sub, mode: S.mode };
      S.sub = st.sub; S.mode = st.mode; S.autoScale = keep.autoScale; buildQ3d(); if (st.q3d) { S.q3d = st.q3d; } buildScene(false); buildPaths();
      const dark = document.body.classList.contains("theme-dark");          // reports use the light look
      if (dark) { document.body.classList.remove("theme-dark"); document.body.classList.add("theme-light"); }
      const out = fn();
      if (dark) { document.body.classList.remove("theme-light"); document.body.classList.add("theme-dark"); }
      S.sub = k.sub; S.mode = k.mode; S.q3d = keep.q3d; S.autoScale = keep.autoScale; S.deform = keep.deform; buildQ3d(); buildScene(false); buildPaths();
      return out;
    };
    for (const i of chosen) {
      const sc = S.result.subcases[i];
      if (!sc.ok) continue;
      if (sc.analysis === "STATICS") {
        const q = S.q3d !== "none" ? S.q3d : "umag";
        pages.push({ title: `Subcase ${sc.id} – ${QD[q].label}`, render: (W, H) => withState({ sub: i, mode: 0, q3d: q }, () => V.canvas(W, H))() });
        pages.push({ title: `Subcase ${sc.id} – ${QD[S.pq] ? QD[S.pq].label : "diagram"}`, render: (W, H) => withState({ sub: i, mode: 0, q3d: q }, () => P.canvas(W, H))() });
        const ef = makeTable("ef", sc, active(sc)); pages.push({ title: `Subcase ${sc.id} – element forces`, head: ef.head, rows: asRows(ef) });
        const eq = makeTable("eq", sc, active(sc)); pages.push({ title: `Subcase ${sc.id} – equilibrium`, head: eq.head, rows: asRows(eq) });
      } else {
        const eg = makeTable("eig", sc, null); pages.push({ title: `Subcase ${sc.id} – ${sc.analysis === "BUCK" ? "buckling load factors" : "natural frequencies"}`, head: eg.head, rows: asRows(eg) });
        sc.eigen.slice(0, 6).forEach((e, k) => pages.push({
          title: `Subcase ${sc.id} – mode ${e.mode}: ${sc.analysis === "BUCK" ? "λ = " + fmtN(e.eigenvalue, 5) : L.fmt("frequency", e.cycles, 5)}`,
          render: (W, H) => withState({ sub: i, mode: k, q3d: "umag" }, () => V.canvas(W, H))(),
        }));
      }
    }
    if ($("#rp-deck").checked) pages.push({ title: `Bulk Data – ${S.name}`, text: S.deck.length > 60000 ? S.deck.slice(0, 60000) + "\n…" : S.deck });
    return pages;
  }
  function runsInfo() {
    const r = S.result;
    return [{ label: r.title || S.name, system: S.U.system.label, files: S.name, cards: cards.map((c) => ({ level: c.level, title: c.title, value: c.value || "", detail: (c.subcase != null ? `Subcase ${c.subcase}: ` : "") + c.detail })) }];
  }
  const nowStr = () => new Date().toLocaleString();
  $("#rp-html").onclick = async () => {
    $("#rp-msg").textContent = "Rendering…";
    await new Promise((r) => setTimeout(r, 20));
    try {
      const pages = reportPages().map((p) => ({ ...p, img: p.render ? p.render(1600, 900).toDataURL("image/png") : null }));
      const html = BDFReport.render({ layout: $("#rp-slides").checked ? "slides" : "doc", template: S.template, project: reportProject(), generated: nowStr(), pages,
        runs: runsInfo(), notes: "", attachments: [], include: { checks: $("#rp-checks").checked, notes: false, hideSupplierOnSlides: $("#rp-hidesup").checked },
        runsLine: `${S.name} · ${S.U.system.label} · BDF solver ${APP_VERSION}` });
      download(baseName(S.name) + "_report.html", html, "text/html");
      $("#rp-msg").textContent = `${pages.length} page(s) written.`;
    } catch (err) { $("#rp-msg").textContent = "Failed: " + err.message; }
  };
  $("#rp-pptx").onclick = async () => {
    $("#rp-msg").textContent = "Building the PowerPoint…";
    await new Promise((r) => setTimeout(r, 20));
    try {
      const pages = reportPages();
      const res = await BDFPptx.build({
        template: S.templateBuf, project: reportProject(), generated: nowStr(), dateISO: new Date().toISOString(),
        pages: pages.map((p, i) => ({ title: p.title, hasImage: !!p.render, head: p.head, rows: p.rows, text: p.text, index: i })),
        renderPage: async (i, aspect) => { const W = 1800, c = pages[i].render(W, Math.round(W / aspect)); const b = await canvasBlob(c); return new Uint8Array(await b.arrayBuffer()); },
        runs: runsInfo(), notes: "", attachments: [], include: { checks: $("#rp-checks").checked, notes: false, hideSupplierOnSlides: $("#rp-hidesup").checked },
        runsLine: `${S.name} · ${S.U.system.label}`,
      });
      download(baseName(S.name) + "_report.pptx", res.blob);
      $("#rp-msg").textContent = `${res.slides} slides written.`;
    } catch (err) { $("#rp-msg").textContent = "Failed: " + err.message; console.error(err); }
  };

  // ====================================================================== start
  $("#f-ver").textContent = `${APP_VERSION} · engine ${BDFEngine.VERSION}`;
  applyTheme(); setAuto(S.auto); buildExamples(); buildUnitsMenu();
  const last = store.get("deck", null);
  const params = new URLSearchParams(location.search);
  const ex = params.get("example");
  if (ex && BDF_EXAMPLES[ex]) setDeck(BDF_EXAMPLES[ex], ex, new Map());
  else if (last && last.text) setDeck(last.text, last.name, new Map());
  else setDeck(BDF_EXAMPLES["poutre_2travees_8elem.bdf"] || Object.values(BDF_EXAMPLES)[0] || "", "poutre_2travees_8elem.bdf", new Map());
  window.BDFApp = { S, solve, setDeck, select, setTab, makeTable, sessionJSON, loadSession, reportPages, V, P };
})();
