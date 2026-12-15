// Swing model: user-facing serve parameters → keyframed joint angles over time.
//
// The serve is a sequence of key poses (ready → toss release → trophy → racket drop → contact →
// follow-through → finish). Each pose DOF is a cubic Hermite spline through those keys.
//
// The contact key is special. Its incoming tangents (joint angular velocities just before impact)
// are solved so the racket head moves at exactly the requested speed along the requested swing
// path. The racket-drop pose is then back-computed from those velocities, and the follow-through
// shifted by them. A different swing path therefore visibly changes the body motion into and out
// of contact, not just the numbers.
//
// Kinetic-chain timing: each joint has a `peak` factor c ∈ (0, 1]. On the drop→contact segment
// the Hermite cubic starts at rest and ends with slope c·3Δq/Δt. c = 1 means that joint is still
// accelerating at contact (shoulder internal rotation, pronation). Smaller c means it peaked
// earlier and is slowing down (trunk, elbow extension). That is the proximal-to-distal sequence.

import { GRAVITY } from './constants';
import { type Pose, type Stance, J, JOINT_COUNT, POSE_KEYS, SEG, fk, racketFrame } from './rig';
import { type Vec3, DEG, len, lerp, normalize, sub, v3 } from './vec3';

export interface SwingParams {
  // Racket at contact
  racketSpeedKmh: number; // racket-head speed at contact
  pathElevationDeg: number; // swing path angle above horizontal (low-to-high brush)
  pathAzimuthDeg: number; // swing path angle left(+) / right(−) of straight down the court
  faceElevationDeg: number; // racket-face normal angle above horizontal (− = closed)
  faceAzimuthDeg: number; // racket-face aim left(+) / right(−)
  // Body
  tossHeight: number; // m, apex of the toss above the contact point
  kneeBendDeg: number; // knee flexion at the trophy position
  jumpHeight: number; // m, pelvis rise above standing at contact
  shoulderTiltDeg: number; // trunk side-bend at trophy (front shoulder up)
  backArchDeg: number; // trunk extension at racket drop
  racketDropDeg: number; // shoulder external rotation at racket drop
  trunkRotationDeg: number; // chest facing at contact (0 = square to the net, −90 = side-on)
  forwardLeanDeg: number; // trunk lean into the court at contact
  armElevationDeg: number; // hitting-arm abduction at contact (higher = higher contact)
}

/**
 * Flat first serve. Body defaults come from a fitted reference video (scripts/fitServe.ts); face
 * angles are tuned with scripts/aim.ts to land near the T, deuce court.
 */
export const DEFAULT_PARAMS: SwingParams = {
  racketSpeedKmh: 165,
  pathElevationDeg: 2,
  pathAzimuthDeg: 9,
  faceElevationDeg: -5.7,
  faceAzimuthDeg: 3.2,
  tossHeight: 0.5,
  kneeBendDeg: 85,
  jumpHeight: 0.2,
  shoulderTiltDeg: 8,
  backArchDeg: 18,
  racketDropDeg: 175,
  trunkRotationDeg: -15,
  forwardLeanDeg: 10,
  armElevationDeg: 128,
};

export type KeyName = 'ready' | 'release' | 'trophy' | 'drop' | 'contact' | 'follow' | 'finish';

export const STANCE: Stance = {
  rAnkle: v3(-0.95, 0.08, -0.5),
  lAnkle: v3(-0.68, 0.08, -0.08),
  rFootDir: normalize(v3(-1, 0, 0.25)),
  lFootDir: normalize(v3(-0.55, 0, 0.85)),
};
const LANDING: Stance = {
  rAnkle: v3(-0.85, 0.08, 0.1),
  lAnkle: v3(-0.45, 0.08, 0.4), // video: front foot lands ≈0.4 m inside the baseline
  rFootDir: normalize(v3(-0.6, 0, 0.8)),
  lFootDir: normalize(v3(-0.2, 0, 1)),
};

/** Pelvis height that gives the requested knee flexion, given a horizontal hip–ankle offset. */
function pelvisHeightForKnee(kneeFlexion: number, horizontalOffset: number): number {
  const legSpan = 2 * SEG.thigh * Math.cos(kneeFlexion / 2); // thigh == shin
  const vertical = Math.sqrt(Math.max(legSpan * legSpan - horizontalOffset * horizontalOffset, 0.25));
  return STANCE.lAnkle[1] + vertical + SEG.hipDrop;
}

const STAND_Y = pelvisHeightForKnee(10 * DEG, 0.2);
const rad = (d: number) => d * DEG;
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

interface DofSpec {
  /** Share of the swing-path correction this joint absorbs (0 = not driven by the solve). */
  weight: number;
  /** Kinetic-chain peak factor, see header. Only used when weight > 0. */
  peak: number;
  min: number;
  max: number;
  /** Typical peak angular speed (rad/s) in elite serves, for flagging strain. */
  peakRate: number;
}
const D = (weight: number, peak: number, minDeg: number, maxDeg: number, peakRateDeg: number): DofSpec =>
  ({ weight, peak, min: rad(minDeg), max: rad(maxDeg), peakRate: rad(peakRateDeg) });
const FREE: DofSpec = { weight: 0, peak: 1, min: -Infinity, max: Infinity, peakRate: Infinity };

