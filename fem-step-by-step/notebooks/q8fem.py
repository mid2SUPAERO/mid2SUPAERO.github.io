"""q8fem — a small, readable 2-D finite element code with 8-node serendipity quadrilaterals (Q8).

It reproduces, step by step, the cantilever of the video
"Do You Actually Know FEM? The Whole Finite Element Method in 10 Minutes" (Basem Rajjoub):
a plane-stress cantilever clamped at the right wall, loaded by a parabolic shear P at its free (left) end.

Conventions
-----------
* Nodes are numbered level by level from the bottom (y = -h/2) to the top (y = +h/2), left to right.
  For the 2 x 1 mesh this gives the video's numbering: 1-5 bottom, 6-8 middle, 9-13 top (1-based).
  Internally everything is 0-based.
* Element node order (counter-clockwise): corners 1,2,3,4 then mid-sides 5 (bottom), 6 (right), 7 (top), 8 (left).
* Degrees of freedom: node n carries (u_x, u_y) -> dofs (2n, 2n+1).
"""
import numpy as np

# --------------------------------------------------------------------------- reference element
XI_NODES = np.array([[-1, -1], [1, -1], [1, 1], [-1, 1],    # corners
                     [0, -1], [1, 0], [0, 1], [-1, 0]], float)  # mid-sides


def shape_q8(xi, eta):
    """Serendipity Q8 shape functions N (8,) and derivatives dN/d(xi, eta) (8, 2)."""
    N = np.zeros(8); dN = np.zeros((8, 2))
    for i, (a, b) in enumerate(XI_NODES):
        if i < 4:   # corner
            N[i] = 0.25 * (1 + a * xi) * (1 + b * eta) * (a * xi + b * eta - 1)
            dN[i, 0] = 0.25 * a * (1 + b * eta) * (2 * a * xi + b * eta)
            dN[i, 1] = 0.25 * b * (1 + a * xi) * (a * xi + 2 * b * eta)
        elif a == 0:  # mid-side on eta = +-1
            N[i] = 0.5 * (1 - xi ** 2) * (1 + b * eta)
            dN[i, 0] = -xi * (1 + b * eta)
            dN[i, 1] = 0.5 * b * (1 - xi ** 2)
        else:         # mid-side on xi = +-1
            N[i] = 0.5 * (1 + a * xi) * (1 - eta ** 2)
            dN[i, 0] = 0.5 * a * (1 - eta ** 2)
            dN[i, 1] = -eta * (1 + a * xi)
    return N, dN


def gauss_1d(n):
    """n-point Gauss-Legendre points and weights on [-1, 1]."""
    return np.polynomial.legendre.leggauss(n)


# --------------------------------------------------------------------------- material
def D_plane_stress(E, nu):
    return E / (1 - nu ** 2) * np.array([[1, nu, 0], [nu, 1, 0], [0, 0, (1 - nu) / 2]])


# --------------------------------------------------------------------------- element
def jacobian(xy, dN):
    """J = dx/dxi (2x2) for element coordinates xy (8,2)."""
    return dN.T @ xy


def B_matrix(xy, xi, eta):
    """Strain-displacement matrix B (3 x 16), det J and N at (xi, eta)."""
    N, dN = shape_q8(xi, eta)
    J = jacobian(xy, dN)
    detJ = np.linalg.det(J)
    dNdx = dN @ np.linalg.inv(J).T          # (8,2): dN/dx, dN/dy
    B = np.zeros((3, 16))
    B[0, 0::2] = dNdx[:, 0]
    B[1, 1::2] = dNdx[:, 1]
    B[2, 0::2] = dNdx[:, 1]
    B[2, 1::2] = dNdx[:, 0]
    return B, detJ, N


def ke_q8(xy, D, t, ngp=3):
    """Element stiffness K_e = sum_gp B^T D B det J t w_i w_j."""
    g, w = gauss_1d(ngp)
    Ke = np.zeros((16, 16))
    for i in range(ngp):
        for j in range(ngp):
            B, detJ, _ = B_matrix(xy, g[i], g[j])
            Ke += B.T @ D @ B * detJ * t * w[i] * w[j]
    return Ke


