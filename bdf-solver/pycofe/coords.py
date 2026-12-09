"""Coordinate systems: basic (CID 0), CORD2R, CORD2C, CORD2S.

As in CoFE's CoordinateSystem classes, a system is defined by three points A, B, C given in a
reference system RID; dependencies are resolved in any order. Angles are in degrees.
T_c0(x) is the 3x3 matrix taking basic components to the local components at a point.
"""
import math

import numpy as np

from .bdf import BdfError


class CoordSys:
    kind = "R"

    def __init__(self, cid, rid=0, a=(0, 0, 0), b=(0, 0, 1), c=(1, 0, 0)):
        self.cid, self.rid = cid, rid
        self.a, self.b, self.c = (np.array(p, float) for p in (a, b, c))
        self.origin = np.zeros(3)
        self.T = np.eye(3)            # rows: unit vectors of the system axes in basic
        self.resolved = cid == 0

    # --- definition from three points expressed in the reference system ---------------
    def resolve(self, ref):
        a0, b0, c0 = ref.to_basic(self.a), ref.to_basic(self.b), ref.to_basic(self.c)
        dab, nu = b0 - a0, c0 - a0
        if np.linalg.norm(dab) < 1e-12 or np.linalg.norm(nu) < 1e-12:
            raise BdfError(f"CORD2{self.kind} {self.cid}: points A, B, C are coincident")
        z = dab / np.linalg.norm(dab)
        y = np.cross(z, nu)
        if np.linalg.norm(y) < 1e-12:
            raise BdfError(f"CORD2{self.kind} {self.cid}: points A, B, C are colinear")
        y /= np.linalg.norm(y)
        x = np.cross(y, z)
        self.origin, self.T, self.resolved = a0, np.vstack([x, y, z]), True

    # --- rectangular system (overridden below) ---------------------------------------
    def to_rect(self, xc):
        return np.asarray(xc, float)

    def from_rect(self, xr):
        return np.asarray(xr, float)

    def local_rotation(self, xc):
        return np.eye(3)

    def to_basic(self, xc):
        """Location given in this system -> basic."""
        return self.T.T @ self.to_rect(xc) + self.origin

    def from_basic(self, x0):
        return self.from_rect(self.T @ (np.asarray(x0, float) - self.origin))

    def T_c0(self, x0):
        """Basic -> local components at basic location x0 (rows = local unit vectors)."""
        return self.local_rotation(self.from_basic(x0)) @ self.T


class CordR(CoordSys):
    kind = "R"


class CordC(CoordSys):
    """Cylindrical: (R, theta, Z); local axes (e_R, e_theta, e_Z)."""
    kind = "C"

    def to_rect(self, xc):
        r, th, z = xc
        t = math.radians(th)
        return np.array([r * math.cos(t), r * math.sin(t), z])

    def from_rect(self, xr):
        return np.array([math.hypot(xr[0], xr[1]), math.degrees(math.atan2(xr[1], xr[0])), xr[2]])

    def local_rotation(self, xc):
        t = math.radians(xc[1])
        c, s = math.cos(t), math.sin(t)
        return np.array([[c, s, 0.0], [-s, c, 0.0], [0.0, 0.0, 1.0]])


class CordS(CoordSys):
    """Spherical: (R, theta from the z axis, phi in the x-y plane); local axes (e_R, e_theta, e_phi)."""
    kind = "S"

    def to_rect(self, xc):
        r, th, ph = xc
        t, p = math.radians(th), math.radians(ph)
        return np.array([r * math.sin(t) * math.cos(p), r * math.sin(t) * math.sin(p), r * math.cos(t)])

    def from_rect(self, xr):
        r = float(np.linalg.norm(xr))
        th = math.degrees(math.atan2(math.hypot(xr[0], xr[1]), xr[2]))
        ph = math.degrees(math.atan2(xr[1], xr[0]))
        return np.array([r, th, ph])

    def local_rotation(self, xc):
        t, p = math.radians(xc[1]), math.radians(xc[2])
        st, ct, sp, cp = math.sin(t), math.cos(t), math.sin(p), math.cos(p)
        return np.array([[st * cp, st * sp, ct],
                         [ct * cp, ct * sp, -st],
                         [-sp, cp, 0.0]])


KINDS = {"CORD2R": CordR, "CORD2C": CordC, "CORD2S": CordS}


def resolve_all(systems):
    """systems: dict cid -> CoordSys (without basic). Returns dict including basic 0."""
    out = {0: CordR(0)}
    for cid, cs in systems.items():
        if cid == 0:
            raise BdfError("Coordinate system ID 0 is reserved for the basic system")
        out[cid] = cs
    pending = [c for c in out.values() if not c.resolved]
    for _ in range(len(pending) + 1):
        if not pending:
            break
        nxt = []
        for cs in pending:
            ref = out.get(cs.rid)
            if ref is None:
                raise BdfError(f"CORD2{cs.kind} {cs.cid} references undefined coordinate system {cs.rid}")
            if ref.resolved:
                cs.resolve(ref)
            else:
                nxt.append(cs)
        if len(nxt) == len(pending):
            raise BdfError("Circular references between coordinate systems: "
                           + ", ".join(str(c.cid) for c in nxt))
        pending = nxt
    return out
