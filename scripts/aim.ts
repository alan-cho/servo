// Dev aid: solve the racket-face angles that land a serve at a target point, for tuning presets.
// Usage: bun scripts/aim.ts '{"pathElevationDeg":20}' [targetX] [targetZ]
import { simulate } from '../src/sim/simulate';
import { DEFAULT_PARAMS, type SwingParams } from '../src/sim/swing';

const base: SwingParams = { ...DEFAULT_PARAMS, ...(process.argv[2] ? JSON.parse(process.argv[2]) : {}) };
const tx = Number(process.argv[3] ?? 2.0), tz = Number(process.argv[4] ?? 16.9);
const land = (fe: number, fa: number) => {
  const o = simulate({ ...base, faceElevationDeg: fe, faceAzimuthDeg: fa }).outcome;
  // Use the net crossing as a proxy when the ball hits the net or never bounces.
  return o.bounce ? [o.bounce.x, o.bounce.z] : [0, 11];
};
let fe = base.faceElevationDeg, fa = base.faceAzimuthDeg, best = Infinity;
for (let e = -20; e <= 20; e += 1) {
  for (let a = -20; a <= 30; a += 2) {
    const [x, z] = land(e, a);
    const d = Math.hypot(x - tx, z - tz);
    if (d < best) { best = d; fe = e; fa = a; }
  }
}
for (let i = 0; i < 30; i++) {
  const [x, z] = land(fe, fa);
  const ex = x - tx, ez = z - tz;
  if (Math.hypot(ex, ez) < 0.02) break;
  const h = 0.05;
  const [x1, z1] = land(fe + h, fa), [x2, z2] = land(fe, fa + h);
  const a = (x1 - x) / h, b = (x2 - x) / h, c = (z1 - z) / h, d = (z2 - z) / h;
  const det = a * d - b * c;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-6) break;
  fe -= Math.max(-3, Math.min(3, (d * ex - b * ez) / det));
  fa -= Math.max(-3, Math.min(3, (-c * ex + a * ez) / det));
}
const r = simulate({ ...base, faceElevationDeg: fe, faceAzimuthDeg: fa });
const o = r.outcome;
console.log(`face ${fe.toFixed(1)} / ${fa.toFixed(1)}  → ${o.verdict} at (${o.bounce?.x.toFixed(2)}, ${o.bounce?.z.toFixed(2)})`);
console.log(`ball ${o.ballSpeedKmh.toFixed(0)} km/h, spin ${o.spinRpm.toFixed(0)} rpm (top ${o.topspinRpm.toFixed(0)}, side ${o.sidespinRpm.toFixed(0)}), launch ${o.launchAngleDeg.toFixed(1)}°, net +${o.netClearance?.toFixed(2)} m, kick ${o.kickHeight?.toFixed(2)} m, contact ${o.contactHeight.toFixed(2)} m`);
console.log('natural path', r.timeline.naturalPath, 'strain', r.timeline.strain.map((s) => `${s.joint} ${s.rateDegS.toFixed(0)}/${s.typicalPeakDegS}`).join(', '));
