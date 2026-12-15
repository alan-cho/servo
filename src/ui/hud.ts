// Outcome readout. Rebuilt only when a simulation changes, never per frame.

import { NET_Z } from '../sim/constants';
import type { Outcome, SimResult } from '../sim/simulate';

const JOINT_LABEL: Record<string, string> = {
  trunkYaw: 'trunk rotation', trunkRoll: 'trunk side-bend', trunkPitch: 'trunk flexion',
  rAbduction: 'shoulder abduction', rHorizontal: 'shoulder horizontal', rExternalRot: 'shoulder rotation',
  rElbow: 'elbow extension', rPronation: 'forearm pronation', rWrist: 'wrist flexion',
};

const f = (x: number | null | undefined, d = 0) => (x === null || x === undefined ? '—' : x.toFixed(d));
const signed = (x: number, d = 0) => (x >= 0 ? '+' : '') + x.toFixed(d);

function delta(cur: number | null, ghost: number | null | undefined, d = 0): string {
  if (cur === null || ghost === null || ghost === undefined) return '';
  const v = cur - ghost;
  if (Math.abs(v) < 0.5 * Math.pow(10, -d)) return '';
  return `<span class="delta">${signed(v, d)}</span>`;
}

export function renderHud(el: HTMLElement, sim: SimResult, ghost: SimResult | null): void {
  const o = sim.outcome;
  const g: Outcome | undefined = ghost?.outcome;
  const row = (label: string, value: string, d = '') => `<tr><td>${label}</td><td>${value}</td><td>${d}</td></tr>`;
  const nat = sim.timeline.naturalPath;
  const strain = sim.timeline.strain
    .map((s) => `<li>${JOINT_LABEL[s.joint] ?? s.joint}: ${f(s.rateDegS)}°/s <span class="dim">(typical peak ≈ ${f(s.typicalPeakDegS)})</span></li>`)
    .join('');
  el.innerHTML = `
    <div class="verdict v-${o.verdict.replace(/\W+/g, '')}">${o.verdict.toUpperCase()}${
      g ? ` <span class="ghost-verdict">ghost: ${g.verdict}</span>` : ''}</div>
    <table>
      ${row('Ball speed', `${f(o.ballSpeedKmh)} km/h`, delta(o.ballSpeedKmh, g?.ballSpeedKmh))}
      ${row('Spin', `${f(o.spinRpm)} rpm`, delta(o.spinRpm, g?.spinRpm))}
      ${row('&nbsp;&nbsp;top / side', `${f(o.topspinRpm)} / ${f(o.sidespinRpm)}`)}
      ${row('Launch up / left', `${signed(o.launchAngleDeg, 1)}° / ${signed(o.launchAzimuthDeg, 1)}°`)}
      ${row('Net clearance', o.netClearance === null ? '—' : `${f(o.netClearance * 100)} cm`, delta(o.netClearance === null ? null : o.netClearance * 100, g?.netClearance === null || g === undefined ? null : g.netClearance * 100))}
      ${row('Bounce past net', o.bounce ? `${f(o.bounce.z - NET_Z, 2)} m, x ${f(o.bounce.x, 2)}` : '—')}
      ${row('Speed at bounce', `${f(o.bounceSpeedKmh)} km/h`, delta(o.bounceSpeedKmh, g?.bounceSpeedKmh))}
      ${row('Kick height', o.kickHeight === null ? '—' : `${f(o.kickHeight, 2)} m`, delta(o.kickHeight, g?.kickHeight, 2))}
      ${row('Contact height', `${f(o.contactHeight, 2)} m`, delta(o.contactHeight, g?.contactHeight, 2))}
      ${row('Racket', `${f(o.racketSpeedKmh)} km/h`)}
      ${row('Path up / left', `${signed(o.pathElevationDeg, 1)}° / ${signed(o.pathAzimuthDeg, 1)}°`)}
      ${row('&nbsp;&nbsp;body\'s natural', `${signed(nat.elevationDeg, 1)}° / ${signed(nat.azimuthDeg, 1)}°`)}
      ${row('Face up / left', `${signed(o.faceElevationDeg, 1)}° / ${signed(o.faceAzimuthDeg, 1)}°`)}
    </table>
    ${strain ? `<div class="strain"><b>Beyond typical elite joint speeds</b><ul>${strain}</ul></div>` : ''}
    <div class="perf" id="perf"></div>
  `;
}
