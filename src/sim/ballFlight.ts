// Ball flight: gravity + quadratic drag + Magnus lift, RK4 at a fixed 1 ms step, with net and
// court-bounce handling. Pure and allocation-light: the recorder writes into a caller-owned array.

import {
  AIR_DENSITY, BALL_AREA, BALL_MASS, BALL_RADIUS, COURT_COR, COURT_FRICTION, GRAVITY,
  NET_Z, dragCoefficient, liftCoefficient, netHeightAt,
} from './constants';
import { type Vec3, cross, len, normalize } from './vec3';

export const FLIGHT_DT = 0.001;

/** Acceleration on a ball with velocity v and spin ω. */
export function acceleration(v: Vec3, omega: Vec3): Vec3 {
  const speed = len(v);
  if (speed < 1e-9) return [0, -GRAVITY, 0];
  const w = len(omega);
  const k = (0.5 * AIR_DENSITY * BALL_AREA * speed * speed) / BALL_MASS;
  const cd = dragCoefficient(speed, w);
  const cl = liftCoefficient(speed, w);
  const vHat: Vec3 = [v[0] / speed, v[1] / speed, v[2] / speed];
  // Magnus force acts along ω̂ × v̂.
  const lift = w > 1e-9 ? normalize(cross(omega, vHat)) : ([0, 0, 0] as Vec3);
  return [
    -k * cd * vHat[0] + k * cl * lift[0],
    -GRAVITY - k * cd * vHat[1] + k * cl * lift[1],
    -k * cd * vHat[2] + k * cl * lift[2],
  ];
}

export interface FlightState { p: Vec3; v: Vec3; w: Vec3 }

export function rk4Step(s: FlightState, dt: number): FlightState {
  const { p, v, w } = s;
  const a1 = acceleration(v, w);
  const v2: Vec3 = [v[0] + a1[0] * dt / 2, v[1] + a1[1] * dt / 2, v[2] + a1[2] * dt / 2];
  const a2 = acceleration(v2, w);
  const v3: Vec3 = [v[0] + a2[0] * dt / 2, v[1] + a2[1] * dt / 2, v[2] + a2[2] * dt / 2];
  const a3 = acceleration(v3, w);
  const v4: Vec3 = [v[0] + a3[0] * dt, v[1] + a3[1] * dt, v[2] + a3[2] * dt];
  const a4 = acceleration(v4, w);
  const nv: Vec3 = [0, 0, 0], np: Vec3 = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    np[i] = p[i] + (dt / 6) * (v[i] + 2 * v2[i] + 2 * v3[i] + v4[i]);
    nv[i] = v[i] + (dt / 6) * (a1[i] + 2 * a2[i] + 2 * a3[i] + a4[i]);
  }
  return { p: np, v: nv, w };
}

/**
 * Bounce off a horizontal court. Vertical speed is reversed and scaled by the COR. The contact
 * point slides with friction until it would start rolling (thin-shelled ball: I = ⅔mr²).
 */
export function bounce(s: FlightState): FlightState {
  const vy = s.v[1];
  const vyOut = -COURT_COR * vy;
  // Surface speed of the contact point (bottom of ball): v + ω × (0, −r, 0).
  const r = BALL_RADIUS;
  const slipX = s.v[0] + s.w[1] * 0 - s.w[2] * -r; // ω × (0,−r,0) = (ω_z r, 0, −ω_x r)
  const slipZ = s.v[2] + -s.w[0] * r;
  const slip = Math.hypot(slipX, slipZ);
  const impulse = COURT_FRICTION * (1 + COURT_COR) * Math.abs(vy); // Δv tangential if it slides throughout
  // Change in slip speed per unit Δv: 1 (linear) + m r²/I (rotational) = 1 + 3/2.
  const dvToRoll = slip / 2.5;
  const dv = Math.min(impulse, dvToRoll);
  const ux = slip > 1e-9 ? slipX / slip : 0, uz = slip > 1e-9 ? slipZ / slip : 0;
  const v: Vec3 = [s.v[0] - dv * ux, vyOut, s.v[2] - dv * uz];
  // Friction torque at the contact point: Δω = (r × J)/I, r = (0,−r,0), J = −m·dv·u.
  const k = (1.5 * dv) / r; // m·dv·r / (⅔ m r²)
  const w: Vec3 = [s.w[0] + k * uz, s.w[1], s.w[2] - k * ux];
  return { p: [s.p[0], r, s.p[2]], v, w };
}

