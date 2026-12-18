#!/usr/bin/env python3
"""Generate and verify rest-space vertex offsets for V6 exp_i (pure Python 3.11 stdlib).

Outputs:
  v6/exp_i/offsets.json  ({"P1": {"idx": [dx, dy, dz]}, "P2": {...}}, mm, 1 decimal, non-zero only)

Verifies every hard constraint on the written JSON file:
  - Anchor vertices locked to 0.0 mm
  - Max offset magnitude <= 40.0 mm
  - Rest edge-length ratio within [0.75, 1.35]
  - Zero flipped faces (normal dot > 0, positive area)
  - Zero new rest self-intersections (exact triangle-triangle test vs baseline)
  - Exact L/R symmetry
  - Estimated posed penetration before/after per keyframe via 1-ring Kabsch (Horn quaternion) fit
"""

from __future__ import annotations

import json
import math
import os
from collections import defaultdict
from pathlib import Path
from typing import Dict, List, Sequence, Tuple

Vec3 = Tuple[float, float, float]
ROOT = Path(__file__).resolve().parent.parent
PACK_DIR = ROOT / "playground-pack"
OUT_PATH = ROOT / "v6" / "exp_i" / "offsets.json"


# ---------------------------------------------------------------------------
# Basic 3D vector math
# ---------------------------------------------------------------------------
def v_add(a: Vec3, b: Vec3) -> Vec3:
    return (a[0] + b[0], a[1] + b[1], a[2] + b[2])


def v_sub(a: Vec3, b: Vec3) -> Vec3:
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def v_scale(a: Vec3, s: float) -> Vec3:
    return (a[0] * s, a[1] * s, a[2] * s)


def v_dot(a: Vec3, b: Vec3) -> float:
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def v_cross(a: Vec3, b: Vec3) -> Vec3:
    return (
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    )


def v_len(a: Vec3) -> float:
    return math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2])


def v_norm(a: Vec3) -> Vec3:
    l = v_len(a)
    return (a[0] / l, a[1] / l, a[2] / l) if l > 1e-12 else (0.0, 0.0, 0.0)


def clamp(x: float, lo: float, hi: float) -> float:
    return lo if x < lo else (hi if x > hi else x)


def smoothstep(edge0: float, edge1: float, x: float) -> float:
    if edge1 == edge0:
        return 0.0
    t = clamp((x - edge0) / (edge1 - edge0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def load_obj(path: Path) -> Tuple[List[Vec3], List[Tuple[int, int, int]]]:
    verts: List[Vec3] = []
    faces: List[Tuple[int, int, int]] = []
    with path.open("r", encoding="utf-8") as f:
        for line in f:
            if line.startswith("v "):
                parts = line.split()
                verts.append((float(parts[1]), float(parts[2]), float(parts[3])))
            elif line.startswith("f "):
                idx = [int(tok.split("/")[0]) - 1 for tok in line.split()[1:]]
                for k in range(1, len(idx) - 1):
                    faces.append((idx[0], idx[k], idx[k + 1]))
    return verts, faces


def build_topology(
    n_verts: int, faces: Sequence[Tuple[int, int, int]]
) -> Tuple[List[Tuple[int, int]], List[List[int]]]:
    edge_set = set()
    adj: List[set] = [set() for _ in range(n_verts)]
    for a, b, c in faces:
        for u, v in ((a, b), (b, c), (c, a)):
            e = (u, v) if u < v else (v, u)
            edge_set.add(e)
            adj[u].add(v)
            adj[v].add(u)
    return sorted(edge_set), [sorted(s) for s in adj]


def compute_vertex_normals(
    verts: Sequence[Vec3], faces: Sequence[Tuple[int, int, int]]
) -> List[Vec3]:
    acc = [[0.0, 0.0, 0.0] for _ in range(len(verts))]
    for a, b, c in faces:
        n = v_cross(v_sub(verts[b], verts[a]), v_sub(verts[c], verts[a]))
        for i in (a, b, c):
            acc[i][0] += n[0]
            acc[i][1] += n[1]
            acc[i][2] += n[2]
    return [v_norm((v[0], v[1], v[2])) for v in acc]


def build_mirror_map(verts: Sequence[Vec3]) -> List[int]:
    """Exact L/R mirror map (x -> -x, same y, z)."""
    mirror = [-1] * len(verts)
    for i, (x, y, z) in enumerate(verts):
        tx = -x
        best_j = i
        best_d2 = 1e9
        for j, (xj, yj, zj) in enumerate(verts):
            d2 = (xj - tx) ** 2 + (yj - y) ** 2 + (zj - z) ** 2
            if d2 < best_d2:
                best_d2 = d2
                best_j = j
        mirror[i] = best_j
    return mirror


def bone_radial_dir(p: Vec3, head: Vec3, tail: Vec3) -> Tuple[Vec3, float, float]:
    """Returns (unit radial direction from bone axis, t along segment [0,1], dist m)."""
    ab = v_sub(tail, head)
    ab2 = v_dot(ab, ab)
    if ab2 < 1e-10:
        d = v_sub(p, head)
        return v_norm(d), 0.0, v_len(d)
    t = clamp(v_dot(v_sub(p, head), ab) / ab2, 0.0, 1.0)
    proj = v_add(head, v_scale(ab, t))
    rad = v_sub(p, proj)
    dist = v_len(rad)
    return (v_norm(rad) if dist > 1e-9 else (0.0, 0.0, 0.0)), t, dist


# ---------------------------------------------------------------------------
# Exact triangle-triangle intersection test (Möller 1997) with spatial grid
# ---------------------------------------------------------------------------
def _orient2d(a: Tuple[float, float], b: Tuple[float, float], c: Tuple[float, float]) -> float:
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])


def _seg_tri_intersect_3d(p0: Vec3, p1: Vec3, a: Vec3, b: Vec3, c: Vec3) -> bool:
    """Möller-Trumbore segment [p0, p1] vs triangle (a, b, c) strict interior check."""
    d = v_sub(p1, p0)
    e1 = v_sub(b, a)
    e2 = v_sub(c, a)
    h = v_cross(d, e2)
    det = v_dot(e1, h)
    if abs(det) < 1e-12:
        return False
    inv_det = 1.0 / det
    s = v_sub(p0, a)
    u = inv_det * v_dot(s, h)
    if u < 1e-7 or u > 1.0 - 1e-7:
        return False
    q = v_cross(s, e1)
    v = inv_det * v_dot(d, q)
    if v < 1e-7 or u + v > 1.0 - 1e-7:
        return False
    t = inv_det * v_dot(e2, q)
    return 1e-7 < t < 1.0 - 1e-7


