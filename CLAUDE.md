# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

A browser-based 3D tennis serve simulator. The user configures the swing: racket path and face at contact (as sliders, or by choosing where the strings meet the ball on a corner widget) plus body mechanics. They watch the motion and see the outcome: ball speed, spin, net clearance, bounce point, and in / net / long / wide. A previous swing can be pinned as a "ghost" to compare motion and outcome.

**Performance is the top priority.** Target a steady 60 fps on a mid-range laptop. Prefer the cheaper approach unless it visibly hurts the result.

**Visual style.** The default is a solid mannequin built in code (tapered limbs, lathed torso, head, hands, shoes, tennis kit) on a lit hard court with shadows, holding a solid racket (tube frame, string bed, throat, overgrip). A **mocap toggle** switches to joints-and-bones rendering on a capture grid. The comparison ghost is always a translucent mocap skeleton. Don't use skinned meshes or downloaded character assets.

**Motion must look physically plausible.** No stop-and-go at key poses, a ballistic jump, and racket speed that builds steadily into contact. `src/sim/motion.test.ts` enforces this. Run `bun scripts/smoothness.ts <Preset>` when touching the swing model.

## Commands

Bun is the runtime and package manager (Node is not installed). Vite does the dev server and build, and Vitest the tests. Use `bun run test`, not `bun test`: `bun test` starts Bun's own test runner instead of Vitest.

```sh
bun install
bun run dev                                   # Vite dev server on http://localhost:3000
bun run build                                 # type-check src + scripts, then production build
bun run test                                  # Vitest, all tests
bunx vitest run src/sim/physics.test.ts       # single test file
bunx vitest run -t "magnus"                   # tests matching a name
bun run lint
bun scripts/inspect.ts '{"pathElevationDeg":10}'      # print outcome + key poses for param overrides
bun scripts/aim.ts '<params json>' <targetX> <targetZ>  # solve face angles that land at a target
bun scripts/smoothness.ts Kick                        # stutter / jump / racket-acceleration report
bun scripts/compareRef.ts                             # model key poses vs the video reference, per phase
bun scripts/tuneContactArm.ts 1 6                     # re-tune unmeasurable contact-arm angles
```

TypeScript is pinned to 6.x because typescript-eslint doesn't support TS 7 yet. `scripts/` has its own tsconfig with Bun types. `src/` must not use Node/Bun globals.

## Architecture

```
SwingParams ─► buildTimeline (swing.ts) ─► simulate (simulate.ts) ─► SimResult (flat typed arrays @240 Hz)
                key poses + tangents        FK every frame, impact,        │
                + pelvis track              ball flight, outcome           ▼
                                                 FrameSample (interpolated) → Mannequin / Skeleton / Paths views
```

- **`src/sim/`: pure, deterministic, no DOM and no Three.js.** ESLint enforces this. Plain `Vec3` tuples from `vec3.ts`. A whole serve simulates in about 5 ms, so it is fully re-run on every slider change (coalesced to once per frame) and stored. Playback only indexes the stored arrays.
  - `rig.ts`: joint list, bones, segment lengths, and forward kinematics from a `Pose` (16 DOFs). Legs use 2-bone IK to the ankles. A leg that can't reach goes straight and the foot leaves the ground.
  - `swing.ts`: the core model.
    - **Keys:** ready → release → trophy → drop → contact → follow → finish. Each joint DOF is a cubic Hermite spline through them.
    - **Contact velocities are solved:** natural velocities are scaled to the requested racket speed, then a weighted minimum-norm correction (`q̇ += W Jᵀ(JWJᵀ)⁻¹(v* − Jq̇)`) steers the racket head exactly onto the requested path. The drop pose is back-computed from that, so a change in path changes the visible motion. Joints driven past typical elite peaks are reported in `timeline.strain`, never capped. The face is set by a 2-D Newton solve on pronation and wrist.
    - **Smoothness rules:** these are the fix for the "pulsing" motion.
      - Interior tangents use PCHIP (shape-preserving), never zero, unless the joint genuinely reverses.
      - A joint moving one way from trophy to contact is a single cubic over that span, with the drop key placed on it.
      - A joint that is too fast for that becomes a `lateStart` ramp: it holds, then eases in with an s³ curve to the exact contact velocity. The same applies after a drop pose clamped at a joint limit.
      - After contact, joints change speed linearly into the follow key, then ease into the finish (or recoil if they overshoot). A single smooth curve to the finish is used only if it stays near the keyed follow pose, because the follow pose carries real timing such as the arm dropping fast after impact.
      - Impact itself is a deliberate kink: the stutter tests ignore speed dips within ±20 ms of contact.
      - A high toss slows the wind-up evenly, with no frozen trophy hold.
      - Contact has separate in and out tangents (the impact kink), so measure racket velocity with a backward difference.
    - **The pelvis has its own track (`PelvisTrack`):** a Hermite ground phase with a smooth leg drive, then a true projectile from takeoff to landing through the contact pose at `PELVIS_CONTACT_VEL`, then a knee-bend absorb and continued forward drift on landing.
    - **Feet:** the front foot swings to its landing spot. The back (right) foot follows `RIGHT_FOOT_KEYS`, a kick up and back for balance and then a step through, with its knee bending down while it trails (`Stance.rKneePole`).
    - **Calibration:** key poses, timing, `DEFAULT_PARAMS` and `PELVIS_CONTACT_VEL` are calibrated to a fitted reference serve (see "Reference motion"). The hitting-arm angles at contact can't be measured from video, so `CONTACT_ARM` is tuned so the body's natural swing matches a flat first serve with no strain.
  - `contactPoint.ts`: coaching notation ↔ angles. The ball is viewed from behind with screen +x as the server's right. The contact point gives the face normal (hit the ball's right side → aim left). The brush direction and angle give the path relative to the face (up → topspin, right → slice, up-right → kick).
  - `impact.ts` (apparent COR plus grip-and-roll spin), `ballFlight.ts` (RK4 with drag and Magnus, net, friction bounce), `constants.ts` (physical constants and court dimensions, with sources).
  - `presets.ts`: Flat / Slice / Kick. **Face angles are tuned with `scripts/aim.ts`. Re-run it after changing the swing model, rig or physics.** Tests check that each preset lands in.
