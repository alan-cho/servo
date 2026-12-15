// Dev aid: compare a fitted reference motion (scripts/fitServe.ts) with the model's key poses.
//   bun scripts/compareRef.ts [REF.json = tools/mocap/data/reference-serve.json]
import { readFileSync } from 'node:fs';
import { POSE_KEYS, type Pose } from '../src/sim/rig';
import { DEFAULT_PARAMS, buildTimeline, samplePose } from '../src/sim/swing';
import { DEG } from '../src/sim/vec3';

const ref = JSON.parse(readFileSync(process.argv[2] ?? 'tools/mocap/data/reference-serve.json', 'utf8')) as { frames: { t: number; pose: Pose }[]; tossReleaseT: number };
const at = (t: number) => ref.frames.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a)).pose;
// Trophy = lowest pelvis before takeoff.
const pre = ref.frames.filter((f) => f.t < -0.1 && f.t > -0.7);
const trophyT = pre.reduce((a, b) => (b.pose.pelvisY < a.pose.pelvisY ? b : a)).t;
const tl = buildTimeline(DEFAULT_PARAMS);
const model = (rel: number) => samplePose(tl, tl.tContact + rel, { ...tl.poses[0] });
const events: [string, number][] = [['ready', -1.25], ['release', ref.tossReleaseT], ['trophy', trophyT], ['drop', -0.12], ['contact', 0], ['follow', 0.12], ['finish', 0.5]];
console.log('event      t      ' + POSE_KEYS.map((k) => k.slice(0, 7).padStart(8)).join(''));
for (const [name, t] of events) {
  const fmt = (p: Pose) => POSE_KEYS.map((k) => (k.startsWith('pelvis') && k !== 'pelvisYaw' ? p[k].toFixed(2) : (p[k] / DEG).toFixed(0)).padStart(8)).join('');
  console.log(`${name.padEnd(8)} ${t.toFixed(2).padStart(5)}  FED ${fmt(at(t))}`);
  console.log(`${''.padEnd(15)}  SIM ${fmt(model(t))}`);
}
const ys = ref.frames.map((f) => f.pose.pelvisY);
console.log(`pelvis height: start ${ys[0].toFixed(2)}, trophy ${at(trophyT).pelvisY.toFixed(2)} @${trophyT.toFixed(2)}s, max ${Math.max(...ys).toFixed(2)} @${ref.frames[ys.indexOf(Math.max(...ys))].t.toFixed(2)}s`);
