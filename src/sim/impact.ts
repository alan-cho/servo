// Racket–ball impact: racket-head velocity + face normal → ball launch velocity and spin.

import { BALL_RADIUS, RACKET_APPARENT_COR, STRING_GRIP } from './constants';
import { type Vec3, add, addScaled, cross, dot, scale, sub } from './vec3';

export interface Launch {
  velocity: Vec3; // m/s
  spin: Vec3; // rad/s, angular velocity vector
}

/**
 * Normal direction: relative approach speed is reversed and scaled by the apparent COR
 * (v_out − v_r = −e_A (v_in − v_r)), which folds racket recoil into one measured number.
 * Tangential direction: the strings grip the ball and it rolls off. For a thin-shelled ball
 * (I = ⅔mr²) that leaves 0.4 of the tangential slip as ball velocity and 0.6 as surface spin speed.
 *
 * @param normal unit face normal, pointing out of the hitting face towards the ball
 */
export function impact(racketVel: Vec3, normal: Vec3, ballVel: Vec3): Launch {
  const rel = sub(ballVel, racketVel); // ball relative to strings
  const relN = dot(rel, normal);
  const slip = addScaled(rel, normal, -relN); // tangential slip of ball over strings
  const outRelN = -RACKET_APPARENT_COR * relN;
  const outRel = add(scale(normal, outRelN), scale(slip, 1 - 0.4 * STRING_GRIP));
  const velocity = add(racketVel, outRel);
  const spin = scale(cross(normal, slip), (0.6 * STRING_GRIP) / BALL_RADIUS);
  return { velocity, spin };
}
