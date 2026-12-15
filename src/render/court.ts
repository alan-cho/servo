// Hard court: surface, surround, regulation lines, net with tape, posts and centre strap.
// Built once; all static geometry.

import * as THREE from 'three';
import { COURT, NET_Z, SERVICE_LINE_Z, netHeightAt } from '../sim/constants';

const COURT_BLUE = 0x2f5d8a;
const SURROUND_GREEN = 0x3c6b50;
const LINE_WHITE = 0xf4f6f8;
const LINE_W = 0.05; // ITF: lines 2.5–5 cm, baseline up to 10 cm
const BASELINE_W = 0.1;

export function buildCourt(): THREE.Group {
  const g = new THREE.Group();
  const L = COURT.halfLength * 2, W = COURT.doublesHalfWidth, S = COURT.singlesHalfWidth;

  // Ground well beyond the court, surround (run-off) and playing surface.
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(120, 120), new THREE.MeshLambertMaterial({ color: 0x1a2a22 }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(0, -0.01, L / 2);
  ground.receiveShadow = true;
  const runoff = new THREE.Mesh(new THREE.PlaneGeometry(2 * W + 2 * 3.66, L + 2 * 6.4), new THREE.MeshLambertMaterial({ color: SURROUND_GREEN }));
  runoff.rotation.x = -Math.PI / 2;
  runoff.position.set(0, -0.002, L / 2);
  runoff.receiveShadow = true;
  const surface = new THREE.Mesh(new THREE.PlaneGeometry(2 * W, L), new THREE.MeshLambertMaterial({ color: COURT_BLUE }));
  surface.rotation.x = -Math.PI / 2;
  surface.position.set(0, 0, L / 2);
  surface.receiveShadow = true;
  g.add(ground, runoff, surface);

  // Lines: quads merged into one geometry. Measurements are to the outside of the lines, so each
  // line is drawn inward from its nominal position.
  const quads: number[] = [];
  const quad = (x0: number, z0: number, x1: number, z1: number) => {
    const y = 0.002;
    quads.push(x0, y, z0, x1, y, z0, x1, y, z1, x0, y, z0, x1, y, z1, x0, y, z1);
  };
  quad(-W, 0, W, BASELINE_W); quad(-W, L - BASELINE_W, W, L); // baselines
  for (const sx of [-1, 1]) {
    quad(sx > 0 ? W - LINE_W : -W, 0, sx > 0 ? W : -W + LINE_W, L); // doubles sidelines
    quad(sx > 0 ? S - LINE_W : -S, 0, sx > 0 ? S : -S + LINE_W, L); // singles sidelines
  }
  quad(-S, SERVICE_LINE_Z - LINE_W, S, SERVICE_LINE_Z); // far service line (receiver side)
  quad(-S, L - SERVICE_LINE_Z, S, L - SERVICE_LINE_Z + LINE_W); // near service line
  quad(-LINE_W / 2, L - SERVICE_LINE_Z, LINE_W / 2, SERVICE_LINE_Z); // centre service line
  quad(-LINE_W / 2, BASELINE_W, LINE_W / 2, 0.1 + BASELINE_W); // centre marks
  quad(-LINE_W / 2, L - 0.1 - BASELINE_W, LINE_W / 2, L - BASELINE_W);
  const lineGeo = new THREE.BufferGeometry();
  lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(quads, 3));
  lineGeo.computeVertexNormals();
  const lines = new THREE.Mesh(lineGeo, new THREE.MeshLambertMaterial({
    color: LINE_WHITE, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  }));
  lines.receiveShadow = true;
  g.add(lines);

  g.add(buildNet());
  return g;
}

function netTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const ctx = c.getContext('2d')!;
  ctx.strokeStyle = 'rgba(20, 24, 28, 0.95)';
  ctx.lineWidth = 3;
  ctx.strokeRect(0, 0, 32, 32);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

function buildNet(): THREE.Group {
  const g = new THREE.Group();
  const P = COURT.netPostX;
  // Net mesh: a strip whose top edge sags to the centre strap. 4.5 cm squares.
  const cols = 64;
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let i = 0; i <= cols; i++) {
    const x = -P + (2 * P * i) / cols, h = netHeightAt(x) - 0.03;
    pos.push(x, 0.02, NET_Z, x, h, NET_Z);
    uv.push((x + P) / 0.045, 0, (x + P) / 0.045, h / 0.045);
    if (i < cols) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  }
  const netGeo = new THREE.BufferGeometry();
  netGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  netGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  netGeo.setIndex(idx);
  const net = new THREE.Mesh(netGeo, new THREE.MeshBasicMaterial({
    map: netTexture(), transparent: true, side: THREE.DoubleSide, depthWrite: false,
  }));
  g.add(net);

  // Tape along the sagging top, posts, centre strap.
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= 32; i++) {
    const x = -P + (2 * P * i) / 32;
    pts.push(new THREE.Vector3(x, netHeightAt(x) - 0.025, NET_Z));
  }
  const white = new THREE.MeshLambertMaterial({ color: LINE_WHITE });
  const tape = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 64, 0.028, 6, false), white);
  tape.castShadow = true;
  const strap = new THREE.Mesh(new THREE.BoxGeometry(0.05, COURT.netHeightCentre, 0.01), white);
  strap.position.set(0, COURT.netHeightCentre / 2, NET_Z);
  const postMat = new THREE.MeshLambertMaterial({ color: 0x1f3b2c });
  for (const sx of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, COURT.netHeightPosts + 0.03, 12), postMat);
    post.position.set(sx * P, (COURT.netHeightPosts + 0.03) / 2, NET_Z);
    post.castShadow = true;
    g.add(post);
  }
  g.add(tape, strap);
  return g;
}
