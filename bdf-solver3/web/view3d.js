/* BDFView3D - WebGL viewer for line models (bars, beams, rods) with results along the elements.
 *
 *   const V = BDFView3D.create(container, { onPick, onHover })
 *   V.setScene({ grids: [{ id, p, d }], lines: [{ eid, type, pts, disp, vals, color }], spc: [{ id, p, comps }],
 *                loads: [{ p, vec, kind }], dist: [{ xa, xb, pa, pb }], masses: [{ id, p }], rbe2: [{ a, b: [...] }], span, plane })
 *   V.setStyle({ deform, phase, ghost, grids, gridLabels, elemLabels, symbols, width, range: { lo, hi }, bands, legend: { title, unit }, caption })
 *   V.view("iso" | "xy" | "xz" | "yz" | "-xy" ...); V.fit(); V.highlight({ grids, elems }); V.animate(on, kind); V.canvas(W, H) -> canvas
 *
 * Elements are thick screen-space lines drawn through their output points, coloured by a value with a banded
 * spectrum (like a fringe plot); symbols (SPC, loads, masses, RBE2) and labels go on a 2D overlay.
 * Orthographic camera. Mouse: left drag = rotate, right or Shift+left drag = pan, wheel = zoom at the cursor,
 * click = pick (grid, else element with the value at that point). Double-click = fit.
 */
