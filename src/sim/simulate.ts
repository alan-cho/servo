// Full pipeline: params → timeline → sampled body motion → impact → ball flight → outcome.
// Everything is precomputed into flat typed arrays at RECORD_HZ so the renderer only indexes.

import { BALL_RADIUS, COURT, GRAVITY, NET_Z, SERVICE_LINE_Z } from './constants';
import { fly } from './ballFlight';
import { impact } from './impact';
import { type Pose, type Stance, J, JOINT_COUNT, POSE_KEYS, fk } from './rig';
import { type SwingParams, type Timeline, STANCE, buildTimeline, samplePose, sampleStance } from './swing';
import { type Vec3, DEG, cross, dot, len, normalize } from './vec3';

export const RECORD_HZ = 240;
/** Floats per frame in `racket`: centre(3) shaft(3) normal(3) across(3). */
export const RACKET_STRIDE = 12;

export type Verdict = 'in' | 'net' | 'long' | 'wide' | 'long & wide' | 'short';

export interface Outcome {
  verdict: Verdict;
  ballSpeedKmh: number;
  spinRpm: number;
  /** Share of spin that is topspin / sidespin (signed: + topspin, + sidespin curving left). */
  topspinRpm: number;
  sidespinRpm: number;
  launchAngleDeg: number; // + upwards
  launchAzimuthDeg: number; // + to the left
  contactHeight: number;
  racketSpeedKmh: number;
  pathElevationDeg: number;
  pathAzimuthDeg: number;
  faceElevationDeg: number;
  faceAzimuthDeg: number;
  netClearance: number | null; // m above the tape (negative = hit net)
  bounce: { x: number; z: number } | null;
  bounceSpeedKmh: number | null;
  kickHeight: number | null; // max height after the bounce
  flightTimeToBounce: number | null;
}

export interface SimResult {
  params: SwingParams;
  frameCount: number;
  duration: number;
  tContact: number;
  /** frameCount × JOINT_COUNT × 3 */
  joints: Float32Array;
  /** frameCount × RACKET_STRIDE */
  racket: Float32Array;
  /** frameCount × 3 */
  ball: Float32Array;
  outcome: Outcome;
  timeline: Timeline;
  /** Ball angular velocity after contact (rad/s). Constant in flight; the renderer spins the ball. */
  launchSpin: Vec3;
}

const rpm = (radPerSec: number) => (radPerSec * 60) / (2 * Math.PI);