# --------------------------------------------------------------------------- mesh
def mesh_q8(L, h, nx, ny):
    """Structured Q8 mesh of [0, L] x [-h/2, h/2]. Returns nodes (n,2) and elements (ne,8), 0-based."""
    idx = {}; nodes = []
    for lev in range(2 * ny + 1):
        y = -h / 2 + lev * h / (2 * ny)
        cols = range(2 * nx + 1) if lev % 2 == 0 else range(0, 2 * nx + 1, 2)
        for c in cols:
            idx[(lev, c)] = len(nodes); nodes.append((c * L / (2 * nx), y))
    elems = []
    for j in range(ny):
        for i in range(nx):
            b, m, tp = 2 * j, 2 * j + 1, 2 * j + 2
            l, c, r = 2 * i, 2 * i + 1, 2 * i + 2
            elems.append([idx[(b, l)], idx[(b, r)], idx[(tp, r)], idx[(tp, l)],
                          idx[(b, c)], idx[(m, r)], idx[(tp, c)], idx[(m, l)]])
    return np.array(nodes), np.array(elems)


def edofs(conn):
    return np.ravel([[2 * n, 2 * n + 1] for n in conn])


def assemble(nodes, elems, D, t, ngp=3):
    ndof = 2 * len(nodes)
    K = np.zeros((ndof, ndof))
    for conn in elems:
        dofs = edofs(conn)
        K[np.ix_(dofs, dofs)] += ke_q8(nodes[conn], D, t, ngp)
    return K


# --------------------------------------------------------------------------- loads and supports
def tip_shear_loads(nodes, elems, P, h, t, x_edge=0.0):
    """Consistent nodal loads of a parabolic shear tau(y) = 3P/(2ht)(1 - 4y^2/h^2), total P downward,
    on the edge x = x_edge (left edge = element side 4-8-1)."""
    f = np.zeros(2 * len(nodes))
    g, w = gauss_1d(3)                      # quadratic x quadratic shape = quartic -> 3 points exact
    for conn in elems:
        side = [conn[0], conn[7], conn[3]]  # bottom-left corner, left mid-side, top-left corner
        ys = nodes[side, 1]
        if not np.allclose(nodes[side, 0], x_edge):
            continue
        for s, ws in zip(g, w):             # 1-D quadratic shape functions along the side
            Ns = np.array([s * (s - 1) / 2, 1 - s ** 2, s * (s + 1) / 2])
            y = Ns @ ys
            dyds = np.array([s - 0.5, -2 * s, s + 0.5]) @ ys
            tau = 3 * P / (2 * h * t) * (1 - 4 * y ** 2 / h ** 2)
            f[2 * np.array(side) + 1] += -Ns * tau * t * dyds * ws
    return f


def wall_dofs(nodes, x_wall):
    ids = np.where(np.isclose(nodes[:, 0], x_wall))[0]
    return np.ravel([[2 * n, 2 * n + 1] for n in ids])


def solve(K, f, fixed):
    ndof = len(f)
    free = np.setdiff1d(np.arange(ndof), fixed)
    u = np.zeros(ndof)
    u[free] = np.linalg.solve(K[np.ix_(free, free)], f[free])
    R = K @ u - f                            # reactions (non-zero only on fixed dofs)
    return u, R


# --------------------------------------------------------------------------- stress recovery
def element_stresses(nodes, elems, u, D):
    """sigma = D B u at the 2 x 2 Gauss points of every element -> array (ne, 4, 3),
    points ordered like the corners (-,-), (+,-), (+,+), (-,+)."""
    a = 1 / np.sqrt(3)
    pts = [(-a, -a), (a, -a), (a, a), (-a, a)]
    S = np.zeros((len(elems), 4, 3))
    for e, conn in enumerate(elems):
        ue = u[edofs(conn)]
        for k, (xi, eta) in enumerate(pts):
            B, _, _ = B_matrix(nodes[conn], xi, eta)
            S[e, k] = D @ B @ ue
    return S


