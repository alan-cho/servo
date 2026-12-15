// Export the simulated serve in the overlay format, reusing a reference's camera projection, so it
// can be drawn over the source video with tools/mocap/overlay.py.
//   bun scripts/exportSim.ts tools/mocap/data/reference-serve.json OUT.json ['<params json>']
import { readFileSync, writeFileSync } from 'node:fs';
import { JOINT_COUNT } from '../src/sim/rig';
import { RECORD_HZ, simulate } from '../src/sim/simulate';
import { DEFAULT_PARAMS } from '../src/sim/swing';

const ref = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const r = simulate({ ...DEFAULT_PARAMS, ...(process.argv[4] ? JSON.parse(process.argv[4]) : {}) });
const n = JOINT_COUNT * 3;
const frames = [];
for (let f = 0; f < r.frameCount; f += 2) {
  frames.push({ t: f / RECORD_HZ - r.tContact, joints: Array.from(r.joints.slice(f * n, f * n + n), (v) => +v.toFixed(3)) });
}
writeFileSync(process.argv[3], JSON.stringify({ ...ref, frames }));
console.log(`wrote ${frames.length} frames`);
