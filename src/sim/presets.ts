// Serve presets. Face angles were solved with scripts/aim.ts so each lands in the deuce box:
//   bun scripts/aim.ts '<params json>' <targetX> <targetZ>
// Re-run it after changing the swing model, rig or physics constants: the presets drift otherwise.

import { DEFAULT_PARAMS, type SwingParams } from './swing';

export const PRESETS: Record<'Flat' | 'Slice' | 'Kick', SwingParams> = {
  // Path almost level and just right of the face: low spin, max pace, down the T.
  Flat: { ...DEFAULT_PARAMS },
  // Racket moves right of where the face points: sidespin curves the ball left, out wide.
  Slice: {
    ...DEFAULT_PARAMS,
    racketSpeedKmh: 150,
    pathElevationDeg: 2, pathAzimuthDeg: -2,
    faceElevationDeg: -4.9, faceAzimuthDeg: 12.0,
    trunkRotationDeg: -30, forwardLeanDeg: 6,
  },
  // Toss a little higher, more arch, brush up and to the right: heavy topspin with side, safe net margin.
  Kick: {
    ...DEFAULT_PARAMS,
    racketSpeedKmh: 140,
    pathElevationDeg: 15, pathAzimuthDeg: -6,
    faceElevationDeg: -6.0, faceAzimuthDeg: 10.3,
    forwardLeanDeg: 0, backArchDeg: 26, tossHeight: 0.6,
  },
};