const DOF: Record<keyof Pose, DofSpec> = {
  pelvisX: FREE, pelvisY: FREE, pelvisZ: FREE, pelvisYaw: FREE,
  trunkYaw: D(1, 0.35, -150, 90, 1100),
  trunkRoll: D(0.6, 0.6, -45, 45, 1000),
  trunkPitch: D(1, 0.7, -40, 60, 1500),
  rAbduction: D(1, 0.8, 0, 180, 2100),
  rHorizontal: D(1, 0.8, -60, 130, 1200),
  rExternalRot: D(2, 1, -60, 185, 2800),
  rElbow: D(0.4, 0.35, 0, 150, 2000),
  rPronation: D(1.5, 1, -90, 140, 2200),
  rWrist: D(0.6, 1, -70, 60, 2000),
  lAbduction: FREE, lHorizontal: FREE, lElbow: FREE,
};
const SOLVED = POSE_KEYS.filter((k) => DOF[k].weight > 0);

/**
 * Hitting-arm angles at contact that video can't measure (motion blur, occlusion). Tuned so the
 * body's natural swing path matches a flat first serve with no joint beyond typical elite speeds;
 * see scripts/tuneContactArm.ts.
 */
export const CONTACT_ARM = { horizontalDeg: -16, externalRotDeg: 108 };

function contactPose(p: SwingParams): Pose {
  return {
    pelvisX: -0.62, pelvisY: STAND_Y + p.jumpHeight, pelvisZ: 0.06,
    pelvisYaw: rad(-39),
    trunkYaw: rad(p.trunkRotationDeg),
    trunkRoll: rad(-40), // hitting shoulder well above the tossing one (video: about −45°)
    trunkPitch: rad(p.forwardLeanDeg),
    rAbduction: rad(p.armElevationDeg),
    rHorizontal: rad(CONTACT_ARM.horizontalDeg),
    rExternalRot: rad(CONTACT_ARM.externalRotDeg),
    rElbow: rad(8),
    rPronation: rad(20),
    rWrist: rad(0),
    // The tossing arm is still up and in front at contact; it tucks in during the follow-through.
    lAbduction: rad(130), lHorizontal: rad(55), lElbow: rad(10),
  };
}

/** Natural racket-drop pose before any swing-path adjustment. */
function naturalDropPose(p: SwingParams, c: Pose): Pose {
  return {
    pelvisX: c.pelvisX - 0.04, pelvisY: c.pelvisY - 0.14, pelvisZ: c.pelvisZ - 0.12,
    pelvisYaw: rad(-105), // hips still closed at the drop, then unwind fast
    trunkYaw: rad(Math.min(p.trunkRotationDeg - 75, -80)),
    trunkRoll: c.trunkRoll + rad(30), // video: about −9° at the drop, −45° at contact
    trunkPitch: rad(-p.backArchDeg),
    rAbduction: rad(100),
    rHorizontal: rad(-15),
    rExternalRot: rad(p.racketDropDeg),
    rElbow: rad(100),
    rPronation: c.rPronation - rad(45),
    rWrist: c.rWrist - rad(30),
    lAbduction: rad(150), lHorizontal: rad(20), lElbow: rad(8),
  };
}

/** Natural early follow-through, before the swing-path adjustment shifts it. */
function naturalFollowPose(c: Pose): Pose {
  return {
    pelvisX: c.pelvisX + 0.05, pelvisY: c.pelvisY + 0.03, pelvisZ: c.pelvisZ + 0.15,
    pelvisYaw: c.pelvisYaw + rad(40),
    trunkYaw: c.trunkYaw + rad(40),
    trunkRoll: c.trunkRoll + rad(25), // video: tilt unwinds from ≈−50° to ≈−25° by +0.1 s
    trunkPitch: c.trunkPitch + rad(22),
    rAbduction: c.rAbduction - rad(65), // video: arm elevation 131° at contact → ≈65° 0.12 s later
    rHorizontal: c.rHorizontal + rad(35),
    rExternalRot: c.rExternalRot - rad(90),
    rElbow: c.rElbow + rad(5),
    rPronation: c.rPronation + rad(55),
    rWrist: c.rWrist + rad(25),
    lAbduction: rad(90), lHorizontal: rad(40), lElbow: rad(25),
  };
}

function trophyPose(p: SwingParams): Pose {
  return {
    pelvisX: -0.74, pelvisY: pelvisHeightForKnee(rad(p.kneeBendDeg), 0.28), pelvisZ: -0.17,
    pelvisYaw: rad(-85),
    trunkYaw: rad(-106),
    trunkRoll: rad(p.shoulderTiltDeg),
    trunkPitch: rad(2 - p.backArchDeg * 0.5),
    rAbduction: rad(95), rHorizontal: rad(-35), rExternalRot: rad(85), rElbow: rad(95),
    rPronation: rad(-20), rWrist: rad(-15),
    lAbduction: rad(178), lHorizontal: rad(0), lElbow: rad(0),
  };
}

function readyPose(): Pose {
  return {
    pelvisX: -0.8, pelvisY: pelvisHeightForKnee(rad(50), 0.2), pelvisZ: -0.33,
    pelvisYaw: rad(-60),
    trunkYaw: rad(-88), trunkRoll: 0, trunkPitch: rad(12),
    rAbduction: rad(15), rHorizontal: rad(55), rExternalRot: rad(10), rElbow: rad(65),
    rPronation: rad(-10), rWrist: rad(-10),
    lAbduction: rad(15), lHorizontal: rad(45), lElbow: rad(70),
  };
}

