/* BDFEngine - Nastran-like solver for bar models (SOL 101 / 103 / 105), plain JavaScript, no dependencies.
 *
 * A line-by-line port of pycofe (python/pycofe), itself a Python re-implementation of CoFE
 * (Complete Open Finite Element, A. Ricciardi, MIT, https://github.com/vtpasquale/NASTRAN_CoFE).
 * pycofe is kept as the test oracle: tests/test_engine.js checks this engine against pycofe and
 * against Nastran results.
 *
 *   BDFEngine.run(text, { resolver }) -> result object (same structure as pycofe.run)
 *
 * Pipeline: deck -> lines -> fields -> cards -> Model -> preprocess (coordinate systems, grids,
 * elements, RBE2) -> assemble (K_gg, M_gg, G_m) -> per subcase: loads, DOF sets (s, f), solution
 * (statics, modes, buckling) -> recovery (forces, stresses, fields along elements) -> output.
 *
 * Output conventions = Nastran: M1 = E I1 v'', M2 = E I2 w'', V = -dM/dx, N > 0 in tension,
 * bar stress at (y, z) = N/A - M1 y/I1 - M2 z/I2. Displacements and SPC forces in the CD frame of each grid.
 */
const BDFEngine = (() => {
  "use strict";
  const LA = (typeof BDFLinalg !== "undefined") ? BDFLinalg : require("./linalg.js");
  const VERSION = "3.0.1";
  const COMP = ["T1", "T2", "T3", "R1", "R2", "R3"];

  class BdfError extends Error {}

  class Messages {
    constructor() { this.items = []; }
    info(t) { this.items.push({ level: "info", text: t }); }
    warn(t) { this.items.push({ level: "warning", text: t }); }
    error(t) { this.items.push({ level: "error", text: t }); }
    get hasError() { return this.items.some((m) => m.level === "error"); }
  }

  // ======================================================================= small vector helpers
  const v3 = (x = 0, y = 0, z = 0) => [x, y, z];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const addv = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const scl = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a) => Math.hypot(a[0], a[1], a[2]);
  const mv = (M, v) => [dot(M[0], v), dot(M[1], v), dot(M[2], v)];                 // M (3x3 rows) * v
  const mtv = (M, v) => [M[0][0] * v[0] + M[1][0] * v[1] + M[2][0] * v[2],
    M[0][1] * v[0] + M[1][1] * v[1] + M[2][1] * v[2], M[0][2] * v[0] + M[1][2] * v[1] + M[2][2] * v[2]];   // M^T v
  const mm3 = (A, B) => [0, 1, 2].map((i) => [0, 1, 2].map((j) => A[i][0] * B[0][j] + A[i][1] * B[1][j] + A[i][2] * B[2][j]));
  const tr3 = (A) => [0, 1, 2].map((i) => [0, 1, 2].map((j) => A[j][i]));
  const I3 = () => [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const deg = Math.PI / 180;

  // Gauss-Legendre points on [-1, 1]
  const GP4 = [-0.8611363115940526, -0.3399810435848563, 0.3399810435848563, 0.8611363115940526];
  const GW4 = [0.3478548451374538, 0.6521451548625461, 0.6521451548625461, 0.3478548451374538];
  const GP6 = [-0.9324695142031521, -0.6612093864662645, -0.2386191860831969, 0.2386191860831969, 0.6612093864662645, 0.9324695142031521];
  const GW6 = [0.1713244923791704, 0.3607615730481386, 0.4679139345726910, 0.4679139345726910, 0.3607615730481386, 0.1713244923791704];

  // ======================================================================= 1. input processing (bdf.py)
  const SHORT_EXP = /^([+-]?(\d+\.?\d*|\.\d+))([+-]\d+)$/;
  function toReal(s, def = null, what = "field") {
    s = (s ?? "").trim();
    if (s === "") return def;
    const t = s.toUpperCase().replace(/D/g, "E");
    if (/^[+-]?(\d+\.?\d*|\.\d+)(E[+-]?\d+)?$/.test(t)) return Number(t);
    const m = SHORT_EXP.exec(t);
    if (m) return Number(m[1] + "E" + m[3]);
    throw new BdfError(`${what}: cannot read a real number from '${s}'`);
  }
  function toInt(s, def = null, what = "field") {
    s = (s ?? "").trim();
    if (s === "") return def;
    if (/^[+-]?\d+$/.test(s)) return parseInt(s, 10);
    const f = Number(s);
    if (Number.isFinite(f) && Number.isInteger(f) && /^[+-]?\d+\.0*$/.test(s)) return f;
    throw new BdfError(`${what}: cannot read an integer from '${s}'`);
  }
  const isInt = (s) => /^\s*[+-]?\d+\s*$/.test(s || "");
  function components(s, what = "components") {
    s = (s || "").trim();
    if (s === "" || s === "0") return [];
    const out = [];
    for (const ch of s) {
      if (!/[1-6]/.test(ch)) throw new BdfError(`${what}: invalid component '${s}'`);
      const c = +ch;
      if (!out.includes(c)) out.push(c);
    }
    return out.sort((a, b) => a - b);
  }
  function expandTabs(line) {
    if (!line.includes("\t")) return line;
    let out = "";
    for (const ch of line) {
      if (ch === "\t") { const n = 8 - (out.length % 8); out += " ".repeat(n); } else out += ch;
    }
    return out;
  }

  class Card {
    constructor(name, fields, width, text) { this.name = name; this.fields = fields; this.width = width; this.text = text; }
    f(i) { return i > 0 && i <= this.fields.length ? this.fields[i - 1] : ""; }
  }

  function splitLine(line) {
    line = expandTabs(line).replace(/[\r\n]+$/, "");
    if (line.includes(",")) {
      const parts = line.split(",").map((p) => p.trim());
      const head = parts[0];
      let data = parts.slice(1);
      if (data.length === 9 && (data[8] === "" || data[8].startsWith("+"))) data = data.slice(0, 8);
      const cont = head === "" || head.startsWith("+") || head.startsWith("*");
      const large = head.endsWith("*") && !cont;
      if (large) data = data.slice(0, 4);
      const name = cont ? "" : head.toUpperCase().replace(/\*+$/, "");
      return { name, data, width: (large || head.startsWith("*")) ? 4 : 8, cont };
    }
    const head = line.slice(0, 8);
    const cont = head.trim() === "" || head.startsWith("+") || head.startsWith("*");
    const large = head.startsWith("*") || (head.includes("*") && !cont);
    let data, width;
    if (large) { data = [0, 1, 2, 3].map((k) => line.slice(8 + 16 * k, 24 + 16 * k).trim()); width = 4; }
    else { data = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => line.slice(8 + 8 * k, 16 + 8 * k).trim()); width = 8; }
    const name = cont ? "" : head.trim().toUpperCase().replace(/\*+$/, "");
    return { name, data, width, cont };
  }

  function readDeck(text, msgs, resolver = null, depth = 0) {
    const lines = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
    const clean = (l) => l.split("$")[0].trim().toUpperCase();
    const hasBulk = lines.some((l) => clean(l).replace(/,/g, " ").startsWith("BEGIN BULK") || clean(l).startsWith("BEGIN SUPER"));
    const hasCend = lines.some((l) => clean(l).startsWith("CEND"));
    const execl = [], kase = [], bulk = [];
    let section = !hasBulk ? "bulk" : (hasCend ? "exec" : "case");
    const target = { exec: execl, case: kase, bulk };
    const include = (line) => {
      const m = /INCLUDE\s+['"]?([^'"]+)['"]?/i.exec(line);
      const name = m ? m[1].trim() : "";
      if (!resolver || depth > 5) { msgs.warn(`INCLUDE '${name}' ignored (no file access here): open the included file with the deck, or paste it in.`); return null; }
      const sub = resolver(name);
      if (sub == null) { msgs.error(`INCLUDE file '${name}' not found.`); return null; }
      return readDeck(sub, msgs, resolver, depth + 1);
    };
    for (const raw of lines) {
      const line = raw.split("$")[0].replace(/\s+$/, "");
      const up = line.trim().toUpperCase();
      if (!up) continue;
      if (up.startsWith("INCLUDE")) {
        const sub = include(line);
        if (sub) {
          const [e_, c_, b_] = sub;
          target[section].push(...(section !== "bulk" ? [...e_, ...c_, ...b_] : [...b_, ...c_, ...e_]));
        }
        continue;
      }
      if (section === "exec") {
        if (up.startsWith("CEND")) section = "case"; else execl.push(line.trim());
      } else if (section === "case") {
        if (up.replace(/,/g, " ").startsWith("BEGIN BULK") || up.startsWith("BEGIN SUPER")) section = "bulk"; else kase.push(line.trim());
      } else {
        if (up.startsWith("ENDDATA")) break;
        bulk.push(line);
      }
    }
    if (!hasBulk && depth === 0) msgs.info("No BEGIN BULK found: the whole text is read as Bulk Data.");
    return [execl, kase, bulk];
  }

  function bulkCards(bulkLines) {
    const cards = [];
    for (const line of bulkLines) {
      const { name, data, width, cont } = splitLine(line);
      if (cont) {
        if (!cards.length) continue;
        const c = cards[cards.length - 1];
        while (c.fields.length % c.width) c.fields.push("");
        c.fields.push(...data);
        c.width = width;
      } else cards.push(new Card(name, [...data], width, line.trim()));
    }
    for (const c of cards) while (c.fields.length && c.fields[c.fields.length - 1] === "") c.fields.pop();
    return cards;
  }

  const ANALYSIS_OF_SOL = { 101: "STATICS", 103: "MODES", 105: "BUCK" };
  function readSol(execl) {
    for (const l of execl) {
      const m = /^\s*SOL\s+(\w+)/i.exec(l);
      if (m) {
        const s = m[1].toUpperCase();
        const names = { SESTATIC: 101, SEMODES: 103, SEBUCKL: 105 };
        return names[s] ?? (isInt(s) ? parseInt(s, 10) : 101);
      }
    }
    return null;
  }
  class Subcase {
    constructor(id) { this.id = id; this.values = {}; }
    get(k, d = null) { return k in this.values ? this.values[k] : d; }
  }
  const SC_KEYS = ["SPC", "LOAD", "METHOD", "STATSUB", "ANALYSIS", "LABEL", "SUBTITLE", "TITLE"];
  function readCaseControl(lines, sol, msgs) {
    const glob = new Subcase(0), subs = [];
    let cur = glob;
    for (const l of lines) {
      const up = l.toUpperCase().trim();
      if (up.startsWith("SUBCASE")) {
        const parts = up.split(/\s+/);
        cur = new Subcase(toInt(parts.length > 1 ? parts[1] : String(subs.length + 1), subs.length + 1));
        subs.push(cur);
        continue;
      }
      const i = l.indexOf("=");
      if (i < 0) continue;
      const k = l.slice(0, i).trim().toUpperCase().split("(")[0].trim(), v = l.slice(i + 1).trim();
      if (["SPC", "LOAD", "METHOD", "STATSUB"].includes(k)) {
        const vv = v.split(/\s+/)[0] || "";
        if (isInt(vv)) cur.values[k] = parseInt(vv, 10);
      } else if (k === "ANALYSIS") cur.values[k] = v.toUpperCase().split(/\s+/)[0];
      else if (["LABEL", "SUBTITLE", "TITLE"].includes(k)) cur.values[k] = v;
    }
    if (!subs.length) subs.push(new Subcase(1));
    const own = new Map(subs.map((sc) => [sc, new Set(Object.keys(sc.values))]));
    for (const sc of subs) {
      for (const k of SC_KEYS) if (!(k in sc.values) && k in glob.values) sc.values[k] = glob.values[k];
      if (!("ANALYSIS" in sc.values)) {
        let def = ANALYSIS_OF_SOL[sol || 101] || "STATICS";
        if (def === "BUCK") def = own.get(sc).has("METHOD") || own.get(sc).has("STATSUB") ? "BUCK" : "STATICS";   // SOL 105: the subcase with its own METHOD buckles
        sc.values.ANALYSIS = def;
      }
      const a = sc.values.ANALYSIS;
      if (["STATIC", "STATICS", "SESTATIC"].includes(a)) sc.values.ANALYSIS = "STATICS";
      else if (a.startsWith("MODE") || a === "SEMODES") sc.values.ANALYSIS = "MODES";
      else if (a.startsWith("BUCK")) sc.values.ANALYSIS = "BUCK";
      else { msgs.warn(`Subcase ${sc.id}: ANALYSIS = ${a} not supported, run as STATICS.`); sc.values.ANALYSIS = "STATICS"; }
    }
    const last = subs[subs.length - 1];
    if (sol === 105 && subs.length >= 2 && !subs.some((s) => s.get("ANALYSIS") === "BUCK") && last.get("METHOD") != null && !own.get(last).has("ANALYSIS") && !own.get(last).has("LOAD"))
      last.values.ANALYSIS = "BUCK";          // METHOD given above the subcases: the last one is the buckling subcase
    if (sol === 105 && !subs.some((s) => s.get("ANALYSIS") === "BUCK") && subs.length === 1)
      msgs.warn("SOL 105 with a single subcase: Nastran needs a static subcase and a buckling subcase.");
    return [glob, subs];
  }

  // ======================================================================= 2. coordinate systems (coords.py)
  class CoordSys {
    constructor(cid, kind = "R", rid = 0, a = [0, 0, 0], b = [0, 0, 1], c = [1, 0, 0]) {
      Object.assign(this, { cid, kind, rid, a, b, c });
      this.origin = [0, 0, 0]; this.T = I3(); this.resolved = cid === 0;
    }
    resolve(ref) {
      const a0 = ref.toBasic(this.a), b0 = ref.toBasic(this.b), c0 = ref.toBasic(this.c);
      const dab = sub(b0, a0), nu = sub(c0, a0);
      if (norm(dab) < 1e-12 || norm(nu) < 1e-12) throw new BdfError(`CORD2${this.kind} ${this.cid}: points A, B, C are coincident`);
      const z = scl(dab, 1 / norm(dab));
      let y = cross(z, nu);
      if (norm(y) < 1e-12) throw new BdfError(`CORD2${this.kind} ${this.cid}: points A, B, C are colinear`);
      y = scl(y, 1 / norm(y));
      const x = cross(y, z);
      this.origin = a0; this.T = [x, y, z]; this.resolved = true;
    }
    toRect(xc) {
      if (this.kind === "C") { const t = xc[1] * deg; return [xc[0] * Math.cos(t), xc[0] * Math.sin(t), xc[2]]; }
      if (this.kind === "S") { const t = xc[1] * deg, p = xc[2] * deg; return [xc[0] * Math.sin(t) * Math.cos(p), xc[0] * Math.sin(t) * Math.sin(p), xc[0] * Math.cos(t)]; }
      return [...xc];
    }
    fromRect(xr) {
      if (this.kind === "C") return [Math.hypot(xr[0], xr[1]), Math.atan2(xr[1], xr[0]) / deg, xr[2]];
      if (this.kind === "S") { const r = norm(xr); return [r, Math.atan2(Math.hypot(xr[0], xr[1]), xr[2]) / deg, Math.atan2(xr[1], xr[0]) / deg]; }
      return [...xr];
    }
    localRotation(xc) {
      if (this.kind === "C") { const t = xc[1] * deg, c = Math.cos(t), s = Math.sin(t); return [[c, s, 0], [-s, c, 0], [0, 0, 1]]; }
      if (this.kind === "S") {
        const t = xc[1] * deg, p = xc[2] * deg, st = Math.sin(t), ct = Math.cos(t), sp = Math.sin(p), cp = Math.cos(p);
        return [[st * cp, st * sp, ct], [ct * cp, ct * sp, -st], [-sp, cp, 0]];
      }
      return I3();
    }
    toBasic(xc) { return addv(mtv(this.T, this.toRect(xc)), this.origin); }
    fromBasic(x0) { return this.fromRect(mv(this.T, sub(x0, this.origin))); }
    Tc0(x0) { return mm3(this.localRotation(this.fromBasic(x0)), this.T); }
  }
  function resolveAll(raw) {
    const out = new Map([[0, new CoordSys(0)]]);
    for (const [cid, cs] of raw) {
      if (cid === 0) throw new BdfError("Coordinate system ID 0 is reserved for the basic system");
      out.set(cid, cs);
    }
    let pending = [...out.values()].filter((c) => !c.resolved);
    for (let it = 0; it <= pending.length && pending.length; it++) {
      const next = [];
      for (const cs of pending) {
        const ref = out.get(cs.rid);
        if (!ref) throw new BdfError(`CORD2${cs.kind} ${cs.cid} references undefined coordinate system ${cs.rid}`);
        if (ref.resolved) cs.resolve(ref); else next.push(cs);
      }
      if (next.length === pending.length) throw new BdfError("Circular references between coordinate systems: " + next.map((c) => c.cid).join(", "));
      pending = next;
    }
    return out;
  }

  // ======================================================================= 3. properties and elements (elements.py)
  function mat1(mid, E, G, nu, rho) {
    if (E == null && G != null && nu != null) E = 2 * (1 + nu) * G;
    if (G == null && E != null && nu != null) G = E / (2 * (1 + nu));
    if (nu == null && E != null && G) nu = E / (2 * G) - 1;
    if (E == null) throw new BdfError(`MAT1 ${mid}: E (or G and NU) is required`);
    return { mid, E, G: G || 0, nu, rho: rho || 0 };
  }
  function barProp(pid, mid, A, I1, I2, J, nsm = 0, K1 = 0, K2 = 0, pts = [], src = "PBAR", rmax = null, dims = null) {
    return { pid, mid, A, I1, I2, J, nsm: nsm || 0, K1: K1 || 0, K2: K2 || 0, pts: pts || [], src, rmax, dims };
  }
  function sectionFromDims(pid, typ, d, card) {
    const need = (n) => { if (d.length < n || d.slice(0, n).some((x) => x == null)) throw new BdfError(`${card} ${pid}: missing dimensions for type ${typ}`); };
    if (typ === "BAR") {
      need(2);
      const b = d[0], h = d[1], a_ = Math.max(b, h) / 2, b_ = Math.min(b, h) / 2;
      const J = a_ * b_ ** 3 * (16 / 3 - 3.36 * b_ / a_ * (1 - b_ ** 4 / (12 * a_ ** 4)));
      return [b * h, b * h ** 3 / 12, h * b ** 3 / 12, J, [[h / 2, b / 2], [h / 2, -b / 2], [-h / 2, -b / 2], [-h / 2, b / 2]], null];
    }
    if (typ === "ROD") {
      need(1);
      const r = d[0], I = Math.PI * r ** 4 / 4;
      return [Math.PI * r * r, I, I, 2 * I, [[0, r], [r, 0], [0, -r], [-r, 0]], r];
    }
    if (typ === "TUBE") {
      need(2);
      const ro = d[0], ri = d[1], I = Math.PI * (ro ** 4 - ri ** 4) / 4;
      return [Math.PI * (ro * ro - ri * ri), I, I, 2 * I, [[0, ro], [ro, 0], [0, -ro], [-ro, 0]], ro];
    }
    throw new BdfError(`${card} ${pid}: section type ${typ} not supported (BAR, ROD, TUBE; or use PBAR/PBEAM)`);
  }

  function zeros(n) { return new Float64Array(n); }
  function mat12() { return new Float64Array(144); }

  function beamFrame(xa, xb, v, eid, kind) {
    const d = sub(xb, xa), L = norm(d);
    if (!(L > 0)) throw new BdfError(`${kind} ${eid}: zero length`);
    const ex = scl(d, 1 / L);
    let ez = cross(ex, v);
    if (norm(ez) <= 1e-10 * Math.max(norm(v), 1e-300)) throw new BdfError(`${kind} ${eid}: the orientation vector is parallel to the element axis`);
    ez = scl(ez, 1 / norm(ez));
    let ey = cross(ez, ex); ey = scl(ey, 1 / norm(ey));
    return [L, [ex, ey, ez]];
  }
  function rodFrame(xa, xb, eid) {
    const d = sub(xb, xa), L = norm(d);
    if (!(L > 0)) throw new BdfError(`CROD ${eid}: zero length`);
    const ex = scl(d, 1 / L);
    let z = [0, 0, 1];
    const s1 = Math.abs(ex[0] - z[0]) + Math.abs(ex[1] - z[1]) + Math.abs(ex[2] - z[2]);
    const s2 = Math.abs(ex[0] + z[0]) + Math.abs(ex[1] + z[1]) + Math.abs(ex[2] + z[2]);
    if (s1 < 0.1 || s2 < 0.1) z = [1, 0, 0];
    let ey = cross(z, ex); ey = scl(ey, 1 / norm(ey));
    let ez = cross(ex, ey); ez = scl(ez, 1 / norm(ez));
    return [L, [ex, ey, ez]];
  }

  /* CoFE getBeamElementMatrices (Iz = I1 plane 1, Iy = I2 plane 2) */
  function beamMatrices(L, E, G, A, I1, I2, J, mpl, K1, K2, coupled, torsionMass) {
    const psiY = !K1 ? 0 : 12 * E * I1 / (K1 * A * G * L * L);
    const psiZ = !K2 ? 0 : 12 * E * I2 / (K2 * A * G * L * L);
    const X = E * A / L;
    const Y1 = 12 * E * I1 / ((1 + psiY) * L ** 3), Z1 = 12 * E * I2 / ((1 + psiZ) * L ** 3);
    const Y2 = 6 * E * I1 / ((1 + psiY) * L ** 2), Z2 = 6 * E * I2 / ((1 + psiZ) * L ** 2);
    const Y3 = (4 + psiY) * E * I1 / ((1 + psiY) * L), Z3 = (4 + psiZ) * E * I2 / ((1 + psiZ) * L);
    const Y4 = (2 - psiY) * E * I1 / ((1 + psiY) * L), Z4 = (2 - psiZ) * E * I2 / ((1 + psiZ) * L);
    const S = G * J / L;
    const k = mat12();
    const set = (i, j, v) => { k[i * 12 + j] = v; };
    const d11 = [X, Y1, Z1, S, Z3, Y3];
    for (let i = 0; i < 6; i++) { set(i, i, d11[i]); set(6 + i, 6 + i, d11[i]); }
    set(2, 4, -Z2); set(4, 2, -Z2); set(1, 5, Y2); set(5, 1, Y2);
    set(8, 10, Z2); set(10, 8, Z2); set(7, 11, -Y2); set(11, 7, -Y2);
    const d12 = [-X, -Y1, -Z1, -S, Z4, Y4];
    const k12 = Array.from({ length: 6 }, () => new Array(6).fill(0));
    for (let i = 0; i < 6; i++) k12[i][i] = d12[i];
    k12[2][4] = -Z2; k12[4][2] = Z2; k12[1][5] = Y2; k12[5][1] = -Y2;
    for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) { set(i, 6 + j, k12[i][j]); set(6 + j, i, k12[i][j]); }

    const a = 0.5 * L;
    let m = mat12();
    const md = [70, 78, 78, 0, 8 * a * a, 8 * a * a, 70, 78, 78, 0, 8 * a * a, 8 * a * a];
    for (let i = 0; i < 12; i++) m[i * 12 + i] = md[i];
    for (const [i, j, v] of [[0, 6, 35], [1, 5, 22 * a], [1, 7, 27], [1, 11, -13 * a], [2, 4, -22 * a], [2, 8, 27],
      [2, 10, 13 * a], [4, 8, -13 * a], [4, 10, -6 * a * a], [5, 7, 13 * a], [5, 11, -6 * a * a], [7, 11, -22 * a], [8, 10, 22 * a]]) {
      m[i * 12 + j] = v; m[j * 12 + i] = v;
    }
    for (let i = 0; i < 144; i++) m[i] *= mpl * a / 105;
    if (torsionMass) {
      const t = A ? (I1 + I2) / A * m[0] : 0;
      m[3 * 12 + 3] = m[9 * 12 + 9] = t; m[3 * 12 + 9] = m[9 * 12 + 3] = t / 2;
    }
    if (!coupled) {
      const T = [0, 1, 2, 6, 7, 8], R = [3, 9];
      const lt = T.map((i) => T.reduce((s, j) => s + m[i * 12 + j], 0));
      const lr = R.map((i) => R.reduce((s, j) => s + m[i * 12 + j], 0));
      m = mat12();
      T.forEach((i, q) => { m[i * 12 + i] = lt[q]; });
      R.forEach((i, q) => { m[i * 12 + i] = lr[q]; });
    }
    return [k, m];
  }
  function beamKd(L, N) {
    const kd = mat12(), c = N / (30 * L);
    const b = [[36, 3 * L, -36, 3 * L], [3 * L, 4 * L * L, -3 * L, -L * L], [-36, -3 * L, 36, -3 * L], [3 * L, -L * L, -3 * L, 4 * L * L]];
    const p1 = [1, 5, 7, 11], p2 = [2, 4, 8, 10], S = [1, -1, 1, -1];
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
      kd[p1[i] * 12 + p1[j]] = c * b[i][j];
      kd[p2[i] * 12 + p2[j]] = c * b[i][j] * S[i] * S[j];
    }
    return kd;
  }
  function rodKd(L, N) {
    const kd = mat12();
    for (const [i, j] of [[1, 7], [2, 8]]) {
      kd[i * 12 + i] = kd[j * 12 + j] = N / L;
      kd[i * 12 + j] = kd[j * 12 + i] = -N / L;
    }
    return kd;
  }
  const hermite = (s, L) => [1 - 3 * s * s + 2 * s ** 3, L * (s - 2 * s * s + s ** 3), 3 * s * s - 2 * s ** 3, L * (-s * s + s ** 3)];
  function R12(Te0, TgA, TgB) {
    const R = mat12(), RA = mm3(Te0, tr3(TgA)), RB = mm3(Te0, tr3(TgB));
    for (const [off, B] of [[0, RA], [3, RA], [6, RB], [9, RB]])
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) R[(off + i) * 12 + off + j] = B[i][j];
    return R;
  }
  const mul12v = (M, v) => { const o = zeros(12); for (let i = 0; i < 12; i++) { let s = 0; for (let j = 0; j < 12; j++) s += M[i * 12 + j] * v[j]; o[i] = s; } return o; };
  const mul12tv = (M, v) => { const o = zeros(12); for (let i = 0; i < 12; i++) for (let j = 0; j < 12; j++) o[j] += M[i * 12 + j] * v[i]; return o; };
  function rtkr(R, k) {           // R^T k R
    const t = mat12(), o = mat12();
    for (let i = 0; i < 12; i++) for (let j = 0; j < 12; j++) { let s = 0; for (let q = 0; q < 12; q++) s += k[i * 12 + q] * R[q * 12 + j]; t[i * 12 + j] = s; }
    for (let i = 0; i < 12; i++) for (let j = 0; j < 12; j++) { let s = 0; for (let q = 0; q < 12; q++) s += R[q * 12 + i] * t[q * 12 + j]; o[i * 12 + j] = s; }
    return o;
  }
  // solve a small dense system (Gauss with partial pivoting); B has nr columns
  function smallSolve(A, n, B, nr) {
    const a = Float64Array.from(A), b = Float64Array.from(B);
    for (let c = 0; c < n; c++) {
      let p = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(a[r * n + c]) > Math.abs(a[p * n + c])) p = r;
      if (p !== c) {
        for (let j = 0; j < n; j++) { const t = a[c * n + j]; a[c * n + j] = a[p * n + j]; a[p * n + j] = t; }
        for (let j = 0; j < nr; j++) { const t = b[c * nr + j]; b[c * nr + j] = b[p * nr + j]; b[p * nr + j] = t; }
      }
      const d = a[c * n + c];
      for (let r = c + 1; r < n; r++) {
        const f = a[r * n + c] / d;
        if (!f) continue;
        for (let j = c; j < n; j++) a[r * n + j] -= f * a[c * n + j];
        for (let j = 0; j < nr; j++) b[r * nr + j] -= f * b[c * nr + j];
      }
    }
    for (let c = n - 1; c >= 0; c--) for (let j = 0; j < nr; j++) {
      let s = b[c * nr + j];
      for (let q = c + 1; q < n; q++) s -= a[c * n + q] * b[q * nr + j];
      b[c * nr + j] = s / a[c * n + c];
    }
    return b;
  }

  function integrateBeam(x, M, dM, EI, kGA, vA, thA, vB, thB) {
    const n = x.length, L = x[n - 1];
    if (!(EI > 0)) return [x.map((xi) => vA + (vB - vA) * xi / L), x.map((xi) => thA + (thB - thA) * xi / L)];
    const th = zeros(n), v = zeros(n);
    th[0] = thA; v[0] = vA;
    for (let i = 1; i < n; i++) { const h = x[i] - x[i - 1]; th[i] = th[i - 1] + (0.5 * h * (M[i] + M[i - 1]) - h * h / 12 * (dM[i] - dM[i - 1])) / EI; }
    const slope = zeros(n), ds = zeros(n);
    for (let i = 0; i < n; i++) { slope[i] = th[i] - (kGA ? dM[i] / kGA : 0); ds[i] = M[i] / EI; }
    for (let i = 1; i < n; i++) { const h = x[i] - x[i - 1]; v[i] = v[i - 1] + 0.5 * h * (slope[i] + slope[i - 1]) - h * h / 12 * (ds[i] - ds[i - 1]); }
    const dv = vB - v[n - 1], dth = thB - th[n - 1];
    for (let i = 0; i < n; i++) { v[i] += dv * x[i] / L; th[i] += dth * x[i] / L; }
    return [v, th];
  }
  function roots(xg, y, L, tol = 0) {
    const out = [];
    for (let k = 0; k < xg.length - 1; k++) {
      if (y[k] === 0 && k > 0 && y[k - 1] * y[k + 1] < 0 && Math.max(Math.abs(y[k - 1]), Math.abs(y[k + 1])) > tol) out.push(xg[k]);
      else if (y[k] * y[k + 1] < 0 && Math.max(Math.abs(y[k]), Math.abs(y[k + 1])) > tol) {
        const x0 = xg[k] - y[k] * (xg[k + 1] - xg[k]) / (y[k + 1] - y[k]);
        if (1e-9 * L < x0 && x0 < L * (1 - 1e-9)) out.push(x0);
      }
    }
    return out;
  }
  function dedupe(extra, xg, tol) {          // -> [new points, grid indices to output]
    const out = [], grid = new Set();
    for (const x of extra) {
      const k = searchsorted(xg, x), a = Math.max(k - 1, 0), b = Math.min(k, xg.length - 1);
      const j = Math.abs(x - xg[a]) <= Math.abs(x - xg[b]) ? a : b;
      if (Math.abs(x - xg[j]) <= tol) grid.add(j);
      else if (!out.length || x - out[out.length - 1] > tol) out.push(x);
    }
    return [out, grid];
  }
  const searchsorted = (a, v) => { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < v) lo = m + 1; else hi = m; } return lo; };

  class LineElement {
    constructor(eid, kind, pid, ga, gb) { Object.assign(this, { eid, kind, pid, ga, gb }); this.rel = []; this.loads = []; this.isLine = true; }
    nodes(model) {
      const a = model.nodes.get(this.ga), b = model.nodes.get(this.gb);
      if (!a) throw new BdfError(`${this.kind} ${this.eid}: grid ${this.ga} does not exist`);
      if (!b) throw new BdfError(`${this.kind} ${this.eid}: grid ${this.gb} does not exist`);
      return [a, b];
    }
    finishSetup(nA, nB) {
      this.gdof = [...Array(6).keys()].map((i) => nA.gdof + i).concat([...Array(6).keys()].map((i) => nB.gdof + i));
      this.R = R12(this.Te0, nA.Tg0, nB.Tg0);
      this.xa = nA.x0; this.xb = nB.x0;
    }
    addPload1(ld, scale) {
      const typ = ld.type;
      let d;
      if (["FX", "FY", "FZ"].includes(typ)) d = this.Te0.map((row) => row["XYZ".indexOf(typ[1])]);
      else if (["FXE", "FYE", "FZE"].includes(typ)) { d = [0, 0, 0]; d["XYZ".indexOf(typ[1])] = 1; }
      else throw new BdfError(`PLOAD1 on element ${this.eid}: type ${typ} not supported (FX FY FZ FXE FYE FZE)`);
      let x1 = ld.x1, p1 = ld.p1 * scale, x2 = ld.x2, p2 = ld.p2 == null ? null : ld.p2 * scale;
      if (ld.scale === "FR") { x1 *= this.L; x2 = x2 == null ? null : x2 * this.L; }
      else if (ld.scale !== "LE") throw new BdfError(`PLOAD1 on element ${this.eid}: SCALE = ${ld.scale} not supported (FR or LE)`);
      if (x2 == null || Math.abs(x2 - x1) < 1e-12 * this.L) this.loads.push({ type: "conc", a: x1, P: scl(d, p1) });
      else {
        if (p2 == null) p2 = p1;
        const [a, b, pa, pb] = x2 > x1 ? [x1, x2, p1, p2] : [x2, x1, p2, p1];
        this.loads.push({ type: "dist", a, b, pa: scl(d, pa), pb: scl(d, pb) });
      }
    }
    addDistributed(q) { if (q.some((x) => x)) this.loads.push({ type: "dist", a: 0, b: this.L, pa: [...q], pb: [...q] }); }
    feq() {
      const f = zeros(12), L = this.L;
      for (const ld of this.loads) {
        let pts, wts, P;
        if (ld.type === "conc") { pts = [ld.a]; wts = [1]; P = [ld.P]; }
        else {
          const { a, b } = ld;
          pts = GP4.map((g) => 0.5 * (b - a) * g + 0.5 * (a + b)); wts = GW4.map((w) => 0.5 * (b - a) * w);
          P = pts.map((x) => addv(ld.pa, scl(sub(ld.pb, ld.pa), (x - a) / (b - a))));
        }
        for (let q = 0; q < pts.length; q++) {
          const s = pts[q] / L, w = wts[q], p = P[q];
          f[0] += w * p[0] * (1 - s); f[6] += w * p[0] * s;
          if (this.kind === "CROD") {
            f[1] += w * p[1] * (1 - s); f[7] += w * p[1] * s;
            f[2] += w * p[2] * (1 - s); f[8] += w * p[2] * s;
          } else {
            const Nh = hermite(s, L);
            [1, 5, 7, 11].forEach((i, k) => { f[i] += w * p[1] * Nh[k]; });
            [2, 4, 8, 10].forEach((i, k) => { f[i] += w * p[2] * Nh[k] * [1, -1, 1, -1][k]; });
          }
        }
      }
      return f;
    }
    loadIntegrals(x) {
      const I0 = [0, 0, 0], I1 = [0, 0, 0];
      for (const ld of this.loads) {
        if (ld.type === "conc") {
          if (x > ld.a + 1e-12 * this.L) for (let i = 0; i < 3; i++) { I0[i] += ld.P[i]; I1[i] += ld.P[i] * (x - ld.a); }
          continue;
        }
        const { a, b } = ld;
        if (x <= a) continue;
        const u = Math.min(x, b);
        for (let q = 0; q < 4; q++) {
          const ti = 0.5 * (u - a) * GP4[q] + 0.5 * (u + a), wi = 0.5 * (u - a) * GW4[q];
          for (let i = 0; i < 3; i++) { const p = ld.pa[i] + (ld.pb[i] - ld.pa[i]) * (ti - a) / (b - a); I0[i] += wi * p; I1[i] += wi * p * (x - ti); }
        }
      }
      return [I0, I1];
    }
    condensed(f) {
      if (!this.rel.length) return [this.k, f];
      const r = this.rel, kk = [...Array(12).keys()].filter((i) => !r.includes(i)), nr = r.length, nk = kk.length;
      const Krr = new Float64Array(nr * nr), B = new Float64Array(nr * (nk + 1));
      for (let i = 0; i < nr; i++) {
        for (let j = 0; j < nr; j++) Krr[i * nr + j] = this.k[r[i] * 12 + r[j]];
        for (let j = 0; j < nk; j++) B[i * (nk + 1) + j] = this.k[kk[j] * 12 + r[i]];
        B[i * (nk + 1) + nk] = f[r[i]];
      }
      const X = smallSolve(Krr, nr, B, nk + 1);
      const Kc = mat12(), fc = zeros(12);
      for (let a = 0; a < nk; a++) {
        for (let b = 0; b < nk; b++) {
          let s = this.k[kk[a] * 12 + kk[b]];
          for (let q = 0; q < nr; q++) s -= this.k[kk[a] * 12 + r[q]] * X[q * (nk + 1) + b];
          Kc[kk[a] * 12 + kk[b]] = s;
        }
        let s = f[kk[a]];
        for (let q = 0; q < nr; q++) s -= this.k[kk[a] * 12 + r[q]] * X[q * (nk + 1) + nk];
        fc[kk[a]] = s;
      }
      return [Kc, fc];
    }
    localDisp(ug, f) {
      const ue = mul12v(this.R, this.gdof.map((d) => ug[d]));
      if (this.rel.length) {
        const r = this.rel, kk = [...Array(12).keys()].filter((i) => !r.includes(i)), nr = r.length;
        const Krr = new Float64Array(nr * nr), b = new Float64Array(nr);
        for (let i = 0; i < nr; i++) {
          for (let j = 0; j < nr; j++) Krr[i * nr + j] = this.k[r[i] * 12 + r[j]];
          let s = f[r[i]];
          for (const j of kk) s -= this.k[r[i] * 12 + j] * ue[j];
          b[i] = s;
        }
        const x = smallSolve(Krr, nr, b, 1);
        r.forEach((ri, i) => { ue[ri] = x[i]; });
      }
      return ue;
    }
    recover(ug, withLoads = true, withFields = true) {
      const f = withLoads ? this.feq() : zeros(12);
      const ue = this.localDisp(ug, f);
      const ku = mul12v(this.k, ue), fe = ku.map((v, i) => v - f[i]);
      const out = { eid: this.eid, type: this.kind, ga: this.ga, gb: this.gb, N_A: -fe[0], N_B: fe[6], T_A: -fe[3], T_B: fe[9],
        energy_nodal: 0.5 * ue.reduce((s, u, i) => s + u * ku[i], 0) };
      if (this.kind === "CROD") {
        Object.assign(out, { M1_A: 0, M1_B: 0, M2_A: 0, M2_B: 0, V1_A: 0, V1_B: 0, V2_A: 0, V2_B: 0 });
        out.axial_stress = this.A ? fe[6] / this.A : 0;
        out.torsional_stress = this.J ? this.p.C * fe[9] / this.J : 0;
      } else Object.assign(out, { M1_A: -fe[5], M1_B: fe[11], M2_A: fe[4], M2_B: -fe[10], V1_A: -fe[1], V1_B: fe[7], V2_A: -fe[2], V2_B: fe[8] });
      this.stressEnds(out);
      if (withFields) out.fields = this.fields(ue, out);
      out.energy = withFields ? out.fields.energy : out.energy_nodal;
      return out;
    }
    stressEnds(out) {
      const A = this.A || 1;
      out.axial = out.N_B / A;
      if (this.kind === "CROD") {
        out.S_A = []; out.S_B = [];
        Object.assign(out, { smax_A: out.N_A / A, smin_A: out.N_A / A, smax_B: out.N_B / A, smin_B: out.N_B / A });
        return;
      }
      for (const end of ["A", "B"]) {
        const sb = this.p.pts.map(([y, z]) => (this.I1 ? -out["M1_" + end] * y / this.I1 : 0) - (this.I2 ? out["M2_" + end] * z / this.I2 : 0));
        out["S_" + end] = sb;
        const ax = out["N_" + end] / A;
        out["smax_" + end] = ax + (sb.length ? Math.max(...sb) : 0);
        out["smin_" + end] = ax + (sb.length ? Math.min(...sb) : 0);
      }
    }
    internal(x, end) {
      const [I0, I1] = this.loadIntegrals(x);
      const dM1 = -end.V1_A, dM2 = -end.V2_A;
      const N = end.N_A - I0[0], T = end.T_B;
      if (this.kind === "CROD") return [N, T, 0, 0, 0, 0];
      return [N, T, end.M1_A + dM1 * x + I1[1], end.M2_A + dM2 * x + I1[2], -(dM1 + I0[1]), -(dM2 + I0[2])];
    }
    fields(ue, end) {
      const L = this.L;
      const sample = (xg) => {
        const n = xg.length, N = zeros(n), T = zeros(n), M1 = zeros(n), M2 = zeros(n), V1 = zeros(n), V2 = zeros(n);
        for (let i = 0; i < n; i++) [N[i], T[i], M1[i], M2[i], V1[i], V2[i]] = this.internal(xg[i], end);
        const lin = (a, b) => xg.map((x) => a + (b - a) * x / L);
        const ux = lin(ue[0], ue[6]), rx = lin(ue[3], ue[9]);
        let vy, wz, ry, rz;
        if (this.kind === "CROD") { vy = lin(ue[1], ue[7]); wz = lin(ue[2], ue[8]); ry = lin(ue[4], ue[10]); rz = lin(ue[5], ue[11]); }
        else {
          const ks1 = this.p.K1 ? this.p.K1 * this.A * this.G : 0, ks2 = this.p.K2 ? this.p.K2 * this.A * this.G : 0;
          [vy, rz] = integrateBeam(xg, M1, V1.map((v) => -v), this.E * this.I1, ks1, ue[1], ue[5], ue[7], ue[11]);
          let wp;
          [wz, wp] = integrateBeam(xg, M2, V2.map((v) => -v), this.E * this.I2, ks2, ue[2], -ue[4], ue[8], -ue[10]);
          ry = wp.map((v) => -v);
        }
        return [N, T, M1, M2, V1, V2, ux, vy, wz, rx, ry, rz];
      };
      let xg = Array.from({ length: 241 }, (_, i) => L * i / 240);      // integration grid; every 6th point is output
      let extra = [];
      if (this.kind !== "CROD") {
        const F = sample(xg), amax = (a) => a.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
        const fsc = Math.max(amax(F[4]), amax(F[5]), amax(F[0]), amax(F[2]) / L, amax(F[3]) / L);
        const rsc = Math.max(amax(F[11]), amax(F[10]), amax(F[7]) / L, amax(F[8]) / L);
        for (const [arr, sc] of [[F[4], fsc], [F[5], fsc], [F[11], rsc], [F[10], rsc]]) extra = extra.concat(roots(xg, arr, L, 1e-8 * sc));
      }
      const [ex, ongrid] = dedupe(extra.sort((a, b) => a - b), xg, 1e-9 * L);
      extra = ex;
      const pts = xg.map((x, i) => [x, i % 6 === 0 || ongrid.has(i)]).concat(extra.map((x) => [x, true])).sort((a, b) => a[0] - b[0]);
      xg = pts.map((p) => p[0]);
      const vals = sample(xg);
      const keep = pts.map((p, i) => (p[1] ? i : -1)).filter((i) => i >= 0);
      const pick = (arr) => keep.map((i) => arr[i]);
      const [N, T, M1, M2, V1, V2, ux, vy, wz, rx, ry, rz] = vals.map(pick);
      const xs = pick(xg), A = this.A || 1;
      let smax, smin;
      if (this.kind === "CROD" || !this.p.pts.length) { smax = N.map((v) => v / A); smin = smax.slice(); }
      else {
        smax = []; smin = [];
        for (let i = 0; i < N.length; i++) {
          const S = this.p.pts.map(([y, z]) => N[i] / A - (this.I1 ? M1[i] * y / this.I1 : 0) - (this.I2 ? M2[i] * z / this.I2 : 0));
          smax.push(Math.max(...S)); smin.push(Math.min(...S));
        }
      }
      const T0 = this.Te0;
      const u = xs.map((_, i) => mtv(T0, [ux[i], vy[i], wz[i]]));
      const r = xs.map((_, i) => mtv(T0, [rx[i], ry[i], rz[i]]));
      const xyz = xs.map((x) => addv(this.xa, scl(T0[0], x)));
      return { s: xs, xyz, u, r, N, T, M1, M2, V1, V2, sax: N.map((v) => v / A), smax, smin, energy: this.exactEnergy(end) };
    }
    exactEnergy(end) {
      const L = this.L, clamp = (v) => Math.min(Math.max(v, 0), L);
      const cutset = new Set([0, L]);
      for (const ld of this.loads) {
        if (ld.type === "conc") cutset.add(clamp(ld.a));
        else { cutset.add(clamp(ld.a)); cutset.add(clamp(ld.b)); }
      }
      const cuts = [...cutset].sort((a, b) => a - b);
      const E = this.E, G = this.G;
      let U = 0;
      for (let c = 0; c < cuts.length - 1; c++) {
        const a0 = cuts[c], b0 = cuts[c + 1];
        if (b0 - a0 <= 0) continue;
        for (let q = 0; q < 6; q++) {
          const x = 0.5 * (b0 - a0) * GP6[q] + 0.5 * (a0 + b0);
          const [N, T, M1, M2, V1, V2] = this.internal(x, end);
          let d = this.A ? N * N / (E * this.A) : 0;
          if (G * this.J > 0) d += T * T / (G * this.J);
          if (this.kind !== "CROD") {
            d += (this.I1 ? M1 * M1 / (E * this.I1) : 0) + (this.I2 ? M2 * M2 / (E * this.I2) : 0);
            if (this.p.K1 && G) d += V1 * V1 / (this.p.K1 * this.A * G);
            if (this.p.K2 && G) d += V2 * V2 / (this.p.K2 * this.A * G);
          }
          U += 0.25 * (b0 - a0) * GW6[q] * d;
        }
      }
      return U;
    }
    kd(N) { return this.kind === "CROD" ? rodKd(this.L, N) : beamKd(this.L, N); }
  }

  class Crod extends LineElement {
    setup(model) {
      const [nA, nB] = this.nodes(model);
      const p = model.prod.get(this.pid);
      if (!p) throw new BdfError(`CROD ${this.eid}: PROD ${this.pid} not found`);
      const mat = model.material(p.mid, `PROD ${this.pid}`);
      Object.assign(this, { p, E: mat.E, G: mat.G, A: p.A, J: p.J, I1: 0, I2: 0 });
      [this.L, this.Te0] = rodFrame(nA.x0, nB.x0, this.eid);
      const L = this.L, k = mat12();
      const ax = mat.E * p.A / L, to = mat.G * p.J / L;
      k[0] = k[6 * 12 + 6] = ax; k[6] = k[6 * 12] = -ax;
      k[3 * 12 + 3] = k[9 * 12 + 9] = to; k[3 * 12 + 9] = k[9 * 12 + 3] = -to;
      this.k = k;
      this.mpl = mat.rho * p.A + p.nsm;
      let m = mat12();
      m[0] = m[6 * 12 + 6] = 2.5; m[6] = m[6 * 12] = 0.5;
      for (const i of [1, 2, 7, 8]) m[i * 12 + i] = 3;
      for (let i = 0; i < 144; i++) m[i] *= this.mpl * L / 6;
      if (!model.coupledMass) {
        const d = [...Array(12).keys()].map((i) => { let s = 0; for (let j = 0; j < 12; j++) s += m[i * 12 + j]; return s; });
        m = mat12(); d.forEach((v, i) => { m[i * 12 + i] = v; });
      }
      this.m = m;
      this.finishSetup(nA, nB);
    }
  }
  class Cbar extends LineElement {
    constructor(eid, kind, pid, ga, gb, v, g0, pa, pb, offt) { super(eid, kind, pid, ga, gb); Object.assign(this, { vG: v, g0, pa, pb, offt }); }
    setup(model) {
      const [nA, nB] = this.nodes(model);
      const p = model.barProps.get(this.pid);
      if (!p) throw new BdfError(`${this.kind} ${this.eid}: property ${this.pid} (${this.kind === "CBAR" ? "PBAR/PBARL" : "PBEAM/PBEAML"}) not found`);
      const mat = model.material(p.mid, `property ${this.pid}`);
      Object.assign(this, { p, E: mat.E, G: mat.G, A: p.A, I1: p.I1, I2: p.I2, J: p.J });
      let v0;
      if (this.g0 != null) {
        const n0 = model.nodes.get(this.g0);
        if (!n0) throw new BdfError(`${this.kind} ${this.eid}: orientation grid G0 = ${this.g0} not found`);
        v0 = sub(n0.x0, nA.x0);
      } else v0 = mtv(nA.Tg0, this.vG);
      [this.L, this.Te0] = beamFrame(nA.x0, nB.x0, v0, this.eid, this.kind);
      if ((p.K1 || p.K2) && !mat.G) throw new BdfError(`${this.kind} ${this.eid}: shear factors K1/K2 need G on MAT1 ${p.mid}`);
      this.mpl = mat.rho * p.A + p.nsm;
      [this.k, this.m] = beamMatrices(this.L, mat.E, mat.G, p.A, p.I1, p.I2, p.J, this.mpl, p.K1, p.K2, model.coupledMass, this.kind === "CBEAM");
      this.rel = [...new Set([...this.pa.map((c) => c - 1), ...this.pb.map((c) => c + 5)])].sort((a, b) => a - b);
      this.finishSetup(nA, nB);
    }
  }
  class Cmass1 {
    constructor(eid, pid, g1, c1, g2, c2) { Object.assign(this, { eid, pid, g1, c1, g2, c2, kind: "CMASS1", isLine: false }); }
    setup(model) {
      if (!model.pmass.has(this.pid)) throw new BdfError(`CMASS1 ${this.eid}: PMASS ${this.pid} not found`);
      const m = model.pmass.get(this.pid), dofs = [];
      for (const [g, c] of [[this.g1, this.c1], [this.g2, this.c2]]) {
        if (!g) continue;
        if (!model.nodes.has(g)) throw new BdfError(`CMASS1 ${this.eid}: grid ${g} not found`);
        if (!c || c < 1 || c > 6) throw new BdfError(`CMASS1 ${this.eid}: component must be 1 to 6`);
        dofs.push(model.nodes.get(g).gdof + c - 1);
      }
      this.gdof = dofs;
      this.mG = dofs.length === 2 ? [m, -m, -m, m] : [m];
      this.mass = m;
    }
  }
  class Conm2 {
    constructor(eid, g, cid, mass, offset, inertia) { Object.assign(this, { eid, g, cid, mass, offset, inertia, kind: "CONM2", isLine: false }); }
    setup(model) {
      const n = model.nodes.get(this.g);
      if (!n) throw new BdfError(`CONM2 ${this.eid}: grid ${this.g} not found`);
      if (this.cid === -1) throw new BdfError(`CONM2 ${this.eid}: CID = -1 (offset given as an absolute location) is not supported`);
      const Tc = model.coord(this.cid, `CONM2 ${this.eid}`).Tc0(n.x0);
      const r0 = mtv(Tc, this.offset);
      const [I11, I21, I22, I31, I32, I33] = this.inertia;
      const Ic = [[I11, -I21, -I31], [-I21, I22, -I32], [-I31, -I32, I33]];
      const I0 = mm3(tr3(Tc), mm3(Ic, Tc));
      const S = [[0, -r0[2], r0[1]], [r0[2], 0, -r0[0]], [-r0[1], r0[0], 0]];
      // Tm = [[I, -S], [0, I]],  M0 = Tm^T diag(m I, I0) Tm
      const Tm = Array.from({ length: 6 }, (_, i) => Array.from({ length: 6 }, (_, j) => (i === j ? 1 : 0)));
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) Tm[i][3 + j] = -S[i][j];
      const D = Array.from({ length: 6 }, () => new Array(6).fill(0));
      for (let i = 0; i < 3; i++) { D[i][i] = this.mass; for (let j = 0; j < 3; j++) D[3 + i][3 + j] = I0[i][j]; }
      const M0 = Array.from({ length: 6 }, (_, i) => Array.from({ length: 6 }, (_, j) => {
        let s = 0; for (let a = 0; a < 6; a++) for (let b = 0; b < 6; b++) s += Tm[a][i] * D[a][b] * Tm[b][j]; return s; }));
      const Tg = Array.from({ length: 6 }, () => new Array(6).fill(0));
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) { Tg[i][j] = n.Tg0[i][j]; Tg[3 + i][3 + j] = n.Tg0[i][j]; }
      const mG = [];
      for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) {
        let s = 0; for (let a = 0; a < 6; a++) for (let b = 0; b < 6; b++) s += Tg[i][a] * M0[a][b] * Tg[j][b]; mG.push(s);
      }
      this.mG = mG;
      this.gdof = [0, 1, 2, 3, 4, 5].map((i) => n.gdof + i);
    }
  }

  // ======================================================================= 4. model (model.py)
  class Model {
    constructor(msgs) {
      this.msgs = msgs;
      this.coordsRaw = new Map(); this.nodes = new Map(); this.mats = new Map();
      this.barProps = new Map(); this.prod = new Map(); this.pmass = new Map();
      this.elements = new Map(); this.masses = new Map(); this.rbe2 = [];
      this.spc = new Map(); this.spcadd = new Map(); this.spcd = new Map();
      this.forces = new Map(); this.eloads = new Map(); this.grav = new Map(); this.loadCombos = new Map();
      this.eigrl = new Map(); this.params = new Map(); this.ignored = new Map();
      this.grdset = { cp: 0, cd: 0, ps: [] };
    }
    material(mid, who) { const m = this.mats.get(mid); if (!m) throw new BdfError(`${who}: MAT1 ${mid} not found`); return m; }
    coord(cid, who) { const c = this.coords.get(cid); if (!c) throw new BdfError(`${who}: coordinate system ${cid} not defined`); return c; }
    param(name, def = null) { return this.params.has(name) ? this.params.get(name) : def; }
    push(map, key, val) { if (!map.has(key)) map.set(key, []); map.get(key).push(val); }

    readCards(cards) {
      const H = {
        GRID: this.grid, GRDSET: this.grdsetCard, CORD2R: this.cord2, CORD2C: this.cord2, CORD2S: this.cord2, MAT1: this.mat1Card,
        PBAR: this.pbar, PBARL: this.pbarl, PBEAM: this.pbeam, PBEAML: this.pbeaml, PROD: this.prodCard, PMASS: this.pmassCard,
        CROD: this.crod, CBAR: this.cbar, CBEAM: this.cbar, CMASS1: this.cmass1, CONM2: this.conm2, RBE2: this.rbe2Card,
        SPC: this.spcCard, SPC1: this.spc1, SPCADD: this.spcaddCard, SPCD: this.spcdCard, FORCE: this.force, MOMENT: this.force,
        PLOAD1: this.pload1, GRAV: this.gravCard, LOAD: this.load, EIGRL: this.eigrlCard, PARAM: this.paramCard,
        MDLPRM: null, EIGR: null, NLPARM: null, ENDDATA: null,
      };
      for (const c of cards) {
        if (!(c.name in H)) { this.ignored.set(c.name, (this.ignored.get(c.name) || 0) + 1); continue; }
        const h = H[c.name];
        if (!h) continue;
        try { h.call(this, c); }
        catch (err) {
          if (err instanceof BdfError) this.msgs.error(err.message);
          else this.msgs.error(`${c.name}: could not read the card (${err.message}): ${c.text.slice(0, 70)}`);
        }
      }
      for (const [n, k] of [...this.ignored].sort()) this.msgs.warn(`${k} ${n} card(s) ignored (not supported).`);
    }
    unique(map, key, what) { if (map.has(key)) throw new BdfError(`${what} ${key} is defined twice`); }
    grid(c) {
      const gid = toInt(c.f(1), null, "GRID ID");
      if (gid == null) throw new BdfError("GRID: missing ID");
      this.unique(this.nodes, gid, "GRID");
      const cp = toInt(c.f(2), null, `GRID ${gid} CP`), cd = toInt(c.f(6), null, `GRID ${gid} CD`);
      const ps = c.f(7).trim() ? components(c.f(7), `GRID ${gid} PS`) : null;
      const x = [3, 4, 5].map((k) => toReal(c.f(k), 0, `GRID ${gid}`));
      this.nodes.set(gid, { id: gid, cp, xcp: x, cd, ps, x0: null, Tg0: I3(), gdof: null });
    }
    grdsetCard(c) { this.grdset = { cp: toInt(c.f(2), 0), cd: toInt(c.f(6), 0), ps: components(c.f(7)) }; }
    cord2(c) {
      const cid = toInt(c.f(1), null, c.name);
      this.unique(this.coordsRaw, cid, c.name);
      const v = [3, 4, 5, 6, 7, 8, 9, 10, 11].map((k) => toReal(c.f(k), 0, `${c.name} ${cid}`));
      this.coordsRaw.set(cid, new CoordSys(cid, c.name.slice(-1), toInt(c.f(2), 0), v.slice(0, 3), v.slice(3, 6), v.slice(6, 9)));
    }
    mat1Card(c) {
      const mid = toInt(c.f(1), null, "MAT1 MID");
      this.unique(this.mats, mid, "MAT1");
      this.mats.set(mid, mat1(mid, toReal(c.f(2)), toReal(c.f(3)), toReal(c.f(4)), toReal(c.f(5), 0)));
    }
    pbar(c) {
      const pid = toInt(c.f(1), null, "PBAR PID");
      this.unique(this.barProps, pid, "PBAR/PBARL/PBEAM");
      const r = (i) => toReal(c.f(i), 0, `PBAR ${pid}`);
      let pts = [];
      if ([9, 10, 11, 12, 13, 14, 15, 16].some((k) => c.f(k).trim())) {
        const v = [9, 10, 11, 12, 13, 14, 15, 16].map(r);
        pts = [0, 1, 2, 3].map((i) => [v[2 * i], v[2 * i + 1]]);
      }
      const i12 = r(19);
      if (i12) this.msgs.warn(`PBAR ${pid}: I12 = ${i12} ignored (principal axes assumed).`);
      this.barProps.set(pid, barProp(pid, toInt(c.f(2)), r(3), r(4), r(5), r(6), r(7), r(17), r(18), pts, "PBAR"));
    }
    pbarl(c, card = "PBARL") {
      const pid = toInt(c.f(1), null, `${card} PID`);
      this.unique(this.barProps, pid, "PBAR/PBARL/PBEAM");
      const typ = c.f(4).trim().toUpperCase();
      const dims = c.fields.slice(8, 16).map((x) => toReal(x, null)).filter((d) => d != null);
      const [A, I1, I2, J, pts, rmax] = sectionFromDims(pid, typ, dims, card);
      const nsm = card === "PBARL" ? toReal(c.f(9 + dims.length), 0) : 0;
      this.barProps.set(pid, barProp(pid, toInt(c.f(2)), A, I1, I2, J, nsm, 0, 0, pts, `${card} ${typ}`, rmax, { type: typ, dims }));
      this.msgs.info(`${card} ${pid} ${typ}: A = ${g6(A)}, I1 = ${g6(I1)}, I2 = ${g6(I2)}, J = ${g6(J)}`);
    }
    pbeaml(c) { this.pbarl(c, "PBEAML"); }
    pbeam(c) {
      const pid = toInt(c.f(1), null, "PBEAM PID");
      this.unique(this.barProps, pid, "PBAR/PBARL/PBEAM");
      const f = [...c.fields, ...new Array(48).fill("")];
      const r = (s) => toReal(s, 0, `PBEAM ${pid}`);
      const [A, I1, I2, I12, J, nsm] = [2, 3, 4, 5, 6, 7].map((k) => r(f[k]));
      const pts = f.slice(8, 16).some((x) => x.trim()) ? [0, 1, 2, 3].map((i) => [r(f[8 + 2 * i]), r(f[9 + 2 * i])]) : [];
      let k = 16, stations = 0;
      while (["YES", "YESA", "NO"].includes(f[k].trim().toUpperCase())) { stations++; k += 16; }
      const K1 = toReal(f[k], 1), K2 = toReal(f[k + 1], 1);
      if (stations) this.msgs.info(`PBEAM ${pid}: ${stations} station line(s) read; the end-A section is used along the whole beam.`);
      if (I12) this.msgs.warn(`PBEAM ${pid}: I12 = ${I12} ignored.`);
      this.barProps.set(pid, barProp(pid, toInt(c.f(2)), A, I1, I2, J, nsm, K1, K2, pts, "PBEAM"));
    }
    prodCard(c) {
      const pid = toInt(c.f(1), null, "PROD PID");
      this.unique(this.prod, pid, "PROD");
      this.prod.set(pid, { pid, mid: toInt(c.f(2)), A: toReal(c.f(3), 0), J: toReal(c.f(4), 0) || 0, C: toReal(c.f(5), 0) || 0, nsm: toReal(c.f(6), 0) || 0 });
    }
    pmassCard(c) { for (let i = 1; i < c.fields.length; i += 2) if (c.f(i).trim()) this.pmass.set(toInt(c.f(i)), toReal(c.f(i + 1), 0)); }
    addElement(e) {
      if (this.elements.has(e.eid) || this.masses.has(e.eid)) throw new BdfError(`Element ID ${e.eid} is used twice`);
      (e.isLine ? this.elements : this.masses).set(e.eid, e);
    }
    crod(c) { const eid = toInt(c.f(1), null, "CROD EID"); this.addElement(new Crod(eid, "CROD", toInt(c.f(2), eid), toInt(c.f(3)), toInt(c.f(4)))); }
    cbar(c) {
      const eid = toInt(c.f(1), null, `${c.name} EID`);
      const x1 = c.f(5), x2 = c.f(6), x3 = c.f(7);
      let g0 = null, v = null;
      if (isInt(x1) && !x2.trim() && !x3.trim()) g0 = parseInt(x1, 10);
      else v = [toReal(x1, 0), toReal(x2, 0), toReal(x3, 0)];
      let offt = c.f(8).trim().toUpperCase() || "GGG";
      if (c.name === "CBEAM" && offt && !offt.startsWith("G") && !offt.startsWith("B")) offt = "GGG";
      const pa = components(c.f(9)), pb = components(c.f(10));
      const offs = [11, 12, 13, 14, 15, 16].map((k) => toReal(c.f(k), 0));
      if (offs.some((o) => Math.abs(o) > 0)) throw new BdfError(`${c.name} ${eid}: offsets WA/WB are not supported`);
      this.addElement(new Cbar(eid, c.name, toInt(c.f(2), eid), toInt(c.f(3)), toInt(c.f(4)), v, g0, pa, pb, offt));
    }
    cmass1(c) {
      const eid = toInt(c.f(1), null, "CMASS1 EID");
      this.addElement(new Cmass1(eid, toInt(c.f(2), eid), toInt(c.f(3), 0), toInt(c.f(4), 0), toInt(c.f(5), 0), toInt(c.f(6), 0)));
    }
    conm2(c) {
      const eid = toInt(c.f(1), null, "CONM2 EID"), r = (i) => toReal(c.f(i), 0);
      this.addElement(new Conm2(eid, toInt(c.f(2)), toInt(c.f(3), 0), r(4), [r(5), r(6), r(7)], [r(9), r(10), r(11), r(12), r(13), r(14)]));
    }
    rbe2Card(c) {
      const eid = toInt(c.f(1), null, "RBE2 EID"), gn = toInt(c.f(2), null, `RBE2 ${eid} GN`), cm = components(c.f(3), `RBE2 ${eid} CM`);
      const gms = [];
      for (let s of c.fields.slice(3)) { s = s.trim(); if (!s) continue; if (!isInt(s)) break; gms.push(parseInt(s, 10)); }
      this.rbe2.push({ eid, gn, cm, gms });
    }
    spcCard(c) {
      const sid = toInt(c.f(1), null, "SPC SID");
      for (const k of [2, 5]) if (c.f(k).trim()) this.push(this.spc, sid, [toInt(c.f(k)), components(c.f(k + 1)), toReal(c.f(k + 2), 0), false]);
    }
    spc1(c) {
      const sid = toInt(c.f(1), null, "SPC1 SID"), comps = components(c.f(2), `SPC1 ${sid}`);
      const ids = c.fields.slice(2).map((t) => t.trim()).filter(Boolean);
      let i = 0;
      while (i < ids.length) {
        if (i + 2 < ids.length && ids[i + 1].toUpperCase() === "THRU") {
          const lo = toInt(ids[i]), hi = toInt(ids[i + 2]);
          for (let g = lo; g <= hi; g++) this.push(this.spc, sid, [g, comps, 0, true]);
          i += 3;
        } else { this.push(this.spc, sid, [toInt(ids[i]), comps, 0, false]); i++; }
      }
    }
    spcaddCard(c) { this.spcadd.set(toInt(c.f(1), null, "SPCADD SID"), c.fields.slice(1).filter((t) => t.trim()).map((t) => toInt(t))); }
    spcdCard(c) {
      const sid = toInt(c.f(1), null, "SPCD SID");
      for (const k of [2, 5]) if (c.f(k).trim()) this.push(this.spcd, sid, [toInt(c.f(k)), components(c.f(k + 1)), toReal(c.f(k + 2), 0)]);
    }
    force(c) {
      const sid = toInt(c.f(1), null, `${c.name} SID`);
      const s = toReal(c.f(4), 0);
      this.push(this.forces, sid, { kind: c.name, g: toInt(c.f(2)), cid: toInt(c.f(3), 0), vec: [5, 6, 7].map((k) => s * toReal(c.f(k), 0)) });
    }
    pload1(c) {
      const sid = toInt(c.f(1), null, "PLOAD1 SID");
      this.push(this.eloads, sid, { eid: toInt(c.f(2)), type: c.f(3).trim().toUpperCase(), scale: c.f(4).trim().toUpperCase(),
        x1: toReal(c.f(5), 0), p1: toReal(c.f(6), 0), x2: toReal(c.f(7), null), p2: toReal(c.f(8), null) });
    }
    gravCard(c) {
      const sid = toInt(c.f(1), null, "GRAV SID"), a = toReal(c.f(3), 0);
      this.push(this.grav, sid, { cid: toInt(c.f(2), 0), acc: [4, 5, 6].map((k) => a * toReal(c.f(k), 0)) });
    }
    load(c) {
      const sid = toInt(c.f(1), null, "LOAD SID"), S = toReal(c.f(2), 1), rest = c.fields.slice(2), pairs = [];
      for (let i = 0; i + 1 < rest.length; i += 2) if (rest[i].trim() && rest[i + 1].trim()) pairs.push([toReal(rest[i]), toInt(rest[i + 1])]);
      this.loadCombos.set(sid, [S, pairs]);
    }
    eigrlCard(c) {
      this.eigrl.set(toInt(c.f(1), null, "EIGRL SID"), { v1: toReal(c.f(2), null), v2: toReal(c.f(3), null), nd: toInt(c.f(4), null), norm: c.f(8).trim().toUpperCase() || "MASS" });
    }
    paramCard(c) { this.params.set(c.f(1).trim().toUpperCase(), c.f(2).trim().toUpperCase()); }

    // ---------------------------------------------------------------- preprocess
    preprocess() {
      this.coords = resolveAll(this.coordsRaw);
      this.coupledMass = toReal(this.param("COUPMASS", "-1"), -1) > 0;
      this.wtmass = toReal(this.param("WTMASS", "1.0"), 1);
      this.autospc = this.param("AUTOSPC", "YES") !== "NO";
      this.gids = [...this.nodes.keys()].sort((a, b) => a - b);
      if (!this.gids.length) throw new BdfError("No GRID found");
      this.gpos = new Map(this.gids.map((g, i) => [g, i]));
      this.gids.forEach((gid, i) => {
        const n = this.nodes.get(gid);
        n.gdof = 6 * i;
        const cp = n.cp != null ? n.cp : this.grdset.cp;
        n.x0 = this.coord(cp, `GRID ${gid} CP`).toBasic(n.xcp);
        n.cd = n.cd != null ? n.cd : this.grdset.cd;
        n.Tg0 = this.coord(n.cd, `GRID ${gid} CD`).Tc0(n.x0);
        n.ps = n.ps != null ? n.ps : [...this.grdset.ps];
      });
      this.ng = 6 * this.gids.length;
      const bad = [];
      for (const e of [...this.elements.values(), ...this.masses.values()]) {
        try { e.setup(this); } catch (err) { if (!(err instanceof BdfError)) throw err; this.msgs.error(err.message); bad.push(e.eid); }
      }
      for (const eid of bad) { this.elements.delete(eid); this.masses.delete(eid); }
      this.rbe2Matrix();
    }
    rbe2Matrix() {
      const rows = [];
      this.mDofs = [];
      for (const r of this.rbe2) {
        const nN = this.nodes.get(r.gn);
        if (!nN) throw new BdfError(`RBE2 ${r.eid}: independent grid ${r.gn} not found`);
        for (const gm of r.gms) {
          const nM = this.nodes.get(gm);
          if (!nM) throw new BdfError(`RBE2 ${r.eid}: dependent grid ${gm} not found`);
          const TmN = mm3(nM.Tg0, tr3(nN.Tg0));
          const rv = mv(nM.Tg0, sub(nM.x0, nN.x0));
          const X = [[0, rv[2], -rv[1]], [-rv[2], 0, rv[0]], [rv[1], -rv[0], 0]];
          const XT = mm3(X, TmN);
          const G = Array.from({ length: 6 }, () => new Array(6).fill(0));
          for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) { G[i][j] = TmN[i][j]; G[3 + i][3 + j] = TmN[i][j]; G[i][3 + j] = XT[i][j]; }
          for (const ci of r.cm) {
            const dof = nM.gdof + ci - 1;
            if (this.mDofs.includes(dof)) throw new BdfError(`RBE2 ${r.eid}: grid ${gm} component ${ci} is already dependent`);
            this.mDofs.push(dof);
            rows.push([dof, nN.gdof, G[ci - 1]]);
          }
        }
      }
      this.Grows = rows;
      const mset = new Set(this.mDofs);
      for (const r of rows) for (let j = 0; j < 6; j++) if (mset.has(r[1] + j))
        throw new BdfError("RBE2 chains (an independent grid that is dependent in another RBE2) are not supported");
    }

    // ---------------------------------------------------------------- assembly (dense)
    assemble() {
      const n = this.ng;
      if (n > 9000) throw new BdfError(`The model has ${n} DOFs: this dense solver is limited to about 1500 grids.`);
      const K = new Float64Array(n * n), M = new Float64Array(n * n);
      for (const e of this.elements.values()) {
        const [Kc] = e.condensed(zeros(12));
        const Kg = rtkr(e.R, Kc), Mg = rtkr(e.R, e.m);
        for (let i = 0; i < 12; i++) { const gi = e.gdof[i] * n; for (let j = 0; j < 12; j++) { K[gi + e.gdof[j]] += Kg[i * 12 + j]; M[gi + e.gdof[j]] += Mg[i * 12 + j]; } }
      }
      for (const e of this.masses.values()) {
        const k = e.gdof.length;
        for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) M[e.gdof[i] * n + e.gdof[j]] += e.mG[i * k + j];
      }
      if (this.wtmass !== 1) for (let i = 0; i < n * n; i++) M[i] *= this.wtmass;
      this.Kgg = K; this.Mgg = M;
      const mset = new Set(this.mDofs);
      this.nDofs = [...Array(n).keys()].filter((d) => !mset.has(d));
      this.nPos = new Map(this.nDofs.map((d, i) => [d, i]));
      // G rows restricted to the n-set: for each m dof, list of [nIndex, coeff]
      this.Gm = this.Grows.map(([dof, n0, row]) => ({ dof, terms: row.map((c, j) => [this.nPos.get(n0 + j), c]).filter(([, c]) => c !== 0) }));
      this.Knn = this.reduceMpc(K);
      this.Mnn = this.reduceMpc(M);
    }
    reduceMpc(A) {
      const n = this.ng;
      if (!this.mDofs.length) return A;
      const N = this.nDofs, nn = N.length;
      const out = new Float64Array(nn * nn);
      for (let i = 0; i < nn; i++) for (let j = 0; j < nn; j++) out[i * nn + j] = A[N[i] * n + N[j]];
      // A_NM G + G^T A_MN + G^T A_MM G
      const Gm = this.Gm;
      const AnM = Gm.map((g) => N.map((d) => A[d * n + g.dof]));        // column of A for each m dof (n-set rows)
      for (let a = 0; a < Gm.length; a++) {
        for (const [jn, c] of Gm[a].terms) for (let i = 0; i < nn; i++) {
          const v = AnM[a][i] * c;
          out[i * nn + jn] += v; out[jn * nn + i] += v;
        }
      }
      for (let a = 0; a < Gm.length; a++) for (let b = 0; b < Gm.length; b++) {
        const amm = A[Gm[a].dof * n + Gm[b].dof];
        if (!amm) continue;
        for (const [ia, ca] of Gm[a].terms) for (const [jb, cb] of Gm[b].terms) out[ia * nn + jb] += ca * amm * cb;
      }
      return out;
    }
    reduceMpcVec(p) {
      if (!this.mDofs.length) return Float64Array.from(p);
      const out = Float64Array.from(this.nDofs.map((d) => p[d]));
      for (const g of this.Gm) for (const [i, c] of g.terms) out[i] += c * p[g.dof];
      return out;
    }
    expandMpc(un) {
      if (!this.mDofs.length) return Float64Array.from(un);
      const u = zeros(this.ng);
      this.nDofs.forEach((d, i) => { u[d] = un[i]; });
      for (const g of this.Gm) { let s = 0; for (const [i, c] of g.terms) s += c * un[i]; u[g.dof] = s; }
      return u;
    }

    // ---------------------------------------------------------------- loads
    loadEntries(sid, seen = new Set()) {
      if (seen.has(sid)) throw new BdfError(`LOAD ${sid} references itself`);
      seen.add(sid);
      if (this.loadCombos.has(sid)) {
        const [S, pairs] = this.loadCombos.get(sid), out = [];
        for (const [si, li] of pairs) for (const [sc, kind, it] of this.loadEntries(li, seen)) out.push([S * si * sc, kind, it]);
        return out;
      }
      return [...(this.forces.get(sid) || []).map((f) => [1, "force", f]), ...(this.eloads.get(sid) || []).map((f) => [1, "pload1", f]),
        ...(this.grav.get(sid) || []).map((f) => [1, "grav", f]), ...(this.spcd.get(sid) || []).map((f) => [1, "spcd", f])];
    }
    loadVector(sid) {
      const p = zeros(this.ng), draw = [], spcd = new Map();
      for (const e of this.elements.values()) e.loads = [];
      if (sid == null) return [p, spcd, draw];
      const entries = this.loadEntries(sid);
      if (!entries.length && !this.loadCombos.has(sid))
        throw new BdfError(`Load set ${sid} is selected but no FORCE/MOMENT/PLOAD1/GRAV/SPCD/LOAD has this ID`);
      for (const [scale, kind, it] of entries) {
        if (kind === "force") {
          const nd = this.nodes.get(it.g);
          if (!nd) throw new BdfError(`${it.kind} on grid ${it.g}: grid not found`);
          const v0 = scl(mtv(this.coord(it.cid, `${it.kind} on grid ${it.g}`).Tc0(nd.x0), it.vec), scale);
          const off = it.kind === "FORCE" ? 0 : 3, vg = mv(nd.Tg0, v0);
          for (let i = 0; i < 3; i++) p[nd.gdof + off + i] += vg[i];
          draw.push({ type: it.kind.toLowerCase(), g: it.g, vec: v0 });
        } else if (kind === "pload1") {
          const e = this.elements.get(it.eid);
          if (!e) throw new BdfError(`PLOAD1 on element ${it.eid}: no CBAR/CBEAM/CROD with this ID`);
          e.addPload1(it, scale);
        } else if (kind === "grav") {
          const a0 = scl(mtv(this.coord(it.cid, "GRAV").T, it.acc), scale);
          this.gravity(p, a0, draw);
        } else {
          const [g, comps, val] = it;
          const nd = this.nodes.get(g);
          if (!nd) throw new BdfError(`SPCD on grid ${g}: grid not found`);
          for (const ci of comps) { const d = nd.gdof + ci - 1; spcd.set(d, (spcd.get(d) || 0) + scale * val); }
        }
      }
      for (const e of this.elements.values()) {
        if (!e.loads.length) continue;
        const [, fc] = e.condensed(e.feq());
        const pg = mul12tv(e.R, fc);
        e.gdof.forEach((d, i) => { p[d] += pg[i]; });
        for (const ld of e.loads) {
          if (ld.type === "dist") draw.push({ type: "dist", eid: e.eid, xa: addv(e.xa, scl(e.Te0[0], ld.a)), xb: addv(e.xa, scl(e.Te0[0], ld.b)), pa: mtv(e.Te0, ld.pa), pb: mtv(e.Te0, ld.pb) });
          else draw.push({ type: "conc", eid: e.eid, x: addv(e.xa, scl(e.Te0[0], ld.a)), vec: mtv(e.Te0, ld.P) });
        }
      }
      return [p, spcd, draw];
    }
    gravity(p, a0, draw) {
      const n = this.ng, acc = zeros(n);
      for (const gid of this.gids) { const nd = this.nodes.get(gid), ag = mv(nd.Tg0, a0); for (let i = 0; i < 3; i++) acc[nd.gdof + i] = ag[i]; }
      if (this.coupledMass) {
        for (const e of this.elements.values()) e.addDistributed(scl(mv(e.Te0, scl(a0, e.mpl)), this.wtmass));
        for (const e of this.masses.values()) {
          const k = e.gdof.length;
          for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) p[e.gdof[i]] += this.wtmass * e.mG[i * k + j] * acc[e.gdof[j]];
        }
      } else {
        for (let i = 0; i < n; i++) { let s = 0; const Mi = i * n; for (let j = 0; j < n; j++) s += this.Mgg[Mi + j] * acc[j]; p[i] += s; }
      }
      if (!this.Mgg.some((v) => v)) this.msgs.warn("GRAV: the model has no mass (MAT1 RHO, NSM, CONM2, CMASS1), no load produced.");
      draw.push({ type: "grav", vec: a0 });
    }
  }

  // ======================================================================= 5. solutions (solve.py)
  function spcEntries(model, sid, seen = new Set()) {
    if (seen.has(sid)) return [];
    seen.add(sid);
    if (!model.spc.has(sid) && !model.spcadd.has(sid)) throw new BdfError(`SPC set ${sid} is selected in Case Control but not defined in the Bulk Data`);
    let out = [...(model.spc.get(sid) || [])];
    for (const s of model.spcadd.get(sid) || []) out = out.concat(spcEntries(model, s, seen));
    return out;
  }
  const sub2 = (A, nA, rows, cols) => { const o = new Float64Array(rows.length * cols.length); for (let i = 0; i < rows.length; i++) for (let j = 0; j < cols.length; j++) o[i * cols.length + j] = A[rows[i] * nA + cols[j]]; return o; };

  class Partition {
    constructor(model, spcSid, spcd, msgs, label, allowMech = false) {
      const nn = model.nDofs.length, us = new Map();
      this.spcByGrid = new Map();
      const addG = (g, c) => { if (!this.spcByGrid.has(g)) this.spcByGrid.set(g, new Set()); this.spcByGrid.get(g).add(c); };
      for (const gid of model.gids) { const nd = model.nodes.get(gid); for (const ci of nd.ps) { us.set(nd.gdof + ci - 1, 0); addG(gid, ci); } }
      if (spcSid != null) for (const [g, comps, val, thru] of spcEntries(model, spcSid)) {
        const nd = model.nodes.get(g);
        if (!nd) { if (thru) continue; throw new BdfError(`SPC on grid ${g}: grid not found`); }
        for (const ci of comps) { us.set(nd.gdof + ci - 1, val); addG(g, ci); }
      }
      for (const [dof, val] of spcd) {
        if (!us.has(dof)) throw new BdfError(`SPCD on grid ${model.gids[Math.floor(dof / 6)]} component ${dof % 6 + 1}: this DOF is not in the SPC set (an enforced displacement needs an SPC on the same DOF)`);
        us.set(dof, val);
      }
      const mset = new Set(model.mDofs);
      for (const d of us.keys()) if (mset.has(d))
        throw new BdfError(`Grid ${model.gids[Math.floor(d / 6)]} component ${d % 6 + 1} is both constrained (SPC) and dependent in an RBE2: Nastran rejects this too`);
      const sN = new Map();
      for (const [d, v] of us) sN.set(model.nPos.get(d), v);
      this.autospc = [];
      if (model.autospc) {
        const gd = model.nDofs;
        for (const kind of [0, 1]) {
          const idx = [...Array(nn).keys()].filter((i) => Math.floor((gd[i] % 6) / 3) === kind);
          let dmax = 0; for (const i of idx) dmax = Math.max(dmax, Math.abs(model.Knn[i * nn + i]));
          for (const i of idx) if (!sN.has(i) && Math.abs(model.Knn[i * nn + i]) <= 1e-10 * Math.max(dmax, 1e-300)) {
            sN.set(i, 0); this.autospc.push([model.gids[Math.floor(gd[i] / 6)], gd[i] % 6 + 1]);
          }
        }
        if (this.autospc.length) msgs.info(`${label}: AUTOSPC constrained ${this.autospc.length} DOF(s) without stiffness (e.g. rotations of grids connected only to CRODs).`);
      }
      this.s = [...sN.keys()].sort((a, b) => a - b);
      this.us = Float64Array.from(this.s.map((i) => sN.get(i)));
      const sset = new Set(this.s);
      this.f = [...Array(nn).keys()].filter((i) => !sset.has(i));
      this.mechanisms = mechanismCheck(model, this.f, msgs, label, allowMech);
    }
  }

  function mechanismCheck(model, f, msgs, label, allow) {
    const nf = f.length, nn = model.nDofs.length;
    if (!nf) return [];
    const K = sub2(model.Knn, nn, f, f);
    const d = new Float64Array(nf);
    for (let i = 0; i < nf; i++) d[i] = Math.sqrt(Math.max(Math.abs(K[i * nf + i]), 1e-300));
    const Ks = new Float64Array(nf * nf);
    for (let i = 0; i < nf; i++) for (let j = 0; j < nf; j++) Ks[i * nf + j] = K[i * nf + j] / d[i] / d[j];
    const ch = LA.cholesky(Ks, nf, 1e-11);
    if (ch.ok) return [];                       // positive definite: no mechanism
    if (nf > 2500) {
      if (allow) return [[]];
      throw new BdfError(`${label}: the stiffness matrix is singular (mechanism); too many DOFs to locate it here. Check the SPCs.`);
    }
    const { values: w, vectors: V } = LA.eigSym(Ks, nf);
    let wmax = 0; for (const x of w) wmax = Math.max(wmax, Math.abs(x));
    const zero = []; for (let k = 0; k < nf; k++) if (Math.abs(w[k]) < 1e-10 * Math.max(wmax, 1e-300)) zero.push(k);
    if (!zero.length) {
      if (allow) return [];
      throw new BdfError(`${label}: the stiffness matrix is nearly singular (ill-conditioned). Check very soft elements, pin flags and SPCs.`);
    }
    const mech = [];
    for (const k of zero.slice(0, 6)) {
      const vec = Array.from({ length: nf }, (_, i) => V[i * nf + k] / d[i]);
      let am = 0; for (const x of vec) am = Math.max(am, Math.abs(x));
      const v = vec.map((x) => x / am);
      const top = [...v.keys()].sort((a, b) => Math.abs(v[b]) - Math.abs(v[a])).slice(0, 6);
      mech.push(top.filter((i) => Math.abs(v[i]) > 0.05).map((i) => {
        const gd = model.nDofs[f[i]];
        return [model.gids[Math.floor(gd / 6)], COMP[gd % 6], Math.round(v[i] * 1000) / 1000];
      }));
    }
    if (!allow) {
      const detail = mech.slice(0, 3).map((mm, k) => `mechanism ${k + 1} moves ` + mm.slice(0, 4).map(([g, c]) => `grid ${g} ${c}`).join(", ") + (mm.length > 4 ? " and others" : "")).join("; ");
      const err = new BdfError(`${label}: the stiffness matrix is singular, ${zero.length} mechanism(s). ${detail}. Check the SPCs (rigid-body motions), connectivity (coincident grids) and pin flags.`);
      err.mechanisms = mech;
      throw err;
    }
    msgs.info(`${label}: ${zero.length} rigid-body mode(s) (zero frequency).`);
    return mech;
  }

  function gToBasic(model, ug) {
    return model.gids.map((gid) => {
      const nd = model.nodes.get(gid), o = nd.gdof;
      return [...mtv(nd.Tg0, [ug[o], ug[o + 1], ug[o + 2]]), ...mtv(nd.Tg0, [ug[o + 3], ug[o + 4], ug[o + 5]])];
    });
  }
  function resultant(model, vg) {
    let F = [0, 0, 0], M = [0, 0, 0];
    for (const gid of model.gids) {
      const nd = model.nodes.get(gid), o = nd.gdof;
      const f0 = mtv(nd.Tg0, [vg[o], vg[o + 1], vg[o + 2]]), m0 = mtv(nd.Tg0, [vg[o + 3], vg[o + 4], vg[o + 5]]);
      F = addv(F, f0); M = addv(addv(M, m0), cross(nd.x0, f0));
    }
    return [...F, ...M];
  }
  const recoverElements = (model, ug, withLoads = true, withFields = true) =>
    [...model.elements.keys()].sort((a, b) => a - b).map((eid) => model.elements.get(eid).recover(ug, withLoads, withFields));
  const spcByGridStr = (part) => Object.fromEntries([...part.spcByGrid].map(([g, cs]) => [String(g), [...cs].sort().join("")]));

  function statics(model, sc, msgs) {
    const label = `Subcase ${sc.id}`;
    const [pg, spcd, draw] = model.loadVector(sc.get("LOAD"));
    if (sc.get("LOAD") == null) msgs.warn(`${label}: no LOAD selected, the load vector is zero.`);
    const part = new Partition(model, sc.get("SPC"), spcd, msgs, label);
    const pn = model.reduceMpcVec(pg), K = model.Knn, nn = model.nDofs.length, f = part.f, s = part.s;
    const Kff = sub2(K, nn, f, f), rhs = new Float64Array(f.length);
    for (let i = 0; i < f.length; i++) { let t = pn[f[i]]; for (let j = 0; j < s.length; j++) t -= K[f[i] * nn + s[j]] * part.us[j]; rhs[i] = t; }
    let uf = new Float64Array(0);
    if (f.length) {
      const ch = LA.cholesky(Kff, f.length);
      if (!ch.ok) throw new BdfError(`${label}: the stiffness matrix is not positive definite.`);
      uf = LA.cholSolve(ch.L, f.length, rhs);
    }
    let rTu = 0, den = 0;
    for (let i = 0; i < f.length; i++) { let t = rhs[i]; for (let j = 0; j < f.length; j++) t -= Kff[i * f.length + j] * uf[j]; rTu += uf[i] * t; den += uf[i] * pn[f[i]]; }
    const eps = Math.abs(den) > 1e-300 ? rTu / den : 0;
    const un = new Float64Array(nn);
    f.forEach((d, i) => { un[d] = uf[i]; });
    s.forEach((d, i) => { un[d] = part.us[i]; });
    const ug = model.expandMpc(un);
    const qn = new Float64Array(nn);
    for (const d of s) { let t = -pn[d]; for (let j = 0; j < nn; j++) t += K[d * nn + j] * un[j]; qn[d] = t; }
    const qg = zeros(model.ng);
    model.nDofs.forEach((d, i) => { qg[d] = qn[i]; });
    const elems = recoverElements(model, ug, true, true);
    let energy = 0;
    for (let i = 0; i < nn; i++) { let t = 0; for (let j = 0; j < nn; j++) t += K[i * nn + j] * un[j]; energy += 0.5 * un[i] * t; }
    return { id: sc.id, analysis: "STATICS", label: sc.get("LABEL") || sc.get("SUBTITLE") || "", spc: sc.get("SPC"), load: sc.get("LOAD"),
      ok: true, n_f: f.length, n_s: s.length, epsilon: eps, energy, energy_exact: elems.reduce((a, e) => a + e.energy, 0),
      autospc: part.autospc, mechanisms: [], spc_by_grid: spcByGridStr(part), ug, u0: gToBasic(model, ug), qg,
      applied: resultant(model, pg), reactions: resultant(model, qg), elements: elems, loads: draw };
  }

  function select(vals, v1, v2, nd, defNd) {
    let idx = [...vals.keys()];
    if (v1 != null) idx = idx.filter((i) => vals[i] >= v1);
    if (v2 != null) idx = idx.filter((i) => vals[i] <= v2);
    if (nd != null) idx = idx.slice(0, nd);
    else if (v2 == null) idx = idx.slice(0, defNd);
    return idx;
  }
  function eigrlOf(model, sc, msgs, label) {
    const mid = sc.get("METHOD");
    if (mid == null) { msgs.warn(`${label}: no METHOD selected, the first 10 roots are computed.`); return { v1: null, v2: null, nd: 10, norm: "MASS" }; }
    if (!model.eigrl.has(mid)) throw new BdfError(`${label}: METHOD = ${mid} but no EIGRL with this ID`);
    return model.eigrl.get(mid);
  }
  function generalized(Lfac, Kx, n, mode) {     // helper: x^T A x
    let s = 0; for (let i = 0; i < n; i++) { let t = 0; for (let j = 0; j < n; j++) t += Kx[i * n + j] * mode[j]; s += mode[i] * t; } return s;
  }

  function modes(model, sc, msgs) {
    const label = `Subcase ${sc.id}`;
    const part = new Partition(model, sc.get("SPC"), new Map(), msgs, label, true);
    const f = part.f, nf = f.length, nn = model.nDofs.length;
    const K = sub2(model.Knn, nn, f, f), M = sub2(model.Mnn, nn, f, f);
    if (!M.some((v) => v)) throw new BdfError(`${label}: the mass matrix is zero (MAT1 RHO, NSM, CONM2 or CMASS1 needed for modes)`);
    const eg = eigrlOf(model, sc, msgs, label);
    let shift = 0;
    if (part.mechanisms.length) {
      let tk = 0, tm = 0; for (let i = 0; i < nf; i++) { tk += K[i * nf + i]; tm += M[i * nf + i]; }
      shift = 1e-6 * tk / Math.max(tm, 1e-300);
    }
    const Ks = Float64Array.from(K, (v, i) => v + shift * M[i]);
    const ch = LA.cholesky(Ks, nf);
    if (!ch.ok) throw new BdfError(`${label}: K is singular in directions without mass (massless mechanism); check the SPCs`);
    const Li = LA.triInvLower(ch.L, nf), C = LA.congruence(Li, M, nf);
    const { values: mu, vectors: Y } = LA.eigSym(C, nf);
    let mumax = 0; for (const x of mu) mumax = Math.max(mumax, x);
    const keep = [...mu.keys()].filter((k) => mu[k] > 1e-12 * Math.max(mumax, 1e-300));
    let lam = keep.map((k) => 1 / mu[k] - shift);
    let Phi = keep.map((k) => { const y = Array.from({ length: nf }, (_, i) => Y[i * nf + k]); const phi = new Float64Array(nf); for (let i = 0; i < nf; i++) { let t = 0; for (let j = i; j < nf; j++) t += Li[j * nf + i] * y[j]; phi[i] = t; } return phi; });
    const order = [...lam.keys()].sort((a, b) => lam[a] - lam[b]);
    lam = order.map((i) => lam[i]); Phi = order.map((i) => Phi[i]);
    const lmax = Math.max(...lam.map(Math.abs), 1e-300);
    lam = lam.map((l) => (Math.abs(l) < 1e-9 * lmax ? 0 : l));
    const freq = lam.map((l) => Math.sqrt(Math.abs(l)) / (2 * Math.PI));
    const sel = select(freq, eg.v1, eg.v2, eg.nd, 20);
    if (eg.nd == null && eg.v2 == null && freq.length > 20) msgs.info(`${label}: EIGRL without ND or V2, the first 20 modes are kept.`);
    return eigenOutput(model, sc, part, sel.map((i) => lam[i]), sel.map((i) => Phi[i]), K, M, eg.norm, "MODES");
  }

  function buckling(model, sc, ref, msgs) {
    const label = `Subcase ${sc.id}`;
    if (!ref || ref.analysis !== "STATICS" || !ref.ok) throw new BdfError(`${label}: buckling needs a successful static subcase (STATSUB)`);
    const part = new Partition(model, sc.get("SPC"), new Map(), msgs, label);
    const f = part.f, nf = f.length, nn = model.nDofs.length, n = model.ng;
    const KdG = new Float64Array(n * n);
    const forces = new Map(ref.elements.map((r) => [r.eid, r]));
    let any = false;
    for (const [eid, e] of model.elements) {
      const N = e.kind !== "CROD" ? forces.get(eid).N_A : forces.get(eid).N_B;
      if (N) any = true;
      const kg = rtkr(e.R, e.kd(N));
      for (let i = 0; i < 12; i++) for (let j = 0; j < 12; j++) KdG[e.gdof[i] * n + e.gdof[j]] += kg[i * 12 + j];
    }
    if (!any) throw new BdfError(`${label}: the static subcase ${ref.id} has no axial force, the differential stiffness is zero`);
    const Kd = sub2(model.reduceMpc(KdG), nn, f, f), K = sub2(model.Knn, nn, f, f), M = sub2(model.Mnn, nn, f, f);
    const ch = LA.cholesky(K, nf);
    if (!ch.ok) throw new BdfError(`${label}: K is not positive definite`);
    const Li = LA.triInvLower(ch.L, nf), C = LA.congruence(Li, Kd, nf);
    const { values: mu, vectors: Y } = LA.eigSym(C, nf);
    let mumax = 0; for (const x of mu) mumax = Math.max(mumax, Math.abs(x));
    const keep = [...mu.keys()].filter((k) => Math.abs(mu[k]) > 1e-12 * Math.max(mumax, 1e-300));
    let lam = keep.map((k) => -1 / mu[k]);
    let Phi = keep.map((k) => { const phi = new Float64Array(nf); for (let i = 0; i < nf; i++) { let t = 0; for (let j = i; j < nf; j++) t += Li[j * nf + i] * Y[j * nf + k]; phi[i] = t; } return phi; });
    const order = [...lam.keys()].sort((a, b) => Math.abs(lam[a]) - Math.abs(lam[b]));
    lam = order.map((i) => lam[i]); Phi = order.map((i) => Phi[i]);
    const eg = eigrlOf(model, sc, msgs, label);
    const sel = select(lam, eg.v1, eg.v2, eg.nd, 10);
    const out = eigenOutput(model, sc, part, sel.map((i) => lam[i]), sel.map((i) => Phi[i]), K, M, "MAX", "BUCK");
    out.statsub = ref.id;
    return out;
  }

  function eigenOutput(model, sc, part, lam, Phi, K, M, norm, analysis) {
    const nn = model.nDofs.length, nf = part.f.length, modesOut = [], table = [];
    for (let k = 0; k < lam.length; k++) {
      const phi = Float64Array.from(Phi[k]);
      const toG = (ph) => { const un = new Float64Array(nn); part.f.forEach((d, i) => { un[d] = ph[i]; }); return model.expandMpc(un); };
      if (norm === "MAX" || analysis === "BUCK") {
        const ug = toG(phi);
        let im = 0; for (let i = 0; i < ug.length; i++) if (Math.abs(ug[i]) > Math.abs(ug[im])) im = i;
        const sdiv = ug[im];
        for (let i = 0; i < nf; i++) phi[i] /= sdiv;
      } else {
        const gm = generalized(null, M, nf, phi);
        const sdiv = gm > 0 ? Math.sqrt(gm) : 1;
        for (let i = 0; i < nf; i++) phi[i] /= sdiv;
      }
      const ug = toG(phi);
      const gmass = generalized(null, M, nf, phi), gstiff = generalized(null, K, nf, phi);
      const w = Math.sqrt(Math.abs(lam[k]));
      table.push({ mode: k + 1, eigenvalue: lam[k], radians: w, cycles: w / (2 * Math.PI), genmass: gmass, genstiff: gstiff });
      modesOut.push({ mode: k + 1, ug, u0: gToBasic(model, ug), elements: recoverElements(model, ug, false, k < 12) });
    }
    return { id: sc.id, analysis, label: sc.get("LABEL") || sc.get("SUBTITLE") || "", spc: sc.get("SPC"), method: sc.get("METHOD"),
      ok: true, n_f: nf, n_s: part.s.length, autospc: part.autospc, mechanisms: part.mechanisms, spc_by_grid: spcByGridStr(part),
      eigen: table, modes: modesOut, loads: [] };
  }

  // ======================================================================= 6. output (output.py)
  function g6(v) { if (v === 0) return "0"; const a = Math.abs(v); if (a >= 1e-4 && a < 1e6) return String(+v.toPrecision(6)); return expE(v, 5).replace(/E\+?(-?)0*(\d)/, "e$1$2"); }
  function expE(v, p = 6) {
    v = +v + 0;
    if (!Number.isFinite(v)) return String(v);
    let s = v.toExponential(p);
    const m = /^(-?[\d.]+)e([+-])(\d+)$/.exec(s);
    return m ? `${m[1]}E${m[2]}${m[3].padStart(2, "0")}` : s;
  }
  const E14 = (v) => (v === 0 || Object.is(v, -0) ? "0.0".padStart(14) : expE(v, 6).padStart(14));
  const pad = (s, n) => String(s).padStart(n);

  function dispTable(L, title, model, ug) {
    L.push(" ".repeat(40) + title);
    L.push(pad("POINT ID.", 10) + pad("TYPE", 6) + COMP.map((c) => pad(c, 14)).join(""));
    for (const gid of model.gids) { const o = model.nodes.get(gid).gdof; L.push(pad(gid, 10) + pad("G", 6) + [0, 1, 2, 3, 4, 5].map((i) => E14(ug[o + i])).join("")); }
  }
  function f06(result, model, raw) {
    const L = [], c = result.model.counts;
    L.push("=".repeat(112));
    L.push(` BDF solver ${VERSION} - Nastran-like solver (JavaScript port of pycofe / CoFE)   ${result.title || ""}`);
    L.push("=".repeat(112));
    L.push(` grids ${c.grids}   line elements ${c.elements}   mass elements ${c.masses}   RBE2 ${c.rbe2}   g-set ${c.dof}   mass formulation: ${model.coupledMass ? "coupled" : "lumped"}`);
    for (const sc of raw) {
      L.push("");
      L.push(` SUBCASE ${sc.id}   ${sc.analysis}   ${sc.label || ""}`);
      L.push("-".repeat(112));
      if (!sc.ok) { L.push(" *** no results (see messages) ***"); continue; }
      L.push(` f-set = ${sc.n_f}   s-set = ${sc.n_s}` + (sc.analysis === "STATICS" ? `   EPSILON = ${expE(sc.epsilon, 3)}` : ""));
      if (sc.analysis === "STATICS") {
        L.push(` strain energy: 1/2 u.K.u = ${expE(sc.energy, 6)}   exact (internal forces) = ${expE(sc.energy_exact, 6)}`);
        L.push("");
        dispTable(L, "D I S P L A C E M E N T   V E C T O R", model, sc.ug);
        L.push("");
        L.push(" ".repeat(30) + "F O R C E S   O F   S I N G L E - P O I N T   C O N S T R A I N T");
        L.push(pad("POINT ID.", 10) + pad("TYPE", 6) + COMP.map((x) => pad(x, 14)).join(""));
        for (const gid of model.gids) {
          const o = model.nodes.get(gid).gdof, q = [0, 1, 2, 3, 4, 5].map((i) => sc.qg[o + i]);
          if (q.some((v) => v)) L.push(pad(gid, 10) + pad("G", 6) + q.map(E14).join(""));
        }
        elementTables(L, sc.elements);
        L.push("");
        L.push(" EQUILIBRIUM (basic system, moments about the origin)" + ["FX", "FY", "FZ", "MX", "MY", "MZ"].map((x) => pad(x, 14)).join(""));
        L.push(" " + "applied loads".padEnd(53) + sc.applied.map(E14).join(""));
        L.push(" " + "SPC forces".padEnd(53) + sc.reactions.map(E14).join(""));
        L.push(" " + "sum".padEnd(53) + sc.applied.map((v, i) => E14(v + sc.reactions[i])).join(""));
      } else {
        if (sc.analysis === "BUCK") L.push(` reference static subcase (STATSUB) = ${sc.statsub}`);
        L.push("");
        L.push(" ".repeat(46) + "R E A L   E I G E N V A L U E S");
        L.push(pad("MODE", 7) + pad("EXTRACTION", 14) + pad("EIGENVALUE", 16) + pad("RADIANS", 19) + pad("CYCLES", 19) + pad("GENERALIZED", 21) + pad("GENERALIZED", 20));
        L.push(pad("NO.", 7) + pad("ORDER", 14) + " ".repeat(54) + pad("MASS", 21) + pad("STIFFNESS", 20));
        for (const t of sc.eigen) L.push(pad(t.mode, 9) + pad(t.mode, 10) + [t.eigenvalue, t.radians, t.cycles, t.genmass, t.genstiff].map((v) => pad(expE(v, 6), 19)).join(""));
        for (const md of sc.modes) {
          const t = sc.eigen[md.mode - 1];
          L.push("");
          L.push(`      EIGENVALUE = ${expE(t.eigenvalue, 6)}` + (sc.analysis === "MODES" ? `   CYCLES = ${expE(t.cycles, 6)}` : ""));
          dispTable(L, `R E A L   E I G E N V E C T O R   N O .   ${md.mode}`, model, md.ug);
        }
      }
    }
    L.push("");
    L.push(" Sign conventions (Nastran): M1 = E I1 v'', M2 = E I2 w'', V = -dM/dx, axial force > 0 in tension,");
    L.push(" bar stress at point (y, z) = -M1 y/I1 - M2 z/I2 (+ axial).");
    return L.join("\n");
  }
  function elementTables(L, elems) {
    const bars = elems.filter((e) => e.type === "CBAR" || e.type === "CBEAM"), rods = elems.filter((e) => e.type === "CROD");
    if (bars.length) {
      L.push("");
      L.push(" ".repeat(33) + "F O R C E S   I N   B A R   E L E M E N T S         ( C B A R / C B E A M )");
      L.push(pad("ELEMENT", 9) + pad("BEND-MOMENT END-A", 26) + pad("BEND-MOMENT END-B", 29) + pad("- SHEAR -", 25) + pad("AXIAL", 19));
      L.push(pad("ID.", 8) + pad("PLANE 1", 15) + pad("PLANE 2", 14) + pad("PLANE 1", 15) + pad("PLANE 2", 14) + pad("PLANE 1", 15) + pad("PLANE 2", 14) + pad("FORCE", 14) + pad("TORQUE", 14));
      for (const e of bars) L.push(pad(e.eid, 8) + ["M1_A", "M2_A", "M1_B", "M2_B", "V1_A", "V2_A", "N_A", "T_B"].map((k) => E14(e[k])).join(""));
      L.push("");
      L.push(" ".repeat(33) + "S T R E S S E S   I N   B A R   E L E M E N T S          ( C B A R / C B E A M )");
      L.push(pad("ELEMENT", 9) + ["SA1", "SA2", "SA3", "SA4", "AXIAL", "SA-MAX", "SA-MIN"].map((x) => pad(x, 14)).join(""));
      L.push(pad("ID.", 8) + pad("SB1", 15) + ["SB2", "SB3", "SB4", "STRESS", "SB-MAX", "SB-MIN"].map((x) => pad(x, 14)).join(""));
      for (const e of bars) {
        const sa = [...e.S_A, 0, 0, 0, 0].slice(0, 4), sb = [...e.S_B, 0, 0, 0, 0].slice(0, 4);
        L.push(pad(e.eid, 8) + sa.map(E14).join("") + E14(e.axial) + E14(e.smax_A) + E14(e.smin_A));
        L.push(" ".repeat(8) + sb.map(E14).join("") + " ".repeat(14) + E14(e.smax_B) + E14(e.smin_B));
      }
    }
    if (rods.length) {
      L.push("");
      L.push(" ".repeat(33) + "F O R C E S   A N D   S T R E S S E S   I N   R O D   E L E M E N T S   ( C R O D )");
      L.push(pad("ELEMENT", 9) + pad("AXIAL FORCE", 16) + pad("TORQUE", 14) + pad("AXIAL STRESS", 16) + pad("TORSIONAL STRESS", 19));
      for (const e of rods) L.push(pad(e.eid, 8) + E14(e.N_B) + E14(e.T_B) + pad(expE(e.axial_stress, 6), 16) + pad(expE(e.torsional_stress, 6), 19));
    }
  }

  const ELEM_KEYS = ["eid", "type", "ga", "gb", "N_A", "N_B", "T_A", "T_B", "M1_A", "M1_B", "M2_A", "M2_B", "V1_A", "V1_B", "V2_A", "V2_B", "axial", "smax_A", "smin_A", "smax_B", "smin_B", "energy"];
  function elemJson(e) {
    const o = {};
    for (const k of ELEM_KEYS) if (k in e) o[k] = e[k];
    o.sax_A = e.axial;
    o.stress = e.type === "CROD" ? "axial" : (e.S_A && e.S_A.length ? "axial+bending" : "axial only (no C/D/E/F points)");
    o.S_A = e.S_A || []; o.S_B = e.S_B || [];
    if (e.type === "CROD") { o.axial_stress = e.axial_stress; o.torsional_stress = e.torsional_stress; }
    return o;
  }
  function fieldsJson(elems) {
    const out = {};
    for (const e of elems) if (e.fields) {
      const f = e.fields, o = {};
      for (const k of Object.keys(f)) o[k] = typeof f[k] === "number" ? f[k] : Array.from(f[k], (x) => (Array.isArray(x) ? x : x));
      out[String(e.eid)] = o;
    }
    return out;
  }
  const rows = (model, mat) => model.gids.map((g, i) => [g, ...Array.from(mat[i])]);
  function gRows(model, ug) { return model.gids.map((g) => { const o = model.nodes.get(g).gdof; return [g, ug[o], ug[o + 1], ug[o + 2], ug[o + 3], ug[o + 4], ug[o + 5]]; }); }

  function subcaseJson(model, sc) {
    const base = {};
    for (const k of ["id", "analysis", "label", "spc", "load", "method", "ok", "n_f", "n_s", "autospc", "mechanisms", "spc_by_grid", "loads", "statsub"]) if (k in sc) base[k] = sc[k];
    if (!sc.ok) return base;
    if (sc.analysis === "STATICS") {
      const spcf = [];
      for (const g of model.gids) { const o = model.nodes.get(g).gdof, q = [0, 1, 2, 3, 4, 5].map((i) => sc.qg[o + i]); if (q.some((v) => v)) spcf.push([g, ...q]); }
      Object.assign(base, { epsilon: sc.epsilon, energy: sc.energy, energy_exact: sc.energy_exact, disp: gRows(model, sc.ug), disp0: rows(model, sc.u0),
        spcf, applied: sc.applied, reactions: sc.reactions, eforces: sc.elements.map(elemJson), fields: fieldsJson(sc.elements) });
    } else {
      base.eigen = sc.eigen;
      base.modes = sc.modes.map((md) => ({ mode: md.mode, disp: gRows(model, md.ug), disp0: rows(model, md.u0), eforces: md.elements.map(elemJson), fields: fieldsJson(md.elements) }));
    }
    return base;
  }

  function totalMass(model) {
    const n = model.ng, acc = zeros(n);
    for (const g of model.gids) { const nd = model.nodes.get(g), a = mv(nd.Tg0, [1, 0, 0]); for (let i = 0; i < 3; i++) acc[nd.gdof + i] = a[i]; }
    let s = 0; for (let i = 0; i < n; i++) { if (!acc[i]) continue; for (let j = 0; j < n; j++) s += acc[i] * model.Mgg[i * n + j] * acc[j]; }
    return s;
  }
  function modelJson(model) {
    const xyz = model.gids.map((g) => model.nodes.get(g).x0);
    const ptp = (k) => { let mn = Infinity, mx = -Infinity; for (const p of xyz) { mn = Math.min(mn, p[k]); mx = Math.max(mx, p[k]); } return xyz.length ? mx - mn : 0; };
    const span = model.gids.length > 1 ? Math.max(ptp(0), ptp(1), ptp(2)) : 1;
    const tol = 1e-6 * Math.max(span, 1e-30);
    let plane = null;
    for (const [k, name] of [[2, "XY"], [1, "XZ"], [0, "YZ"]]) if (ptp(k) <= tol) { plane = name; break; }
    const coinc = [];
    if (xyz.length <= 5000) {
      const order = [...xyz.keys()].sort((a, b) => xyz[a][0] - xyz[b][0] || xyz[a][1] - xyz[b][1] || xyz[a][2] - xyz[b][2]);
      for (let i = 0; i < order.length - 1; i++) {
        const a = order[i];
        for (let j = i + 1; j < order.length && xyz[order[j]][0] - xyz[a][0] < tol; j++)
          if (norm(sub(xyz[a], xyz[order[j]])) < tol) coinc.push([model.gids[a], model.gids[order[j]]]);
      }
    }
    const props = [...model.barProps.values()].map((p) => ({ pid: p.pid, card: p.src, mid: p.mid, A: p.A, I1: p.I1, I2: p.I2, J: p.J, K1: p.K1, K2: p.K2, pts: p.pts.length, dims: p.dims }))
      .concat([...model.prod.values()].map((p) => ({ pid: p.pid, card: "PROD", mid: p.mid, A: p.A, J: p.J })));
    const elements = [...model.elements.keys()].sort((a, b) => a - b).map((eid) => {
      const e = model.elements.get(eid);
      return { eid, type: e.kind, pid: e.pid, ga: e.ga, gb: e.gb, L: e.L, ex: e.Te0[0], ey: e.Te0[1], ez: e.Te0[2], A: e.A, I1: e.I1, I2: e.I2, J: e.J, E: e.E, rel: e.rel, mpl: e.mpl, pts: e.kind === "CROD" ? 0 : e.p.pts.length };
    });
    const masses = [...model.masses.keys()].sort((a, b) => a - b).map((eid) => { const m = model.masses.get(eid); return { eid, type: m.kind, g: m.kind === "CONM2" ? m.g : m.g1, mass: m.mass || 0 }; });
    return {
      grids: model.gids.map((g) => [g, ...model.nodes.get(g).x0]),
      cd: Object.fromEntries(model.gids.filter((g) => model.nodes.get(g).cd).map((g) => [String(g), model.nodes.get(g).cd])),
      cp: Object.fromEntries(model.gids.filter((g) => model.nodes.get(g).cp).map((g) => [String(g), model.nodes.get(g).cp])),
      elements, masses, rbe2: model.rbe2.map((r) => ({ eid: r.eid, gn: r.gn, gms: r.gms, cm: r.cm.join("") })),
      props, mats: [...model.mats.values()].map((m) => ({ mid: m.mid, E: m.E, G: m.G, nu: m.nu, rho: m.rho })),
      coords: [...model.coords.values()].filter((c) => c.cid).map((c) => ({ cid: c.cid, kind: c.kind, rid: c.rid, origin: c.origin })),
      sets: { spc: [...new Set([...model.spc.keys(), ...model.spcadd.keys()])].sort((a, b) => a - b), load: [...new Set([...model.forces.keys(), ...model.eloads.keys(), ...model.grav.keys(), ...model.loadCombos.keys()])].sort((a, b) => a - b), eigrl: [...model.eigrl.keys()] },
      params: Object.fromEntries(model.params), plane, span, coincident: coinc,
      counts: { grids: model.gids.length, elements: model.elements.size, masses: model.masses.size, rbe2: model.rbe2.length, dof: model.ng },
      mass: { total: totalMass(model), coupled: !!model.coupledMass },
    };
  }

  // ======================================================================= 7. driver (api.py)
  function buildModel(text, resolver = null, msgs = new Messages()) {
    const [execl, kase, bulk] = readDeck(text, msgs, resolver);
    const sol = readSol(execl);
    const [glob, subcases] = readCaseControl(kase, sol, msgs);
    const model = new Model(msgs);
    model.readCards(bulkCards(bulk));
    if (!msgs.hasError) model.preprocess();
    if (!msgs.hasError) model.assemble();
    return { model, subcases, sol, title: glob.get("TITLE", ""), msgs };
  }
  function defaults(model, subcases, msgs) {
    for (const sc of subcases) {
      const spcSets = new Set([...model.spc.keys(), ...model.spcadd.keys()]);
      if (sc.get("SPC") == null && spcSets.size === 1) { sc.values.SPC = [...spcSets][0]; msgs.info(`Subcase ${sc.id}: no SPC = in Case Control, using the only SPC set (${sc.get("SPC")}).`); }
      if (sc.get("ANALYSIS") === "STATICS" && sc.get("LOAD") == null) {
        const sets = new Set([...model.forces.keys(), ...model.eloads.keys(), ...model.grav.keys(), ...model.loadCombos.keys()]);
        if (sets.size === 1) { sc.values.LOAD = [...sets][0]; msgs.info(`Subcase ${sc.id}: no LOAD = in Case Control, using the only load set (${sc.get("LOAD")}).`); }
      }
      if (["MODES", "BUCK"].includes(sc.get("ANALYSIS")) && sc.get("METHOD") == null && model.eigrl.size === 1) sc.values.METHOD = [...model.eigrl.keys()][0];
    }
  }

  function run(text, opts = {}) {
    const msgs = new Messages(), t0 = Date.now();
    const out = { version: VERSION, ok: false, messages: msgs.items };
    try {
      const { model, subcases, sol, title } = buildModel(text, opts.resolver || null, msgs);
      out.title = title; out.sol = sol;
      if (msgs.hasError) return out;
      out.model = modelJson(model);
      if (out.model.coincident.length) msgs.warn(`${out.model.coincident.length} pair(s) of coincident grids, e.g. [${out.model.coincident[0].join(", ")}]: equivalence them if they should be connected.`);
      const used = new Set();
      for (const e of model.elements.values()) { used.add(e.ga); used.add(e.gb); }
      for (const r of model.rbe2) { used.add(r.gn); r.gms.forEach((g) => used.add(g)); }
      for (const m of model.masses.values()) { used.add(m.g); used.add(m.g1); }
      const free = model.gids.filter((g) => !used.has(g));
      if (free.length) msgs.warn(`${free.length} grid(s) not connected to any element (e.g. [${free.slice(0, 5).join(", ")}]).`);
      out.freeGrids = free;
      defaults(model, subcases, msgs);
      const results = new Map(), raw = [];
      const ordered = [...subcases].sort((a, b) => (a.get("ANALYSIS") === "BUCK") - (b.get("ANALYSIS") === "BUCK"));
      for (const sc of ordered) {
        let r;
        try {
          if (sc.get("ANALYSIS") === "STATICS") r = statics(model, sc, msgs);
          else if (sc.get("ANALYSIS") === "MODES") r = modes(model, sc, msgs);
          else {
            let ref = sc.get("STATSUB");
            if (ref == null) {          // the static subcase just before it (Nastran), else the first one
              const k = subcases.indexOf(sc), before = subcases.slice(0, k).filter((s) => s.get("ANALYSIS") === "STATICS"), st = subcases.filter((s) => s.get("ANALYSIS") === "STATICS");
              ref = before.length ? before[before.length - 1].id : st.length ? st[0].id : null;
            }
            r = buckling(model, sc, results.get(ref), msgs);
          }
        } catch (err) {
          if (!(err instanceof BdfError)) throw err;
          msgs.error(err.message);
          r = { id: sc.id, analysis: sc.get("ANALYSIS"), label: sc.get("LABEL") || "", ok: false, spc: sc.get("SPC"), load: sc.get("LOAD"), mechanisms: err.mechanisms || [], autospc: [], spc_by_grid: {}, loads: [] };
        }
        results.set(sc.id, r); raw.push(r);
      }
      raw.sort((a, b) => a.id - b.id);
      out.report = f06(out, model, raw);
      out.subcases = raw.map((r) => subcaseJson(model, r));
      out.ok = !msgs.hasError && raw.every((r) => r.ok);
      if (opts.raw) { out._model = model; out._raw = raw; }
    } catch (err) {
      if (err instanceof BdfError) msgs.error(err.message);
      else msgs.error(`Unexpected error: ${err.name}: ${err.message}`);
    }
    out.messages = msgs.items;
    out.time_ms = Date.now() - t0;
    return out;
  }

  return { run, buildModel, VERSION, BdfError, readDeck, bulkCards, readCaseControl, CoordSys, beamMatrices, toReal, toInt, components };
})();
if (typeof module !== "undefined") module.exports = BDFEngine;
