// Prints the outcome and key poses for the default params (or a preset name). Dev aid only.
import { simulate } from '../src/sim/simulate';
import { DEFAULT_PARAMS } from '../src/sim/swing';
import { POSE_KEYS } from '../src/sim/rig';
import { DEG } from '../src/sim/vec3';

const overrides = process.argv[2] ? JSON.parse(process.argv[2]) : {};
const t0 = performance.now();
const r = simulate({ ...DEFAULT_PARAMS, ...overrides });
const ms = performance.now() - t0;
console.log(`simulate: ${ms.toFixed(1)} ms, ${r.frameCount} frames`);
const fmt = (o: object) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' ? +v.toFixed(2) : v]));
console.log(fmt(r.outcome), r.outcome.bounce && fmt(r.outcome.bounce));
const tl = r.timeline;
const ci = tl.names.indexOf("contact");
console.log('natural', tl.naturalPath, 'strain', tl.strain);
console.log('keys', tl.names.map((n, i) => `${n}@${tl.times[i].toFixed(2)}`).join(' '));
for (const k of POSE_KEYS) {
  const lin = k.startsWith('pelvisX') || k === 'pelvisY' || k === 'pelvisZ';
  console.log(k.padEnd(13), tl.poses.map((p) => (lin ? p[k] : p[k] / DEG).toFixed(lin ? 2 : 0).padStart(6)).join(''), '  q̇c', (lin ? tl.tangentsIn[ci][k] : tl.tangentsIn[ci][k] / DEG).toFixed(0));
}