function releasePose(p: SwingParams): Pose {
  return {
    pelvisX: -0.78, pelvisY: pelvisHeightForKnee(rad(p.kneeBendDeg * 0.55), 0.26), pelvisZ: -0.38,
    pelvisYaw: rad(-72),
    trunkYaw: rad(-102), trunkRoll: rad(p.shoulderTiltDeg * 0.3), trunkPitch: rad(4),
    rAbduction: rad(50), rHorizontal: rad(-45), rExternalRot: rad(35), rElbow: rad(35),
    rPronation: rad(-15), rWrist: rad(-10),
    lAbduction: rad(125), lHorizontal: rad(45), lElbow: rad(5),
  };
}

function finishPose(): Pose {
  return {
    pelvisX: -0.5, pelvisY: STAND_Y - 0.12, pelvisZ: 0.4,
    pelvisYaw: rad(35),
    trunkYaw: rad(42), trunkRoll: rad(10), trunkPitch: rad(37),
    rAbduction: rad(15), rHorizontal: rad(75), rExternalRot: rad(-15), rElbow: rad(35),
    rPronation: rad(70), rWrist: rad(10),
    lAbduction: rad(20), lHorizontal: rad(20), lElbow: rad(60),
  };
}

const elevationOf = (d: Vec3) => Math.atan2(d[1], Math.hypot(d[0], d[2]));
const azimuthOf = (d: Vec3) => Math.atan2(d[0], d[2]);
export const dirFromAngles = (elev: number, azim: number): Vec3 =>
  [Math.cos(elev) * Math.sin(azim), Math.sin(elev), Math.cos(elev) * Math.cos(azim)];

/** Adjust pronation and wrist so the racket face normal points at (elev, azim). 2-D Newton. */
function aimFace(pose: Pose, elev: number, azim: number): void {
  const err = (q: Pose) => {
    const n = racketFrame(q).normal;
    const da = azimuthOf(n) - azim;
    return [elevationOf(n) - elev, Math.atan2(Math.sin(da), Math.cos(da))];
  };
  const h = 1e-5;
  for (let i = 0; i < 30; i++) {
    const e = err(pose);
    if (Math.abs(e[0]) + Math.abs(e[1]) < 1e-8) break;
    const e1 = err({ ...pose, rPronation: pose.rPronation + h });
    const e2 = err({ ...pose, rWrist: pose.rWrist + h });
    const a = (e1[0] - e[0]) / h, b = (e2[0] - e[0]) / h;
    const c = (e1[1] - e[1]) / h, d = (e2[1] - e[1]) / h;
    const det = a * d - b * c;
    if (Math.abs(det) < 1e-9) break;
    pose.rPronation = clamp(pose.rPronation - (d * e[0] - b * e[1]) / det, DOF.rPronation.min, DOF.rPronation.max);
    pose.rWrist = clamp(pose.rWrist - (-c * e[0] + a * e[1]) / det, DOF.rWrist.min, DOF.rWrist.max);
  }
}

/** Jacobian of racket-centre position w.r.t. each pose DOF (one column per POSE_KEYS entry). */
function racketJacobian(pose: Pose): Vec3[] {
  const base = racketFrame(pose).centre;
  const h = 1e-6;
  return POSE_KEYS.map((k) => {
    const c = racketFrame({ ...pose, [k]: pose[k] + h }).centre;
    return [(c[0] - base[0]) / h, (c[1] - base[1]) / h, (c[2] - base[2]) / h] as Vec3;
  });
}

function solve3(m: number[][], r: Vec3): Vec3 {
  const det3 = (a: number[][]) =>
    a[0][0] * (a[1][1] * a[2][2] - a[1][2] * a[2][1]) -
    a[0][1] * (a[1][0] * a[2][2] - a[1][2] * a[2][0]) +
    a[0][2] * (a[1][0] * a[2][1] - a[1][1] * a[2][0]);
  const d = det3(m);
  return [0, 1, 2].map((c) => det3(m.map((row, i) => row.map((x, j) => (j === c ? r[i] : x)))) / d) as Vec3;
}

export interface Timeline {
  names: KeyName[];
  times: number[];
  poses: Pose[];
  /** dq/dt arriving at / leaving each key. They differ only at contact (impact is a kink). */
  tangentsIn: Pose[];
  tangentsOut: Pose[];
  /** Pelvis translation has its own track: ground push-off, ballistic flight, landing. */
  pelvis: PelvisTrack;
  /** Right ankle after takeoff: kicks up and back for balance, then steps through (absolute coords). */
  rightFoot: HermiteTrack;
  /** Joints that hold still after the trophy and start their acceleration late (see buildTimeline). */
  lateStart: LateStart[];
  tRelease: number;
  tContact: number;
  tTakeoff: number;
  tLanding: number;
  tEnd: number;
  contactBall: Vec3; // ball centre at contact
  releasePos: Vec3; // ball centre when it leaves the hand
  /** Swing path the body settings produce before steering towards the requested path. */
  naturalPath: { elevationDeg: number; azimuthDeg: number };
  /** Joints the requested swing drives faster than elite servers typically reach. */
  strain: JointStrain[];
}

