// Mocap-style figure: joints as one InstancedMesh, bones + racket outline as one LineSegments.
// update() only writes into existing typed arrays: no allocations in the frame loop.

import * as THREE from 'three';
import { BONES, JOINT_COUNT, RACKET, RACKET_JOINTS } from '../sim/rig';
import type { FrameSample } from './frameSample';

const HEAD_SEGMENTS = 28;
// Bone segments, racket-head loop, two string-bed cross lines, face-normal tick.
const SEGMENT_COUNT = BONES.length + HEAD_SEGMENTS + 2 + 1;

export interface FigureStyle {
  joint: THREE.ColorRepresentation;
  bone: THREE.ColorRepresentation;
  racket: THREE.ColorRepresentation;
  opacity: number;
}

export class SkeletonView {
  readonly group = new THREE.Group();
  private readonly joints: THREE.InstancedMesh;
  private readonly lines: THREE.LineSegments;
  private readonly racketLines: THREE.LineSegments;
  private readonly linePos: Float32Array;
  private readonly racketPos: Float32Array;
  private readonly jointScale: Float32Array;
  showFaceNormal = true;

  constructor(style: FigureStyle) {
    const transparent = style.opacity < 1;
    const sphere = new THREE.IcosahedronGeometry(1, 1);
    this.joints = new THREE.InstancedMesh(
      sphere,
      new THREE.MeshBasicMaterial({ color: style.joint, transparent, opacity: style.opacity, depthWrite: !transparent }),
      JOINT_COUNT,
    );
    this.joints.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.joints.frustumCulled = false;
    this.jointScale = new Float32Array(JOINT_COUNT).fill(0.028);
    for (const j of RACKET_JOINTS) this.jointScale[j] = 0.014;
    const m = this.joints.instanceMatrix.array as Float32Array;
    for (let i = 0; i < JOINT_COUNT; i++) {
      m.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], i * 16);
    }

    this.linePos = new Float32Array(BONES.length * 2 * 3);
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute('position', new THREE.BufferAttribute(this.linePos, 3).setUsage(THREE.DynamicDrawUsage));
    this.lines = new THREE.LineSegments(
      lineGeo,
      new THREE.LineBasicMaterial({ color: style.bone, transparent: true, opacity: 0.85 * style.opacity }),
    );
    this.lines.frustumCulled = false;

    this.racketPos = new Float32Array((SEGMENT_COUNT - BONES.length) * 2 * 3);
    const racketGeo = new THREE.BufferGeometry();
    racketGeo.setAttribute('position', new THREE.BufferAttribute(this.racketPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.racketLines = new THREE.LineSegments(
      racketGeo,
      new THREE.LineBasicMaterial({ color: style.racket, transparent: true, opacity: style.opacity }),
    );
    this.racketLines.frustumCulled = false;

    this.group.add(this.joints, this.lines, this.racketLines);
  }

  /** Draw the figure from an interpolated frame sample. */
  update(sample: FrameSample): void {
    const J = sample.joints;
    const m = this.joints.instanceMatrix.array as Float32Array;
    for (let i = 0; i < JOINT_COUNT; i++) {
      const o = i * 3, mo = i * 16, s = this.jointScale[i];
      m[mo] = s; m[mo + 5] = s; m[mo + 10] = s;
      m[mo + 12] = J[o]; m[mo + 13] = J[o + 1]; m[mo + 14] = J[o + 2];
    }
    this.joints.instanceMatrix.needsUpdate = true;

    const L = this.linePos;
    for (let b = 0; b < BONES.length; b++) {
      const [p, q] = BONES[b];
      for (let k = 0; k < 3; k++) {
        L[b * 6 + k] = J[p * 3 + k];
        L[b * 6 + 3 + k] = J[q * 3 + k];
      }
    }
    (this.lines.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;

    // Racket head ellipse + string-bed cross + face-normal tick, from the interpolated racket frame.
    const R = sample.racket;
    const rf = (i: number) => R[i];
    const cx = rf(0), cy = rf(1), cz = rf(2);
    const sx = rf(3), sy = rf(4), sz = rf(5);
    const nx = rf(6), ny = rf(7), nz = rf(8);
    const ax = rf(9), ay = rf(10), az = rf(11);
    const hl = RACKET.headHalfLength, hw = RACKET.headHalfWidth;
    const P = this.racketPos;
    let w = 0;
    const put = (x: number, y: number, z: number) => { P[w++] = x; P[w++] = y; P[w++] = z; };
    const pt = (u: number, v: number) => put(cx + sx * u + ax * v, cy + sy * u + ay * v, cz + sz * u + az * v);
    for (let i = 0; i < HEAD_SEGMENTS; i++) {
      const t0 = (i / HEAD_SEGMENTS) * Math.PI * 2, t1 = ((i + 1) / HEAD_SEGMENTS) * Math.PI * 2;
      pt(Math.cos(t0) * hl, Math.sin(t0) * hw);
      pt(Math.cos(t1) * hl, Math.sin(t1) * hw);
    }
    pt(-hl, 0); pt(hl, 0);
    pt(0, -hw); pt(0, hw);
    const tick = this.showFaceNormal ? 0.18 : 0;
    put(cx, cy, cz); put(cx + nx * tick, cy + ny * tick, cz + nz * tick);
    (this.racketLines.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }

  set visible(v: boolean) { this.group.visible = v; }
}
