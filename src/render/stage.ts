// Renderer, camera, controls, lights and the static court. Renders on demand (dirty flag).

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { buildCourt } from './court';

export type CameraView = 'side' | 'behind' | 'court' | 'receiver' | 'front';

const VIEWS: Record<CameraView, { pos: [number, number, number]; target: [number, number, number] }> = {
  side: { pos: [-7.0, 1.6, 0.5], target: [-0.75, 1.35, 0.25] },
  front: { pos: [-0.7, 1.8, 6.5], target: [-0.7, 1.35, 0] },
  behind: { pos: [-1.0, 2.2, -4.5], target: [-0.4, 1.4, 4] },
  court: { pos: [-3.2, 7.5, -8.5], target: [0.4, 0, 9] },
  receiver: { pos: [2.5, 1.6, 25], target: [-0.5, 1.6, 0] },
};
export const isCameraView = (v: string): v is CameraView => v in VIEWS;

export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: OrbitControls;
  private readonly grid: THREE.GridHelper;
  private dirty = true;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.scene.background = new THREE.Color(0x0b1119);
    this.scene.fog = new THREE.Fog(0x0b1119, 40, 90);
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.05, 200);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.addEventListener('change', () => this.invalidate());

    // Stadium-style lighting: soft sky fill plus one high key light that casts the shadows.
    this.scene.add(new THREE.HemisphereLight(0xe8f0ff, 0x2a3a30, 1.4));
    const sun = new THREE.DirectionalLight(0xfff4e6, 2.2);
    sun.position.set(-6, 14, -4);
    sun.target.position.set(0, 0, 6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -8, right: 8, top: 16, bottom: -6, near: 1, far: 40 });
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.02;
    this.scene.add(sun, sun.target);

    this.scene.add(buildCourt());
    this.grid = new THREE.GridHelper(6, 24, 0x2c4a63, 0x1e3348);
    this.grid.position.set(-0.7, 0.004, 0);
    this.grid.visible = false;
    this.scene.add(this.grid);

    this.setView('side');
    const resize = () => {
      const w = canvas.clientWidth, h = canvas.clientHeight;
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.invalidate();
    };
    new ResizeObserver(resize).observe(canvas);
    resize();
  }

  /** Mocap mode shows a capture-volume grid around the server. */
  set mocapGrid(on: boolean) { this.grid.visible = on; this.invalidate(); }

  setView(view: CameraView): void {
    const v = VIEWS[view];
    this.camera.position.set(...v.pos);
    this.controls.target.set(...v.target);
    this.controls.update();
    this.invalidate();
  }

  invalidate(): void { this.dirty = true; }

  /** Returns true if a frame was drawn. */
  render(force = false): boolean {
    // Damping keeps emitting 'change' while the camera settles, which re-dirties us.
    this.controls.update();
    if (!this.dirty && !force) return false;
    this.dirty = false;
    this.renderer.render(this.scene, this.camera);
    return true;
  }
}