export function simulate(params: SwingParams): SimResult {
  const tl = buildTimeline(params);
  const frameCount = Math.ceil(tl.tEnd * RECORD_HZ) + 1;
  const joints = new Float32Array(frameCount * JOINT_COUNT * 3);
  const racket = new Float32Array(frameCount * RACKET_STRIDE);
  const ball = new Float32Array(frameCount * 3);

  const pose = { ...tl.poses[0] } as Pose;
  const stance: Stance = { ...STANCE };
  for (let f = 0; f < frameCount; f++) {
    const t = f / RECORD_HZ;
    samplePose(tl, t, pose);
    sampleStance(tl, t, stance);
    const r = fk(pose, stance, joints, f * JOINT_COUNT * 3);
    const o = f * RACKET_STRIDE;
    racket.set(r.centre, o); racket.set(r.shaft, o + 3); racket.set(r.normal, o + 6); racket.set(r.across, o + 9);
  }

  // Racket state just before impact: second-order backward difference on the sampled motion
  // (the follow-through side has a deliberate kink at contact).
  const h = 1e-4;
  const at = (t: number) => fk(samplePose(tl, t, { ...pose }), null, null, 0).centre;
  const rc = fk(samplePose(tl, tl.tContact, { ...pose }), null, null, 0);
  const c1 = at(tl.tContact - h), c2 = at(tl.tContact - 2 * h);
  const racketVel: Vec3 = [0, 1, 2].map((i) => (3 * rc.centre[i] - 4 * c1[i] + c2[i]) / (2 * h)) as Vec3;

  // Ball before contact: in the left hand, then a ballistic toss (drag is negligible at toss speeds).
  const tossT = tl.tContact - tl.tRelease;
  const p0 = tl.releasePos, p1 = tl.contactBall;
  const v0: Vec3 = [(p1[0] - p0[0]) / tossT, (p1[1] - p0[1] + 0.5 * GRAVITY * tossT * tossT) / tossT, (p1[2] - p0[2]) / tossT];
  const contactFrame = Math.floor(tl.tContact * RECORD_HZ);
  for (let f = 0; f <= contactFrame; f++) {
    const t = f / RECORD_HZ;
    if (t < tl.tRelease) {
      const o = f * JOINT_COUNT * 3 + J.L_WRIST * 3;
      ball[f * 3] = joints[o]; ball[f * 3 + 1] = joints[o + 1] + 0.05; ball[f * 3 + 2] = joints[o + 2];
    } else {
      const u = t - tl.tRelease;
      ball[f * 3] = p0[0] + v0[0] * u;
      ball[f * 3 + 1] = p0[1] + v0[1] * u - 0.5 * GRAVITY * u * u;
      ball[f * 3 + 2] = p0[2] + v0[2] * u;
    }
  }
  const ballInVel: Vec3 = [v0[0], v0[1] - GRAVITY * tossT, v0[2]];

  const launch = impact(racketVel, rc.normal, ballInVel);
  const tAfter = tl.tEnd - tl.tContact;
  // Record the flight on the same 240 Hz grid as everything else, starting at the first frame
  // after contact.
  const events = fly({ p: p1, v: launch.velocity, w: launch.spin }, tAfter + 2 / RECORD_HZ, 1 / RECORD_HZ, (t, p) => {
    const f = Math.round((tl.tContact + t) * RECORD_HZ);
    if (f <= contactFrame || f >= frameCount) return;
    ball[f * 3] = p[0]; ball[f * 3 + 1] = p[1]; ball[f * 3 + 2] = p[2];
  }, (contactFrame + 1) / RECORD_HZ - tl.tContact);

  // Spin decomposition relative to the launch direction: topspin axis = dir × up.
  const dir = normalize(launch.velocity);
  const topAxis = normalize(cross(dir, [0, 1, 0]));
  const spinMag = len(launch.spin);
  const top = -dot(launch.spin, topAxis); // ω along (up × dir) = topspin
  const side = dot(launch.spin, [0, 1, 0]);

  let verdict: Verdict;
  const b = events.firstBounce;
  if (events.netCross?.hitNet) verdict = 'net';
  else if (!b || b.z < NET_Z) verdict = b ? 'short' : 'long';
  else {
    const long = b.z > SERVICE_LINE_Z;
    const wide = b.x < -0.025 || b.x > COURT.singlesHalfWidth;
    verdict = long && wide ? 'long & wide' : long ? 'long' : wide ? 'wide' : 'in';
  }

  const elev = (d: Vec3) => Math.atan2(d[1], Math.hypot(d[0], d[2])) / DEG;
  const azim = (d: Vec3) => Math.atan2(d[0], d[2]) / DEG;
  const outcome: Outcome = {
    verdict,
    ballSpeedKmh: len(launch.velocity) * 3.6,
    spinRpm: rpm(spinMag),
    topspinRpm: rpm(top),
    sidespinRpm: rpm(side),
    launchAngleDeg: elev(launch.velocity),
    launchAzimuthDeg: azim(launch.velocity),
    contactHeight: p1[1] - BALL_RADIUS,
    racketSpeedKmh: len(racketVel) * 3.6,
    pathElevationDeg: elev(racketVel),
    pathAzimuthDeg: azim(racketVel),
    faceElevationDeg: elev(rc.normal),
    faceAzimuthDeg: azim(rc.normal),
    netClearance: events.netCross ? events.netCross.clearance : null,
    bounce: b ? { x: b.x, z: b.z } : null,
    bounceSpeedKmh: b ? b.speedIn * 3.6 : null,
    kickHeight: b ? events.maxHeightAfterBounce : null,
    flightTimeToBounce: b ? b.t : null,
  };

  return {
    params, frameCount, duration: tl.tEnd, tContact: tl.tContact,
    joints, racket, ball, outcome, timeline: tl, launchSpin: launch.spin,
  };
}

export { POSE_KEYS };
