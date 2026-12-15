// Ball, ball trail, racket-head trail and landing marker for one simulation.
// Trails are static geometries of the whole precomputed path; playback only moves the draw range.

import * as THREE from 'three';
import { BALL_RADIUS } from '../sim/constants';
import { RACKET_STRIDE, RECORD_HZ, type SimResult } from '../sim/simulate';

export interface PathsStyle {
  ball: THREE.ColorRepresentation;
  ballTrail: THREE.ColorRepresentation;
  racketTrail: THREE.ColorRepresentation;
  opacity: number;
  /** Textured, lit, spinning ball (otherwise a flat-coloured marker). */
  realistic?: boolean;
}

/** Optic-yellow felt with the white seam, as an equirectangular map. */
export function tennisBallTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#d4ec3a';
  ctx.fillRect(0, 0, 256, 128);
  // Seam: latitude = 0.6·sin(2·longitude) traces the classic two-lobed curve.
  ctx.strokeStyle = '#f7f9f0';
  ctx.lineWidth = 5;
  ctx.beginPath();
  for (let i = 0; i <= 256; i++) {
    const lon = (i / 256) * Math.PI * 2;
    const y = 64 - (0.6 * Math.sin(2 * lon) * 64) / (Math.PI / 2);
    if (i === 0) ctx.moveTo(i, y); else ctx.lineTo(i, y);
  }
  ctx.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const SPIN_AXIS = new THREE.Vector3();

const RACKET_TRAIL_FRAMES = Math.round(0.25 * RECORD_HZ);

export class PathsView {
  readonly group = new THREE.Group();
  private readonly ball: THREE.Mesh;
  private readonly ballTrail: THREE.Line;
  private readonly racketTrail: THREE.Line;
  private readonly landing: THREE.Mesh;
  private sim: SimResult | null = null;
  private releaseFrame = 0;
  showRacketTrail = true;

  constructor(private readonly style: PathsStyle) {
    const transparent = style.opacity < 1;
    this.ball = new THREE.Mesh(
      new THREE.SphereGeometry(BALL_RADIUS * 1.4, 24, 16), // a little large so it reads at distance
      style.realistic
        ? new THREE.MeshLambertMaterial({ map: tennisBallTexture() })
        : new THREE.MeshBasicMaterial({ color: style.ball, transparent, opacity: style.opacity }),
    );
    this.ball.castShadow = !!style.realistic;
    this.ballTrail = new THREE.Line(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: style.ballTrail, transparent: true, opacity: 0.7 * style.opacity }),
    );
    this.racketTrail = new THREE.Line(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: style.racketTrail, transparent: true, opacity: 0.6 * style.opacity }),
    );
    this.landing = new THREE.Mesh(
      new THREE.RingGeometry(0.12, 0.16, 32),
      new THREE.MeshBasicMaterial({ color: style.ball, transparent: true, opacity: 0.9 * style.opacity, side: THREE.DoubleSide }),
    );
    this.landing.rotation.x = -Math.PI / 2;
    for (const o of [this.ballTrail, this.racketTrail]) o.frustumCulled = false;
    this.group.add(this.ball, this.ballTrail, this.racketTrail, this.landing);
  }

  setSim(sim: SimResult): void {
    this.sim = sim;
    this.releaseFrame = Math.floor(sim.timeline.tRelease * RECORD_HZ);
    this.ballTrail.geometry.dispose();
    const bg = new THREE.BufferGeometry();
    bg.setAttribute('position', new THREE.BufferAttribute(sim.ball, 3));
    this.ballTrail.geometry = bg;

    const centres = new Float32Array(sim.frameCount * 3);
    for (let f = 0; f < sim.frameCount; f++) {
      centres[f * 3] = sim.racket[f * RACKET_STRIDE];
      centres[f * 3 + 1] = sim.racket[f * RACKET_STRIDE + 1];
      centres[f * 3 + 2] = sim.racket[f * RACKET_STRIDE + 2];
    }
    this.racketTrail.geometry.dispose();
    const rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.BufferAttribute(centres, 3));
    this.racketTrail.geometry = rg;

    const b = sim.outcome.bounce;
    this.landing.visible = !!b;
    if (b) this.landing.position.set(b.x, 0.004, b.z);
  }

  update(frame: number): void {
    const sim = this.sim;
    if (!sim) return;
    const f0 = Math.max(0, Math.min(sim.frameCount - 1, Math.floor(frame)));
    const f1 = Math.min(sim.frameCount - 1, f0 + 1);
    const a = frame - f0;
    const B = sim.ball;
    this.ball.position.set(
      B[f0 * 3] + (B[f1 * 3] - B[f0 * 3]) * a,
      B[f0 * 3 + 1] + (B[f1 * 3 + 1] - B[f0 * 3 + 1]) * a,
      B[f0 * 3 + 2] + (B[f1 * 3 + 2] - B[f0 * 3 + 2]) * a,
    );
    // Ball trail from the toss release up to now; racket trail: the last quarter second.
    const start = this.releaseFrame;
    this.ballTrail.geometry.setDrawRange(start, Math.max(0, f0 - start + 1));
    const rStart = Math.max(0, f0 - RACKET_TRAIL_FRAMES);
    this.racketTrail.visible = this.showRacketTrail;
    this.racketTrail.geometry.setDrawRange(rStart, f0 - rStart + 1);
    // Spin the ball at its real rate after contact (visible in slow motion).
    const since = frame / RECORD_HZ - sim.tContact;
    if (since > 0) {
      const w = sim.launchSpin;
      const mag = Math.hypot(w[0], w[1], w[2]);
      if (mag > 0) this.ball.quaternion.setFromAxisAngle(SPIN_AXIS.set(w[0] / mag, w[1] / mag, w[2] / mag), mag * since);
    } else {
      this.ball.quaternion.identity();
    }
    this.landing.visible = !!sim.outcome.bounce && sim.outcome.flightTimeToBounce !== null &&
      frame / RECORD_HZ >= sim.tContact + sim.outcome.flightTimeToBounce;
  }

  set visible(v: boolean) { this.group.visible = v; }
  get color() { return this.style.ball; }
}
