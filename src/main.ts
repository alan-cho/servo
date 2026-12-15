// App wiring: params → simulate() → views; playback clock; on-demand rendering.

import { FrameSample } from './render/frameSample';
import { MannequinView } from './render/mannequinView';
import { SkeletonView } from './render/skeletonView';
import { PathsView } from './render/pathsView';
import { type CameraView, Stage, isCameraView } from './render/stage';
import { PRESETS } from './sim/presets';
import { RECORD_HZ, type SimResult, simulate } from './sim/simulate';
import { DEFAULT_PARAMS, type KeyName, type SwingParams } from './sim/swing';
import { createContactBall } from './ui/contactBall';
import { renderHud } from './ui/hud';
import { createPanel } from './ui/panel';
import { type TransportState, createTransport } from './ui/transport';

const PHASE_LABEL: Record<KeyName, string> = {
  ready: 'stance', release: 'toss', trophy: 'trophy',
  drop: 'racket drop', contact: 'acceleration', follow: 'follow-through', finish: 'landing',
};
const END_PAUSE = 0.6; // s of real time to hold the last frame before looping

const stage = new Stage(document.querySelector<HTMLCanvasElement>('#view')!);
const hudEl = document.querySelector<HTMLElement>('#hud')!;

// Main swing: solid mannequin (default) or mocap skeleton. The ghost is always a translucent
// skeleton so it reads as an overlay.
const mannequin = new MannequinView();
const figure = new SkeletonView({ joint: 0x5ef2ff, bone: 0xdff8ff, racket: 0xffc857, opacity: 1 });
const paths = new PathsView({ ball: 0xd8ff3e, ballTrail: 0xe8ff6a, racketTrail: 0xffc857, opacity: 1, realistic: true });
const ghostFigure = new SkeletonView({ joint: 0xff5ea8, bone: 0xff9cc8, racket: 0xff9cc8, opacity: 0.45 });
const ghostPaths = new PathsView({ ball: 0xff5ea8, ballTrail: 0xff5ea8, racketTrail: 0xff9cc8, opacity: 0.5 });
const sample = new FrameSample(), ghostSample = new FrameSample();
let bodyMode: 'mannequin' | 'mocap' = 'mannequin';
figure.visible = false;
ghostFigure.visible = false;
ghostPaths.visible = false;
stage.scene.add(ghostFigure.group, ghostPaths.group, mannequin.group, figure.group, paths.group);

// URL options: ?t=contact | ?t=<seconds relative to contact> (pauses there), ?view=front|side|…,
// ?ghost=Flat|Slice|Kick (overlay a preset as the comparison ghost), ?preset=Flat|Slice|Kick,
// ?body=mannequin|mocap
const query = new URLSearchParams(location.search);
const qView = query.get('view');
const initialView: CameraView = qView && isCameraView(qView) ? qView : 'side';
stage.setView(initialView);

const qPreset = query.get('preset');
const params: SwingParams = { ...(qPreset && qPreset in PRESETS ? PRESETS[qPreset as keyof typeof PRESETS] : DEFAULT_PARAMS) };
const sim0 = performance.now();
let sim: SimResult = simulate(params);
let lastSimMs = performance.now() - sim0;
let ghost: SimResult | null = null;
const state: TransportState = { playing: true, speed: 0.25, time: 0, duration: sim.duration };
let endHold = 0;
let viewDirty = true;
let simPending = false;

function applySim(next: SimResult): void {
  // Keep the playhead at the same moment relative to contact, so tweaking a slider while paused
  // at contact keeps showing contact.
  const rel = state.time - sim.tContact;
  sim = next;
  state.duration = sim.duration;
  state.time = Math.min(Math.max(sim.tContact + rel, 0), sim.duration);
  paths.setSim(sim);
  renderHud(hudEl, sim, ghost);
  contactBall.render(params, sim.outcome);
  viewDirty = true;
}

function phaseAt(t: number): string {
  const { names, times } = sim.timeline;
  if (t >= sim.tContact) return t < sim.tContact + 0.02 ? 'contact' : t < times[times.length - 1] ? 'follow-through' : 'ball in flight';
  let i = 0;
  while (i + 1 < times.length && t >= times[i + 1]) i++;
  return PHASE_LABEL[names[i]];
}

