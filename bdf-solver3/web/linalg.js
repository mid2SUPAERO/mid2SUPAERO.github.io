/* BDFLinalg - dense linear algebra for symmetric problems, no dependencies.
 * Matrices are row-major Float64Array with an explicit size n (square) or (r, c).
 *   cholesky(A, n)          -> { L, ok, pivot }     lower factor, A = L L^T
 *   cholSolve(L, n, b)      -> x                     A x = b
 *   triInvLower(L, n)       -> L^-1
 *   eigSym(A, n)            -> { values (ascending), vectors (columns, row-major n x n) }
 * eigSym is the classical Householder tridiagonalisation + implicit QL (EISPACK tred2 / tql2,
 * as in JAMA), O(n^3): fine for the few thousand DOFs of teaching models.
 */
const BDFLinalg = (() => {
  "use strict";

  function cholesky(A, n, relTol = 0) {
    const L = new Float64Array(n * n);
    for (let j = 0; j < n; j++) {
      let s = A[j * n + j];
      const Lj = j * n;
      for (let k = 0; k < j; k++) s -= L[Lj + k] * L[Lj + k];
      if (!(s > relTol * Math.abs(A[j * n + j])) || !(s > 0)) return { L, ok: false, pivot: j };
      const d = Math.sqrt(s);
      L[Lj + j] = d;
      for (let i = j + 1; i < n; i++) {
        const Li = i * n;
        let t = A[Li + j];
        for (let k = 0; k < j; k++) t -= L[Li + k] * L[Lj + k];
        L[Li + j] = t / d;
      }
    }
    return { L, ok: true, pivot: -1 };
  }

  function cholSolve(L, n, b) {
    const y = Float64Array.from(b);
    for (let i = 0; i < n; i++) {
      let s = y[i];
      const Li = i * n;
      for (let k = 0; k < i; k++) s -= L[Li + k] * y[k];
      y[i] = s / L[Li + i];
    }
    for (let i = n - 1; i >= 0; i--) {
      let s = y[i];
      for (let k = i + 1; k < n; k++) s -= L[k * n + i] * y[k];
      y[i] = s / L[i * n + i];
    }
    return y;
  }

  function triInvLower(L, n) {
    const X = new Float64Array(n * n);
    for (let j = 0; j < n; j++) {
      X[j * n + j] = 1 / L[j * n + j];
      for (let i = j + 1; i < n; i++) {
        let s = 0;
        const Li = i * n;
        for (let k = j; k < i; k++) s += L[Li + k] * X[k * n + j];
        X[i * n + j] = -s / L[Li + i];
      }
    }
    return X;
  }

  // C = A B (n x n)
  function matmul(A, B, n) {
    const C = new Float64Array(n * n);
    for (let i = 0; i < n; i++) {
      const Ci = i * n, Ai = i * n;
      for (let k = 0; k < n; k++) {
        const a = A[Ai + k];
        if (a === 0) continue;
        const Bk = k * n;
        for (let j = 0; j < n; j++) C[Ci + j] += a * B[Bk + j];
      }
    }
    return C;
  }

  // X A X^T for square X, A (n x n), result symmetrized
  function congruence(X, A, n) {
    const T = matmul(X, A, n);
    const C = new Float64Array(n * n);
    for (let i = 0; i < n; i++) {
      const Ti = i * n;
      for (let j = 0; j <= i; j++) {
        const Xj = j * n;
        let s = 0;
        for (let k = 0; k < n; k++) s += T[Ti + k] * X[Xj + k];
        C[i * n + j] = s;
      }
    }
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) C[i * n + j] = C[j * n + i];
    return C;
  }

  // ------------------------------------------------------------- symmetric eigenproblem (JAMA tred2 / tql2)
  function eigSym(A, n) {
    const V = new Array(n);
    for (let i = 0; i < n; i++) V[i] = Float64Array.from(A.subarray(i * n, i * n + n));
    for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) { const s = 0.5 * (V[i][j] + V[j][i]); V[i][j] = V[j][i] = s; }
    const d = new Float64Array(n), e = new Float64Array(n);
    tred2(V, d, e, n);
    tql2(V, d, e, n);
    const vectors = new Float64Array(n * n);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) vectors[i * n + j] = V[i][j];
    return { values: d, vectors };
  }

  function tred2(V, d, e, n) {
    for (let j = 0; j < n; j++) d[j] = V[n - 1][j];
    for (let i = n - 1; i > 0; i--) {
      let scale = 0, h = 0;
      for (let k = 0; k < i; k++) scale += Math.abs(d[k]);
      if (scale === 0) {
        e[i] = d[i - 1];
        for (let j = 0; j < i; j++) { d[j] = V[i - 1][j]; V[i][j] = 0; V[j][i] = 0; }
      } else {
        for (let k = 0; k < i; k++) { d[k] /= scale; h += d[k] * d[k]; }
        let f = d[i - 1], g = Math.sqrt(h);
        if (f > 0) g = -g;
        e[i] = scale * g;
        h -= f * g;
        d[i - 1] = f - g;
        for (let j = 0; j < i; j++) e[j] = 0;
        for (let j = 0; j < i; j++) {
          f = d[j]; V[j][i] = f; g = e[j] + V[j][j] * f;
          for (let k = j + 1; k <= i - 1; k++) { g += V[k][j] * d[k]; e[k] += V[k][j] * f; }
          e[j] = g;
        }
        f = 0;
        for (let j = 0; j < i; j++) { e[j] /= h; f += e[j] * d[j]; }
        const hh = f / (h + h);
        for (let j = 0; j < i; j++) e[j] -= hh * d[j];
        for (let j = 0; j < i; j++) {
          f = d[j]; g = e[j];
          for (let k = j; k <= i - 1; k++) V[k][j] -= (f * e[k] + g * d[k]);
          d[j] = V[i - 1][j]; V[i][j] = 0;
        }
      }
      d[i] = h;
    }
    for (let i = 0; i < n - 1; i++) {
      V[n - 1][i] = V[i][i]; V[i][i] = 1;
      const h = d[i + 1];
      if (h !== 0) {
        for (let k = 0; k <= i; k++) d[k] = V[k][i + 1] / h;
        for (let j = 0; j <= i; j++) {
          let g = 0;
          for (let k = 0; k <= i; k++) g += V[k][i + 1] * V[k][j];
          for (let k = 0; k <= i; k++) V[k][j] -= g * d[k];
        }
      }
      for (let k = 0; k <= i; k++) V[k][i + 1] = 0;
    }
    for (let j = 0; j < n; j++) { d[j] = V[n - 1][j]; V[n - 1][j] = 0; }
    V[n - 1][n - 1] = 1;
    e[0] = 0;
  }

  function tql2(V, d, e, n) {
    for (let i = 1; i < n; i++) e[i - 1] = e[i];
    e[n - 1] = 0;
    let f = 0, tst1 = 0;
    const eps = Math.pow(2, -52);
    for (let l = 0; l < n; l++) {
      tst1 = Math.max(tst1, Math.abs(d[l]) + Math.abs(e[l]));
      let m = l;
      while (m < n) { if (Math.abs(e[m]) <= eps * tst1) break; m++; }
      if (m > l) {
        let iter = 0;
        do {
          iter++;
          if (iter > 300) throw new Error("eigSym: no convergence");
          let g = d[l];
          let p = (d[l + 1] - g) / (2 * e[l]);
          let r = Math.hypot(p, 1);
          if (p < 0) r = -r;
          d[l] = e[l] / (p + r);
          d[l + 1] = e[l] * (p + r);
          const dl1 = d[l + 1];
          let h = g - d[l];
          for (let i = l + 2; i < n; i++) d[i] -= h;
          f += h;
          p = d[m];
          let c = 1, c2 = c, c3 = c, el1 = e[l + 1], s = 0, s2 = 0;
          for (let i = m - 1; i >= l; i--) {
            c3 = c2; c2 = c; s2 = s;
            g = c * e[i]; h = c * p;
            r = Math.hypot(p, e[i]);
            e[i + 1] = s * r; s = e[i] / r; c = p / r;
            p = c * d[i] - s * g;
            d[i + 1] = h + s * (c * g + s * d[i]);
            for (let k = 0; k < n; k++) {
              h = V[k][i + 1];
              V[k][i + 1] = s * V[k][i] + c * h;
              V[k][i] = c * V[k][i] - s * h;
            }
          }
          p = -s * s2 * c3 * el1 * e[l] / dl1;
          e[l] = s * p; d[l] = c * p;
        } while (Math.abs(e[l]) > eps * tst1);
      }
      d[l] = d[l] + f; e[l] = 0;
    }
    // sort ascending
    for (let i = 0; i < n - 1; i++) {
      let k = i, p = d[i];
      for (let j = i + 1; j < n; j++) if (d[j] < p) { k = j; p = d[j]; }
      if (k !== i) {
        d[k] = d[i]; d[i] = p;
        for (let j = 0; j < n; j++) { const t = V[j][i]; V[j][i] = V[j][k]; V[j][k] = t; }
      }
    }
  }

  return { cholesky, cholSolve, triInvLower, matmul, congruence, eigSym };
})();
if (typeof module !== "undefined") module.exports = BDFLinalg;