def extrapolate_to_nodes(S_gp):
    """Bilinear extrapolation from the 2x2 Gauss points to the 8 nodes of each element: (ne, 8, 3)."""
    a = np.sqrt(3)                           # Gauss points sit at +-1/sqrt(3): corners at r = +-sqrt(3)
    corners = np.array([[-a, -a], [a, -a], [a, a], [-a, a]])
    Nb = lambda r, s: 0.25 * np.array([(1 - r) * (1 - s), (1 + r) * (1 - s), (1 + r) * (1 + s), (1 - r) * (1 + s)])
    E = np.array([Nb(r, s) for r, s in corners])            # (4 corners, 4 gp)
    out = np.zeros((S_gp.shape[0], 8, 3))
    out[:, :4] = np.einsum('cg,egk->eck', E, S_gp)
    for m, (p, q) in enumerate([(0, 1), (1, 2), (2, 3), (3, 0)]):
        out[:, 4 + m] = 0.5 * (out[:, p] + out[:, q])
    return out


def nodal_average(elems, S_nodes, n_nodes):
    acc = np.zeros((n_nodes, 3)); cnt = np.zeros(n_nodes)
    for e, conn in enumerate(elems):
        acc[conn] += S_nodes[e]; cnt[conn] += 1
    return acc / cnt[:, None]


# --------------------------------------------------------------------------- reference solution
def timoshenko_tip(P, L, h, t, E, nu):
    """Tip deflection of the plane-stress (Timoshenko-Goodier) cantilever with a parabolic end shear:
    delta = P L^3 / (3 E I) + (4 + 5 nu) P h^2 L / (24 E I). (Its wall is not fully clamped.)"""
    I = t * h ** 3 / 12
    return P * L ** 3 / (3 * E * I) + (4 + 5 * nu) * P * h ** 2 * L / (24 * E * I)


# --------------------------------------------------------------------------- the whole method
PROBLEM = dict(L=1.0, h=0.2, t=0.02, E=210e9, nu=0.3, P=10e3)


def run(nx=2, ny=1, L=1.0, h=0.2, t=0.02, E=210e9, nu=0.3, P=10e3, ngp=3):
    nodes, elems = mesh_q8(L, h, nx, ny)
    D = D_plane_stress(E, nu)
    K = assemble(nodes, elems, D, t, ngp)
    f = tip_shear_loads(nodes, elems, P, h, t, x_edge=0.0)
    fixed = wall_dofs(nodes, L)
    u, R = solve(K, f, fixed)
    tip = np.where(np.isclose(nodes[:, 0], 0) & np.isclose(nodes[:, 1], 0))[0][0]
    S_gp = element_stresses(nodes, elems, u, D)
    S_nod = extrapolate_to_nodes(S_gp)
    S_avg = nodal_average(elems, S_nod, len(nodes))
    return dict(nodes=nodes, elems=elems, D=D, K=K, f=f, fixed=fixed, u=u, R=R, tip=tip,
                tip_deflection=u[2 * tip + 1], S_gp=S_gp, S_nodes=S_nod, S_avg=S_avg)


# --------------------------------------------------------------------------- plotting
RING = [0, 4, 1, 5, 2, 6, 3, 7]          # element boundary, counter-clockwise through the mid-sides


def plot_q8_field(ax, nodes, elems, values, u=None, scale=0.0, per_element=False,
                  cmap="RdGy_r", vmin=None, vmax=None, edges=True):
    """Filled plot of a nodal field on a Q8 mesh (each element split into a fan of 8 triangles).
    values: (n_nodes,) averaged field, or (ne, 8) element-local nodal values if per_element=True."""
    import matplotlib.tri as mtri
    X = nodes + (scale * u.reshape(-1, 2) if u is not None else 0)
    pts, vals, tris = [], [], []
    for e, c in enumerate(elems):
        ev = values[e] if per_element else values[c]
        ctr = len(pts); pts.append(X[c].mean(0)); vals.append(np.mean(ev))
        base = len(pts)
        for k in RING:
            pts.append(X[c[k]]); vals.append(ev[k])
        tris += [[ctr, base + k, base + (k + 1) % 8] for k in range(8)]
    pts = np.array(pts)
    m = ax.tripcolor(mtri.Triangulation(pts[:, 0], pts[:, 1], tris), np.array(vals),
                     shading="gouraud", cmap=cmap, vmin=vmin, vmax=vmax)
    if edges:
        for c in elems:
            r = X[c[RING + [0]]]
            ax.plot(r[:, 0], r[:, 1], "k-", lw=0.4 if len(elems) > 20 else 0.8)
    ax.set_aspect("equal")
    return m