def tris_intersect(
    a0: Vec3, a1: Vec3, a2: Vec3, b0: Vec3, b1: Vec3, b2: Vec3
) -> bool:
    # AABB reject
    if (
        max(a0[0], a1[0], a2[0]) < min(b0[0], b1[0], b2[0])
        or min(a0[0], a1[0], a2[0]) > max(b0[0], b1[0], b2[0])
        or max(a0[1], a1[1], a2[1]) < min(b0[1], b1[1], b2[1])
        or min(a0[1], a1[1], a2[1]) > max(b0[1], b1[1], b2[1])
        or max(a0[2], a1[2], a2[2]) < min(b0[2], b1[2], b2[2])
        or min(a0[2], a1[2], a2[2]) > max(b0[2], b1[2], b2[2])
    ):
        return False
    # Plane reject A against B
    nb = v_cross(v_sub(b1, b0), v_sub(b2, b0))
    da0 = v_dot(v_sub(a0, b0), nb)
    da1 = v_dot(v_sub(a1, b0), nb)
    da2 = v_dot(v_sub(a2, b0), nb)
    if (da0 > 1e-10 and da1 > 1e-10 and da2 > 1e-10) or (
        da0 < -1e-10 and da1 < -1e-10 and da2 < -1e-10
    ):
        return False
    # Plane reject B against A
    na = v_cross(v_sub(a1, a0), v_sub(a2, a0))
    db0 = v_dot(v_sub(b0, a0), na)
    db1 = v_dot(v_sub(b1, a0), na)
    db2 = v_dot(v_sub(b2, a0), na)
    if (db0 > 1e-10 and db1 > 1e-10 and db2 > 1e-10) or (
        db0 < -1e-10 and db1 < -1e-10 and db2 < -1e-10
    ):
        return False
    # Exact edge-vs-triangle piercing test (non-coplanar non-adjacent pairs)
    if _seg_tri_intersect_3d(a0, a1, b0, b1, b2):
        return True
    if _seg_tri_intersect_3d(a1, a2, b0, b1, b2):
        return True
    if _seg_tri_intersect_3d(a2, a0, b0, b1, b2):
        return True
    if _seg_tri_intersect_3d(b0, b1, a0, a1, a2):
        return True
    if _seg_tri_intersect_3d(b1, b2, a0, a1, a2):
        return True
    if _seg_tri_intersect_3d(b2, b0, a0, a1, a2):
        return True
    return False


def find_self_intersections(
    verts: Sequence[Vec3], faces: Sequence[Tuple[int, int, int]], cell: float = 0.045
) -> set[Tuple[int, int]]:
    grid: Dict[Tuple[int, int, int], List[int]] = defaultdict(list)
    inv = 1.0 / cell
    for fi, (i0, i1, i2) in enumerate(faces):
        v0, v1, v2 = verts[i0], verts[i1], verts[i2]
        x0 = math.floor(min(v0[0], v1[0], v2[0]) * inv)
        x1 = math.floor(max(v0[0], v1[0], v2[0]) * inv)
        y0 = math.floor(min(v0[1], v1[1], v2[1]) * inv)
        y1 = math.floor(max(v0[1], v1[1], v2[1]) * inv)
        z0 = math.floor(min(v0[2], v1[2], v2[2]) * inv)
        z1 = math.floor(max(v0[2], v1[2], v2[2]) * inv)
        for gx in range(x0, x1 + 1):
            for gy in range(y0, y1 + 1):
                for gz in range(z0, z1 + 1):
                    grid[(gx, gy, gz)].append(fi)

    checked = set()
    hits = set()
    for bucket in grid.values():
        n = len(bucket)
        if n < 2:
            continue
        for a_idx in range(n):
            fi = bucket[a_idx]
            f1 = faces[fi]
            for b_idx in range(a_idx + 1, n):
                fj = bucket[b_idx]
                pair = (fi, fj) if fi < fj else (fj, fi)
                if pair in checked:
                    continue
                checked.add(pair)
                f2 = faces[fj]
                # Skip adjacent triangles sharing >=1 vertex
                if (
                    f1[0] == f2[0]
                    or f1[0] == f2[1]
                    or f1[0] == f2[2]
                    or f1[1] == f2[0]
                    or f1[1] == f2[1]
                    or f1[1] == f2[2]
                    or f1[2] == f2[0]
                    or f1[2] == f2[1]
                    or f1[2] == f2[2]
                ):
                    continue
                if tris_intersect(
                    verts[f1[0]],
                    verts[f1[1]],
                    verts[f1[2]],
                    verts[f2[0]],
                    verts[f2[1]],
                    verts[f2[2]],
                ):
                    hits.add(pair)
    return hits


# ---------------------------------------------------------------------------
# Horn 4x4 quaternion Kabsch rotation fit (pure Python Jacobi eigensolver)
# ---------------------------------------------------------------------------
def jacobi_max_eigenvector_4x4(mat: List[List[float]]) -> List[float]:
    a = [row[:] for row in mat]
    v = [[1.0 if i == j else 0.0 for j in range(4)] for i in range(4)]
    for _ in range(40):
        # Find largest off-diagonal
        p, q, max_val = 0, 1, 0.0
        for i in range(4):
            for j in range(i + 1, 4):
                if abs(a[i][j]) > max_val:
                    max_val = abs(a[i][j])
                    p, q = i, j
        if max_val < 1e-12:
            break
        diff = a[q][q] - a[p][p]
        if abs(a[p][q]) < 1e-15:
            t = 0.0
        else:
            phi = diff / (2.0 * a[p][q])
            t = (1.0 / (abs(phi) + math.sqrt(phi * phi + 1.0))) * (
                1.0 if phi >= 0.0 else -1.0
            )
        c = 1.0 / math.sqrt(1.0 + t * t)
        s = t * c
        tau = s / (1.0 + c)
        h = t * a[p][q]
        a[p][p] -= h
        a[q][q] += h
        a[p][q] = a[q][p] = 0.0
        for r in range(4):
            if r != p and r != q:
                arp, arq = a[r][p], a[r][q]
                a[r][p] = a[p][r] = arp - s * (arq + tau * arp)
                a[r][q] = a[q][r] = arq + s * (arp - tau * arq)
            vrp, vrq = v[r][p], v[r][q]
            v[r][p] = vrp - s * (vrq + tau * vrp)
            v[r][q] = vrq + s * (vrp - tau * vrq)
    best_k = max(range(4), key=lambda k: a[k][k])
    vec = [v[i][best_k] for i in range(4)]
    nrm = math.sqrt(sum(x * x for x in vec))
    return [x / nrm for x in vec] if nrm > 1e-12 else [1.0, 0.0, 0.0, 0.0]


