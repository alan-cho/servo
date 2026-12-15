// Interpolated snapshot of one moment of a SimResult: joints, racket frame and ball.
// One instance per figure, reused every frame (no allocation).

import { JOINT_COUNT } from '../sim/rig';
import { RACKET_STRIDE, RECORD_HZ, type SimResult } from '../sim/simulate';

export class FrameSample {
  readonly joints = new Float32Array(JOINT_COUNT * 3);
  /** centre(3) shaft(3) normal(3) across(3) */
  readonly racket = new Float32Array(RACKET_STRIDE);
  readonly ball = new Float32Array(3);
  /** Seconds since contact (negative before). */
  sinceContact = 0;

  sample(sim: SimResult, frame: number): this {
    const f0 = Math.max(0, Math.min(sim.frameCount - 1, Math.floor(frame)));
    const f1 = Math.min(sim.frameCount - 1, f0 + 1);
    const a = Math.min(Math.max(frame - f0, 0), 1);
    lerpInto(this.joints, sim.joints, f0 * JOINT_COUNT * 3, f1 * JOINT_COUNT * 3, JOINT_COUNT * 3, a);
    lerpInto(this.racket, sim.racket, f0 * RACKET_STRIDE, f1 * RACKET_STRIDE, RACKET_STRIDE, a);
    lerpInto(this.ball, sim.ball, f0 * 3, f1 * 3, 3, a);
    this.sinceContact = frame / RECORD_HZ - sim.tContact;
    return this;
  }
}

function lerpInto(out: Float32Array, src: Float32Array, o0: number, o1: number, n: number, a: number): void {
  for (let i = 0; i < n; i++) out[i] = src[o0 + i] + (src[o1 + i] - src[o0 + i]) * a;
}
