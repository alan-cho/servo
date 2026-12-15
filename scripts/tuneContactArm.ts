// Dev aid: grid-search the unmeasurable contact-arm angles (CONTACT_ARM in swing.ts) so the body's
// natural swing path matches a target path with no strained joints.
//   bun scripts/tuneContactArm.ts [targetElevDeg=1] [targetAzimDeg=6]
import { CONTACT_ARM, DEFAULT_PARAMS, buildTimeline } from '../src/sim/swing';

const te = Number(process.argv[2] ?? 1), ta = Number(process.argv[3] ?? 6);
const rows: { h: number; er: number; de: number; da: number; strain: number; worst: string }[] = [];
for (let h = -40; h <= 60; h += 4) {
  for (let er = -20; er <= 140; er += 8) {
    Object.assign(CONTACT_ARM, { horizontalDeg: h, externalRotDeg: er });
    const tl = buildTimeline({ ...DEFAULT_PARAMS, pathElevationDeg: te, pathAzimuthDeg: ta });
    const n = tl.naturalPath;
    const over = tl.strain.reduce((s, x) => s + Math.max(0, x.rateDegS / x.typicalPeakDegS - 1), 0);
    rows.push({ h, er, de: n.elevationDeg - te, da: n.azimuthDeg - ta, strain: over, worst: tl.strain.map((x) => x.joint).join(',') });
  }
}
rows.sort((a, b) => (a.strain - b.strain) * 50 + (Math.hypot(a.de, a.da) - Math.hypot(b.de, b.da)));
for (const r of rows.slice(0, 12)) {
  console.log(`horizontal ${String(r.h).padStart(4)}  extRot ${String(r.er).padStart(4)}  natural off by ${r.de.toFixed(1)}°/${r.da.toFixed(1)}°  strain ${r.strain.toFixed(2)} ${r.worst}`);
}