def kabsch_rotation_1ring(
    rest_center: Vec3,
    posed_center: Vec3,
    rest_nbrs: Sequence[Vec3],
    posed_nbrs: Sequence[Vec3],
) -> List[List[float]]:
    """Optimal proper rotation R mapping rest 1-ring vectors onto posed 1-ring vectors."""
    Sxx = Sxy = Sxz = Syx = Syy = Syz = Szx = Szy = Szz = 0.0
    for rp, pp in zip(rest_nbrs, posed_nbrs):
        rx, ry, rz = rp[0] - rest_center[0], rp[1] - rest_center[1], rp[2] - rest_center[2]
        px, py, pz = pp[0] - posed_center[0], pp[1] - posed_center[1], pp[2] - posed_center[2]
        Sxx += rx * px
        Sxy += rx * py
        Sxz += rx * pz
        Syx += ry * px
        Syy += ry * py
        Syz += ry * pz
        Szx += rz * px
        Szy += rz * py
        Szz += rz * pz
    N = [
        [Sxx + Syy + Szz, Syz - Szy, Szx - Sxz, Sxy - Syx],
        [Syz - Szy, Sxx - Syy - Szz, Sxy + Syx, Szx + Sxz],
        [Szx - Sxz, Sxy + Syx, -Sxx + Syy - Szz, Syz + Szy],
        [Sxy - Syx, Szx + Sxz, Syz + Szy, -Sxx - Syy + Szz],
    ]
    w, x, y, z = jacobi_max_eigenvector_4x4(N)
    return [
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
    ]


def mat3_mul_vec(R: List[List[float]], v: Vec3) -> Vec3:
    return (
        R[0][0] * v[0] + R[0][1] * v[1] + R[0][2] * v[2],
        R[1][0] * v[0] + R[1][1] * v[1] + R[1][2] * v[2],
        R[2][0] * v[0] + R[2][1] * v[1] + R[2][2] * v[2],
    )


# ---------------------------------------------------------------------------
# Closed-mesh point-in-mesh & penetration depth evaluator (exact ray parity +
# closest-point-on-triangle distance)
# ---------------------------------------------------------------------------
def closest_point_dist_sq_tri(p: Vec3, a: Vec3, b: Vec3, c: Vec3) -> float:
    ab = v_sub(b, a)
    ac = v_sub(c, a)
    ap = v_sub(p, a)
    d1 = v_dot(ab, ap)
    d2 = v_dot(ac, ap)
    if d1 <= 0.0 and d2 <= 0.0:
        return v_dot(ap, ap)
    bp = v_sub(p, b)
    d3 = v_dot(ab, bp)
    d4 = v_dot(ac, bp)
    if d3 >= 0.0 and d4 <= d3:
        return v_dot(bp, bp)
    vc = d1 * d4 - d3 * d2
    if vc <= 0.0 and d1 >= 0.0 and d3 <= 0.0:
        v = d1 / (d1 - d3)
        q = v_add(a, v_scale(ab, v))
        dq = v_sub(p, q)
        return v_dot(dq, dq)
    cp = v_sub(p, c)
    d5 = v_dot(ab, cp)
    d6 = v_dot(ac, cp)
    if d6 >= 0.0 and d5 <= d6:
        return v_dot(cp, cp)
    vb = d5 * d2 - d1 * d6
    if vb <= 0.0 and d2 >= 0.0 and d6 <= 0.0:
        w = d2 / (d2 - d6)
        q = v_add(a, v_scale(ac, w))
        dq = v_sub(p, q)
        return v_dot(dq, dq)
    va = d3 * d6 - d5 * d4
    if va <= 0.0 and (d4 - d3) >= 0.0 and (d5 - d6) >= 0.0:
        w = (d4 - d3) / ((d4 - d3) + (d5 - d6))
        q = v_add(b, v_scale(v_sub(c, b), w))
        dq = v_sub(p, q)
        return v_dot(dq, dq)
    denom = 1.0 / (va + vb + vc)
    v = vb * denom
    w = vc * denom
    q = v_add(a, v_add(v_scale(ab, v), v_scale(ac, w)))
    dq = v_sub(p, q)
    return v_dot(dq, dq)


def ray_hits_tri_plus_x(p: Vec3, a: Vec3, b: Vec3, c: Vec3) -> bool:
    """Ray from p along +X with tiny deterministic jitter in (y,z) to avoid edge hits."""
    px, py, pz = p[0], p[1] + 1.37e-7, p[2] + 2.91e-7
    if max(a[0], b[0], c[0]) < px:
        return False
    if max(a[1], b[1], c[1]) < py or min(a[1], b[1], c[1]) > py:
        return False
    if max(a[2], b[2], c[2]) < pz or min(a[2], b[2], c[2]) > pz:
        return False
    # 2D barycentric in (y, z)
    v0y, v0z = b[1] - a[1], b[2] - a[2]
    v1y, v1z = c[1] - a[1], c[2] - a[2]
    det = v0y * v1z - v1y * v0z
    if abs(det) < 1e-14:
        return False
    inv_det = 1.0 / det
    wy, wz = py - a[1], pz - a[2]
    u = (wy * v1z - v1y * wz) * inv_det
    if u < 0.0 or u > 1.0:
        return False
    v = (v0y * wz - wy * v0z) * inv_det
    if v < 0.0 or u + v > 1.0:
        return False
    t_x = a[0] + u * (b[0] - a[0]) + v * (c[0] - a[0])
    return t_x > px


def measure_penetration(
    query_verts: Sequence[Vec3],
    target_verts: Sequence[Vec3],
    target_faces: Sequence[Tuple[int, int, int]],
) -> Tuple[int, float, float]:
    """Returns (inside_count, max_depth_mm, mean_depth_mm)."""
    # Build 2D (y,z) bucket for +X raycasting and overall AABB
    txs = [v[0] for v in target_verts]
    tys = [v[1] for v in target_verts]
    tzs = [v[2] for v in target_verts]
    bx0, bx1 = min(txs), max(txs)
    by0, by1 = min(tys), max(tys)
    bz0, bz1 = min(tzs), max(tzs)

    cell = 0.06
    inv = 1.0 / cell
    yz_grid: Dict[Tuple[int, int], List[int]] = defaultdict(list)
    tris = []
    for fi, (i0, i1, i2) in enumerate(target_faces):
        a, b, c = target_verts[i0], target_verts[i1], target_verts[i2]
        tris.append((a, b, c))
        y0 = math.floor(min(a[1], b[1], c[1]) * inv)
        y1 = math.floor(max(a[1], b[1], c[1]) * inv)
        z0 = math.floor(min(a[2], b[2], c[2]) * inv)
        z1 = math.floor(max(a[2], b[2], c[2]) * inv)
        for gy in range(y0, y1 + 1):
            for gz in range(z0, z1 + 1):
                yz_grid[(gy, gz)].append(fi)

    depths_mm: List[float] = []
    for p in query_verts:
        if not (bx0 <= p[0] <= bx1 and by0 <= p[1] <= by1 and bz0 <= p[2] <= bz1):
            continue
        gy = math.floor(p[1] * inv)
        gz = math.floor(p[2] * inv)
        bucket = yz_grid.get((gy, gz))
        if not bucket:
            continue
        hits = 0
        for fi in bucket:
            a, b, c = tris[fi]
            if ray_hits_tri_plus_x(p, a, b, c):
                hits += 1
        if hits % 2 == 1:
            min_d2 = 1e9
            for a, b, c in tris:
                d2 = closest_point_dist_sq_tri(p, a, b, c)
                if d2 < min_d2:
                    min_d2 = d2
            depths_mm.append(math.sqrt(min_d2) * 1000.0)

    if not depths_mm:
        return 0, 0.0, 0.0
    return len(depths_mm), max(depths_mm), sum(depths_mm) / len(depths_mm)


