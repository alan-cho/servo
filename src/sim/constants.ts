// Physical constants and court geometry. SI units throughout.
//
// World frame: Y up, +Z from the server's baseline toward the net, origin at the centre
// of the server's baseline. Three.js is right-handed, so facing +Z the server's LEFT is +X.
// A right-hander serving from the deuce side stands at x < 0 and serves into the box at x > 0.

export const GRAVITY = 9.81; // m/s^2
export const AIR_DENSITY = 1.21; // kg/m^3, sea level at 20 °C

// ITF Rules of Tennis, Appendix I (type 2 ball): mass 56.0–59.4 g, diameter 6.54–6.86 cm.
export const BALL_MASS = 0.0577;
export const BALL_RADIUS = 0.0335;
export const BALL_AREA = Math.PI * BALL_RADIUS * BALL_RADIUS;

// Aerodynamic coefficients as a function of spin parameter S = rω/v.
// Štěpánek (1988), "The aerodynamics of tennis balls — the topspin lob", Am. J. Phys. 56, 138.
export function dragCoefficient(v: number, omega: number): number {
  if (omega < 1e-6 || v < 1e-6) return 0.508;
  return 0.508 + 1 / Math.pow(22.503 + 4.196 * Math.pow(v / (BALL_RADIUS * omega), 2.5), 0.4);
}
export function liftCoefficient(v: number, omega: number): number {
  if (omega < 1e-6 || v < 1e-6) return 0;
  return 1 / (2.022 + 0.981 * v / (BALL_RADIUS * omega));
}

// Racket–ball impact. Apparent coefficient of restitution for a ball hitting a free racket near
// the sweet spot: ~0.4 (Cross & Lindsey, "Technical Tennis", 2005). Ball speed off a near-stationary
// toss is then ≈ (1 + e_A) × racket-head speed, which matches measured serve ratios of ~1.4.
export const RACKET_APPARENT_COR = 0.42;
// Fraction of ideal grip-and-roll spin the string bed achieves. Ideal rolling exit for a thin-shelled
// ball gives ω = 0.6·u/r for a tangential racket speed u; strings slip a little before the ball rolls.
export const STRING_GRIP = 0.75;

// Court bounce. ITF: dropped from 254 cm a ball rebounds 135–147 cm → vertical COR ≈ 0.75.
export const COURT_COR = 0.75;
// Sliding friction on a medium-pace hard court (Cross, Am. J. Phys. 70, 2002: μ ≈ 0.6).
export const COURT_FRICTION = 0.6;

// Court (ITF Rules of Tennis, Rule 1).
export const COURT = {
  halfLength: 11.885, // baseline to net
  singlesHalfWidth: 4.115,
  doublesHalfWidth: 5.485,
  serviceLineFromNet: 6.4,
  netHeightCentre: 0.914,
  netHeightPosts: 1.07,
  netPostX: 6.4, // doubles posts sit 0.914 m outside the doubles sideline
} as const;

export const NET_Z = COURT.halfLength;
export const SERVICE_LINE_Z = COURT.halfLength + COURT.serviceLineFromNet;

/** Net height at lateral position x, sagging linearly from posts to centre strap. */
export function netHeightAt(x: number): number {
  const t = Math.min(Math.abs(x) / COURT.netPostX, 1);
  return COURT.netHeightCentre + (COURT.netHeightPosts - COURT.netHeightCentre) * t;
}