- **`src/render/`: Three.js only, reads sim output and never changes it.**
  - `FrameSample` interpolates one moment of a `SimResult` once per figure per frame.
  - `MannequinView` places about 30 meshes from joint positions with `matrixAutoUpdate = false` and scratch vectors.
  - `RacketMesh` is placed by one matrix from the racket frame.
  - `SkeletonView` draws joints as one `InstancedMesh` and bones as one `LineSegments`.
  - `PathsView` builds ball and racket trails once per sim and only moves `setDrawRange`. It also spins the textured ball at the real launch spin.
  - `court.ts` holds the static court and net. `Stage` has lights, one shadow-casting directional light, and renders on demand through a dirty flag.
  - Nothing allocates in the frame loop.
- **`src/ui/`:**
  - The Tweakpane panel holds presets, sliders, compare, and view settings (camera, mannequin/mocap).
  - `contactBall.ts` is the 2-D canvas widget. Dragging the dot sets the face and keeps the path, so spin changes. Dragging the arrow sets the path.
  - `hud.ts` holds the results, rebuilt only when the sim changes. `transport.ts` is the playback bar.
  - `main.ts` wires it together and aligns the ghost to the current swing at contact.

## Reference motion (pose from video)

The model's poses and timing are calibrated against a real serve filmed side-on in super slow motion. The pipeline is repeatable for other clips:

1. `tools/mocap/extract_pose.py`: MediaPipe Pose landmarks for each frame, plus camera pan/zoom. Use a Python venv with `tools/mocap/requirements.txt` and the `pose_landmarker_heavy.task` model, and run Python with `-I`.
2. `tools/mocap/track_ball.py`: tracks the tossed ball. Its free-fall parabola calibrates scale against time, and the moment it leaves on the racket marks contact.
3. `scripts/fitServe.ts`: repairs left/right swaps and fits the rig for each frame. Trunk and pelvis are solved analytically, the arms by damped least squares on bone directions, and pelvis and feet come from the side-view image. Output is in real seconds relative to contact.
4. `scripts/compareRef.ts` compares the fit with the model by phase. `scripts/exportSim.ts` plus `tools/mocap/overlay.py` draw the sim or the fit over the video frames.

`tools/mocap/data/reference-serve.json` is the committed fit: joint angles and positions only, no video. Trust it for timing, legs and pelvis, trunk, and the toss arm. Don't trust it for the hitting arm around racket drop and contact (occlusion and motion blur) or after landing. Don't commit source videos or frame images.

## Conventions

- Units are SI. The world is Y-up, +Z runs from the server's baseline toward the net, and the origin is the centre of the server's baseline. **+X is the server's LEFT** (Three.js is right-handed). A right-hander serves from the deuce side at x < 0 into the box at 0 ≤ x ≤ 4.115. "Azimuth" angles in params and outcomes are positive to the left.
- Body-local frame: +x is the player's left, +y up, +z the facing direction. Trunk yaw 0 faces the net and −90° is side-on.
- Spin sense: in a slice the path points right of the face, which gives sidespin about +Y and a ball that curves left. In a kick the brush goes up and to the right.

## Verifying visually

Use headless Chrome against the dev server. URL params set the scene and pause at a moment:
- `?t=contact` or `?t=-0.12` (seconds relative to contact)
- `&view=side|front|behind|court|receiver`
- `&preset=Flat|Slice|Kick`
- `&ghost=Flat|Slice|Kick`
- `&body=mannequin|mocap`

```sh
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --use-angle=swiftshader \
  --enable-unsafe-swiftshader --window-size=1500,900 --virtual-time-budget=4000 \
  --screenshot=out.png "http://localhost:3000/?t=contact&view=front&preset=Kick"
```

The "frame cost" readout is meaningless under headless SwiftShader (0 ms or hundreds of ms). Check it in a real browser when you change hot paths.