export interface FlightEvents {
  netCross: { x: number; y: number; clearance: number; hitNet: boolean } | null;
  firstBounce: { x: number; z: number; t: number; speedIn: number; speedOut: number } | null;
  maxHeightAfterBounce: number;
}

/**
 * Integrate from launch for `duration` seconds. Calls `record(t, p)` at t = firstRecord + k·recordDt
 * with the position linearly interpolated within the step, so records line up exactly with the
 * caller's frame grid. If the ball hits the net it drops dead below the tape (simplified).
 */
export function fly(
  start: FlightState,
  duration: number,
  recordDt: number,
  record: (t: number, p: Vec3) => void,
  firstRecord = 0,
): FlightEvents {
  let s = start;
  let t = 0;
  let nextRecord = firstRecord;
  const events: FlightEvents = { netCross: null, firstBounce: null, maxHeightAfterBounce: 0 };
  let dead = false;
  const emit = (from: Vec3, to: Vec3, t0: number) => {
    while (nextRecord <= t0 + FLIGHT_DT + 1e-12 && nextRecord <= duration) {
      const u = Math.min(Math.max((nextRecord - t0) / FLIGHT_DT, 0), 1);
      record(nextRecord, [from[0] + (to[0] - from[0]) * u, from[1] + (to[1] - from[1]) * u, from[2] + (to[2] - from[2]) * u]);
      nextRecord += recordDt;
    }
  };
  while (t <= duration + 1e-9) {
    const prev = s.p;
    if (dead) {
      // After hitting the net the ball just drops straight down.
      s = { p: [s.p[0], Math.max(BALL_RADIUS, s.p[1] + s.v[1] * FLIGHT_DT), s.p[2]], v: [0, s.v[1] - GRAVITY * FLIGHT_DT, 0], w: s.w };
      if (s.p[1] <= BALL_RADIUS) s.v[1] = 0;
      emit(prev, s.p, t);
      t += FLIGHT_DT;
      continue;
    }
    const n = rk4Step(s, FLIGHT_DT);
    // Net plane crossing (linear interpolation within the step).
    if (!events.netCross && s.p[2] < NET_Z && n.p[2] >= NET_Z) {
      const f = (NET_Z - s.p[2]) / (n.p[2] - s.p[2]);
      const x = s.p[0] + (n.p[0] - s.p[0]) * f;
      const y = s.p[1] + (n.p[1] - s.p[1]) * f;
      const clearance = y - BALL_RADIUS - netHeightAt(x);
      const hitNet = clearance < 0 && Math.abs(x) < 6.4;
      events.netCross = { x, y, clearance, hitNet };
      if (hitNet) {
        dead = true;
        s = { p: [x, y, NET_Z - BALL_RADIUS], v: [0, Math.min(n.v[1], 0), 0], w: n.w };
        emit(prev, s.p, t);
        t += FLIGHT_DT;
        continue;
      }
    }
    if (n.p[1] <= BALL_RADIUS && n.v[1] < 0) {
      const f = (s.p[1] - BALL_RADIUS) / (s.p[1] - n.p[1]);
      const at: FlightState = {
        p: [s.p[0] + (n.p[0] - s.p[0]) * f, BALL_RADIUS, s.p[2] + (n.p[2] - s.p[2]) * f],
        v: [s.v[0] + (n.v[0] - s.v[0]) * f, s.v[1] + (n.v[1] - s.v[1]) * f, s.v[2] + (n.v[2] - s.v[2]) * f],
        w: n.w,
      };
      const out = bounce(at);
      if (!events.firstBounce) {
        events.firstBounce = { x: at.p[0], z: at.p[2], t: t + f * FLIGHT_DT, speedIn: len(at.v), speedOut: len(out.v) };
      }
      s = out;
    } else {
      s = n;
    }
    if (events.firstBounce) events.maxHeightAfterBounce = Math.max(events.maxHeightAfterBounce, s.p[1]);
    emit(prev, s.p, t);
    t += FLIGHT_DT;
  }
  return events;
}
