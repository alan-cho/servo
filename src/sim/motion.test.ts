// Motion quality: no stutter (speed pulses), a ballistic jump, and a racket that accelerates
// steadily into contact. Guards the "pulsing animation" regression.
import { describe, expect, it } from 'vitest';
import { GRAVITY } from './constants';
import { PRESETS } from './presets';
import { POSE_KEYS, type Pose, racketFrame } from './rig';
import { DEFAULT_PARAMS, type SwingParams, buildTimeline, samplePose } from './swing';

const DT = 1 / 480;
const ANGULAR = POSE_KEYS.filter((k) => k !== 'pelvisX' && k !== 'pelvisY' && k !== 'pelvisZ');

/** Dips in a joint's speed of more than 40% between two higher peaks, with no direction change. */
function speedPulses(params: SwingParams): string[] {
  const tl = buildTimeline(params);
  const q = (t: number) => samplePose(tl, t, { ...tl.poses[0] } as Pose);
  const found: string[] = [];
  for (const k of ANGULAR) {
    const v: number[] = [];
    for (let t = DT; t < tl.tContact + 0.6; t += DT) v.push((q(t + DT / 2)[k] - q(t - DT / 2)[k]) / DT);
    for (let i = 1; i < v.length - 1; i++) {
      if (!(Math.abs(v[i]) < Math.abs(v[i - 1]) && Math.abs(v[i]) <= Math.abs(v[i + 1]))) continue;
      let lo = i, hi = i;
      while (lo > 0 && v[lo - 1] * v[i] > 0 && Math.abs(v[lo - 1]) >= Math.abs(v[lo])) lo--;
      while (hi < v.length - 1 && v[hi + 1] * v[i] > 0 && Math.abs(v[hi + 1]) >= Math.abs(v[hi])) hi++;
      if (v[lo] * v[i] <= 0 || v[hi] * v[i] <= 0) continue; // direction reversal, not a stutter
      const peak = Math.min(Math.abs(v[lo]), Math.abs(v[hi]));
      // Impact is a deliberate kink (racket decelerates on the ball, follow-through takes over), so a
      // dip centred within 20 ms of contact isn't a stutter.
      const nearImpact = Math.abs((i + 1) * DT - tl.tContact) < 0.02;
      if (!nearImpact && peak > 0.5 && Math.abs(v[i]) < 0.6 * peak) found.push(`${k} @ ${(i * DT).toFixed(3)}s`);
    }
  }
  return found;
}

const VARIANTS: [string, SwingParams][] = [
  ...Object.entries(PRESETS),
  ['high toss', { ...DEFAULT_PARAMS, tossHeight: 1.4 }],
  ['low toss', { ...DEFAULT_PARAMS, tossHeight: 0.2 }],
  ['no jump', { ...DEFAULT_PARAMS, jumpHeight: 0 }],
  ['big jump, deep knees', { ...DEFAULT_PARAMS, jumpHeight: 0.42, kneeBendDeg: 70 }],
  ['slow swing', { ...DEFAULT_PARAMS, racketSpeedKmh: 100 }],
  ['path steered right', { ...DEFAULT_PARAMS, pathAzimuthDeg: -10 }],
];

describe('motion', () => {
  it.each(VARIANTS)('%s: no stutter in any joint', (_, params) => {
    expect(speedPulses(params)).toEqual([]);
  });

  it.each(VARIANTS)('%s: pelvis is a projectile between takeoff and landing', (_, params) => {
    const tl = buildTimeline(params);
    const y = (t: number) => samplePose(tl, t, { ...tl.poses[0] } as Pose).pelvisY;
    const h = 1e-3;
    for (const f of [0.2, 0.5, 0.8]) {
      const t = tl.tTakeoff + f * (tl.tLanding - tl.tTakeoff);
      expect((y(t + h) - 2 * y(t) + y(t - h)) / (h * h)).toBeCloseTo(-GRAVITY, 1);
    }
    expect(tl.tTakeoff).toBeLessThan(tl.tContact);
    expect(tl.tLanding).toBeGreaterThan(tl.tContact);
  });

  it.each(VARIANTS)('%s: racket head speeds up steadily from drop to contact', (_, params) => {
    const tl = buildTimeline(params);
    const q = (t: number) => samplePose(tl, t, { ...tl.poses[0] } as Pose);
    const tDrop = tl.times[tl.names.indexOf('drop')];
    let prev = 0;
    const step = 1 / 240;
    for (let t = tDrop + 0.03; t <= tl.tContact; t += step) {
      const a = racketFrame(q(t - step)).centre, b = racketFrame(q(t)).centre;
      const v = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / step;
      expect(v).toBeGreaterThan(prev - 0.5); // allow numerical wobble of 0.5 m/s
      prev = v;
    }
  });
});
