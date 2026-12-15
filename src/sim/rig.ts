// Skeleton definition and forward kinematics: joint angles → world-space joint positions.
//
// Local body frame (before trunk yaw): +x = player's left, +y = up, +z = facing direction.
// Trunk yaw ψ turns the facing direction to (sin ψ, 0, cos ψ): ψ = 0 faces the net (+Z),
// ψ = -90° faces the server's right-hand sideline (−X), the classic side-on serve stance.

import {
  type Mat3, type Vec3, DEG, add, apply, cross, len, mul, normalize, rotX, rotY, rotZ, scale, sub, dot, addScaled,
} from './vec3';

export const J = {
  PELVIS: 0, SPINE: 1, CHEST: 2, HEAD: 3,
  R_SHOULDER: 4, R_ELBOW: 5, R_WRIST: 6, R_GRIP: 7,
  L_SHOULDER: 8, L_ELBOW: 9, L_WRIST: 10,
  R_HIP: 11, R_KNEE: 12, R_ANKLE: 13, R_TOE: 14,
  L_HIP: 15, L_KNEE: 16, L_ANKLE: 17, L_TOE: 18,
  RACKET_THROAT: 19, RACKET_TIP: 20,
} as const;
export const JOINT_COUNT = 21;
/** Joints that belong to the racket, drawn smaller/differently from body joints. */
export const RACKET_JOINTS: readonly number[] = [J.RACKET_THROAT, J.RACKET_TIP];

export const BONES: readonly (readonly [number, number])[] = [
  [J.PELVIS, J.SPINE], [J.SPINE, J.CHEST], [J.CHEST, J.HEAD],
  [J.CHEST, J.R_SHOULDER], [J.R_SHOULDER, J.R_ELBOW], [J.R_ELBOW, J.R_WRIST], [J.R_WRIST, J.R_GRIP],
  [J.CHEST, J.L_SHOULDER], [J.L_SHOULDER, J.L_ELBOW], [J.L_ELBOW, J.L_WRIST],
  [J.PELVIS, J.R_HIP], [J.R_HIP, J.R_KNEE], [J.R_KNEE, J.R_ANKLE], [J.R_ANKLE, J.R_TOE],
  [J.PELVIS, J.L_HIP], [J.L_HIP, J.L_KNEE], [J.L_KNEE, J.L_ANKLE], [J.L_ANKLE, J.L_TOE],
  [J.R_HIP, J.L_HIP], [J.R_SHOULDER, J.L_SHOULDER],
  [J.R_GRIP, J.RACKET_THROAT],
];

// Segment lengths (m), roughly a 1.85 m adult.
export const SEG = {
  spine: 0.25, chestToShoulder: 0.48, shoulderHalfWidth: 0.19, head: 0.74,
  hipHalfWidth: 0.1, hipDrop: 0.04,
  upperArm: 0.3, forearm: 0.27, hand: 0.08,
  thigh: 0.46, shin: 0.46, foot: 0.17,
} as const;

// Racket geometry (m). Grip point is where the hand holds it; the butt sits a little behind.
export const RACKET = {
  gripToThroat: 0.24,
  gripToHeadCentre: 0.44,
  gripToTip: 0.6,
  headHalfLength: 0.16,
  headHalfWidth: 0.125,
  // Angle between forearm line and racket shaft, towards the thumb (continental grip).
  shaftAngle: 40 * DEG,
} as const;

export interface Pose {
  pelvisX: number; pelvisY: number; pelvisZ: number;
  pelvisYaw: number;
  trunkYaw: number; // absolute facing of the chest
  trunkRoll: number; // + tilts left shoulder up
  trunkPitch: number; // + leans forward, − arches back
  rAbduction: number; rHorizontal: number; rExternalRot: number; rElbow: number; rPronation: number; rWrist: number;
  lAbduction: number; lHorizontal: number; lElbow: number;
}
export const POSE_KEYS = [
  'pelvisX', 'pelvisY', 'pelvisZ', 'pelvisYaw', 'trunkYaw', 'trunkRoll', 'trunkPitch',
  'rAbduction', 'rHorizontal', 'rExternalRot', 'rElbow', 'rPronation', 'rWrist',
  'lAbduction', 'lHorizontal', 'lElbow',
] as const satisfies readonly (keyof Pose)[];

export interface Stance {
  rAnkle: Vec3; lAnkle: Vec3;
  rFootDir: Vec3; lFootDir: Vec3; // unit, along the ground, ankle → toe
  /** Direction the right knee bends towards (default: the pelvis's forward). Used for the kick-back. */
  rKneePole?: Vec3;
}

export interface RacketFrame {
  centre: Vec3; // centre of the string bed (sweet spot)
  shaft: Vec3; // unit, grip → tip
  normal: Vec3; // unit, hitting face normal
  across: Vec3; // unit, width direction of the head
}

/** Two-bone IK: knee position for a leg from hip to ankle, bending towards `pole`. */
function solveKnee(hip: Vec3, ankle: Vec3, pole: Vec3): { knee: Vec3; ankle: Vec3 } {
  const a = SEG.thigh, b = SEG.shin;
  const d0 = sub(ankle, hip);
  let d = len(d0);
  const dir = scale(d0, 1 / d);
  let ank = ankle;
  if (d >= a + b - 1e-4) {
    // Leg can't reach the ground: the foot leaves it and the leg hangs straight.
    d = a + b - 1e-4;
    ank = addScaled(hip, dir, d);
  }
  const x = (a * a - b * b + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(a * a - x * x, 0));
  const perp = normalize(sub(pole, scale(dir, dot(pole, dir))));
  return { knee: add(addScaled(hip, dir, x), scale(perp, h)), ankle: ank };
}