/**
 * A joint that holds still and then eases into contact (s³, ending exactly at the solved contact
 * velocity) instead of following its keys. Used when a cubic through the keys would overshoot.
 * Applies for tFrom < t < tContact.
 */
export interface LateStart { key: keyof Pose; tFrom: number; tStart: number; from: number; to: number }

export interface JointStrain { joint: keyof Pose; rateDegS: number; typicalPeakDegS: number }

/**
 * Pelvis position over time. On the ground it is a Hermite track; between takeoff and landing it is
 * a true projectile (constant horizontal velocity, gravity vertically) that passes through the
 * contact-pose pelvis at contact with velocity `contactVel`.
 */
export interface PelvisTrack {
  pre: HermiteTrack; // ready → takeoff
  post: HermiteTrack; // landing → finish
  contactPos: Vec3;
  contactVel: Vec3;
  tContact: number;
  tTakeoff: number;
  tLanding: number;
}
interface HermiteTrack { times: number[]; values: Vec3[]; tangents: Vec3[] }

const zeroPose = () => Object.fromEntries(POSE_KEYS.map((k) => [k, 0])) as unknown as Pose;
const DROP_TO_CONTACT_NOMINAL = 0.13; // s, at the natural swing speed
// Pelvis velocity at contact: still rising slightly (apex just after contact) and moving into the
// court. Calibrated to the reference video (scripts/fitServe.ts): takeoff ≈ 0.14 s before contact.
const PELVIS_CONTACT_VEL: Vec3 = [0.2, 0.6, 1.0]; // video: pelvis apex 0.06 s after contact
const TAKEOFF_RISE = 0.03; // pelvis above standing height when the toes leave the ground
const LAND_DROP = 0.03; // pelvis below standing height when the feet touch down
const ABSORB_DEPTH = 0.14; // knee bend absorbing the landing
const PELVIS_KEYS = ['pelvisX', 'pelvisY', 'pelvisZ'] as const;

/**
 * Shape-preserving (PCHIP / Fritsch–Butland) tangent at an interior key with uneven spacing:
 * zero at a local extremum, otherwise a weighted harmonic mean of the neighbouring slopes. Unlike
 * zero tangents (which make every key a full stop), motion flows through keys at natural speed.
 */
function pchip(p0: number, p1: number, p2: number, h0: number, h1: number): number {
  const d0 = (p1 - p0) / h0, d1 = (p2 - p1) / h1;
  if (d0 * d1 <= 0) return 0;
  return (3 * (h0 + h1)) / ((2 * h1 + h0) / d0 + (h1 + 2 * h0) / d1);
}

/**
 * Limit tangent m0 (at a segment start) so the cubic stays monotone given the other end's tangent
 * m1 (Fritsch–Carlson: α² + β² ≤ 9 in units of the secant slope).
 */
function limitForMonotone(m0: number, m1: number, delta: number, h: number): number {
  if (delta === 0) return 0;
  const s = delta / h;
  const a = m0 / s, b = m1 / s;
  if (a <= 0) return 0;
  const room = Math.sqrt(Math.max(9 - b * b, 0));
  return a > room ? room * s : m0;
}

/**
 * If a single cubic from (t0, p0, slope m0) to (t1, p1, slope m1) is monotone, return its value and
 * slope at tm (and the start slope actually used). With `fixedStart` m0 is kept (contact side);
 * otherwise it is reduced as needed (trophy side) so the profile can't overshoot.
 */
function throughCubic(t0: number, p0: number, m0: number, t1: number, p1: number, m1: number, tm: number, fixedStart = false):
  { value: number; slope: number; startSlope: number } | null {
  const H = t1 - t0, d = p1 - p0;
  if (Math.abs(d) < 1e-6) return null;
  const S = d / H;
  let a = m0 / S;
  const b = m1 / S;
  if (a < 0 || b < 0) return null;
  if (a * a + b * b > 9) {
    if (fixedStart) return null;
    a = Math.sqrt(Math.max(9 - b * b, 0));
    if (b > 3) return null;
  }
  const u = (tm - t0) / H, u2 = u * u, u3 = u2 * u;
  const value = (2 * u3 - 3 * u2 + 1) * p0 + (u3 - 2 * u2 + u) * a * d + (-2 * u3 + 3 * u2) * p1 + (u3 - u2) * b * d;
  const slope = ((6 * u2 - 6 * u) * p0 + (3 * u2 - 4 * u + 1) * a * d + (-6 * u2 + 6 * u) * p1 + (3 * u2 - 2 * u) * b * d) / H;
  return { value, slope, startSlope: a * S };
}

