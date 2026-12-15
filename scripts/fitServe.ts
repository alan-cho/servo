// Fit the sim's rig to pose landmarks extracted from a side-view serve video
// (tools/mocap/extract_pose.py), producing a reference motion in real time relative to contact.
//
//   bun scripts/fitServe.ts POSE.json BALL.json OUT.json [--slow 8] [--height 1.85]
//
// Calibration:
//   • Time: the tossed ball is in free fall, so its image-space parabola fixes the slow-motion
//     factor once the scale is known, or the scale once the factor is known. With a standard 240→30
//     fps factor of 8 (confirmed by the leg-length scale giving 8.2×), the ball fixes metres per pixel.
//   • Axes (camera side-on, serve direction to image right): court +Z = image right, +Y = image up,
//     +X = away from the camera. MediaPipe world: x right, y down, z negative towards the camera.

import { readFileSync, writeFileSync } from 'node:fs';
import { GRAVITY } from '../src/sim/constants';
import { type Pose, POSE_KEYS, J, JOINT_COUNT, fk, type Stance } from '../src/sim/rig';
import { type Vec3, DEG, cross, normalize, sub } from '../src/sim/vec3';

const [poseFile, ballFile, outFile] = process.argv.slice(2);
const arg = (name: string, dflt: number) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? Number(process.argv[i + 1]) : dflt;
};
const SLOW = arg('slow', 8);

interface Frame { t: number; image: number[][] | null; world: number[][] | null }
const P = JSON.parse(readFileSync(poseFile, 'utf8')) as { fps: number; width: number; height: number; frames: Frame[] };
const ball = JSON.parse(readFileSync(ballFile, 'utf8')) as [number, number, number, number][];
const frames = P.frames.filter((f) => f.image && f.world);

// ---- Calibration from the toss ----------------------------------------------------------------
// Contact: the frame after which the tracked ball jumps sideways (it leaves on the racket).
let contactVideo = ball[ball.length - 1][0];
for (let i = 1; i < ball.length; i++) {
  if (Math.abs(ball[i][1] - ball[i - 1][1]) > 25) { contactVideo = (ball[i][0] + ball[i - 1][0]) / 2; break; }
}
const toss = ball.filter((b) => b[0] < contactVideo - 0.1);
const releaseVideo = toss[0][0];
// Least-squares parabola y = a t² + b t + c on the toss.
const fit = polyfit2(toss.map((b) => b[0]), toss.map((b) => b[2]));
const metresPerPx = GRAVITY / (2 * fit[0] * SLOW * SLOW);
const toReal = (tv: number) => (tv - contactVideo) / SLOW;
console.log(`contact at video ${contactVideo.toFixed(2)}s; toss release ${toReal(releaseVideo).toFixed(2)}s; ` +
  `scale ${(metresPerPx * 1000).toFixed(2)} mm/px`);

function polyfit2(x: number[], y: number[]): [number, number, number] {
  // Normal equations for [a, b, c].
  const S = (p: number) => x.reduce((s, xi) => s + xi ** p, 0);
  const T = (p: number) => x.reduce((s, xi, i) => s + xi ** p * y[i], 0);
  const A = [[S(4), S(3), S(2)], [S(3), S(2), S(1)], [S(2), S(1), x.length]], r = [T(2), T(1), T(0)];
  const det = (m: number[][]) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const d = det(A);
  return [0, 1, 2].map((c) => det(A.map((row, i) => row.map((v, j) => (j === c ? r[i] : v)))) / d) as [number, number, number];
}

// ---- Landmarks → court frame, with left/right swap repair ------------------------------------
const L = { sh: 11, el: 13, wr: 15, idx: 19, hip: 23, kn: 25, ank: 27, heel: 29, toe: 31 };
const R = { sh: 12, el: 14, wr: 16, idx: 20, hip: 24, kn: 26, ank: 28, heel: 30, toe: 32 };
const ARM = ['sh', 'el', 'wr', 'idx'] as const, LEG = ['hip', 'kn', 'ank', 'heel', 'toe'] as const;
const court = (w: number[]): Vec3 => [w[2], -w[1], w[0]];

