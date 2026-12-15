// Solid figure: tapered limbs, shaped torso and pelvis, head, hands and shoes, in tennis kit.
// Every part is placed from the sim's joint positions each frame by writing transforms; nothing is
// allocated in update(). About 30 meshes; all cast shadows.

import * as THREE from 'three';
import { J } from '../sim/rig';
import type { FrameSample } from './frameSample';
import { RacketMesh } from './racketMesh';

const SKIN = 0xc89070;
const SHIRT = 0xf1f3f5;
const SHORTS = 0x1e2c4a;
const SOCK = 0xf7f7f7;
const SHOE = 0xe9ecef;
const SOLE = 0x4a4f57;
const HAIR = 0x2b2018;

const Y_AXIS = new THREE.Vector3(0, 1, 0);

/** Unit-length tapered cylinder along +Y from y=0 (radius r0) to y=1 (radius r1). */
function limbGeometry(r0: number, r1: number): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(r1, r0, 1, 14, 1, false);
  g.translate(0, 0.5, 0);
  return g;
}

function lathe(profile: [number, number][]): THREE.LatheGeometry {
  return new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 24);
}

interface Segment { mesh: THREE.Mesh; a: number; b: number; from: number; to: number }

export class MannequinView {
  readonly group = new THREE.Group();
  readonly racket = new RacketMesh();
  private readonly segments: Segment[] = [];
  private readonly joints: THREE.InstancedMesh;
  private readonly jointIds: number[];
  private readonly jointRadii: number[];
  private readonly torso: THREE.Mesh;
  private readonly pelvis: THREE.Mesh;
  private readonly head: THREE.Group;
  private readonly shoes: [THREE.Group, number, number][];
  private readonly leftHand: THREE.Mesh;
  // Scratch
  private readonly va = new THREE.Vector3();
  private readonly vb = new THREE.Vector3();
  private readonly vx = new THREE.Vector3();
  private readonly vy = new THREE.Vector3();
  private readonly vz = new THREE.Vector3();
  private readonly m4 = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly pelvisPos = new THREE.Vector3();

