// Parameter panel (Tweakpane). Mutates the params object in place and calls onChange.

import { Pane } from 'tweakpane';
import { PRESETS } from '../sim/presets';
import type { SwingParams } from '../sim/swing';
import type { CameraView } from '../render/stage';

type Range = { min: number; max: number; step: number; label: string };

const RACKET: Partial<Record<keyof SwingParams, Range>> = {
  racketSpeedKmh: { min: 90, max: 210, step: 1, label: 'speed km/h' },
  pathElevationDeg: { min: -20, max: 40, step: 0.5, label: 'path up°' },
  pathAzimuthDeg: { min: -35, max: 35, step: 0.5, label: 'path left°' },
  faceElevationDeg: { min: -25, max: 25, step: 0.1, label: 'face up°' },
  faceAzimuthDeg: { min: -25, max: 35, step: 0.1, label: 'face left°' },
};
const BODY: Partial<Record<keyof SwingParams, Range>> = {
  tossHeight: { min: 0.1, max: 1.6, step: 0.05, label: 'toss height m' },
  kneeBendDeg: { min: 0, max: 100, step: 1, label: 'knee bend°' },
  jumpHeight: { min: 0, max: 0.45, step: 0.01, label: 'leg drive m' },
  shoulderTiltDeg: { min: 0, max: 40, step: 1, label: 'shoulder tilt°' },
  backArchDeg: { min: 0, max: 38, step: 1, label: 'back arch°' },
  racketDropDeg: { min: 120, max: 185, step: 1, label: 'racket drop°' },
  trunkRotationDeg: { min: -70, max: 20, step: 1, label: 'chest open°' },
  forwardLeanDeg: { min: -20, max: 30, step: 1, label: 'forward lean°' },
  armElevationDeg: { min: 95, max: 170, step: 1, label: 'arm height°' },
};

export interface PanelActions {
  onChange(): void;
  pinGhost(): void;
  clearGhost(): void;
  setView(v: CameraView): void;
  setOverlay(key: 'racketTrail' | 'faceNormal', on: boolean): void;
  setBody(mode: 'mannequin' | 'mocap'): void;
}

export function createPanel(
  container: HTMLElement, params: SwingParams, actions: PanelActions,
  initialView: CameraView = 'side', initialBody: 'mannequin' | 'mocap' = 'mannequin',
): Pane {
  const pane = new Pane({ container, title: 'Serve' });

  const presets = pane.addFolder({ title: 'Presets' });
  for (const [name, preset] of Object.entries(PRESETS)) {
    presets.addButton({ title: name }).on('click', () => {
      Object.assign(params, preset);
      pane.refresh();
      actions.onChange();
    });
  }

  const addRanges = (title: string, ranges: Partial<Record<keyof SwingParams, Range>>, expanded = true) => {
    const folder = pane.addFolder({ title, expanded });
    for (const [key, r] of Object.entries(ranges) as [keyof SwingParams, Range][]) {
      folder.addBinding(params, key, { min: r.min, max: r.max, step: r.step, label: r.label })
        .on('change', () => actions.onChange());
    }
  };
  addRanges('Racket at contact', RACKET);
  addRanges('Body', BODY);

  const compare = pane.addFolder({ title: 'Compare' });
  compare.addButton({ title: 'Pin current as ghost' }).on('click', actions.pinGhost);
  compare.addButton({ title: 'Clear ghost' }).on('click', actions.clearGhost);

  const view = pane.addFolder({ title: 'View' });
  const viewState = { camera: initialView, body: initialBody, racketTrail: true, faceNormal: true };
  view.addBinding(viewState, 'body', { options: { Mannequin: 'mannequin', Mocap: 'mocap' } })
    .on('change', (e) => actions.setBody(e.value));
  view.addBinding(viewState, 'camera', {
    options: { Side: 'side', Front: 'front', Behind: 'behind', Court: 'court', Receiver: 'receiver' },
  }).on('change', (e) => actions.setView(e.value));
  view.addBinding(viewState, 'racketTrail', { label: 'racket trail' }).on('change', (e) => actions.setOverlay('racketTrail', e.value));
  view.addBinding(viewState, 'faceNormal', { label: 'face normal (mocap)' }).on('change', (e) => actions.setOverlay('faceNormal', e.value));
  return pane;
}