function swapGroup(lm: number[][], keys: readonly (keyof typeof L)[]): number[][] {
  const out = lm.map((p) => [...p]);
  for (const k of keys) { out[L[k]] = lm[R[k]]; out[R[k]] = lm[L[k]]; }
  return out;
}
function groupCost(a: number[][], b: number[][], keys: readonly (keyof typeof L)[]): number {
  let c = 0;
  for (const k of keys) for (const i of [L[k], R[k]]) c += Math.hypot(a[i][0] - b[i][0], a[i][1] - b[i][1], a[i][2] - b[i][2]);
  return c;
}
let prevW: number[][] | null = null, prevI: number[][] | null = null;
let swaps = 0;
for (const f of frames) {
  for (const keys of [ARM, LEG]) {
    if (prevW && prevI) {
      const sw = swapGroup(f.world!, keys);
      // Image positions are the more reliable cue for which limb is which; world breaks ties.
      const keep = groupCost(f.image!.map((p) => [p[0], p[1], 0]), prevI.map((p) => [p[0], p[1], 0]), keys) * 3 + groupCost(f.world!, prevW, keys);
      const swI = swapGroup(f.image!, keys);
      const swap = groupCost(swI.map((p) => [p[0], p[1], 0]), prevI.map((p) => [p[0], p[1], 0]), keys) * 3 + groupCost(sw, prevW, keys);
      if (swap < 0.6 * keep) { f.world = sw; f.image = swI; swaps++; }
    }
  }
  prevW = f.world; prevI = f.image;
}
console.log(`left/right swaps repaired: ${swaps}`);

// ---- Per-frame rig fit -------------------------------------------------------------------------
const pose0: Pose = {
  pelvisX: -0.75, pelvisY: 1, pelvisZ: -0.3, pelvisYaw: -80 * DEG, trunkYaw: -80 * DEG, trunkRoll: 0, trunkPitch: 0,
  rAbduction: 20 * DEG, rHorizontal: 40 * DEG, rExternalRot: 0, rElbow: 40 * DEG, rPronation: 0, rWrist: 0,
  lAbduction: 20 * DEG, lHorizontal: 40 * DEG, lElbow: 40 * DEG,
};

/** Trunk yaw/roll/pitch from the shoulder line (x, towards the left shoulder) and spine (y). */
function trunkAngles(xAxis: Vec3, yAxis: Vec3): [number, number, number] {
  const y = normalize(yAxis);
  const z = normalize(cross(xAxis, y));
  const x = cross(y, z);
  const b = Math.asin(Math.max(-1, Math.min(1, x[1])));
  const a = Math.atan2(-x[2], x[0]);
  // Undo Ry(a), then Rz(b), on the y column to read the pitch.
  const ca = Math.cos(a), sa = Math.sin(a);
  const v1: Vec3 = [y[0] * ca - y[2] * sa, y[1], y[0] * sa + y[2] * ca];
  const cb = Math.cos(b), sb = Math.sin(b);
  const v2: Vec3 = [v1[0] * cb + v1[1] * sb, -v1[0] * sb + v1[1] * cb, v1[2]];
  return [a, b, Math.atan2(v2[2], v2[1])];
}

const scratch = new Float32Array(JOINT_COUNT * 3);
const STAND: Stance = { rAnkle: [-0.95, 0.08, -0.5], lAnkle: [-0.68, 0.08, -0.08], rFootDir: [-1, 0, 0], lFootDir: [-1, 0, 0] };
function jointDir(p: Pose, a: number, b: number): Vec3 {
  fk(p, STAND, scratch, 0);
  return normalize([scratch[b * 3] - scratch[a * 3], scratch[b * 3 + 1] - scratch[a * 3 + 1], scratch[b * 3 + 2] - scratch[a * 3 + 2]]);
}