const transport = createTransport(document.querySelector<HTMLElement>('#transport')!, state, {
  seek: (t) => { state.time = t; viewDirty = true; },
  toContact: () => { state.playing = false; state.time = sim.tContact; viewDirty = true; },
  onInput: () => { viewDirty = true; },
});

function setGhost(g: SimResult): void {
  ghost = g;
  ghostPaths.setSim(ghost);
  ghostFigure.visible = ghostPaths.visible = true;
  renderHud(hudEl, sim, ghost);
  viewDirty = true;
}

const pane = createPanel(document.querySelector<HTMLElement>('#panel')!, params, {
  onChange: () => { simPending = true; },
  pinGhost: () => setGhost(sim),
  clearGhost: () => {
    ghost = null;
    ghostFigure.visible = ghostPaths.visible = false;
    renderHud(hudEl, sim, ghost);
    viewDirty = true;
  },
  setView: (v) => stage.setView(v),
  setOverlay: (key, on) => {
    if (key === 'racketTrail') paths.showRacketTrail = ghostPaths.showRacketTrail = on;
    else figure.showFaceNormal = ghostFigure.showFaceNormal = on;
    viewDirty = true;
  },
  setBody: (mode) => {
    bodyMode = mode;
    mannequin.visible = mode === 'mannequin';
    figure.visible = mode === 'mocap';
    stage.mocapGrid = mode === 'mocap';
    viewDirty = true;
  },
}, initialView, query.get('body') === 'mocap' ? 'mocap' : 'mannequin');

const contactBall = createContactBall(document.querySelector<HTMLElement>('#contact')!, params, () => {
  pane.refresh();
  simPending = true;
});

applySim(sim);

{
  if (query.get('body') === 'mocap') { bodyMode = 'mocap'; mannequin.visible = false; figure.visible = true; stage.mocapGrid = true; }
  const g = query.get('ghost');
  if (g && g in PRESETS) setGhost(simulate(PRESETS[g as keyof typeof PRESETS]));
  const t = query.get('t');
  if (t !== null) {
    state.playing = false;
    state.time = t === 'contact' ? sim.tContact : Math.min(Math.max(sim.tContact + Number(t), 0), sim.duration);
  }
}

// Frame cost readout (CPU time for update + render), refreshed twice a second.
let costAcc = 0, costN = 0, lastPerf = 0;
let last = performance.now();

function frame(now: number): void {
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  const t0 = performance.now();

  if (simPending) {
    simPending = false;
    const s0 = performance.now();
    const next = simulate(params); // a few ms: coalesced to at most once per frame
    lastSimMs = performance.now() - s0;
    applySim(next);
  }
  if (state.playing) {
    if (state.time >= state.duration) {
      endHold += dt;
      if (endHold > END_PAUSE) { state.time = 0; endHold = 0; }
    } else {
      state.time = Math.min(state.time + dt * state.speed, state.duration);
    }
    viewDirty = true;
  }
  if (viewDirty) {
    viewDirty = false;
    const f = state.time * RECORD_HZ;
    sample.sample(sim, f);
    if (bodyMode === 'mannequin') mannequin.update(sample);
    else figure.update(sample);
    paths.update(f);
    if (ghost) {
      // Align the ghost on contact so the two swings are compared phase-for-phase.
      const gf = (state.time - sim.tContact + ghost.tContact) * RECORD_HZ;
      ghostFigure.update(ghostSample.sample(ghost, gf));
      ghostPaths.update(gf);
    }
    transport.sync(state, phaseAt(state.time));
    stage.invalidate();
  }
  if (stage.render()) {
    costAcc += performance.now() - t0;
    costN++;
  }
  if (now - lastPerf > 500 && costN > 0) {
    const el = document.getElementById('perf');
    if (el) el.textContent = `frame cost ${(costAcc / costN).toFixed(2)} ms · sim ${lastSimMs.toFixed(1)} ms`;
    costAcc = 0; costN = 0; lastPerf = now;
  }
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
