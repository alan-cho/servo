// Dev aid: motion smoothness report. Prints joint-speed profile, counts speed "pulses" (dips that
// aren't direction reversals), and checks pelvis acceleration in the air ≈ −g.
import { RECORD_HZ, simulate } from '../src/sim/simulate';
import { PRESETS } from '../src/sim/presets';
import { POSE_KEYS, type Pose, racketFrame } from '../src/sim/rig';
import { samplePose } from '../src/sim/swing';
import { DEG } from '../src/sim/vec3';

const name = (process.argv[2] ?? 'Flat') as keyof typeof PRESETS;
const r = simulate(PRESETS[name]);
const tl = r.timeline;
const dt = 1 / RECORD_HZ;
const pose = (t: number) => samplePose(tl, t, { ...tl.poses[0] } as Pose);
const ANG = POSE_KEYS.filter((k) => !k.startsWith('pelvisX') && k !== 'pelvisY' && k !== 'pelvisZ');

let pulses = 0;
const report: string[] = [];
for (const k of ANG) {
  const v: number[] = [];
  for (let t = 0; t < tl.tContact + 0.6; t += dt) v.push((pose(t + dt / 2)[k] - pose(t - dt / 2)[k]) / dt);
  // A pulse: |v| dips by >40% and recovers while v keeps its sign.
  for (let i = 2; i < v.length - 2; i++) {
    if (Math.abs(v[i]) < Math.abs(v[i - 1]) && Math.abs(v[i]) <= Math.abs(v[i + 1]) && v[i - 1] * v[i + 1] > 0) {
      let lo = i, hi = i;
      while (lo > 0 && v[lo - 1] * v[i] > 0 && Math.abs(v[lo - 1]) >= Math.abs(v[lo])) lo--;
      while (hi < v.length - 1 && v[hi + 1] * v[i] > 0 && Math.abs(v[hi + 1]) >= Math.abs(v[hi])) hi++;
      const peak = Math.min(Math.abs(v[lo]), Math.abs(v[hi]));
      const nearImpact = Math.abs(i * dt - tl.tContact) < 0.02; // impact kink is deliberate
      if (!nearImpact && peak > 30 * DEG && Math.abs(v[i]) < 0.6 * peak) { pulses++; report.push(`${k} dip at ${(i * dt).toFixed(2)}s: ${(Math.abs(v[i]) / DEG).toFixed(0)}°/s between peaks ≥ ${(peak / DEG).toFixed(0)}°/s`); }
    }
  }
}
console.log(`${name}: ${pulses} speed pulses`); report.forEach((l) => console.log('  ' + l));

// Pelvis vertical acceleration
const y = (t: number) => pose(t).pelvisY;
const acc = (t: number) => (y(t + dt) - 2 * y(t) + y(t - dt)) / (dt * dt);
console.log(`takeoff ${tl.tTakeoff.toFixed(2)}s, landing ${tl.tLanding.toFixed(2)}s, contact ${tl.tContact.toFixed(2)}s`);
console.log('pelvis ÿ mid-air', acc((tl.tTakeoff + tl.tLanding) / 2).toFixed(2), 'm/s²; max |ÿ| on ground',
  Math.max(...Array.from({ length: Math.floor(tl.tTakeoff / dt) - 2 }, (_, i) => Math.abs(acc((i + 1) * dt)))).toFixed(1));

// Racket head speed should build steadily into contact
const sp: number[] = [];
for (let t = tl.times[tl.names.indexOf('drop')]; t <= tl.tContact; t += dt) {
  const a = racketFrame(pose(t - dt)).centre, b = racketFrame(pose(t)).centre;
  sp.push(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / dt * 3.6);
}
const drops = sp.filter((v, i) => i > 0 && v < sp[i - 1] - 1).length;
console.log('racket km/h drop→contact:', sp.filter((_, i) => i % 4 === 0).map((v) => v.toFixed(0)).join(' '), `(${drops} decreasing steps)`);