export function buildTimeline(p: SwingParams): Timeline {
  const contact = contactPose(p);
  aimFace(contact, rad(p.faceElevationDeg), rad(p.faceAzimuthDeg));
  const racket = racketFrame(contact);
  const drop0 = naturalDropPose(p, contact);
  const follow0 = naturalFollowPose(contact);
  const Jc = racketJacobian(contact);
  const idx = (k: keyof Pose) => POSE_KEYS.indexOf(k);
  const velOf = (qd: Pose): Vec3 => {
    const v: Vec3 = [0, 0, 0];
    POSE_KEYS.forEach((k, i) => { for (let a = 0; a < 3; a++) v[a] += Jc[i][a] * qd[k]; });
    return v;
  };

  // 1. Natural joint velocities at contact for the solved joints, at nominal timing.
  const qdot = zeroPose();
  for (const k of SOLVED) qdot[k] = (DOF[k].peak * 3 * (contact[k] - drop0[k])) / DROP_TO_CONTACT_NOMINAL;
  const s = (p.racketSpeedKmh / 3.6) / len(velOf(qdot)); // time compression for the requested speed
  for (const k of SOLVED) qdot[k] *= s;
  const dDrop = DROP_TO_CONTACT_NOMINAL / s;
  const dFollow = Math.max(dDrop * 1.2, 0.12);

  // Free joints keep their natural poses with a centred-difference velocity through contact; the
  // pelvis moves with the jump's projectile velocity.
  for (const k of POSE_KEYS) {
    if (DOF[k].weight === 0) qdot[k] = (follow0[k] - drop0[k]) / (dDrop + dFollow);
  }
  PELVIS_KEYS.forEach((k, i) => { qdot[k] = PELVIS_CONTACT_VEL[i]; });

  // 2. Weighted minimum-norm correction onto the requested path:
  //    q̇ += W Jᵀ (J W Jᵀ)⁻¹ (v* − J q̇)   (only solved joints have W > 0)
  //    The requested path is always met exactly. Joints pushed beyond typical elite peak speeds are
  //    reported as strain rather than silently capped, so an unrealistic path reads as one.
  const speed = p.racketSpeedKmh / 3.6;
  const target = dirFromAngles(rad(p.pathElevationDeg), rad(p.pathAzimuthDeg)).map((x) => x * speed) as Vec3;
  const natural = velOf(qdot);
  const naturalPath = { elevationDeg: elevationOf(natural) / DEG, azimuthDeg: azimuthOf(natural) / DEG };
  const JWJt = [0, 1, 2].map((a) => [0, 1, 2].map((b) =>
    SOLVED.reduce((acc, k) => acc + Jc[idx(k)][a] * DOF[k].weight * Jc[idx(k)][b], 0)));
  const lambda = solve3(JWJt, sub(target, natural));
  for (const k of SOLVED) {
    const col = Jc[idx(k)];
    qdot[k] += DOF[k].weight * (col[0] * lambda[0] + col[1] * lambda[1] + col[2] * lambda[2]);
  }
  const strain: JointStrain[] = SOLVED
    .filter((k) => Math.abs(qdot[k]) > DOF[k].peakRate)
    .map((k) => ({ joint: k, rateDegS: Math.abs(qdot[k]) / DEG, typicalPeakDegS: DOF[k].peakRate / DEG }));

  // 3. Back-compute the drop pose so each joint's ease-in ends at its solved velocity, and shift
  //    the follow-through by the same change in velocity.
  const drop = { ...drop0 }, follow = { ...follow0 };
  const naturalRate = zeroPose();
  for (const k of SOLVED) naturalRate[k] = (DOF[k].peak * 3 * (contact[k] - drop0[k])) / dDrop;
  for (const k of SOLVED) {
    const { peak, min, max } = DOF[k];
    drop[k] = clamp(contact[k] - (qdot[k] * dDrop) / (3 * peak), min, max);
    follow[k] = clamp(follow0[k] + ((qdot[k] - naturalRate[k]) * dFollow) / 3, min, max);
  }

  // Toss: ball leaves the left hand and peaks `tossHeight` above the contact point.
  const r = 0.0335;
  const contactBall: Vec3 = [racket.centre[0] + racket.normal[0] * r, racket.centre[1] + racket.normal[1] * r, racket.centre[2] + racket.normal[2] * r];
  const rel = releasePose(p);
  const relJoints = new Float32Array(JOINT_COUNT * 3);
  fk(rel, STANCE, relJoints, 0);
  const releasePos: Vec3 = [relJoints[J.L_WRIST * 3], relJoints[J.L_WRIST * 3 + 1] + 0.05, relJoints[J.L_WRIST * 3 + 2]];
  const a = Math.sqrt(2 * GRAVITY * Math.max(p.tossHeight, 0.05));
  const dy = contactBall[1] - releasePos[1];
  const flightTime = (a + Math.sqrt(Math.max(a * a + 2 * GRAVITY * dy, 0))) / GRAVITY;

  const tRelease = 0.75;
  const tContact = tRelease + flightTime;
  const tDrop = tContact - dDrop;
  // A higher toss slows the whole wind-up evenly rather than freezing at the trophy position.
  const tTrophy = tRelease + 0.69 * (tDrop - tRelease); // video: trophy 0.37 s before contact
  const tFollow = tContact + dFollow;
  const tFinish = tContact + 0.65;

  const names: KeyName[] = ['ready', 'release', 'trophy', 'drop', 'contact', 'follow', 'finish'];
  const times = [0, tRelease, tTrophy, tDrop, tContact, tFollow, tFinish];
  const poses: Pose[] = [readyPose(), rel, trophyPose(p), drop, contact, follow, finishPose()];
  const ci = names.indexOf('contact');

  // Tangents: rest at the ends, solved at contact, shape-preserving elsewhere. Next to contact the
  // free end is limited so the cubic doesn't overshoot against the fixed contact velocity.
  const tangentsIn: Pose[] = [], tangentsOut: Pose[] = [];
  for (let i = 0; i < poses.length; i++) {
    const t = zeroPose();
    if (i > 0 && i < poses.length - 1 && i !== ci) {
      for (const k of POSE_KEYS) {
        t[k] = pchip(poses[i - 1][k], poses[i][k], poses[i + 1][k], times[i] - times[i - 1], times[i + 1] - times[i]);
      }
    }
    tangentsIn.push(t); tangentsOut.push(t);
  }
  const tanIn = { ...qdot }, tanOut = { ...qdot };
  for (const k of POSE_KEYS) {
    const span = follow[k] - contact[k];
    tanOut[k] = span === 0 || Math.sign(qdot[k]) !== Math.sign(span)
      ? 0 : Math.sign(span) * Math.min(Math.abs(qdot[k]), Math.abs((3 * span) / dFollow));
  }
  // Joints moving one way from trophy to contact get a single smooth cubic over that whole span,
  // and the drop key is placed on it, so they don't slow to a near stop at the drop and restart.
  // Same from contact to finish. Otherwise keep the keyed pose, limiting tangents against overshoot.
  const it = names.indexOf('trophy'), id = ci - 1, iF = ci + 1, iEnd = poses.length - 1;
  const lateStart: LateStart[] = [];
  for (const k of POSE_KEYS) {
    const d = contact[k] - poses[it][k];
    // Only when the drop pose lies between trophy and contact: a joint that reverses at the drop
    // (shoulder external → internal rotation) keeps its keyed extreme.
    const passesThrough = (poses[id][k] - poses[it][k]) * (contact[k] - poses[id][k]) >= -1e-9;
    // The trophy's velocity also feeds the release→trophy segment: keep it near that segment's
    // average so the wind-up doesn't slow mid-segment and surge again.
    const secRT = (poses[it][k] - poses[it - 1][k]) / (times[it] - times[it - 1]);
    const mT = tangentsOut[it][k] * secRT > 0 ? Math.sign(secRT) * Math.min(Math.abs(tangentsOut[it][k]), 1.2 * Math.abs(secRT)) : 0;
    const viaIn = passesThrough ? throughCubic(times[it], poses[it][k], mT, tContact, contact[k], tanIn[k], times[id]) : null;
    if (viaIn) {
      poses[id][k] = viaIn.value; tangentsIn[id][k] = viaIn.slope;
      tangentsIn[it][k] = viaIn.startSlope;
    } else if (passesThrough && d * tanIn[k] > 0 && (tanIn[k] * (tContact - times[it])) / d > 3) {
      // Too quick for a cubic from the trophy: hold still, then ease in (s³) to the contact velocity.
      const tStart = tContact - (3 * d) / tanIn[k];
      lateStart.push({ key: k, tFrom: times[it], tStart, from: poses[it][k], to: contact[k] });
      tangentsIn[it][k] = 0;
      const u = Math.max(0, (times[id] - tStart) / (tContact - tStart));
      poses[id][k] = poses[it][k] + d * u * u * u;
      tangentsIn[id][k] = (3 * d * u * u) / (tContact - tStart);
    } else {
      const dd = contact[k] - poses[id][k];
      if (dd * tanIn[k] > 0 && (tanIn[k] * dDrop) / dd > 3) {
        // Drop pose was clamped at a joint limit and can't feed the contact velocity: hold at the
        // drop, then ease in late.
        tangentsIn[id][k] = 0;
        lateStart.push({ key: k, tFrom: times[id], tStart: tContact - (3 * dd) / tanIn[k], from: poses[id][k], to: contact[k] });
      } else {
        tangentsIn[id][k] = limitForMonotone(tangentsIn[id][k], tanIn[k], dd, dDrop);
      }
    }
    // Only smooth through the follow key if that keeps it close to the keyed follow-through pose;
    // otherwise the follow pose carries real timing (e.g. the arm dropping fast after impact).
    const viaOutRaw = throughCubic(tContact, contact[k], tanOut[k], times[iEnd], poses[iEnd][k], 0, times[iF], true);
    const span = Math.abs(poses[iEnd][k] - contact[k]);
    const viaOut = viaOutRaw && Math.abs(viaOutRaw.value - poses[iF][k]) <= 0.25 * span + 1e-9 ? viaOutRaw : null;
    if (viaOut) {
      poses[iF][k] = viaOut.value; tangentsIn[iF][k] = viaOut.slope;
    } else if (tanOut[k] !== 0) {
      // Change speed linearly into the follow key, then settle with a monotone ease to the finish.
      // If the joint is too fast to stop before the finish pose it comes to rest past it and
      // recoils back: a reversal, not a stutter.
      const H1 = dFollow, H2 = times[iEnd] - times[iF], E = poses[iEnd][k], C = contact[k], v = tanOut[k];
      // Velocity changes linearly to vf at the follow key, then eases to rest at the finish. vf may
      // exceed v when the joint still has far to go (the arm coming across the body).
      let vf = (2 * (E - C) - H1 * v) / (H1 + H2);
      if (vf * v < 0) vf = 0;
      const spec = DOF[k];
      const F = clamp(C + (H1 * (v + vf)) / 2, spec.min, spec.max);
      poses[iF][k] = F;
      tangentsIn[iF][k] = F === C + (H1 * (v + vf)) / 2 ? vf : 0;
      if (tangentsIn[iF][k] === 0) tanOut[k] = Math.sign(F - C) * Math.min(Math.abs(v), Math.abs((3 * (F - C)) / H1));
    }
  }
  tangentsIn[ci] = tanIn; tangentsOut[ci] = tanOut;

  const pelvis = buildPelvisTrack(poses, times, contact, tContact);
  return {
    names, times, poses, tangentsIn, tangentsOut, pelvis, lateStart, rightFoot: buildRightFoot(pelvis),
    tRelease, tContact, tTakeoff: pelvis.tTakeoff, tLanding: pelvis.tLanding,
    tEnd: tContact + 1.6,
    contactBall, releasePos, naturalPath, strain,
  };
}

