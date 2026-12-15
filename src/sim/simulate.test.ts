import { describe, expect, it } from 'vitest';
import { PRESETS } from './presets';
import { RECORD_HZ, simulate } from './simulate';
import { JOINT_COUNT } from './rig';

describe('simulate', () => {
  it.each(Object.entries(PRESETS))('%s preset lands in the service box', (_, params) => {
    const r = simulate(params);
    expect(r.outcome.verdict).toBe('in');
    expect(r.outcome.netClearance).toBeGreaterThan(0);
  });

  it('meets the requested racket speed and swing path exactly at contact', () => {
    const p = PRESETS.Kick;
    const r = simulate(p);
    expect(r.outcome.racketSpeedKmh).toBeCloseTo(p.racketSpeedKmh, 0);
    expect(r.outcome.pathElevationDeg).toBeCloseTo(p.pathElevationDeg, 0);
    expect(r.outcome.pathAzimuthDeg).toBeCloseTo(p.pathAzimuthDeg, 0);
    expect(r.outcome.faceElevationDeg).toBeCloseTo(p.faceElevationDeg, 1);
  });

  it('produces serve-like numbers: ball ≈ 1.3–1.45× racket speed, spin types differ', () => {
    const flat = simulate(PRESETS.Flat).outcome;
    const slice = simulate(PRESETS.Slice).outcome;
    const kick = simulate(PRESETS.Kick).outcome;
    const ratio = flat.ballSpeedKmh / flat.racketSpeedKmh;
    expect(ratio).toBeGreaterThan(1.3);
    expect(ratio).toBeLessThan(1.45);
    expect(flat.ballSpeedKmh).toBeGreaterThan(slice.ballSpeedKmh);
    expect(slice.ballSpeedKmh).toBeGreaterThan(kick.ballSpeedKmh);
    expect(slice.sidespinRpm).toBeGreaterThan(1200); // curves left (wide in the deuce court)
    expect(slice.sidespinRpm).toBeGreaterThan(1.3 * slice.topspinRpm);
    expect(kick.topspinRpm).toBeGreaterThan(flat.topspinRpm + 800);
  });

  it('is deterministic and fills every frame', () => {
    const a = simulate(PRESETS.Flat), b = simulate(PRESETS.Flat);
    expect(a.joints).toEqual(b.joints);
    expect(a.ball).toEqual(b.ball);
    expect(a.joints.length).toBe(a.frameCount * JOINT_COUNT * 3);
    expect(a.frameCount).toBe(Math.ceil(a.duration * RECORD_HZ) + 1);
    expect(a.joints.every(Number.isFinite)).toBe(true);
    expect(a.ball.every(Number.isFinite)).toBe(true);
  });

  it.each(Object.entries(PRESETS))('%s: ball path is continuous frame to frame', (_, params) => {
    const r = simulate(params);
    let maxStep = 0;
    for (let f = 1; f < r.frameCount; f++) {
      const d = Math.hypot(r.ball[f * 3] - r.ball[f * 3 - 3], r.ball[f * 3 + 1] - r.ball[f * 3 - 2], r.ball[f * 3 + 2] - r.ball[f * 3 - 1]);
      maxStep = Math.max(maxStep, d);
    }
    // 260 km/h is ~0.3 m per 1/240 s frame.
    expect(maxStep).toBeLessThan(0.32);
  });

  it('changing the swing path changes the body motion before contact', () => {
    const a = simulate(PRESETS.Flat);
    const b = simulate({ ...PRESETS.Flat, pathAzimuthDeg: -10 });
    const dropIdx = a.timeline.names.indexOf('drop');
    expect(a.timeline.poses[dropIdx].trunkYaw).not.toBeCloseTo(b.timeline.poses[dropIdx].trunkYaw, 2);
  });

  it('flags strain for an unrealistic path instead of failing to reach it', () => {
    const r = simulate({ ...PRESETS.Flat, pathElevationDeg: 35 });
    expect(r.outcome.pathElevationDeg).toBeCloseTo(35, 0);
    expect(r.timeline.strain.length).toBeGreaterThan(0);
  });
});