function put(out: Float32Array, base: number, j: number, p: Vec3): void {
  const o = base + j * 3;
  out[o] = p[0]; out[o + 1] = p[1]; out[o + 2] = p[2];
}

/** Racket frame only (cheap path used for velocity estimates). */
export function racketFrame(p: Pose): RacketFrame {
  return fk(p, null, null, 0);
}

/**
 * Forward kinematics. Writes JOINT_COUNT×3 floats into `out` at `base` (if given) and returns the
 * racket frame. No allocations beyond small tuples; called a few thousand times per simulation.
 */
export function fk(p: Pose, stance: Stance | null, out: Float32Array | null, base: number): RacketFrame {
  const pelvis: Vec3 = [p.pelvisX, p.pelvisY, p.pelvisZ];
  const Rp = rotY(p.pelvisYaw);
  const Rt: Mat3 = mul(mul(rotY(p.trunkYaw), rotZ(p.trunkRoll)), rotX(p.trunkPitch));

  // Right arm chain.
  const rSh = add(pelvis, apply(Rt, [-SEG.shoulderHalfWidth, SEG.chestToShoulder, 0]));
  const Rsh = mul(mul(mul(Rt, rotY(p.rHorizontal)), rotZ(-p.rAbduction)), rotY(-p.rExternalRot));
  const rEl = add(rSh, apply(Rsh, [0, -SEG.upperArm, 0]));
  const Rfa = mul(Rsh, rotX(-p.rElbow));
  const rWr = add(rEl, apply(Rfa, [0, -SEG.forearm, 0]));
  const Rh = mul(mul(Rfa, rotY(p.rPronation)), rotZ(p.rWrist));
  const grip = add(rWr, apply(Rh, [0, -SEG.hand, 0]));
  const shaft = apply(Rh, [0, -Math.cos(RACKET.shaftAngle), Math.sin(RACKET.shaftAngle)]);
  const normal = apply(Rh, [1, 0, 0]);
  const racket: RacketFrame = {
    centre: addScaled(grip, shaft, RACKET.gripToHeadCentre),
    shaft,
    normal,
    across: cross(shaft, normal),
  };
  if (!out || !stance) return racket;

  put(out, base, J.PELVIS, pelvis);
  put(out, base, J.SPINE, add(pelvis, apply(Rt, [0, SEG.spine, 0])));
  put(out, base, J.CHEST, add(pelvis, apply(Rt, [0, SEG.chestToShoulder + 0.02, 0])));
  put(out, base, J.HEAD, add(pelvis, apply(Rt, [0, SEG.head, 0.03])));
  put(out, base, J.R_SHOULDER, rSh);
  put(out, base, J.R_ELBOW, rEl);
  put(out, base, J.R_WRIST, rWr);
  put(out, base, J.R_GRIP, grip);
  put(out, base, J.RACKET_THROAT, addScaled(grip, shaft, RACKET.gripToThroat));
  put(out, base, J.RACKET_TIP, addScaled(grip, shaft, RACKET.gripToTip));

  // Left (tossing) arm.
  const lSh = add(pelvis, apply(Rt, [SEG.shoulderHalfWidth, SEG.chestToShoulder, 0]));
  const RshL = mul(mul(Rt, rotY(-p.lHorizontal)), rotZ(p.lAbduction));
  const lEl = add(lSh, apply(RshL, [0, -SEG.upperArm, 0]));
  const lWr = add(lEl, apply(mul(RshL, rotX(-p.lElbow)), [0, -SEG.forearm, 0]));
  put(out, base, J.L_SHOULDER, lSh);
  put(out, base, J.L_ELBOW, lEl);
  put(out, base, J.L_WRIST, lWr);

  // Legs: hips follow the pelvis, ankles stay planted until the leg is fully extended.
  const forward = apply(Rp, [0, 0, 1]);
  const rHip = add(pelvis, apply(Rp, [-SEG.hipHalfWidth, -SEG.hipDrop, 0]));
  const lHip = add(pelvis, apply(Rp, [SEG.hipHalfWidth, -SEG.hipDrop, 0]));
  const rLeg = solveKnee(rHip, stance.rAnkle, stance.rKneePole ?? forward);
  const lLeg = solveKnee(lHip, stance.lAnkle, forward);
  put(out, base, J.R_HIP, rHip);
  put(out, base, J.R_KNEE, rLeg.knee);
  put(out, base, J.R_ANKLE, rLeg.ankle);
  put(out, base, J.R_TOE, addScaled(rLeg.ankle, stance.rFootDir, SEG.foot));
  put(out, base, J.L_HIP, lHip);
  put(out, base, J.L_KNEE, lLeg.knee);
  put(out, base, J.L_ANKLE, lLeg.ankle);
  put(out, base, J.L_TOE, addScaled(lLeg.ankle, stance.lFootDir, SEG.foot));
  return racket;
}