function buildPelvisTrack(poses: Pose[], times: number[], contact: Pose, tContact: number): PelvisTrack {
  const g = GRAVITY;
  const pc: Vec3 = [contact.pelvisX, contact.pelvisY, contact.pelvisZ];
  const vc = PELVIS_CONTACT_VEL;
  const rise = Math.max(pc[1] - (STAND_Y + TAKEOFF_RISE), 0.01);
  const tauUp = (-vc[1] + Math.sqrt(vc[1] * vc[1] + 2 * g * rise)) / g;
  const fall = pc[1] - (STAND_Y - LAND_DROP);
  const tauDown = (vc[1] + Math.sqrt(vc[1] * vc[1] + 2 * g * fall)) / g;
  const at = (tau: number): Vec3 => [pc[0] + vc[0] * tau, pc[1] + vc[1] * tau - 0.5 * g * tau * tau, pc[2] + vc[2] * tau];
  const velAt = (tau: number): Vec3 => [vc[0], vc[1] - g * tau, vc[2]];

  const iTrophy = 2;
  const tTrophy = times[iTrophy];
  let tTakeoff = tContact - tauUp;
  if (tTakeoff < tTrophy + 0.1) tTakeoff = tTrophy + 0.1;
  const tauTo = tTakeoff - tContact;
  const pTo = at(tauTo), vTo = velAt(tauTo);
  const pv = (q: Pose): Vec3 => [q.pelvisX, q.pelvisY, q.pelvisZ];

  // Ground phase: stance → release → trophy (knees bending) → lowest point → drive to takeoff.
  // The drive from the lowest point is timed so the push accelerates smoothly (no counter-dip).
  const preTimes = [0, times[1], tTrophy];
  const preVals: Vec3[] = [pv(poses[0]), pv(poses[1]), pv(poses[2])];
  const low: Vec3 = [...preVals[2]] as Vec3;
  low[1] -= 0.02;
  const pushRise = pTo[1] - low[1];
  const pushDur = Math.min(Math.max((2.6 * pushRise) / vTo[1], 0.12), tTakeoff - tTrophy - 0.04);
  const tLow = tTakeoff - pushDur;
  if (tLow > tTrophy + 0.04) {
    low[0] = preVals[2][0] + (pTo[0] - preVals[2][0]) * 0.4;
    low[2] = preVals[2][2] + (pTo[2] - preVals[2][2]) * 0.4;
    preTimes.push(tLow); preVals.push(low);
  }
  preTimes.push(tTakeoff); preVals.push(pTo);
  const preTans = preVals.map((_, i): Vec3 => {
    if (i === 0) return [0, 0, 0];
    if (i === preVals.length - 1) return vTo;
    return [0, 1, 2].map((a) => pchip(preVals[i - 1][a], preVals[i][a], preVals[i + 1][a],
      preTimes[i] - preTimes[i - 1], preTimes[i + 1] - preTimes[i])) as Vec3;
  });

  // Landing: touch down, absorb through the knees, settle.
  const tLanding = tContact + tauDown;
  const pLand = at(tauDown), vLand = velAt(tauDown);
  const tAbsorb = tLanding + 0.14;
  // Video: after landing the server keeps moving into the court at ≈0.7 m/s.
  const pAbsorb: Vec3 = [pLand[0] + vLand[0] * 0.1, STAND_Y - LAND_DROP - ABSORB_DEPTH, pLand[2] + vLand[2] * 0.12];
  const pFinish: Vec3 = [pAbsorb[0] + 0.04, STAND_Y - 0.08, pAbsorb[2] + 0.3];
  return {
    pre: { times: preTimes, values: preVals, tangents: preTans },
    post: {
      times: [tLanding, tAbsorb, tLanding + 0.6],
      values: [pLand, pAbsorb, pFinish],
      tangents: [vLand, [vLand[0] * 0.5, 0, vLand[2] * 0.8], [0, 0, 0]],
    },
    contactPos: pc, contactVel: vc, tContact, tTakeoff, tLanding,
  };
}