const BDFView3D = (() => {
  "use strict";

  const VS_LINE = `
attribute vec3 a_p0, a_d0, a_p1, a_d1, a_col; attribute float a_side, a_end, a_val;
uniform mat3 u_R; uniform vec3 u_t; uniform vec2 u_sc, u_px; uniform float u_zs, u_def, u_w;
varying float v_val; varying vec3 v_col;
void main() {
  vec3 v0 = u_R * (a_p0 + u_def * a_d0 - u_t), v1 = u_R * (a_p1 + u_def * a_d1 - u_t);
  vec2 s0 = v0.xy * u_sc, s1 = v1.xy * u_sc;
  vec2 dp = (s1 - s0) / u_px; float L = length(dp);
  vec2 dir = L > 1e-6 ? dp / L : vec2(1.0, 0.0);
  vec2 n = vec2(-dir.y, dir.x);
  vec3 v = a_end < 0.5 ? v0 : v1; vec2 s = a_end < 0.5 ? s0 : s1;
  gl_Position = vec4(s + n * a_side * u_w * 0.5 * u_px, -v.z * u_zs, 1.0);
  v_val = a_val; v_col = a_col;
}`;
  const FS_LINE = `
precision mediump float;
varying float v_val; varying vec3 v_col;
uniform sampler2D u_cmap; uniform vec2 u_rng; uniform vec4 u_flat; uniform float u_fringe;
void main() {
  vec3 c = v_col;
  if (u_flat.a > 0.0) c = u_flat.rgb;
  else if (u_fringe > 0.5 && v_val > -1e29) {
    float t = clamp((v_val - u_rng.x) / max(u_rng.y - u_rng.x, 1e-30), 0.0, 0.9999);
    c = texture2D(u_cmap, vec2(t, 0.5)).rgb;
  }
  gl_FragColor = vec4(c, u_flat.a > 0.0 ? u_flat.a : 1.0);
}`;
  const VS_PT = `
attribute vec3 a_p, a_d, a_col;
uniform mat3 u_R; uniform vec3 u_t; uniform vec2 u_sc; uniform float u_zs, u_def, u_ps;
varying vec3 v_col;
void main() { vec3 v = u_R * (a_p + u_def * a_d - u_t); gl_Position = vec4(v.xy * u_sc, -v.z * u_zs - 0.002, 1.0); gl_PointSize = u_ps; v_col = a_col; }`;
  const FS_PT = `
precision mediump float; varying vec3 v_col;
void main() { vec2 q = gl_PointCoord - 0.5; float r = length(q); if (r > 0.5) discard; gl_FragColor = vec4(r > 0.36 ? v_col * 0.55 : v_col, 1.0); }`;

  // Nastran/Patran-like spectrum, blue -> red
  const SPECTRUM = [[0, 0, 200], [0, 90, 255], [0, 200, 255], [0, 230, 140], [80, 220, 0], [200, 235, 0], [255, 200, 0], [255, 120, 0], [235, 30, 0]];
  function spectrum(t) {
    const x = Math.min(Math.max(t, 0), 1) * (SPECTRUM.length - 1), i = Math.min(Math.floor(x), SPECTRUM.length - 2), f = x - i;
    return SPECTRUM[i].map((c, k) => Math.round(c + (SPECTRUM[i + 1][k] - c) * f));
  }
  const css = (c) => `rgb(${c[0]},${c[1]},${c[2]})`;
  const fmt = (v) => (v === 0 ? "0" : Math.abs(v) >= 1e-3 && Math.abs(v) < 1e5 ? String(+v.toPrecision(4)) : v.toExponential(3).replace("e+", "e"));

  // 3x3 helpers (row-major arrays of rows)
  const mmul = (A, B) => A.map((r) => [0, 1, 2].map((j) => r[0] * B[0][j] + r[1] * B[1][j] + r[2] * B[2][j]));
  const rot = (axis, a) => {
    const c = Math.cos(a), s = Math.sin(a), [x, y, z] = axis;
    return [[c + x * x * (1 - c), x * y * (1 - c) - z * s, x * z * (1 - c) + y * s], [y * x * (1 - c) + z * s, c + y * y * (1 - c), y * z * (1 - c) - x * s], [z * x * (1 - c) - y * s, z * y * (1 - c) + x * s, c + z * z * (1 - c)]];
  };
  const nrm = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
  const crs = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  function lookR(eye, up) {
    const z = nrm(eye); let x = crs(up, z);
    if (Math.hypot(...x) < 1e-6) x = crs([0, 1, 0], z);
    x = nrm(x); const y = crs(z, x);
    return [x, y, z];
  }

  function create(host, opts = {}) {
    host.style.position = host.style.position || "relative";
    const glc = document.createElement("canvas"), ov = document.createElement("canvas");
    for (const c of [glc, ov]) { c.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block"; host.appendChild(c); }
    ov.style.pointerEvents = "none";
    const gl = glc.getContext("webgl", { antialias: true, preserveDrawingBuffer: true, alpha: false });
    if (!gl) { host.innerHTML = '<div style="padding:24px">WebGL is not available in this browser: the 3D view is disabled.</div>'; return null; }
    const u32 = gl.getExtension("OES_element_index_uint");

    function prog(vs, fs) {
      const p = gl.createProgram();
      for (const [t, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
        const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
        gl.attachShader(p, s);
      }
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      const loc = {}, n = gl.getProgramParameter(p, gl.ACTIVE_ATTRIBUTES), m = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
      for (let i = 0; i < n; i++) { const a = gl.getActiveAttrib(p, i); loc[a.name] = gl.getAttribLocation(p, a.name); }
      for (let i = 0; i < m; i++) { const a = gl.getActiveUniform(p, i); loc[a.name] = gl.getUniformLocation(p, a.name); }
      return { p, loc };
    }
    const PL = prog(VS_LINE, FS_LINE), PP = prog(VS_PT, FS_PT);
    const lineBuf = gl.createBuffer(), lineIdx = gl.createBuffer(), ptBuf = gl.createBuffer(), tex = gl.createTexture();

    let S = { grids: [], lines: [], spc: [], loads: [], dist: [], masses: [], rbe2: [], span: 1 };
    let st = { deform: 0, phase: 1, ghost: true, grids: true, gridLabels: false, elemLabels: false, symbols: true, width: 4, range: null, bands: 12, legend: null, caption: "", fringe: true };
    let cam = { R: lookR([0, 0, 1], [0, 1, 0]), t: [0, 0, 0], h: 1 };
    let nIdx = 0, ranges = new Map(), hl = { grids: new Set(), elems: new Set() }, picked = null, measure = [], anim = null;
    let W = 1, H = 1, dpr = 1;
    const gpos = new Map();

    // ------------------------------------------------------------- buffers
    function upload() {
      gpos.clear();
      for (const g of S.grids) gpos.set(g.id, g);
      let nseg = 0;
      for (const l of S.lines) nseg += Math.max(0, l.pts.length - 1);
      const F = 18, data = new Float32Array(nseg * 4 * F), idx = u32 && nseg * 4 > 65535 ? new Uint32Array(nseg * 6) : new Uint16Array(nseg * 6);
      let v = 0, k = 0, seg = 0;
      ranges = new Map();
      const zero = [0, 0, 0];
      for (const l of S.lines) {
        const start = seg;
        for (let i = 0; i + 1 < l.pts.length; i++) {
          const p0 = l.pts[i], p1 = l.pts[i + 1], d0 = l.disp ? l.disp[i] : zero, d1 = l.disp ? l.disp[i + 1] : zero;
          const a = l.vals ? l.vals[i] : -1e30, b = l.vals ? l.vals[i + 1] : -1e30, col = l.color || [0.6, 0.65, 0.72];
          for (const [side, end] of [[-1, 0], [1, 0], [-1, 1], [1, 1]]) {
            const o = v * F;
            data.set(p0, o); data.set(d0, o + 3); data.set(p1, o + 6); data.set(d1, o + 9);
            data[o + 12] = side; data[o + 13] = end; data[o + 14] = end ? (Number.isFinite(b) ? b : -1e30) : (Number.isFinite(a) ? a : -1e30); data.set(col, o + 15);
            v++;
          }
          const b0 = v - 4;
          idx.set([b0, b0 + 1, b0 + 2, b0 + 1, b0 + 3, b0 + 2], k); k += 6; seg++;
        }
        ranges.set(l.eid, [start * 6, (seg - start) * 6]);
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, lineBuf); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, lineIdx); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
      nIdx = k; S._idx32 = idx instanceof Uint32Array;
      uploadPoints();
    }
    function uploadPoints() {
      const data = new Float32Array(S.grids.length * 9);
      S.grids.forEach((g, i) => {
        data.set(g.p, i * 9); data.set(g.d || [0, 0, 0], i * 9 + 3);
        data.set(hl.grids.has(g.id) ? [1, 0.55, 0.1] : g.color || [0.86, 0.88, 0.92], i * 9 + 6);
      });
      gl.bindBuffer(gl.ARRAY_BUFFER, ptBuf); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    }
    function uploadCmap() {
      const n = Math.max(2, st.bands || 12), px = new Uint8Array(n * 4);
      for (let i = 0; i < n; i++) { const c = spectrum((i + 0.5) / n); px.set([c[0], c[1], c[2], 255], i * 4); }
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, n, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
      for (const [p, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, p, v);
    }

    // ------------------------------------------------------------- camera
    const def = () => st.deform * st.phase;
    const dpos = (p, d, k = def()) => (d ? [p[0] + k * d[0], p[1] + k * d[1], p[2] + k * d[2]] : p);
    function project(p) {      // -> CSS pixels
      const R = cam.R, q = [p[0] - cam.t[0], p[1] - cam.t[1], p[2] - cam.t[2]];
      const vx = R[0][0] * q[0] + R[0][1] * q[1] + R[0][2] * q[2], vy = R[1][0] * q[0] + R[1][1] * q[1] + R[1][2] * q[2], vz = R[2][0] * q[0] + R[2][1] * q[1] + R[2][2] * q[2];
      const sx = vx / (cam.h * W / H), sy = vy / cam.h;
      return [(sx + 1) * W / 2, (1 - sy) * H / 2, vz];
    }
    const screenDir = (v) => { const R = cam.R; return [R[0][0] * v[0] + R[0][1] * v[1] + R[0][2] * v[2], -(R[1][0] * v[0] + R[1][1] * v[1] + R[1][2] * v[2])]; };
    function bounds(withDef = true) {
      let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      const add = (p) => { for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], p[i]); hi[i] = Math.max(hi[i], p[i]); } };
      for (const g of S.grids) { add(g.p); if (withDef && g.d) add(dpos(g.p, g.d, st.deform)); }
      for (const l of S.lines) for (let i = 0; i < l.pts.length; i += 4) if (withDef && l.disp) add(dpos(l.pts[i], l.disp[i], st.deform));
      if (!Number.isFinite(lo[0])) { lo = [-1, -1, -1]; hi = [1, 1, 1]; }
      return { lo, hi, c: lo.map((v, i) => (v + hi[i]) / 2), r: Math.max(Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2, 1e-9) };
    }
    let pendingFit = false;
    function fit() {
      resize();
      if (host.clientWidth < 30 || host.clientHeight < 30) { pendingFit = true; return; }      // hidden tab: fit when shown
      pendingFit = false;
      const b = bounds();
      cam.t = b.c;
      // extent in view coordinates of the bounding box corners
      let mx = 0, my = 0;
      for (const i of [0, 1]) for (const j of [0, 1]) for (const k of [0, 1]) {
        const p = [i ? b.hi[0] : b.lo[0], j ? b.hi[1] : b.lo[1], k ? b.hi[2] : b.lo[2]].map((v, q) => v - b.c[q]);
        mx = Math.max(mx, Math.abs(cam.R[0][0] * p[0] + cam.R[0][1] * p[1] + cam.R[0][2] * p[2]));
        my = Math.max(my, Math.abs(cam.R[1][0] * p[0] + cam.R[1][1] * p[1] + cam.R[1][2] * p[2]));
      }
      const side = st.range && st.fringe && st.legend ? Math.min(130, W * 0.25) : 0, Wa = W - side;   // keep clear of the legend
      cam.h = Math.max(my, mx / (Wa / H), b.r * 0.05) * 1.18 + 1e-12;
      cam.h *= 1 + 70 / Math.min(Wa, H);       // room for symbols and the caption
      const k = side / 2 * (2 * cam.h / H);
      for (let i = 0; i < 3; i++) cam.t[i] += k * cam.R[0][i];
      draw();
    }
    function view(name) {
      const upY = S.plane === "XY";
      const P = {
        xy: [[0, 0, 1], [0, 1, 0]], "-xy": [[0, 0, -1], [0, 1, 0]], xz: [[0, -1, 0], [0, 0, 1]], "-xz": [[0, 1, 0], [0, 0, 1]],
        yz: [[1, 0, 0], [0, 0, 1]], "-yz": [[-1, 0, 0], [0, 0, 1]],
        iso: upY ? [[0.55, 0.45, 1], [0, 1, 0]] : [[1, -1.1, 0.85], [0, 0, 1]],
        isoz: [[1, -1.1, 0.85], [0, 0, 1]],
      }[name] || [[0, 0, 1], [0, 1, 0]];
      cam.R = lookR(P[0], P[1]); fit();
    }

    // ------------------------------------------------------------- drawing
    function resize() {
      const r = host.getBoundingClientRect();
      dpr = window.devicePixelRatio || 1; W = Math.max(10, r.width); H = Math.max(10, r.height);
      for (const c of [glc, ov]) { const w = Math.round(W * dpr), h = Math.round(H * dpr); if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } }
    }
    function bg() { const v = getComputedStyle(host).getPropertyValue("--view-bg").trim() || "#1b2537"; const m = /#(..)(..)(..)/.exec(v); return m ? [1, 2, 3].map((i) => parseInt(m[i], 16) / 255) : [0.1, 0.14, 0.21]; }
    function setCommon(P, Wp, Hp) {
      const Rc = [cam.R[0][0], cam.R[1][0], cam.R[2][0], cam.R[0][1], cam.R[1][1], cam.R[2][1], cam.R[0][2], cam.R[1][2], cam.R[2][2]];
      gl.uniformMatrix3fv(P.loc.u_R, false, Rc);
      gl.uniform3fv(P.loc.u_t, cam.t);
      gl.uniform2f(P.loc.u_sc, 1 / (cam.h * Wp / Hp), 1 / cam.h);
      const b = bounds(false); gl.uniform1f(P.loc.u_zs, 1 / (4 * (b.r + Math.hypot(...b.c.map((v, i) => v - cam.t[i]))) + 1e-12));
      gl.uniform1f(P.loc.u_def, def());
    }
    function drawLines(Wp, Hp, scale, flat, width, eids) {
      const P = PL;
      gl.useProgram(P.p); setCommon(P, Wp, Hp);
      gl.uniform2f(P.loc.u_px, 2 / (Wp * scale), 2 / (Hp * scale));
      gl.uniform1f(P.loc.u_w, width * scale);
      gl.uniform4fv(P.loc.u_flat, flat || [0, 0, 0, 0]);
      gl.uniform1f(P.loc.u_fringe, st.fringe && st.range ? 1 : 0);
      gl.uniform2f(P.loc.u_rng, st.range ? st.range.lo : 0, st.range ? st.range.hi : 1);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(P.loc.u_cmap, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, lineBuf); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, lineIdx);
      const F = 72;
      for (const [name, size, off] of [["a_p0", 3, 0], ["a_d0", 3, 12], ["a_p1", 3, 24], ["a_d1", 3, 36], ["a_side", 1, 48], ["a_end", 1, 52], ["a_val", 1, 56], ["a_col", 3, 60]]) {
        const l = P.loc[name]; if (l == null || l < 0) continue;
        gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, size, gl.FLOAT, false, F, off);
      }
      const type = S._idx32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, bytes = S._idx32 ? 4 : 2;
      if (!eids) { if (nIdx) gl.drawElements(gl.TRIANGLES, nIdx, type, 0); }
      else for (const e of eids) { const r = ranges.get(e); if (r && r[1]) gl.drawElements(gl.TRIANGLES, r[1], type, r[0] * bytes); }
      for (const name of ["a_p0", "a_d0", "a_p1", "a_d1", "a_side", "a_end", "a_val", "a_col"]) if (P.loc[name] >= 0) gl.disableVertexAttribArray(P.loc[name]);
    }
    function drawPoints(Wp, Hp, scale) {
      if (!S.grids.length) return;
      const P = PP; gl.useProgram(P.p); setCommon(P, Wp, Hp);
      gl.uniform1f(P.loc.u_ps, Math.max(4, Math.min(9, 0.9 * st.width + 3)) * scale);
      gl.bindBuffer(gl.ARRAY_BUFFER, ptBuf);
      for (const [name, off] of [["a_p", 0], ["a_d", 12], ["a_col", 24]]) { gl.enableVertexAttribArray(P.loc[name]); gl.vertexAttribPointer(P.loc[name], 3, gl.FLOAT, false, 36, off); }
      gl.drawArrays(gl.POINTS, 0, S.grids.length);
      for (const name of ["a_p", "a_d", "a_col"]) gl.disableVertexAttribArray(P.loc[name]);
    }
    function renderGL(Wp, Hp, scale) {
      const c = bg();
      gl.viewport(0, 0, Math.round(Wp * scale), Math.round(Hp * scale));
      gl.clearColor(c[0], c[1], c[2], 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      if (st.ghost && def() !== 0) {
        const keep = st.phase; st.phase = 0;
        gl.depthMask(false); drawLines(Wp, Hp, scale, [0.6, 0.65, 0.72, 0.35], 1.5, null); gl.depthMask(true);
        st.phase = keep;
      }
      drawLines(Wp, Hp, scale, null, st.width, null);
      if (hl.elems.size) { gl.disable(gl.DEPTH_TEST); drawLines(Wp, Hp, scale, [1, 0.55, 0.1, 0.6], st.width + 5, [...hl.elems]); drawLines(Wp, Hp, scale, null, st.width, [...hl.elems]); gl.enable(gl.DEPTH_TEST); }
      if (st.grids) drawPoints(Wp, Hp, scale);
    }

    // overlay: symbols, labels, legend, triad
    function overlay(ctx, Wp, Hp) {
      const T = getComputedStyle(host), fg = T.getPropertyValue("--view-fg").trim() || "#e6edf7", mute = T.getPropertyValue("--view-mute").trim() || "#93a3bd";
      ctx.clearRect(0, 0, Wp, Hp);
      ctx.font = "11px system-ui, sans-serif"; ctx.textBaseline = "middle"; ctx.lineCap = "round";
      const gp = (id) => { const g = gpos.get(id); return g ? project(dpos(g.p, g.d)) : null; };
      if (st.symbols) {
        // RBE2
        ctx.strokeStyle = "#f472b6"; ctx.setLineDash([5, 4]); ctx.lineWidth = 1.4;
        for (const r of S.rbe2) { const a = project(dpos(r.a.p, r.a.d)); for (const b of r.b) { const q = project(dpos(b.p, b.d)); ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(q[0], q[1]); ctx.stroke(); } }
        ctx.setLineDash([]);
        // SPC: triangle (translations) + square (rotations) with the component digits
        const many = S.spc.length > 14, sz = many ? 0.7 : 1;
        for (const s of S.spc) {
          const q = gp(s.id); if (!q) continue;
          const t = /[123]/.test(s.comps), rr = /[456]/.test(s.comps);
          ctx.strokeStyle = "#38bdf8"; ctx.fillStyle = "rgba(56,189,248,.25)"; ctx.lineWidth = 1.6;
          if (t) { ctx.beginPath(); ctx.moveTo(q[0], q[1] + 3); ctx.lineTo(q[0] - 9 * sz, q[1] + 3 + 14 * sz); ctx.lineTo(q[0] + 9 * sz, q[1] + 3 + 14 * sz); ctx.closePath(); ctx.fill(); ctx.stroke(); }
          if (rr) { ctx.strokeRect(q[0] - 6 * sz, q[1] + (t ? 5 + 14 * sz : 4), 12 * sz, 8 * sz); }
          if (!many || st.gridLabels) { ctx.fillStyle = "#7dd3fc"; ctx.textAlign = "center"; ctx.fillText(s.comps, q[0], q[1] + (t ? 33 : 20) + (rr && t ? 6 : 0)); }
        }
        // masses
        for (const m of S.masses) { const q = gp(m.id); if (!q) continue; ctx.fillStyle = "#a78bfa"; ctx.beginPath(); ctx.arc(q[0], q[1], 7, 0, 2 * Math.PI); ctx.fill(); ctx.fillStyle = "#1e1b4b"; ctx.textAlign = "center"; ctx.fillText("m", q[0], q[1]); }
        // concentrated loads: arrows of fixed length, pointing at the grid
        const maxF = Math.max(1e-300, ...S.loads.filter((l) => l.kind === "force").map((l) => Math.hypot(...l.vec))), maxM = Math.max(1e-300, ...S.loads.filter((l) => l.kind === "moment").map((l) => Math.hypot(...l.vec)));
        for (const l of S.loads) {
          const q = l.id != null ? gp(l.id) : project(l.p); if (!q) continue;
          const d = screenDir(l.vec), n = Math.hypot(d[0], d[1]), mag = Math.hypot(...l.vec);
          if (mag === 0) continue;
          const len = 22 + 30 * mag / (l.kind === "force" ? maxF : maxM);
          const col = l.kind === "force" ? "#facc15" : "#fb7185";
          ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 2.2;
          if (n < 0.15 * mag) {                 // along the line of sight
            const R = cam.R, vz = R[2][0] * l.vec[0] + R[2][1] * l.vec[1] + R[2][2] * l.vec[2];
            if (l.kind === "force") {
              ctx.beginPath(); ctx.arc(q[0], q[1], 9, 0, 2 * Math.PI); ctx.stroke();
              if (vz > 0) { ctx.beginPath(); ctx.arc(q[0], q[1], 2.5, 0, 2 * Math.PI); ctx.fill(); }
              else { ctx.beginPath(); ctx.moveTo(q[0] - 5, q[1] - 5); ctx.lineTo(q[0] + 5, q[1] + 5); ctx.moveTo(q[0] + 5, q[1] - 5); ctx.lineTo(q[0] - 5, q[1] + 5); ctx.stroke(); }
            } else {                            // curved arrow, counter-clockwise when the moment points at the viewer
              const r = 10 + 8 * mag / maxM, ccw = vz > 0, a0 = ccw ? 0.3 : 2.85, a1 = ccw ? 1.85 * Math.PI : 0.15 * Math.PI - 0.1;
              ctx.beginPath(); ctx.arc(q[0], q[1], r, -a0, -a1, ccw); ctx.stroke();
              const ang = -a1, tx = ccw ? Math.sin(ang) : -Math.sin(ang), ty = ccw ? -Math.cos(ang) : Math.cos(ang);
              arrowHead(ctx, q[0] + r * Math.cos(ang), q[1] + r * Math.sin(ang), tx, ty, 8);
            }
            continue;
          }
          const ux = d[0] / n, uy = d[1] / n;
          if (l.kind === "force") arrow(ctx, q[0] - ux * (len + 6), q[1] - uy * (len + 6), q[0] - ux * 6, q[1] - uy * 6, 9);
          else { arrow(ctx, q[0], q[1], q[0] + ux * len, q[1] + uy * len, 8); arrowHead(ctx, q[0] + ux * (len - 8), q[1] + uy * (len - 8), ux, uy, 8); }
        }
        // distributed loads: arrows along the element
        for (const d of S.dist) {
          const pmax = Math.max(Math.hypot(...d.pa), Math.hypot(...d.pb)); if (!pmax) continue;
          const N = 7, A = d.xa, B = d.xb;
          const pts = [];
          for (let i = 0; i <= N; i++) {
            const f = i / N, p = [A[0] + f * (B[0] - A[0]), A[1] + f * (B[1] - A[1]), A[2] + f * (B[2] - A[2])], v = d.pa.map((x, k) => x + f * (d.pb[k] - x));
            const q = project(dpos(p, interpDisp(d, f))), sd = screenDir(v), n = Math.hypot(...sd), mag = Math.hypot(...v), len = 28 * mag / pmax;
            if (n < 1e-9) continue;
            const ux = sd[0] / n, uy = sd[1] / n;
            ctx.strokeStyle = "#fde047"; ctx.fillStyle = "#fde047"; ctx.lineWidth = 1.3;
            arrow(ctx, q[0] - ux * (len + 4), q[1] - uy * (len + 4), q[0] - ux * 4, q[1] - uy * 4, 6);
            pts.push([q[0] - ux * (len + 4), q[1] - uy * (len + 4)]);
          }
          if (pts.length > 1) { ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.stroke(); }
        }
      }
      // labels
      ctx.fillStyle = fg; ctx.textAlign = "left";
      if (st.gridLabels && S.grids.length <= 3000) for (const g of S.grids) { const q = project(dpos(g.p, g.d)); ctx.fillText(String(g.id), q[0] + 6, q[1] - 8); }
      if (st.elemLabels && S.lines.length <= 3000) {
        ctx.fillStyle = "#fbbf24"; ctx.textAlign = "center";
        for (const l of S.lines) { const k = l.pts.length >> 1, q = project(dpos(l.pts[k], l.disp && l.disp[k])); ctx.fillText(String(l.eid), q[0], q[1] - 10); }
      }
      // pick marker, measurement
      if (picked && picked.p) {
        const q = project(picked.p);
        ctx.strokeStyle = "#ff8c1a"; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(q[0], q[1], 8, 0, 2 * Math.PI); ctx.stroke();
        if (picked.text) { ctx.font = "600 12px system-ui, sans-serif"; const tw = ctx.measureText(picked.text).width; ctx.fillStyle = "rgba(15,23,42,.88)"; ctx.fillRect(q[0] + 12, q[1] - 22, tw + 12, 20); ctx.fillStyle = "#fff"; ctx.textAlign = "left"; ctx.fillText(picked.text, q[0] + 18, q[1] - 12); ctx.font = "11px system-ui, sans-serif"; }
      }
      if (measure.length) {
        const qs = measure.map((m) => project(dpos(m.p, m.d)));
        ctx.strokeStyle = "#22d3ee"; ctx.fillStyle = "#22d3ee"; ctx.lineWidth = 2;
        for (const q of qs) { ctx.beginPath(); ctx.arc(q[0], q[1], 5, 0, 2 * Math.PI); ctx.fill(); }
        if (qs.length === 2) { ctx.setLineDash([6, 4]); ctx.beginPath(); ctx.moveTo(qs[0][0], qs[0][1]); ctx.lineTo(qs[1][0], qs[1][1]); ctx.stroke(); ctx.setLineDash([]); }
      }
      // legend
      if (st.range && st.fringe && st.legend) {
        const n = st.bands, bh = Math.min(22, (Hp - 140) / n), x = Wp - 92, y0 = 70;
        ctx.fillStyle = fg; ctx.textAlign = "left"; ctx.font = "600 12px system-ui, sans-serif";
        const tt = st.legend.title + (st.legend.unit ? ` [${st.legend.unit}]` : "");
        ctx.fillText(tt, Math.min(x, Wp - 10 - ctx.measureText(tt).width), y0 - 18);
        ctx.font = "11px system-ui, sans-serif";
        for (let i = 0; i < n; i++) {
          const y = y0 + (n - 1 - i) * bh;
          ctx.fillStyle = css(spectrum((i + 0.5) / n)); ctx.fillRect(x, y, 18, bh);
        }
        ctx.strokeStyle = mute; ctx.strokeRect(x + 0.5, y0 + 0.5, 18, n * bh);
        ctx.fillStyle = fg;
        for (let i = 0; i <= n; i++) { const v = st.range.lo + (st.range.hi - st.range.lo) * i / n, y = y0 + (n - i) * bh; ctx.fillText(fmt(v), x + 24, y); }
      }
      // caption + triad
      ctx.fillStyle = fg; ctx.textAlign = "left"; ctx.font = "600 13px system-ui, sans-serif";
      (st.caption || "").split("\n").forEach((t, i) => { ctx.font = i ? "12px system-ui, sans-serif" : "600 13px system-ui, sans-serif"; ctx.fillStyle = i ? mute : fg; ctx.fillText(t, 14, 18 + 17 * i); });
      const o = [46, Hp - 46];
      for (const [ax, col, lab] of [[[1, 0, 0], "#ef4444", "X"], [[0, 1, 0], "#22c55e", "Y"], [[0, 0, 1], "#3b82f6", "Z"]]) {
        const d = screenDir(ax); ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 2.4;
        ctx.beginPath(); ctx.moveTo(o[0], o[1]); ctx.lineTo(o[0] + d[0] * 30, o[1] + d[1] * 30); ctx.stroke();
        ctx.font = "600 11px system-ui, sans-serif"; ctx.textAlign = "center"; ctx.fillText(lab, o[0] + d[0] * 40, o[1] + d[1] * 40);
      }
    }
    function interpDisp(d, f) { return d.da && d.db ? d.da.map((x, k) => x + f * (d.db[k] - x)) : null; }
    function arrowHead(ctx, x, y, ux, uy, h) { ctx.beginPath(); ctx.moveTo(x + ux * h, y + uy * h); ctx.lineTo(x - uy * h * 0.45, y + ux * h * 0.45); ctx.lineTo(x + uy * h * 0.45, y - ux * h * 0.45); ctx.closePath(); ctx.fill(); }
    function arrow(ctx, x0, y0, x1, y1, h) {
      const L = Math.hypot(x1 - x0, y1 - y0) || 1, ux = (x1 - x0) / L, uy = (y1 - y0) / L;
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1 - ux * h, y1 - uy * h); ctx.stroke(); arrowHead(ctx, x1 - ux * h, y1 - uy * h, ux, uy, h);
    }

    let raf = 0;
    function draw() { if (raf) return; raf = requestAnimationFrame(() => { raf = 0; drawNow(); }); }
    function drawNow() {
      resize();
      if (pendingFit && host.clientWidth >= 30 && host.clientHeight >= 30) { fit(); }
      renderGL(W, H, dpr);
      const ctx = ov.getContext("2d"); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); overlay(ctx, W, H);
    }

    // ------------------------------------------------------------- picking
    function pick(x, y) {
      let best = null;
      for (const g of S.grids) { const q = project(dpos(g.p, g.d)), d = Math.hypot(q[0] - x, q[1] - y); if (d < 9 && (!best || d < best.d || (Math.abs(d - best.d) < 1 && q[2] > best.z))) best = { kind: "grid", id: g.id, d, z: q[2], p: dpos(g.p, g.d) }; }
      if (best) return best;
      for (const l of S.lines) {
        for (let i = 0; i + 1 < l.pts.length; i++) {
          const a = project(dpos(l.pts[i], l.disp && l.disp[i])), b = project(dpos(l.pts[i + 1], l.disp && l.disp[i + 1]));
          const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
          const f = L2 ? Math.min(1, Math.max(0, ((x - a[0]) * dx + (y - a[1]) * dy) / L2)) : 0;
          const d = Math.hypot(a[0] + f * dx - x, a[1] + f * dy - y);
          if (d < Math.max(6, st.width) && (!best || d < best.d - 0.5 || (Math.abs(d - best.d) <= 0.5 && a[2] > best.z))) {
            const pa = dpos(l.pts[i], l.disp && l.disp[i]), pb = dpos(l.pts[i + 1], l.disp && l.disp[i + 1]);
            best = { kind: "elem", id: l.eid, d, z: a[2], seg: i, f, p: pa.map((v, k) => v + f * (pb[k] - v)),
              value: l.vals ? l.vals[i] + f * (l.vals[i + 1] - l.vals[i]) : null, index: i + f };
          }
        }
      }
      return best;
    }

    // ------------------------------------------------------------- interaction
    let ms = null;
    const pos = (e) => { const r = glc.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    glc.addEventListener("contextmenu", (e) => e.preventDefault());
    glc.addEventListener("mousedown", (e) => { ms = { p: pos(e), last: pos(e), pan: e.button === 2 || e.button === 1 || e.shiftKey, moved: false }; });
    window.addEventListener("mousemove", (e) => {
      if (!ms) {
        if (opts.onHover && e.target === glc) { const p = pos(e); opts.onHover(pick(p[0], p[1])); }
        return;
      }
      const p = pos(e), dx = p[0] - ms.last[0], dy = p[1] - ms.last[1];
      if (Math.abs(p[0] - ms.p[0]) + Math.abs(p[1] - ms.p[1]) > 3) ms.moved = true;
      if (!ms.moved) return;
      if (ms.pan) {
        const k = 2 * cam.h / H, R = cam.R;
        for (let i = 0; i < 3; i++) cam.t[i] -= k * (dx * R[0][i] - dy * R[1][i]);
      } else {
        const a = 0.008;
        cam.R = mmul(mmul(rot([1, 0, 0], dy * a), rot([0, 1, 0], dx * a)), cam.R);
      }
      ms.last = p; draw();
    });
    window.addEventListener("mouseup", (e) => {
      if (ms && !ms.moved && e.target === glc) {
        const p = pos(e), hit = pick(p[0], p[1]);
        if (opts.onPick) opts.onPick(hit, e);
      }
      ms = null;
    });
    glc.addEventListener("dblclick", () => fit());
    glc.addEventListener("wheel", (e) => {
      e.preventDefault();
      const p = pos(e), k = e.deltaY > 0 ? 1.15 : 1 / 1.15;
      const sx = (p[0] / W * 2 - 1) * cam.h * W / H, sy = (1 - p[1] / H * 2) * cam.h, R = cam.R;
      for (let i = 0; i < 3; i++) cam.t[i] += (1 - k) * (sx * R[0][i] + sy * R[1][i]);
      cam.h *= k; draw();
    }, { passive: false });
    new ResizeObserver(() => draw()).observe(host);

    function animate(on, kind = "mode") {
      if (anim) { cancelAnimationFrame(anim.id); anim = null; }
      if (!on) { st.phase = 1; draw(); return; }
      const t0 = performance.now();
      const step = (t) => {
        const w = 2 * Math.PI * ((t - t0) / 1600);
        st.phase = kind === "mode" ? Math.sin(w) : 0.5 - 0.5 * Math.cos(w);
        drawNow(); anim.id = requestAnimationFrame(step);
      };
      anim = { id: requestAnimationFrame(step) };
    }

    uploadCmap();
    return {
      setScene(s) { S = { grids: [], lines: [], spc: [], loads: [], dist: [], masses: [], rbe2: [], span: 1, ...s }; upload(); draw(); },
      setStyle(s) { const b = st.bands; Object.assign(st, s); if (st.bands !== b) uploadCmap(); draw(); },
      get style() { return { ...st }; },
      highlight(h = {}) { hl = { grids: new Set(h.grids || []), elems: new Set(h.elems || []) }; uploadPoints(); draw(); },
      setPicked(p) { picked = p; draw(); },
      setMeasure(m) { measure = m || []; draw(); },
      fit, view, animate, draw, pick, project,
      get animating() { return !!anim; },
      camera() { return { R: cam.R.map((r) => [...r]), t: [...cam.t], h: cam.h }; },
      setCamera(c) { if (c && c.R) { cam = { R: c.R.map((r) => [...r]), t: [...c.t], h: c.h }; draw(); } },
      canvas(Wo = 1600, Ho = 900) {
        // render at the requested size (same view, same zoom per height), then composite the overlay
        const keepW = W, keepH = H, keepD = dpr;
        const out = document.createElement("canvas"); out.width = Wo; out.height = Ho;
        W = Wo; H = Ho; dpr = 1;
        glc.width = Wo; glc.height = Ho;
        renderGL(Wo, Ho, 1);
        const ctx = out.getContext("2d"); ctx.drawImage(glc, 0, 0);
        const o2 = document.createElement("canvas"); o2.width = Wo; o2.height = Ho; overlay(o2.getContext("2d"), Wo, Ho); ctx.drawImage(o2, 0, 0);
        W = keepW; H = keepH; dpr = keepD; resize(); drawNow();
        return out;
      },
      spectrum,
    };
  }
  return { create, spectrum };
})();
if (typeof module !== "undefined") module.exports = BDFView3D;
