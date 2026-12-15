// Coaching-style contact notation ↔ racket face and swing path angles.
//
// The ball is viewed from behind (from the server, looking down the court). Screen +x is the
// server's right (world −X) and screen +y is up. Coordinates are in ball radii (unit disk).
//
// • Contact point: where the strings touch the ball. The face normal points through the ball
//   centre from that point, so hitting the right side of the ball (3 o'clock) aims the face left,
//   and hitting above centre closes the face.
// • Brush: the direction the strings slide across the back of the ball (the racket path's component
//   along the face) and how steeply (angle between path and face normal). Brushing up gives
//   topspin, brushing right gives slice sidespin, up-and-right ("7 to 1") gives kick.

import { DEG } from './vec3';

export interface Angles { elevationDeg: number; azimuthDeg: number }
export interface Point2 { x: number; y: number }

type V3 = [number, number, number];
const dir = (a: Angles): V3 => {
  const e = a.elevationDeg * DEG, z = a.azimuthDeg * DEG;
  return [Math.cos(e) * Math.sin(z), Math.sin(e), Math.cos(e) * Math.cos(z)];
};
const angles = (d: V3): Angles => ({
  elevationDeg: Math.atan2(d[1], Math.hypot(d[0], d[2])) / DEG,
  azimuthDeg: Math.atan2(d[0], d[2]) / DEG,
});
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Face angles → contact point on the ball (unit disk, server's view). */
export function faceToContact(face: Angles): Point2 {
  const n = dir(face);
  return { x: n[0], y: -n[1] };
}

/** Contact point (unit disk, server's view) → face angles. */
export function contactToFace(p: Point2): Angles {
  const r2 = p.x * p.x + p.y * p.y;
  const s = r2 > 0.98 ? Math.sqrt(0.98 / r2) : 1;
  const x = p.x * s, y = p.y * s;
  return angles([x, -y, Math.sqrt(Math.max(1 - x * x - y * y, 0))]);
}

/** Brush as seen on the ball: unit screen direction and the path-to-face angle in degrees. */
export function brushOf(face: Angles, path: Angles): { dir: Point2; angleDeg: number } {
  const n = dir(face), p = dir(path);
  const c = Math.min(Math.max(dot(n, p), -1), 1);
  const t: V3 = [p[0] - c * n[0], p[1] - c * n[1], p[2] - c * n[2]];
  const l = Math.hypot(t[0], t[1]); // screen projection of the tangential part
  return { dir: l > 1e-9 ? { x: -t[0] / l, y: t[1] / l } : { x: 0, y: 0 }, angleDeg: Math.acos(c) / DEG };
}

/** Swing path from a face and a brush (screen direction + angle). */
export function pathFromBrush(face: Angles, brushDir: Point2, angleDeg: number): Angles {
  const n = dir(face);
  // Screen direction back to world (screen +x = world −X). Pick the depth component that makes it
  // lie in the face plane, so its screen projection is exactly brushDir (inverse of brushOf).
  const tx = -brushDir.x, ty = brushDir.y;
  const t: V3 = [tx, ty, -(tx * n[0] + ty * n[1]) / Math.max(n[2], 1e-6)];
  const l = Math.hypot(t[0], t[1], t[2]);
  if (l < 1e-9) return angles(n);
  const a = angleDeg * DEG;
  return angles([
    Math.cos(a) * n[0] + (Math.sin(a) * t[0]) / l,
    Math.cos(a) * n[1] + (Math.sin(a) * t[1]) / l,
    Math.cos(a) * n[2] + (Math.sin(a) * t[2]) / l,
  ]);
}

/** Clock position of a screen point or direction: 12 is up, 3 is the server's right. */
export function clockOf(p: Point2): number {
  const h = Math.round(((Math.atan2(p.x, p.y) / (2 * Math.PI)) * 12 + 12) % 12);
  return h === 0 ? 12 : h;
}

/** Plain-words brush direction, e.g. "up and right". */
export function brushWords(d: Point2): string {
  const v = d.y > 0.38 ? 'up' : d.y < -0.38 ? 'down' : '';
  const h = d.x > 0.38 ? 'right' : d.x < -0.38 ? 'left' : '';
  return v && h ? `${v} and ${h}` : v || h || 'straight through';
}