// Right ankle after contact, from the reference video: [seconds after contact, depth x, height y,
// z relative to the pelvis]. The leg kicks up and back (counterbalancing the forward fall), then
// swings through and plants ahead.
const RIGHT_FOOT_KEYS: [number, number, number, number][] = [
  [0.0, -0.92, 0.33, -0.21],
  [0.15, -0.86, 0.57, -0.55],
  [0.25, -0.8, 0.86, -0.79],
  [0.35, -0.75, 0.9, -0.46],
  [0.45, -0.7, 0.57, -0.14],
  [0.55, -0.66, 0.08, 0.35],
];

function buildRightFoot(pelvis: PelvisTrack): HermiteTrack {
  const times = [pelvis.tTakeoff], values: Vec3[] = [[...STANCE.rAnkle] as Vec3];
  const pz: Vec3 = [0, 0, 0];
  for (const [dt, x, y, rz] of RIGHT_FOOT_KEYS) {
    const t = pelvis.tContact + dt;
    if (t <= times[times.length - 1] + 0.02) continue;
    samplePelvis(pelvis, t, pz);
    times.push(t);
    values.push([x, y, pz[2] + rz]);
  }
  const tangents = values.map((_, i): Vec3 => {
    if (i === 0 || i === values.length - 1) return [0, 0, 0];
    return [0, 1, 2].map((a) => pchip(values[i - 1][a], values[i][a], values[i + 1][a],
      times[i] - times[i - 1], times[i + 1] - times[i])) as Vec3;
  });
  return { times, values, tangents };
}