  constructor() {
    const mat = (color: number) => new THREE.MeshLambertMaterial({ color });
    const skin = mat(SKIN), shirt = mat(SHIRT), shorts = mat(SHORTS), sock = mat(SOCK);

    const seg = (r0: number, r1: number, m: THREE.Material, a: number, b: number, from = 0, to = 1) => {
      const mesh = new THREE.Mesh(limbGeometry(r0, r1), m);
      this.segments.push({ mesh, a, b, from, to });
    };
    for (const [sh, el, wr] of [[J.R_SHOULDER, J.R_ELBOW, J.R_WRIST], [J.L_SHOULDER, J.L_ELBOW, J.L_WRIST]]) {
      seg(0.05, 0.041, skin, sh, el);
      seg(0.064, 0.058, shirt, sh, el, 0, 0.38); // short sleeve
      seg(0.04, 0.03, skin, el, wr);
    }
    for (const [hip, knee, ankle] of [[J.R_HIP, J.R_KNEE, J.R_ANKLE], [J.L_HIP, J.L_KNEE, J.L_ANKLE]]) {
      seg(0.082, 0.056, skin, hip, knee);
      seg(0.096, 0.085, shorts, hip, knee, -0.05, 0.5); // shorts leg
      seg(0.055, 0.038, skin, knee, ankle);
      seg(0.044, 0.042, sock, knee, ankle, 0.72, 1.0);
    }
    seg(0.034, 0.03, skin, J.R_WRIST, J.R_GRIP); // right hand wrapped round the grip
    seg(0.05, 0.048, skin, J.CHEST, J.HEAD, 0, 0.5); // neck

    // Rounded joints (one draw call), coloured per instance.
    this.jointIds = [J.R_SHOULDER, J.L_SHOULDER, J.R_ELBOW, J.L_ELBOW, J.R_WRIST, J.L_WRIST, J.R_KNEE, J.L_KNEE, J.R_ANKLE, J.L_ANKLE];
    this.jointRadii = [0.064, 0.064, 0.043, 0.043, 0.031, 0.031, 0.058, 0.058, 0.043, 0.043];
    const jointColors = [SHIRT, SHIRT, SKIN, SKIN, SKIN, SKIN, SKIN, SKIN, SOCK, SOCK];
    this.joints = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 16, 12), new THREE.MeshLambertMaterial(), this.jointIds.length);
    this.joints.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const c = new THREE.Color();
    jointColors.forEach((col, i) => this.joints.setColorAt(i, c.set(col)));
    this.joints.frustumCulled = false;

    // Torso (pelvis → shoulders) and pelvis/shorts: lathed, flattened front-to-back.
    const torsoGeo = lathe([[0.001, 0.0], [0.15, 0.02], [0.145, 0.13], [0.152, 0.23], [0.172, 0.33], [0.186, 0.43], [0.178, 0.5], [0.12, 0.555], [0.05, 0.575], [0.001, 0.58]]);
    torsoGeo.scale(1, 1, 0.62);
    this.torso = new THREE.Mesh(torsoGeo, shirt);
    const pelvisGeo = lathe([[0.001, -0.13], [0.15, -0.12], [0.168, -0.05], [0.162, 0.05], [0.152, 0.11], [0.001, 0.12]]);
    pelvisGeo.scale(1, 1, 0.7);
    this.pelvis = new THREE.Mesh(pelvisGeo, shorts);

    // Head: skull, hair cap, nose (gives the facing direction).
    this.head = new THREE.Group();
    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.1, 20, 16), skin);
    skull.scale.set(0.86, 1.08, 0.98);
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.104, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.52), mat(HAIR));
    hair.scale.set(0.88, 1.08, 1.0);
    hair.position.set(0, 0.012, -0.008);
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.016, 8, 6), skin);
    nose.position.set(0, -0.01, 0.096);
    this.head.add(skull, hair, nose);
    this.head.matrixAutoUpdate = false;

    this.leftHand = new THREE.Mesh(new THREE.SphereGeometry(0.042, 12, 10), skin);
    this.leftHand.scale.set(0.8, 1.15, 0.6);

    // Shoes: upper + sole, origin at the ankle, +z toward the toe.
    this.shoes = [[J.R_ANKLE, J.R_TOE], [J.L_ANKLE, J.L_TOE]].map(([ankle, toe]) => {
      const shoe = new THREE.Group();
      const upper = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.075, 0.27), mat(SHOE));
      upper.position.set(0, -0.035, 0.06);
      const sole = new THREE.Mesh(new THREE.BoxGeometry(0.105, 0.025, 0.28), mat(SOLE));
      sole.position.set(0, -0.083, 0.06);
      shoe.add(upper, sole);
      shoe.matrixAutoUpdate = false;
      return [shoe, ankle, toe] as [THREE.Group, number, number];
    });

    const all: THREE.Object3D[] = [
      ...this.segments.map((s) => s.mesh), this.joints, this.torso, this.pelvis, this.head, this.leftHand,
      ...this.shoes.map(([g]) => g), this.racket.group,
    ];
    for (const o of all) o.traverse((m) => { m.castShadow = true; });
    for (const s of this.segments) s.mesh.matrixAutoUpdate = false;
    this.torso.matrixAutoUpdate = this.pelvis.matrixAutoUpdate = this.leftHand.matrixAutoUpdate = false;
    this.group.add(...all);
  }

  private joint(j: number, out: THREE.Vector3, s: FrameSample): THREE.Vector3 {
    return out.set(s.joints[j * 3], s.joints[j * 3 + 1], s.joints[j * 3 + 2]);
  }

  /** Sets this.vx/vy/vz to an orthonormal frame with y along `up` and x close to `side`. */
  private frame(up: THREE.Vector3, side: THREE.Vector3): void {
    this.vy.copy(up).normalize();
    this.vz.crossVectors(side, this.vy).normalize();
    this.vx.crossVectors(this.vy, this.vz);
  }

  update(s: FrameSample): void {
    const { va, vb, m4, q } = this;
    for (const seg of this.segments) {
      this.joint(seg.a, va, s);
      this.joint(seg.b, vb, s);
      vb.sub(va);
      const length = vb.length();
      vb.divideScalar(length);
      q.setFromUnitVectors(Y_AXIS, vb);
      const start = va.addScaledVector(vb, seg.from * length);
      seg.mesh.matrix.compose(start, q, this.vx.set(1, (seg.to - seg.from) * length, 1));
      seg.mesh.matrixWorldNeedsUpdate = true;
    }

    const jm = this.joints.instanceMatrix.array as Float32Array;
    this.jointIds.forEach((j, i) => {
      const r = this.jointRadii[i], o = i * 16;
      jm[o] = r; jm[o + 1] = 0; jm[o + 2] = 0; jm[o + 3] = 0;
      jm[o + 4] = 0; jm[o + 5] = r; jm[o + 6] = 0; jm[o + 7] = 0;
      jm[o + 8] = 0; jm[o + 9] = 0; jm[o + 10] = r; jm[o + 11] = 0;
      jm[o + 12] = s.joints[j * 3]; jm[o + 13] = s.joints[j * 3 + 1]; jm[o + 14] = s.joints[j * 3 + 2]; jm[o + 15] = 1;
    });
    this.joints.instanceMatrix.needsUpdate = true;

    // Torso: y from pelvis to chest, x towards the left shoulder.
    const pelvisPos = this.joint(J.PELVIS, this.pelvisPos, s);
    this.joint(J.CHEST, va, s).sub(pelvisPos);
    this.joint(J.L_SHOULDER, vb, s).sub(this.joint(J.R_SHOULDER, this.vz, s));
    this.frame(va, vb);
    m4.makeBasis(this.vx, this.vy, this.vz).setPosition(pelvisPos);
    this.torso.matrix.copy(m4);
    this.torso.matrixWorldNeedsUpdate = true;
    // Head shares the trunk's orientation.
    this.joint(J.HEAD, vb, s);
    this.head.matrix.copy(m4).setPosition(vb);
    this.head.matrixWorldNeedsUpdate = true;

    // Pelvis: x along the hips.
    this.joint(J.L_HIP, vb, s).sub(this.joint(J.R_HIP, this.vz, s));
    this.frame(va, vb);
    m4.makeBasis(this.vx, this.vy, this.vz).setPosition(pelvisPos);
    this.pelvis.matrix.copy(m4);
    this.pelvis.matrixWorldNeedsUpdate = true;

    // Left hand: a little past the wrist along the forearm.
    this.joint(J.L_WRIST, va, s);
    this.joint(J.L_ELBOW, vb, s);
    vb.subVectors(va, vb).normalize();
    q.setFromUnitVectors(Y_AXIS, vb);
    this.leftHand.matrix.compose(va.addScaledVector(vb, 0.06), q, this.leftHand.scale);
    this.leftHand.matrixWorldNeedsUpdate = true;

    // Shoes: z toward the toe, y up.
    for (const [shoe, ankle, toe] of this.shoes) {
      this.joint(ankle, va, s);
      this.joint(toe, vb, s).sub(va).normalize();
      this.vy.set(0, 1, 0);
      this.vx.crossVectors(this.vy, vb).normalize();
      this.vy.crossVectors(vb, this.vx);
      m4.makeBasis(this.vx, this.vy, vb).setPosition(va);
      shoe.matrix.copy(m4);
      shoe.matrixWorldNeedsUpdate = true;
    }

    this.racket.update(s.racket);
  }

  set visible(v: boolean) { this.group.visible = v; }
}