/** Damped least squares on bone directions for one arm. */
function fitArm(p: Pose, keys: (keyof Pose)[], bones: [number, number, Vec3][], iters = 25): void {
  const resid = (q: Pose) => bones.flatMap(([a, b, target]) => sub(jointDir(q, a, b), target));
  for (let it = 0; it < iters; it++) {
    const r0 = resid(p);
    const Jm = keys.map((k) => { const q = { ...p, [k]: p[k] + 1e-4 }; return resid(q).map((v, i) => (v - r0[i]) / 1e-4); });
    const n = keys.length;
    const A = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => Jm[i].reduce((s, v, m) => s + v * Jm[j][m], 0) + (i === j ? 0.02 : 0)));
    const g = Jm.map((col) => col.reduce((s, v, m) => s + v * r0[m], 0));
    const dx = solve(A, g.map((v) => -v));
    keys.forEach((k, i) => { p[k] += Math.max(-0.3, Math.min(0.3, dx[i])); });
    if (Math.hypot(...dx) < 1e-5) break;
  }
}
function solve(A: number[][], b: number[]): number[] {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    [M[c], M[piv]] = [M[piv], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((r, i) => r[n] / r[i]);
}

const W = P.width, H = P.height;
const px = (f: Frame, i: number) => [f.image![i][0] * W, f.image![i][1] * H];
// Ground line: the lowest ankle in the first second (feet planted), ankle centre 8 cm up.
const first = frames.filter((f) => f.t < frames[0].t + 1);
const groundPx = Math.max(...first.map((f) => Math.max(px(f, 27)[1], px(f, 28)[1]))) + 0.08 / metresPerPx;
const hip0 = (() => { const f = frames[0]; return (px(f, 23)[0] + px(f, 24)[0]) / 2; })();
const START_Z = -0.3;

const out: { t: number; pose: Pose; lAnkle: Vec3; rAnkle: Vec3 }[] = [];
const cur: Pose = { ...pose0 };
for (const f of frames) {
  const t = toReal(f.t);
  if (t < toReal(releaseVideo) - 0.6 || t > 0.6) continue;
  const w = (i: number) => court(f.world![i]);
  const mid = (a: Vec3, b: Vec3): Vec3 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  const hips = mid(w(L.hip), w(R.hip)), shoulders = mid(w(L.sh), w(R.sh));
  const hipLine = sub(w(L.hip), w(R.hip));
  cur.pelvisYaw = Math.atan2(-hipLine[2], hipLine[0]);
  [cur.trunkYaw, cur.trunkRoll, cur.trunkPitch] = trunkAngles(sub(w(L.sh), w(R.sh)), sub(shoulders, hips));
  fitArm(cur, ['rAbduction', 'rHorizontal', 'rExternalRot', 'rElbow'], [
    [J.R_SHOULDER, J.R_ELBOW, normalize(sub(w(R.el), w(R.sh)))],
    [J.R_ELBOW, J.R_WRIST, normalize(sub(w(R.wr), w(R.el)))],
  ]);
  fitArm(cur, ['lAbduction', 'lHorizontal', 'lElbow'], [
    [J.L_SHOULDER, J.L_ELBOW, normalize(sub(w(L.el), w(L.sh)))],
    [J.L_ELBOW, J.L_WRIST, normalize(sub(w(L.wr), w(L.el)))],
  ]);
  // Translation from the image (side view): image x → court Z, image y → height.
  const hipPx = [(px(f, 23)[0] + px(f, 24)[0]) / 2, (px(f, 23)[1] + px(f, 24)[1]) / 2];
  cur.pelvisZ = START_Z + (hipPx[0] - hip0) * metresPerPx;
  cur.pelvisY = (groundPx - hipPx[1]) * metresPerPx + 0.04;
  const ank = (i: number, x: number): Vec3 => [x, (groundPx - px(f, i)[1]) * metresPerPx, START_Z + (px(f, i)[0] - hip0) * metresPerPx];
  out.push({ t, pose: { ...cur }, lAnkle: ank(27, -0.68), rAnkle: ank(28, -0.95) });
}

// Light temporal smoothing (centred 5-tap) to remove landmark jitter; joint angles are unwrapped first.
for (const k of POSE_KEYS) {
  for (let i = 1; i < out.length; i++) {
    let d = out[i].pose[k] - out[i - 1].pose[k];
    while (d > Math.PI) { out[i].pose[k] -= 2 * Math.PI; d -= 2 * Math.PI; }
    while (d < -Math.PI) { out[i].pose[k] += 2 * Math.PI; d += 2 * Math.PI; }
  }
  const raw = out.map((o) => o.pose[k]);
  out.forEach((o, i) => {
    const win = raw.slice(Math.max(0, i - 2), i + 3);
    o.pose[k] = win.reduce((s, v) => s + v, 0) / win.length;
  });
}

writeFileSync(outFile, JSON.stringify({
  source: 'Side-view super-slow-motion serve video; MediaPipe Pose (heavy) landmarks fitted to the sim rig.',
  slowMotionFactor: SLOW,
  metresPerPixel: metresPerPx,
  tossReleaseT: toReal(releaseVideo),
  // For overlaying the fit on the source video (court Z, Y → image x, y).
  projection: { contactVideoT: contactVideo, hip0Px: hip0, groundPx, startZ: START_Z },
  tossApexAboveContact: (fit[1] * fit[1] / (4 * fit[0]) - fit[2] + (fit[0] * contactVideo ** 2 + fit[1] * contactVideo + fit[2])) * metresPerPx,
  frames: out.map((o) => ({
    t: +o.t.toFixed(4),
    pose: Object.fromEntries(POSE_KEYS.map((k) => [k, +o.pose[k].toFixed(4)])),
    lAnkle: o.lAnkle.map((v) => +v.toFixed(3)),
    rAnkle: o.rAnkle.map((v) => +v.toFixed(3)),
    joints: (() => {
      const st: Stance = { lAnkle: o.lAnkle, rAnkle: o.rAnkle, lFootDir: [-0.55, 0, 0.85], rFootDir: [-1, 0, 0.25] };
      fk(o.pose, st, scratch, 0);
      return Array.from(scratch, (v) => +v.toFixed(3));
    })(),
  })),
}));
console.log(`wrote ${out.length} frames (${out[0].t.toFixed(2)}…${out[out.length - 1].t.toFixed(2)} s)`);