function hermite(track: HermiteTrack, t: number, out: Vec3): Vec3 {
  const { times, values, tangents } = track;
  const last = times.length - 1;
  if (t <= times[0]) { out[0] = values[0][0]; out[1] = values[0][1]; out[2] = values[0][2]; return out; }
  if (t >= times[last]) { out[0] = values[last][0]; out[1] = values[last][1]; out[2] = values[last][2]; return out; }
  let i = 0;
  while (t > times[i + 1]) i++;
  const h = times[i + 1] - times[i];
  const u = (t - times[i]) / h, u2 = u * u, u3 = u2 * u;
  const h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = -2 * u3 + 3 * u2, h11 = u3 - u2;
  for (let a = 0; a < 3; a++) {
    out[a] = h00 * values[i][a] + h10 * h * tangents[i][a] + h01 * values[i + 1][a] + h11 * h * tangents[i + 1][a];
  }
  return out;
}

const scratch: Vec3 = [0, 0, 0];
/** Pelvis position at time t (ground track, projectile in the air, landing track). */
export function samplePelvis(track: PelvisTrack, t: number, out: Vec3 = scratch): Vec3 {
  if (t < track.tTakeoff) return hermite(track.pre, t, out);
  if (t > track.tLanding) return hermite(track.post, t, out);
  const tau = t - track.tContact, { contactPos: p, contactVel: v } = track;
  out[0] = p[0] + v[0] * tau;
  out[1] = p[1] + v[1] * tau - 0.5 * GRAVITY * tau * tau;
  out[2] = p[2] + v[2] * tau;
  return out;
}

/**
 * Evaluate the pose at time t into `out` (reused to avoid allocation). At exactly a key time the
 * segment ending there is used, so sampling at tContact gives the pre-impact side.
 */
export function samplePose(tl: Timeline, t: number, out: Pose): Pose {
  const { times, poses } = tl;
  const last = times.length - 1;
  if (t <= times[0]) Object.assign(out, poses[0]);
  else if (t >= times[last]) Object.assign(out, poses[last]);
  else {
    let i = 0;
    while (t > times[i + 1]) i++;
    const h = times[i + 1] - times[i];
    const u = (t - times[i]) / h;
    const u2 = u * u, u3 = u2 * u;
    const h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = -2 * u3 + 3 * u2, h11 = u3 - u2;
    const p0 = poses[i], p1 = poses[i + 1], m0 = tl.tangentsOut[i], m1 = tl.tangentsIn[i + 1];
    for (const k of POSE_KEYS) out[k] = h00 * p0[k] + h10 * h * m0[k] + h01 * p1[k] + h11 * h * m1[k];
  }
  if (t < tl.tContact) {
    for (const ls of tl.lateStart) {
      if (t <= ls.tFrom) continue;
      const u = Math.max(0, (t - ls.tStart) / (tl.tContact - ls.tStart));
      out[ls.key] = ls.from + (ls.to - ls.from) * u * u * u;
    }
  }
  const pel = samplePelvis(tl.pelvis, t);
  out.pelvisX = pel[0]; out.pelvisY = pel[1]; out.pelvisZ = pel[2];
  return out;
}

/**
 * Feet: planted until takeoff. The front (left) foot swings to its landing spot; the back (right)
 * leg kicks up and back, then steps through. While it trails behind, its knee bends downward.
 */
export function sampleStance(tl: Timeline, t: number, out: Stance): Stance {
  const u = clamp((t - tl.tTakeoff) / (tl.tLanding - tl.tTakeoff), 0, 1);
  const e = u * u * (3 - 2 * u);
  out.lAnkle = lerp(STANCE.lAnkle, LANDING.lAnkle, e);
  out.lAnkle[1] += Math.sin(Math.PI * u) * 0.06;
  out.lFootDir = normalize(lerp(STANCE.lFootDir, LANDING.lFootDir, e));
  out.rAnkle = hermite(tl.rightFoot, t, [0, 0, 0]);
  const last = tl.rightFoot.times[tl.rightFoot.times.length - 1];
  const kick = clamp((t - tl.tTakeoff) / 0.12, 0, 1) * clamp((last - t) / 0.12, 0, 1);
  // In the air the pelvis faces roughly down the court (+Z); blend the knee towards pointing down.
  out.rKneePole = kick > 0 ? normalize([0, -kick, 1 - kick * 0.7]) : undefined;
  out.rFootDir = normalize(lerp(STANCE.rFootDir, LANDING.rFootDir, clamp((t - tl.tTakeoff) / (last - tl.tTakeoff), 0, 1)));
  return out;
}
