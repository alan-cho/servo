import { describe, expect, it } from 'vitest';
import { brushOf, clockOf, contactToFace, faceToContact, pathFromBrush } from './contactPoint';
import { PRESETS } from './presets';
import { simulate } from './simulate';

const face = (p: { faceElevationDeg: number; faceAzimuthDeg: number }) => ({ elevationDeg: p.faceElevationDeg, azimuthDeg: p.faceAzimuthDeg });
const path = (p: { pathElevationDeg: number; pathAzimuthDeg: number }) => ({ elevationDeg: p.pathElevationDeg, azimuthDeg: p.pathAzimuthDeg });

describe('contact point notation', () => {
  it('face ↔ contact point round-trips', () => {
    for (const f of [{ elevationDeg: -6, azimuthDeg: 8 }, { elevationDeg: 15, azimuthDeg: -20 }, { elevationDeg: 0, azimuthDeg: 0 }]) {
      const back = contactToFace(faceToContact(f));
      expect(back.elevationDeg).toBeCloseTo(f.elevationDeg, 6);
      expect(back.azimuthDeg).toBeCloseTo(f.azimuthDeg, 6);
    }
  });

  it('hitting the right side of the ball aims left; hitting above centre closes the face', () => {
    expect(contactToFace({ x: 0.3, y: 0 }).azimuthDeg).toBeGreaterThan(10);
    expect(contactToFace({ x: 0, y: 0.3 }).elevationDeg).toBeLessThan(-10);
  });

  it('brush ↔ path round-trips', () => {
    const f = { elevationDeg: -5, azimuthDeg: 12 }, p = { elevationDeg: 14, azimuthDeg: -14 };
    const b = brushOf(f, p);
    const back = pathFromBrush(f, b.dir, b.angleDeg);
    expect(back.elevationDeg).toBeCloseTo(p.elevationDeg, 6);
    expect(back.azimuthDeg).toBeCloseTo(p.azimuthDeg, 6);
  });

  it('presets read like coaching cues: slice brushes right, kick brushes up and right', () => {
    const slice = brushOf(face(PRESETS.Slice), path(PRESETS.Slice));
    expect(slice.dir.x).toBeGreaterThan(0.8);
    const kick = brushOf(face(PRESETS.Kick), path(PRESETS.Kick));
    expect(kick.dir.x).toBeGreaterThan(0.3);
    expect(kick.dir.y).toBeGreaterThan(0.3);
    expect(clockOf(kick.dir)).toBeGreaterThanOrEqual(1);
    expect(clockOf(kick.dir)).toBeLessThanOrEqual(2);
    const flat = brushOf(face(PRESETS.Flat), path(PRESETS.Flat));
    expect(flat.angleDeg).toBeLessThan(slice.angleDeg);
  });

  it('moving the contact point with the path fixed changes the spin', () => {
    const base = PRESETS.Kick;
    const lower = contactToFace({ x: faceToContact(face(base)).x, y: faceToContact(face(base)).y - 0.15 });
    const a = simulate(base).outcome;
    const b = simulate({ ...base, faceElevationDeg: lower.elevationDeg, faceAzimuthDeg: lower.azimuthDeg }).outcome;
    // Hitting lower opens the face towards the upward path: less brush, less topspin.
    expect(b.topspinRpm).toBeLessThan(a.topspinRpm - 300);
  });
});
