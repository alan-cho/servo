// Solid racket: tubular head frame, Y-shaped throat, string bed, handle with overgrip and butt cap.
// Built once in racket-local space (x = across the head, y = grip → tip, z = face normal, origin at
// the grip point) and placed each frame with a single matrix.

import * as THREE from 'three';
import { RACKET } from '../sim/rig';

const FRAME_COLOR = 0x26292f;
const ACCENT_COLOR = 0xd64545;
const GRIP_COLOR = 0xf2f2ee;

class Ellipse3 extends THREE.Curve<THREE.Vector3> {
  constructor(private rx: number, private ry: number, private cy: number) { super(); }
  getPoint(t: number, target = new THREE.Vector3()): THREE.Vector3 {
    const a = t * Math.PI * 2;
    return target.set(this.rx * Math.cos(a), this.cy + this.ry * Math.sin(a), 0);
  }
}

function stringTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 320;
  const ctx = c.getContext('2d')!;
  ctx.strokeStyle = 'rgba(235, 235, 225, 0.9)';
  ctx.lineWidth = 2;
  const mains = 16, crosses = 19;
  for (let i = 1; i < mains + 1; i++) {
    const x = (i / (mains + 1)) * c.width;
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, c.height); ctx.stroke();
  }
  for (let j = 1; j < crosses + 1; j++) {
    const y = (j / (crosses + 1)) * c.height;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(c.width, y); ctx.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.anisotropy = 4;
  return t;
}

export class RacketMesh {
  readonly group = new THREE.Group();
  private readonly m = new THREE.Matrix4();
  private readonly x = new THREE.Vector3();
  private readonly y = new THREE.Vector3();
  private readonly z = new THREE.Vector3();

  constructor() {
    const hw = RACKET.headHalfWidth, hl = RACKET.headHalfLength, cy = RACKET.gripToHeadCentre;
    const frameMat = new THREE.MeshLambertMaterial({ color: FRAME_COLOR });
    const accentMat = new THREE.MeshLambertMaterial({ color: ACCENT_COLOR });

    const head = new THREE.Mesh(new THREE.TubeGeometry(new Ellipse3(hw, hl, cy), 72, 0.011, 8, true), frameMat);
    // Accent band around the top of the head.
    const accentCurve = new THREE.CatmullRomCurve3(
      Array.from({ length: 13 }, (_, i) => {
        const a = Math.PI * (0.3 + (0.4 * i) / 12);
        return new THREE.Vector3(hw * Math.cos(a), cy + hl * Math.sin(a), 0);
      }),
    );
    const accent = new THREE.Mesh(new THREE.TubeGeometry(accentCurve, 24, 0.0118, 8, false), accentMat);

    // Throat: two arms from the top of the handle into the lower head.
    const throatTop = RACKET.gripToThroat - 0.03;
    const arms = [-1, 1].map((s) => {
      const a = -Math.PI / 2 + s * 0.9;
      const end = new THREE.Vector3(hw * Math.cos(a), cy + hl * Math.sin(a), 0);
      const curve = new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(s * 0.008, throatTop, 0), new THREE.Vector3(s * 0.03, throatTop + 0.07, 0), end);
      return new THREE.Mesh(new THREE.TubeGeometry(curve, 16, 0.0095, 8, false), frameMat);
    });
    // Bridge closing the bottom of the string bed.
    const bridge = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(
      Array.from({ length: 9 }, (_, i) => {
        const a = -Math.PI / 2 - 0.9 + (1.8 * i) / 8;
        return new THREE.Vector3(hw * 0.97 * Math.cos(a), cy + hl * 0.97 * Math.sin(a) + 0.004, 0);
      })), 16, 0.007, 6, false), frameMat);

    // Strings: elliptical bed with a mains/crosses texture.
    const shape = new THREE.Shape();
    shape.absellipse(0, 0, hw - 0.008, hl - 0.008, 0, Math.PI * 2, false, 0);
    const bedGeo = new THREE.ShapeGeometry(shape, 48);
    bedGeo.translate(0, cy, 0);
    const tex = stringTexture();
    tex.repeat.set(1 / (2 * (hw - 0.008)), 1 / (2 * (hl - 0.008)));
    tex.offset.set(0.5, 0.5 - cy / (2 * (hl - 0.008)));
    const bed = new THREE.Mesh(bedGeo, new THREE.MeshBasicMaterial({
      map: tex, transparent: true, side: THREE.DoubleSide, depthWrite: false,
    }));

    // Handle: shaft from the throat down, overgrip, butt cap.
    const buttY = -0.08;
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.016, throatTop - 0.1, 8), frameMat);
    shaft.position.y = (throatTop + 0.1) / 2;
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.0165, 0.0165, 0.1 - buttY, 8), new THREE.MeshLambertMaterial({ color: GRIP_COLOR }));
    grip.position.y = (0.1 + buttY) / 2;
    const butt = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.019, 0.012, 8), frameMat);
    butt.position.y = buttY;

    for (const mesh of [head, accent, ...arms, bridge, shaft, grip, butt]) mesh.castShadow = true;
    this.group.add(head, accent, ...arms, bridge, bed, shaft, grip, butt);
    this.group.matrixAutoUpdate = false;
  }

  /** Place from a racket frame: centre(3) shaft(3) normal(3) across(3). */
  update(r: Float32Array): void {
    this.x.set(r[9], r[10], r[11]);
    this.y.set(r[3], r[4], r[5]);
    this.z.set(r[6], r[7], r[8]);
    const g = RACKET.gripToHeadCentre;
    this.m.makeBasis(this.x, this.y, this.z).setPosition(r[0] - r[3] * g, r[1] - r[4] * g, r[2] - r[5] * g);
    this.group.matrix.copy(this.m);
    this.group.matrixWorldNeedsUpdate = true;
  }

  set visible(v: boolean) { this.group.visible = v; }
}
