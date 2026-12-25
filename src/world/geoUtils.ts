import type { BuildingData, Vec2, WaterwayData, WorldData } from '../types/world';

export function distToSegment(px: number, pz: number, a: Vec2, b: Vec2): number {
  const vx = b[0] - a[0];
  const vz = b[1] - a[1];
  const wx = px - a[0];
  const wz = pz - a[1];
  const c1 = vx * wx + vz * wz;
  if (c1 <= 0) return Math.hypot(px - a[0], pz - a[1]);
  const c2 = vx * vx + vz * vz;
  if (c2 <= c1) return Math.hypot(px - b[0], pz - b[1]);
  const t = c1 / c2;
  const bx = a[0] + t * vx;
  const bz = a[1] + t * vz;
  return Math.hypot(px - bx, pz - bz);
}

/** Returns signed clearance relative to nearest river half-width (<0 inside channel) */
export function riverSignedDist(x: number, z: number, waterways: WaterwayData[]): number {
  let best = Infinity;
  for (const w of waterways) {
    const hw = w.width * 0.5;
    for (let i = 0; i < w.points.length - 1; i++) {
      const d = distToSegment(x, z, w.points[i], w.points[i + 1]) - hw;
      if (d < best) best = d;
    }
  }
  return best;
}

export function pointInPolygon(x: number, z: number, poly: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], zi = poly[i][1];
    const xj = poly[j][0], zj = poly[j][1];
    const intersect = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function distToPolygonEdge(x: number, z: number, poly: Vec2[]): number {
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const d = distToSegment(x, z, poly[j], poly[i]);
    if (d < best) best = d;
  }
  return best;
}

/** True ONLY if point is outside every building polygon by at least `margin` world units */
export function isClearOfBuildings(
  x: number,
  z: number,
  buildings: BuildingData[],
  margin = 1.4
): boolean {
  for (const b of buildings) {
    if (b.polygon.length < 3) continue;
    if (pointInPolygon(x, z, b.polygon)) return false;
    if (margin > 0 && distToPolygonEdge(x, z, b.polygon) < margin) return false;
  }
  return true;
}

/** True if point sits strictly within Jinye Bridge or Yulin West Bridge deck corridor */
export function isOnBridge(x: number, z: number, bridges: WorldData['bridges']): boolean {
  const j = bridges.jinye;
  if (Math.abs(x - j.start[0]) <= j.width * 0.42 && z >= Math.min(j.start[1], j.end[1]) - 2.0 && z <= Math.max(j.start[1], j.end[1]) + 2.0) {
    return true;
  }
  const y = bridges.yulinWest;
  if (Math.abs(x - y.start[0]) <= y.width * 0.42 && z >= Math.min(y.start[1], y.end[1]) - 2.0 && z <= Math.max(y.start[1], y.end[1]) + 2.0) {
    return true;
  }
  return false;
}

export function distToPolyline(x: number, z: number, pts: Vec2[]): number {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const d = distToSegment(x, z, pts[i], pts[i + 1]);
    if (d < best) best = d;
  }
  return best;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function polygonArea2D(pts: Vec2[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const j = (i + 1) % pts.length;
    a += pts[i][0] * pts[j][1] - pts[j][0] * pts[i][1];
  }
  return Math.abs(a) * 0.5;
}