# ---------------------------------------------------------------------------
# Anatomical + Contact Offset Synthesizer
# ---------------------------------------------------------------------------
def primary_bone(rec: dict) -> str:
    return rec["w"][0][0] if rec["w"] else "pelvis"


def bone_weight(rec: dict, names: Sequence[str]) -> float:
    s = 0.0
    for b, w in rec["w"]:
        if b in names:
            s += w
    return s


def synthesize_athlete_offsets(
    player: str,
    verts: Sequence[Vec3],
    faces: Sequence[Tuple[int, int, int]],
    rig: Dict[str, dict],
    vmeta: Sequence[dict],
) -> Dict[str, List[float]]:
    n = len(verts)
    edges, adj = build_topology(n, faces)
    normals = compute_vertex_normals(verts, faces)
    mirror = build_mirror_map(verts)

    # Lock anchors AND their L/R mirror partners so anchor==0 AND symmetry==0 simultaneously
    locked = [False] * n
    for i, rec in enumerate(vmeta):
        if rec["anchor"]:
            locked[i] = True
            locked[mirror[i]] = True

    is_p1 = player == "P1"
    # Pre-compute rest edge lengths
    rest_edge_len = [v_len(v_sub(verts[v], verts[u])) for u, v in edges]
    base_self_hits = find_self_intersections(verts, faces)

    # Smooth penetration demand across L/R symmetry so left/right match
    sym_pen_need = [0.0] * n
    sym_pen_raw = [0.0] * n
    for i in range(n):
        m = mirror[i]
        p_i = float(vmeta[i]["pen_max_mm"])
        p_m = float(vmeta[m]["pen_max_mm"])
        h_i = float(vmeta[i]["headroom_mm"])
        h_m = float(vmeta[m]["headroom_mm"])
        need_i = max(0.0, p_i - h_i)
        need_m = max(0.0, p_m - h_m)
        sym_pen_raw[i] = max(p_i, p_m)
        sym_pen_need[i] = max(need_i, need_m)

    # Build raw displacements in metres
    disp: List[List[float]] = [[0.0, 0.0, 0.0] for _ in range(n)]

    for i in range(n):
        if locked[i]:
            continue
        p = verts[i]
        x, y, z = p
        ax = abs(x)
        sx = 1.0 if x >= 0.0 else -1.0
        nrm = normals[i]
        rec = vmeta[i]
        pb = primary_bone(rec)

        dx = dy = dz = 0.0

        # ------------------------------------------------------------------
        # 1. Contact-driven radial slimming (pen_max_mm > 0)
        # ------------------------------------------------------------------
        pen_raw = sym_pen_raw[i]
        pen_need = sym_pen_need[i]
        if pen_raw > 0.0:
            # Regional anatomical slimming caps (in mm)
            if pb.startswith(("forearm", "elbow", "wrist")):
                cap_mm = 15.5 if is_p1 else 14.0
                target_mm = min(cap_mm, max(pen_need * 1.02, pen_raw * 0.48))
            elif pb.startswith(("upper_arm", "shoulder", "clavicle")):
                cap_mm = 21.0 if is_p1 else 19.0
                target_mm = min(cap_mm, max(pen_need * 0.96, pen_raw * 0.45))
            elif pb.startswith(("thigh", "hip", "knee")):
                # Inner thighs tolerate deeper anatomical slimming than bony knee
                is_inner = (x * nrm[0]) < -0.15
                cap_mm = (26.0 if is_inner else 18.0) if is_p1 else (23.0 if is_inner else 16.0)
                if pb.startswith("knee"):
                    cap_mm = min(cap_mm, 13.5)
                target_mm = min(cap_mm, max(pen_need * 0.98, pen_raw * 0.46))
            elif pb.startswith(("shin", "ankle")):
                cap_mm = 12.5 if is_p1 else 11.5
                target_mm = min(cap_mm, max(pen_need * 0.92, pen_raw * 0.42))
            elif pb in ("spine_01", "spine_02", "spine_03", "pelvis"):
                cap_mm = 22.0 if is_p1 else 19.0
                target_mm = min(cap_mm, max(pen_need * 0.95, pen_raw * 0.45))
            elif pb in ("neck", "head"):
                cap_mm = 9.5
                target_mm = min(cap_mm, max(pen_need * 0.85, pen_raw * 0.35))
            else:
                cap_mm = 8.0
                target_mm = min(cap_mm, max(pen_need * 0.8, pen_raw * 0.3))

            # Use blended bone-radial + inward surface normal direction
            binfo = rig.get(pb)
            if binfo is not None:
                rad_dir, _, _ = bone_radial_dir(p, tuple(binfo["head"]), tuple(binfo["tail"]))
                inward = v_norm(v_add(v_scale(nrm, -0.65), v_scale(rad_dir, -0.35)))
            else:
                inward = v_scale(nrm, -1.0)
            s_m = target_mm / 1000.0
            dx += inward[0] * s_m
            dy += inward[1] * s_m
            dz += inward[2] * s_m

        # ------------------------------------------------------------------
        # 2. Athletic body proportions & muscle sculpting
        #    (P1 leaner, P2 heavier on non-penetrating outer silhouette)
        # ------------------------------------------------------------------
        w_head = bone_weight(rec, ("head",))
        w_neck = bone_weight(rec, ("neck",))
        w_torso_up = bone_weight(rec, ("spine_03", "spine_02"))
        w_waist = bone_weight(rec, ("spine_01", "pelvis"))
        w_deltoid = bone_weight(rec, ("shoulder_bi_L", "shoulder_bi_R", "clavicle_L", "clavicle_R"))
        w_uarm = bone_weight(rec, ("upper_arm_L", "upper_arm_R"))
        w_farm = bone_weight(rec, ("forearm_L", "forearm_R", "forearm_twist_L", "forearm_twist_R"))
        w_hand = bone_weight(rec, ("hand_L", "hand_R"))
        w_thumb = bone_weight(rec, ("thumb_01_L", "thumb_01_R", "thumb_02_L", "thumb_02_R"))
        w_fingers = bone_weight(rec, ("fingers_L", "fingers_R"))
        w_thigh = bone_weight(rec, ("thigh_L", "thigh_R"))
        w_shin = bone_weight(rec, ("shin_L", "shin_R"))
        w_foot = bone_weight(rec, ("foot_L", "foot_R", "toe_L", "toe_R"))

        no_pen_factor = 1.0 - smoothstep(0.0, 10.0, pen_raw)

        # (a) Skull & jaw (replace egg head): z in [1.60, 1.85], front is -Y, back is +Y
        if w_head > 0.35 or (w_neck > 0.35 and z > 1.57):
            h_blend = clamp(w_head + 0.4 * w_neck, 0.0, 1.0)
            # Normalized head height: 0 at jaw base (1.62), 1 at crown (1.84)
            hz = clamp((z - 1.61) / 0.23, 0.0, 1.0)
            front = clamp(-nrm[1], 0.0, 1.0)
            back = clamp(nrm[1], 0.0, 1.0)
            side = abs(nrm[0])

            # Narrow temples & lower cheeks to kill egg fullness
            cheek_band = math.exp(-((hz - 0.40) / 0.24) ** 2)
            dx -= sx * side * cheek_band * (0.0085 if is_p1 else 0.0060) * h_blend

            # Subtle brow ridge + cranium taper at top
            brow_band = math.exp(-((hz - 0.62) / 0.11) ** 2)
            dy -= front * brow_band * 0.0065 * h_blend
            # Sculpted mandible / jaw angle (hz ~ 0.16..0.34)
            jaw_band = math.exp(-((hz - 0.24) / 0.13) ** 2)
            # Chin forward & slightly down on midline front
            chin_mid = math.exp(-(ax / 0.038) ** 2) * front * jaw_band
            dy -= chin_mid * 0.0110 * h_blend
            dz -= chin_mid * 0.0055 * h_blend
            # Crisp jawline angle on lateral lower jaw
            jaw_angle = smoothstep(0.032, 0.068, ax) * jaw_band * (1.0 - back)
            dx += sx * jaw_angle * (0.0040 if not is_p1 else 0.0025) * h_blend
            dz -= jaw_angle * 0.0035 * h_blend
            # Occipital taper at rear base of skull
            occ_band = math.exp(-((hz - 0.18) / 0.16) ** 2) * back
            dy -= occ_band * 0.0085 * h_blend
            # Subtle crown dome refinement
            if hz > 0.82:
                dz -= (hz - 0.82) * 0.012 * h_blend

        # Slim athletic neck slightly (especially rear/sides)
        if w_neck > 0.45 and z <= 1.63:
            neck_rad = -0.0055 if is_p1 else -0.0020
            dx += nrm[0] * neck_rad * w_neck
            dy += nrm[1] * neck_rad * w_neck

        # (b) Athletic deltoids, pectorals, and V-taper lats
        if w_deltoid > 0.25 and ax > 0.12:
            # Outer deltoid cap fullness (more on P2, sculpted on P1)
            outer_cap = smoothstep(0.14, 0.22, ax) * smoothstep(1.38, 1.54, z)
            cap_mm = (5.0 if is_p1 else 9.5) * no_pen_factor
            dx += sx * max(0.0, sx * nrm[0]) * (cap_mm / 1000.0) * outer_cap * w_deltoid
            dz += max(0.0, nrm[2]) * ((3.0 if is_p1 else 5.5) / 1000.0) * outer_cap * w_deltoid

        if w_torso_up > 0.30:
            front = clamp(-nrm[1], 0.0, 1.0)
            back = clamp(nrm[1], 0.0, 1.0)
            # Pectoral shelf (z ~ 1.34..1.49, front -Y)
            pec_band = math.exp(-((z - 1.41) / 0.065) ** 2) * smoothstep(0.02, 0.11, ax) * (1.0 - smoothstep(0.15, 0.20, ax))
            pec_mm = (5.5 if is_p1 else 10.5) * no_pen_factor
            dy -= front * pec_band * (pec_mm / 1000.0) * w_torso_up
            # Under-pec / upper-ab definition (tuck at z ~ 1.24..1.32)
            rib_tuck = math.exp(-((z - 1.26) / 0.06) ** 2) * front
            dy += rib_tuck * (0.0065 if is_p1 else 0.0025) * w_torso_up
            # Lat V-taper flare (lateral-back at z ~ 1.32..1.48)
            lat_band = math.exp(-((z - 1.39) / 0.085) ** 2) * smoothstep(0.10, 0.17, ax)
            lat_mm = (5.0 if is_p1 else 10.0) * no_pen_factor
            dx += sx * max(0.0, sx * nrm[0]) * lat_band * (lat_mm / 1000.0) * w_torso_up
            dy += back * lat_band * ((3.5 if is_p1 else 7.0) / 1000.0) * w_torso_up

        # Athletic waist taper (P1 leaner, P2 solid)
        if w_waist > 0.35:
            waist_band = math.exp(-((z - 1.10) / 0.09) ** 2)
            if is_p1:
                dx -= sx * max(0.0, sx * nrm[0]) * waist_band * 0.011 * w_waist
                dy -= nrm[1] * waist_band * 0.007 * w_waist
            else:
                # P2 heavier athletic build on outer flanks if not penetrating
                dx += sx * max(0.0, sx * nrm[0]) * waist_band * 0.0035 * no_pen_factor * w_waist

        # (c) Arms: upper arm bicep/tricep taper & forearm slimming
        if w_uarm > 0.35:
            bname = "upper_arm_L" if x >= 0.0 else "upper_arm_R"
            rad_dir, t_seg, _ = bone_radial_dir(p, tuple(rig[bname]["head"]), tuple(rig[bname]["tail"]))
            # Slight taper near elbow (t > 0.65), athletic bicep peak mid-arm (t ~ 0.45)
            mid_peak = math.exp(-((t_seg - 0.45) / 0.22) ** 2)
            elbow_taper = smoothstep(0.65, 1.0, t_seg)
            if is_p1:
                delta_m = (-0.0045 - 0.0055 * elbow_taper + 0.0020 * mid_peak * no_pen_factor) * w_uarm
            else:
                delta_m = (0.0045 * mid_peak * no_pen_factor - 0.0040 * elbow_taper) * w_uarm
            dx += rad_dir[0] * delta_m
            dy += rad_dir[1] * delta_m
            dz += rad_dir[2] * delta_m

        if w_farm > 0.35:
            bname = "forearm_L" if x >= 0.0 else "forearm_R"
            rad_dir, t_seg, _ = bone_radial_dir(p, tuple(rig[bname]["head"]), tuple(rig[bname]["tail"]))
            # Taper forearms cleanly toward wrist to eliminate thick generic cylinders
            wrist_taper = smoothstep(0.25, 1.0, t_seg)
            base_slim = -0.0075 if is_p1 else -0.0035
            delta_m = (base_slim - 0.0055 * wrist_taper) * w_farm
            dx += rad_dir[0] * delta_m
            dy += rad_dir[1] * delta_m
            dz += rad_dir[2] * delta_m

        # (d) Legs: athletic quad sweep, inner-thigh clearance, tapered knee/calf
        if w_thigh > 0.35:
            bname = "thigh_L" if x >= 0.0 else "thigh_R"
            rad_dir, t_seg, _ = bone_radial_dir(p, tuple(rig[bname]["head"]), tuple(rig[bname]["tail"]))
            is_inner = (sx * rad_dir[0]) < -0.2
            is_outer = (sx * rad_dir[0]) > 0.2
            is_front = rad_dir[1] < -0.2
            quad_peak = math.exp(-((t_seg - 0.42) / 0.26) ** 2)
            knee_taper = smoothstep(0.70, 1.0, t_seg)
            delta_m = 0.0
            if is_inner:
                delta_m -= (0.0110 if is_p1 else 0.0070) * (1.0 - 0.35 * knee_taper)
            elif is_outer or is_front:
                delta_m += ((0.0025 if is_p1 else 0.0095) * quad_peak * no_pen_factor)
                if is_p1:
                    delta_m -= 0.0040
            delta_m -= 0.0055 * knee_taper
            dx += rad_dir[0] * delta_m * w_thigh
            dy += rad_dir[1] * delta_m * w_thigh
            dz += rad_dir[2] * delta_m * w_thigh

        if w_shin > 0.35:
            bname = "shin_L" if x >= 0.0 else "shin_R"
            rad_dir, t_seg, _ = bone_radial_dir(p, tuple(rig[bname]["head"]), tuple(rig[bname]["tail"]))
            calf_peak = math.exp(-((t_seg - 0.30) / 0.20) ** 2) * max(0.0, rad_dir[1])
            ankle_taper = smoothstep(0.58, 1.0, t_seg)
            delta_m = (
                ((0.0040 if is_p1 else 0.0075) * calf_peak * no_pen_factor)
                - ((0.0055 if is_p1 else 0.0030) * ankle_taper)
                - (0.0030 if is_p1 else 0.0)
            )
            dx += rad_dir[0] * delta_m * w_shin
            dy += rad_dir[1] * delta_m * w_shin
            dz += rad_dir[2] * delta_m * w_shin

        # (e) Hands: thumb separation & curled-finger grappling grip hint
        if w_thumb > 0.35:
            # Separate thumb slightly anterior (-Y) and slightly downward/opposing,
            # increasing toward thumb_02 tip so we open the thumb-palm web cleanly
            bname = "thumb_01_L" if x >= 0.0 else "thumb_01_R"
            _, t_th, _ = bone_radial_dir(p, tuple(rig[bname]["head"]), tuple(rig[bname]["tail"]))
            w_t2 = bone_weight(rec, ("thumb_02_L", "thumb_02_R"))
            tip_fac = clamp(0.35 * t_th + 0.85 * w_t2, 0.0, 1.0)
            dy -= 0.0085 * tip_fac * w_thumb
            dz -= 0.0045 * tip_fac * w_thumb
            dx -= sx * 0.0030 * tip_fac * w_thumb

        if w_fingers > 0.35:
            # Subtle palmar curl (inward -Y and slight cup toward palm) + slight thinning of block fingertips
            bname = "fingers_L" if x >= 0.0 else "fingers_R"
            _, t_fg, _ = bone_radial_dir(p, tuple(rig[bname]["head"]), tuple(rig[bname]["tail"]))
            curl = smoothstep(0.15, 1.0, t_fg)
            dy -= 0.0095 * curl * w_fingers
            dx -= sx * 0.0055 * curl * w_fingers
            dz -= 0.0035 * curl * w_fingers

        if w_hand > 0.45 and w_thumb < 0.25 and w_fingers < 0.25:
            # Slightly flatten dorsal-palmar mitten thickness
            dy -= nrm[1] * 0.0035 * w_hand

        # (f) Feet: calcaneus heel prominence + medial plantar arch + toe taper
        if w_foot > 0.35:
            bname = "foot_L" if x >= 0.0 else "foot_R"
            foot_h = rig[bname]["head"]  # ankle (~y=0.0, z=0.083)
            foot_t = rig[bname]["tail"]  # forefoot (~y=-0.119, z=0.083)
            # Foot longitudinal param: 0 at heel (+y ~ 0.05), 0.5 midfoot (-y ~ 0.05), 1.0 toes (-y ~ 0.16)
            # Heel prominence (posterior +Y, low z)
            if y > 0.015 and z < 0.075:
                heel_fac = smoothstep(0.015, 0.055, y) * (1.0 - smoothstep(0.045, 0.080, z))
                dy += 0.0095 * heel_fac * w_foot
                dx -= sx * max(0.0, sx * nrm[0]) * 0.0045 * heel_fac * w_foot
            # Medial plantar arch lift (sole z < 0.032, midfoot y in [-0.095, -0.005], medial side of foot centerline)
            foot_cx = abs(foot_h[0])
            medial_fac = smoothstep(foot_cx + 0.012, foot_cx - 0.028, ax)
            midfoot_fac = math.exp(-((y + 0.048) / 0.036) ** 2)
            sole_fac = 1.0 - smoothstep(0.010, 0.040, z)
            arch_lift = medial_fac * midfoot_fac * sole_fac
            dz += 0.0115 * arch_lift * w_foot
            dx += sx * 0.0035 * arch_lift * w_foot
            # Dorsal instep contour (top of midfoot slopes nicely down toward toes)
            dorsal_fac = smoothstep(0.042, 0.078, z) * smoothstep(-0.01, -0.10, y)
            dz -= 0.0065 * dorsal_fac * w_foot
            # Toe-box slight taper (anterior y < -0.10)
            if y < -0.095:
                toe_fac = smoothstep(-0.095, -0.155, y)
                dz -= max(0.0, nrm[2]) * 0.0045 * toe_fac * w_foot
                dx -= (x - sx * foot_cx) * 0.08 * toe_fac * w_foot

        disp[i] = [dx, dy, dz]

    # ------------------------------------------------------------------
    # 3. Symmetrize, smooth gently, enforce caps + edge ratios + no flips
    #    + zero new self-intersections
    # ------------------------------------------------------------------
    def enforce_sym_and_lock(d_arr: List[List[float]]) -> None:
        visited = [False] * n
        for i in range(n):
            if locked[i]:
                d_arr[i] = [0.0, 0.0, 0.0]
                visited[i] = True
                continue
            if visited[i]:
                continue
            m = mirror[i]
            if m == i or abs(verts[i][0]) < 1e-4:
                d_arr[i][0] = 0.0
                visited[i] = True
            else:
                ax_v = 0.5 * (d_arr[i][0] - d_arr[m][0])
                ay_v = 0.5 * (d_arr[i][1] + d_arr[m][1])
                az_v = 0.5 * (d_arr[i][2] + d_arr[m][2])
                d_arr[i] = [ax_v, ay_v, az_v]
                d_arr[m] = [-ax_v, ay_v, az_v]
                visited[i] = visited[m] = True

    def clamp_magnitude(d_arr: List[List[float]], cap_m: float = 0.0392) -> None:
        for i in range(n):
            l = math.sqrt(d_arr[i][0] ** 2 + d_arr[i][1] ** 2 + d_arr[i][2] ** 2)
            if l > cap_m:
                s = cap_m / l
                d_arr[i][0] *= s
                d_arr[i][1] *= s
                d_arr[i][2] *= s

    enforce_sym_and_lock(disp)

    # 2 gentle Laplacian passes on displacement field to prevent sharp creases
    # while keeping contact slimming strong
    for _ in range(2):
        nxt = [d[:] for d in disp]
        for i in range(n):
            if locked[i] or not adj[i]:
                continue
            avg_x = sum(disp[j][0] for j in adj[i]) / len(adj[i])
            avg_y = sum(disp[j][1] for j in adj[i]) / len(adj[i])
            avg_z = sum(disp[j][2] for j in adj[i]) / len(adj[i])
            alpha = 0.22
            nxt[i][0] = (1.0 - alpha) * disp[i][0] + alpha * avg_x
            nxt[i][1] = (1.0 - alpha) * disp[i][1] + alpha * avg_y
            nxt[i][2] = (1.0 - alpha) * disp[i][2] + alpha * avg_z
        disp = nxt
        enforce_sym_and_lock(disp)

    clamp_magnitude(disp, 0.0392)

    # Iterative edge-ratio [0.77, 1.32] & face-flip repair
    rest_face_normals = [
        v_norm(v_cross(v_sub(verts[b], verts[a]), v_sub(verts[c], verts[a])))
        for a, b, c in faces
    ]

    for _it in range(60):
        cur = [
            (verts[i][0] + disp[i][0], verts[i][1] + disp[i][1], verts[i][2] + disp[i][2])
            for i in range(n)
        ]
        bad_verts = set()
        for ei, (u, v) in enumerate(edges):
            r0 = rest_edge_len[ei]
            if r0 < 1e-9:
                continue
            r1 = v_len(v_sub(cur[v], cur[u]))
            ratio = r1 / r0
            if ratio < 0.77 or ratio > 1.32:
                bad_verts.add(u)
                bad_verts.add(v)
        for fi, (a, b, c) in enumerate(faces):
            fn = v_cross(v_sub(cur[b], cur[a]), v_sub(cur[c], cur[a]))
            if v_dot(fn, rest_face_normals[fi]) <= 1e-8:
                bad_verts.update((a, b, c))
        if not bad_verts:
            break
        for i in bad_verts:
            if not locked[i]:
                disp[i][0] *= 0.85
                disp[i][1] *= 0.85
                disp[i][2] *= 0.85
                m = mirror[i]
                if not locked[m]:
                    disp[m][0] = -disp[i][0]
                    disp[m][1] = disp[i][1]
                    disp[m][2] = disp[i][2]
        enforce_sym_and_lock(disp)

    # Exact self-intersection guard: damp any vertex involved in NEW self-intersections
    for _si in range(30):
        cur = [
            (verts[i][0] + disp[i][0], verts[i][1] + disp[i][1], verts[i][2] + disp[i][2])
            for i in range(n)
        ]
        cur_hits = find_self_intersections(cur, faces)
        new_hits = cur_hits - base_self_hits
        if not new_hits:
            break
        hit_verts = set()
        for fi, fj in new_hits:
            hit_verts.update(faces[fi])
            hit_verts.update(faces[fj])
        for i in hit_verts:
            if not locked[i]:
                disp[i][0] *= 0.65
                disp[i][1] *= 0.65
                disp[i][2] *= 0.65
                m = mirror[i]
                if not locked[m]:
                    disp[m][0] = -disp[i][0]
                    disp[m][1] = disp[i][1]
                    disp[m][2] = disp[i][2]
        enforce_sym_and_lock(disp)

    # Round to 1 decimal place in mm, enforce exact symmetry after rounding
    out: Dict[str, List[float]] = {}
    visited = [False] * n
    for i in range(n):
        if locked[i] or visited[i]:
            continue
        m = mirror[i]
        rx = round(disp[i][0] * 1000.0, 1)
        ry = round(disp[i][1] * 1000.0, 1)
        rz = round(disp[i][2] * 1000.0, 1)
        if m == i or abs(verts[i][0]) < 1e-4:
            rx = 0.0
        # Ensure rounded Euclidean norm <= 40.0 mm
        mag = math.sqrt(rx * rx + ry * ry + rz * rz)
        if mag > 40.0:
            s = 39.8 / mag
            rx = round(rx * s, 1)
            ry = round(ry * s, 1)
            rz = round(rz * s, 1)
        # Clean -0.0
        rx = 0.0 if rx == 0.0 else rx
        ry = 0.0 if ry == 0.0 else ry
        rz = 0.0 if rz == 0.0 else rz
        if rx != 0.0 or ry != 0.0 or rz != 0.0:
            out[str(i)] = [rx, ry, rz]
            if m != i and not locked[m]:
                mrx = 0.0 if rx == 0.0 else -rx
                out[str(m)] = [mrx, ry, rz]
        visited[i] = visited[m] = True

    return dict(sorted(out.items(), key=lambda kv: int(kv[0])))


