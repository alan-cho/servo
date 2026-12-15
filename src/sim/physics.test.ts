import { describe, expect, it } from 'vitest';
import { acceleration, bounce, fly } from './ballFlight';
import { BALL_RADIUS, COURT_COR, GRAVITY, RACKET_APPARENT_COR } from './constants';
import { impact } from './impact';
import type { Vec3 } from './vec3';

describe('aerodynamics', () => {
  it('no spin, no speed: just gravity', () => {
    expect(acceleration([0, 0, 0], [0, 0, 0])).toEqual([0, -GRAVITY, 0]);
  });

  it('drag opposes motion; magnus from topspin pushes the ball down', () => {
    const v: Vec3 = [0, 0, 50];
    const noSpin = acceleration(v, [0, 0, 0]);
    expect(noSpin[2]).toBeLessThan(0);
    const topspin = acceleration(v, [300, 0, 0]); // +X spin with +Z travel = topspin
    expect(topspin[1]).toBeLessThan(noSpin[1] - 1);
  });

  it('sidespin about +Y curves a ball travelling +Z towards +X (server\'s left)', () => {
    expect(acceleration([0, 0, 50], [0, 300, 0])[0]).toBeGreaterThan(1);
  });

  it('drag at 60 m/s is 40–80 m/s² (a serve loses ~30% of its speed by the bounce)', () => {
    const a = acceleration([0, 0, 60], [0, 0, 0]);
    expect(-a[2]).toBeGreaterThan(40);
    expect(-a[2]).toBeLessThan(80);
  });
});

describe('impact', () => {
  it('stationary ball, square hit: ball leaves at (1 + e_A) × racket speed with no spin', () => {
    const l = impact([0, 0, 40], [0, 0, 1], [0, 0, 0]);
    expect(l.velocity[2]).toBeCloseTo(40 * (1 + RACKET_APPARENT_COR), 6);
    expect(Math.hypot(...l.spin)).toBeCloseTo(0, 9);
  });

  it('brushing upwards gives topspin (spin about +X for a ball going +Z)', () => {
    const l = impact([0, 15, 40], [0, 0, 1], [0, 0, 0]);
    expect(l.spin[0]).toBeGreaterThan(100);
    expect(l.velocity[1]).toBeGreaterThan(0);
  });
});

describe('bounce', () => {
  it('reverses vertical speed by the court COR', () => {
    const out = bounce({ p: [0, BALL_RADIUS, 0], v: [0, -10, 0], w: [0, 0, 0] });
    expect(out.v[1]).toBeCloseTo(10 * COURT_COR, 9);
  });

  it('friction slows a skidding ball and adds topspin', () => {
    const out = bounce({ p: [0, BALL_RADIUS, 0], v: [0, -8, 30], w: [0, 0, 0] });
    expect(out.v[2]).toBeLessThan(30);
    expect(out.w[0]).toBeGreaterThan(0);
  });
});

describe('flight', () => {
  it('records at the requested rate and reports the first bounce', () => {
    const pts: number[] = [];
    const ev = fly({ p: [0, 2.7, 0], v: [0, -3, 55], w: [0, 0, 0] }, 1, 1 / 240, (t) => pts.push(t));
    expect(pts.length).toBeGreaterThanOrEqual(240);
    expect(ev.firstBounce).not.toBeNull();
    expect(ev.netCross).not.toBeNull();
  });
});