# ---------------------------------------------------------------------------
# Full independent verifier (re-loads written JSON from disk!)
# ---------------------------------------------------------------------------
def verify_offsets_file(path: Path) -> None:
    data = json.loads(path.read_text(encoding="utf-8"))
    print(f"\n=== VERIFYING {path.relative_to(ROOT)} ({path.stat().st_size:,} bytes) ===")

    rest_data = {}
    for pk in ("P1", "P2"):
        verts, faces = load_obj(PACK_DIR / f"{pk}_rest.obj")
        vmeta = json.loads((PACK_DIR / f"{pk}_vertices.json").read_text(encoding="utf-8"))
        edges, adj = build_topology(len(verts), faces)
        mirror = build_mirror_map(verts)
        offs = data[pk]

        disp_mm = [(0.0, 0.0, 0.0)] * len(verts)
        for k, val in offs.items():
            idx = int(k)
            disp_mm[idx] = (float(val[0]), float(val[1]), float(val[2]))

        new_verts = [
            (
                verts[i][0] + disp_mm[i][0] / 1000.0,
                verts[i][1] + disp_mm[i][1] / 1000.0,
                verts[i][2] + disp_mm[i][2] / 1000.0,
            )
            for i in range(len(verts))
        ]

        # 1. Anchor check
        anchor_max = max(v_len(disp_mm[i]) for i, r in enumerate(vmeta) if r["anchor"])
        # 2. Max offset & count
        mags = [v_len(disp_mm[i]) for i in range(len(verts)) if v_len(disp_mm[i]) > 0]
        max_mm = max(mags) if mags else 0.0
        mean_mm = sum(mags) / len(mags) if mags else 0.0
        # 3. Rest edge ratios
        ratios = [
            v_len(v_sub(new_verts[v], new_verts[u])) / v_len(v_sub(verts[v], verts[u]))
            for u, v in edges
        ]
        min_ratio, max_ratio = min(ratios), max(ratios)
        # 4. Flipped faces
        flipped = 0
        for a, b, c in faces:
            n0 = v_cross(v_sub(verts[b], verts[a]), v_sub(verts[c], verts[a]))
            n1 = v_cross(v_sub(new_verts[b], new_verts[a]), v_sub(new_verts[c], new_verts[a]))
            if v_dot(n0, n1) <= 0.0 or v_len(n1) <= 1e-12:
                flipped += 1
        # 5. Rest self-intersections
        base_si = find_self_intersections(verts, faces)
        new_si = find_self_intersections(new_verts, faces)
        added_si = new_si - base_si
        # 6. L/R symmetry
        sym_err = 0.0
        for i in range(len(verts)):
            m = mirror[i]
            di, dm = disp_mm[i], disp_mm[m]
            err = math.sqrt(
                (di[0] + dm[0]) ** 2 + (di[1] - dm[1]) ** 2 + (di[2] - dm[2]) ** 2
            )
            if err > sym_err:
                sym_err = err
        # 7. Penetrating vertices slimming summary
        pen_moved = sum(1 for i, r in enumerate(vmeta) if r["pen_max_mm"] > 0 and v_len(disp_mm[i]) > 0)
        pen_total = sum(1 for r in vmeta if r["pen_max_mm"] > 0)
        pen_unlocked = sum(
            1 for i, r in enumerate(vmeta) if r["pen_max_mm"] > 0 and not r["anchor"] and not vmeta[mirror[i]]["anchor"]
        )

        print(
            f"{pk}: moved={len(offs)}/{len(verts)}, max={max_mm:.2f} mm, mean={mean_mm:.2f} mm, "
            f"anchor_max={anchor_max:.3f} mm, edge_ratio=[{min_ratio:.4f}, {max_ratio:.4f}], "
            f"flipped={flipped}, rest_SI={len(base_si)}->{len(new_si)} (new={len(added_si)}), "
            f"sym_err={sym_err:.4f} mm, pen_verts_moved={pen_moved}/{pen_unlocked} unlocked ({pen_total} total)"
        )

        assert anchor_max == 0.0, f"{pk} anchor moved!"
        assert max_mm <= 40.0 + 1e-6, f"{pk} max offset > 40 mm!"
        assert 0.75 <= min_ratio and max_ratio <= 1.35, f"{pk} edge ratio out of [0.75, 1.35]!"
        assert flipped == 0, f"{pk} flipped faces!"
        assert len(added_si) == 0, f"{pk} added self-intersections!"
        assert sym_err < 1e-6, f"{pk} symmetry error!"

        rest_data[pk] = (verts, faces, adj, disp_mm)

    # 8. Kabsch 1-ring posed penetration estimate before/after per keyframe
    print("\n=== KABSCH 1-RING POSED PENETRATION ESTIMATE (COMPUTED) ===")
    keyframes = ["4607_f7", "4626_f19", "4679_f13"]
    tot_v_before = tot_v_after = 0
    max_d_before = max_d_after = 0.0

    for kf in keyframes:
        p1_pose, p1_faces = load_obj(PACK_DIR / f"posed_{kf}_P1.obj")
        p2_pose, p2_faces = load_obj(PACK_DIR / f"posed_{kf}_P2.obj")

        def apply_kabsch(pk: str, posed_v: Sequence[Vec3]) -> List[Vec3]:
            rest_v, _, adj, disp_mm = rest_data[pk]
            out_v = list(posed_v)
            for i in range(len(rest_v)):
                d_mm = disp_mm[i]
                if d_mm == (0.0, 0.0, 0.0):
                    continue
                d_m = (d_mm[0] / 1000.0, d_mm[1] / 1000.0, d_mm[2] / 1000.0)
                nbrs = adj[i]
                R = kabsch_rotation_1ring(
                    rest_v[i],
                    posed_v[i],
                    [rest_v[j] for j in nbrs],
                    [posed_v[j] for j in nbrs],
                )
                rot_d = mat3_mul_vec(R, d_m)
                out_v[i] = v_add(posed_v[i], rot_d)
            return out_v

        p1_after = apply_kabsch("P1", p1_pose)
        p2_after = apply_kabsch("P2", p2_pose)

        b12_n, b12_max, b12_mean = measure_penetration(p1_pose, p2_pose, p2_faces)
        b21_n, b21_max, b21_mean = measure_penetration(p2_pose, p1_pose, p1_faces)
        a12_n, a12_max, a12_mean = measure_penetration(p1_after, p2_after, p2_faces)
        a21_n, a21_max, a21_mean = measure_penetration(p2_after, p1_after, p1_faces)

        b_tot = b12_n + b21_n
        a_tot = a12_n + a21_n
        b_max = max(b12_max, b21_max)
        a_max = max(a12_max, a21_max)
        tot_v_before += b_tot
        tot_v_after += a_tot
        max_d_before = max(max_d_before, b_max)
        max_d_after = max(max_d_after, a_max)

        print(
            f"{kf}: P1inP2 {b12_n}v({b12_max:.1f}mm)->{a12_n}v({a12_max:.1f}mm) | "
            f"P2inP1 {b21_n}v({b21_max:.1f}mm)->{a21_n}v({a21_max:.1f}mm) | "
            f"Total {b_tot}v->{a_tot}v ({(a_tot - b_tot) / max(1, b_tot) * 100:+.1f}%), "
            f"MaxDepth {b_max:.2f}->{a_max:.2f} mm"
        )

    print(
        f"ALL_3_KF: Total {tot_v_before}v -> {tot_v_after}v "
        f"({(tot_v_after - tot_v_before) / max(1, tot_v_before) * 100:+.1f}%), "
        f"PeakDepth {max_d_before:.2f} -> {max_d_after:.2f} mm"
    )


def main() -> None:
    payload: Dict[str, Dict[str, List[float]]] = {}
    for pk in ("P1", "P2"):
        verts, faces = load_obj(PACK_DIR / f"{pk}_rest.obj")
        rig = json.loads((PACK_DIR / f"{pk}_rig.json").read_text(encoding="utf-8"))
        vmeta = json.loads((PACK_DIR / f"{pk}_vertices.json").read_text(encoding="utf-8"))
        payload[pk] = synthesize_athlete_offsets(pk, verts, faces, rig, vmeta)

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    verify_offsets_file(OUT_PATH)


if __name__ == "__main__":
    main()
