// ============================================================================
// IFAB LAW 15 THROW-IN STATE MACHINE & OVERHEAD BALLISTIC SOLVER
// ============================================================================
// Implements complete, authentic football throw-ins:
// - Explicit restart state machine:
//   OPEN_PLAY -> BALL_OUT -> RESTART_PENDING -> THROW_IN_SETUP ->
//   THROW_IN_READY -> THROW_IN_PREPARATION -> THROW_IN_RELEASED -> BALL_IN_PLAY
// - Adapted from open-soccer (executeThrowIn / checkOutOfPlay / queueRestart)
//   for our 3D SI-unit BallPhysics & HumanoidRig architecture.
// - Enforces IFAB Law 15:
//   1. Awarded to opponents of last player who touched the ball before crossing touchline.
//   2. Taken from exact touchline crossing X; taker stands on/behind touchline facing field.
//   3. Opponents must remain >= 2.0 m from the throw-in spot until the ball is in play.
//   4. Two-handed overhead release (~2.15 m height) with both feet planted until release.
//   5. Ball enters play only when it crosses inside the touchline (|z| < HALF_H).
//   6. Thrower cannot touch the ball again before another player touches it (double-touch foul).
//   7. No offside directly from a throw-in.
//   8. No direct goal from a throw-in (opponent goal -> goal kick; own goal -> corner kick).
//   9. Optional 5-second throw-in countdown for human taker (warning + auto-execute).

import {
  BALL_R,
  HALF_H,
  HALF_W,
  TURF_PRESETS,
  TurfSurfacePreset,
} from '../physics/BallPhysics';

export type MatchRestartState =
  | 'OPEN_PLAY'
  | 'BALL_OUT'
  | 'RESTART_PENDING'
  | 'THROW_IN_SETUP'
  | 'THROW_IN_READY'
  | 'THROW_IN_PREPARATION'
  | 'THROW_IN_RELEASED'
  | 'BALL_IN_PLAY';

export type ThrowInType = 'short' | 'leading' | 'long';

export interface ThrowInPlayerLike {
  def: { id: string; role: string; name?: string; attributes?: any };
  teamIndex: number;
  isGK?: boolean;
  redCard?: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  rotY: number;
  homeX?: number;
  homeZ?: number;
}

export interface ThrowInTargetOption {
  playerId: string;
  targetX: number;
  targetZ: number;
  dist: number;
  score: number;
}

export interface ThrowInBallisticSolution {
  vx: number;
  vy: number;
  vz: number;
  releaseX: number;
  releaseY: number;
  releaseZ: number;
  flightTime: number;
  speed: number;
}

export interface ThrowInContext {
  state: MatchRestartState;
  side: -1 | 1;                 // -1 = top touchline (-HALF_H), +1 = bottom touchline (+HALF_H)
  crossingX: number;
  crossingZ: number;
  throwTeam: number;            // 0 = home, 1 = away
  takerId: string | null;
  targetId: string | null;
  aimX: number;                 // Unit aim direction pointing into field
  aimZ: number;
  throwType: ThrowInType;
  power: number;                // 0.25..1.0
  stateTimer: number;
  delayCountdown: number;       // 5.0s countdown when human is READY
  releaseElapsed: number;       // 0..releaseDuration during THROW_IN_PREPARATION
  releaseDuration: number;      // ~0.26s overhead windup -> release event
  ballEnteredPitch: boolean;
  // Post-release IFAB Law 15 enforcement flags (cleared on next touch by any other player)
  activeThrowTakerId: string | null;
  activeThrowTeam: number;
  isThrowInDelivery: boolean;
  directDeliveryTimer: number;
  // Deduplication counter so one out-of-play cannot trigger twice
  eventSequenceId: number;
  outDebounceTimer: number;
}

export const THROW_IN_RELEASE_HEIGHT = 2.12;
export const THROW_IN_OPPONENT_CLEARANCE = 2.35; // IFAB Law 15 requires >= 2.0 m
export const THROW_IN_BALL_OUT_COAST_SEC = 0.55; // Brief visible coasting after crossing touchline
export const THROW_IN_DELAY_LIMIT_SEC = 5.0;     // 5-second restart countdown

export function createInitialThrowInContext(): ThrowInContext {
  return {
    state: 'OPEN_PLAY',
    side: 1,
    crossingX: 0,
    crossingZ: HALF_H,
    throwTeam: 0,
    takerId: null,
    targetId: null,
    aimX: 0,
    aimZ: -1,
    throwType: 'short',
    power: 0.52,
    stateTimer: 0,
    delayCountdown: THROW_IN_DELAY_LIMIT_SEC,
    releaseElapsed: 0,
    releaseDuration: 0.24,
    ballEnteredPitch: true,
    activeThrowTakerId: null,
    activeThrowTeam: -1,
    isThrowInDelivery: false,
    directDeliveryTimer: 0,
    eventSequenceId: 0,
    outDebounceTimer: 0,
  };
}

/**
 * Selects the most appropriate outfield throw-in taker:
 * prefers nearby fullbacks/wingbacks (LB/RB/LWB/RWB), falls back to nearest outfielder,
 * and NEVER chooses the goalkeeper or a sent-off player.
 */
export function selectThrowInTaker<T extends ThrowInPlayerLike>(
  players: T[],
  throwTeam: number,
  spotX: number,
  spotZ: number
): T | null {
  let best: T | null = null;
  let bestScore = Infinity;

  for (let i = 0; i < players.length; i++) {
    const p = players[i];
    if (p.teamIndex !== throwTeam || p.isGK || p.redCard) continue;
    const dist = Math.hypot(p.x - spotX, p.z - spotZ);
    const role = (p.def.role || '').toUpperCase();
    const isFullback = role === 'LB' || role === 'RB' || role === 'LWB' || role === 'RWB';
    const isWinger = role === 'LW' || role === 'RW' || role === 'LM' || role === 'RM';
    // Prefer fullback on the matching flank if within reasonable distance
    const sameFlank = (spotZ < 0 && (role === 'LB' || role === 'LWB' || role === 'LW')) ||
                      (spotZ > 0 && (role === 'RB' || role === 'RWB' || role === 'RW'));
    const roleBonus = isFullback ? (sameFlank ? -12 : -5) : isWinger ? -4 : 0;
    const score = dist + roleBonus;
    if (score < bestScore) {
      bestScore = score;
      best = p;
    }
  }
  return best;
}

/**
 * Computes legal touchline placement for the taker, support pockets for teammates,
 * and IFAB Law 15 >= 2.0 m clearance for all opponents.
 * Returns a map of playerId -> { x, z, rotY } for deterministic, non-overlapping setup.
 */
export function computeThrowInSetupPositions(
  players: ThrowInPlayerLike[],
  throwTeam: number,
  takerId: string,
  spotX: number,
  side: -1 | 1,
  attackDir: number
): Map<string, { x: number; z: number; rotY: number }> {
  const result = new Map<string, { x: number; z: number; rotY: number }>();
  const clampedX = Math.max(-HALF_W + 0.8, Math.min(HALF_W - 0.8, spotX));
  const infieldDirZ = -side; // +1 if top touchline (-HALF_H), -1 if bottom touchline (+HALF_H)
  const takerZ = side * (HALF_H + 0.32); // Standing cleanly behind/on touchline
  const takerRotY = Math.atan2(attackDir * 0.12, infieldDirZ);

  result.set(takerId, { x: clampedX, z: takerZ, rotY: takerRotY });

  // Collect available teammates (non-GK, non-taker) sorted by distance to spot
  const teammates = players
    .filter((p) => p.teamIndex === throwTeam && !p.isGK && !p.redCard && p.def.id !== takerId)
    .sort((a, b) => Math.hypot(a.x - clampedX, a.z - side * HALF_H) - Math.hypot(b.x - clampedX, b.z - side * HALF_H));

  // Create 3 realistic support options:
  // 1) Short feet receiver (~6.5 m infield, slightly forward)
  // 2) Down-the-line leading option (~12.5 m forward along wing, ~4.5 m infield)
  // 3) Back/inside central outlet (~8.5 m back/infield for safe recycle)
  const supportSlots = [
    {
      x: Math.max(-HALF_W + 3.0, Math.min(HALF_W - 3.0, clampedX + attackDir * 3.8)),
      z: side * (HALF_H - 6.8),
    },
    {
      x: Math.max(-HALF_W + 3.5, Math.min(HALF_W - 3.5, clampedX + attackDir * 12.5)),
      z: side * (HALF_H - 4.4),
    },
    {
      x: Math.max(-HALF_W + 3.5, Math.min(HALF_W - 3.5, clampedX - attackDir * 6.5)),
      z: side * (HALF_H - 9.2),
    },
    {
      x: Math.max(-HALF_W + 4.0, Math.min(HALF_W - 4.0, clampedX + attackDir * 7.5)),
      z: side * (HALF_H - 15.5),
    },
  ];

  for (let i = 0; i < Math.min(supportSlots.length, teammates.length); i++) {
    const m = teammates[i];
    const slot = supportSlots[i];
    const rotToTaker = Math.atan2(clampedX - slot.x, takerZ - slot.z);
    result.set(m.def.id, { x: slot.x, z: slot.z, rotY: rotToTaker });
  }

  // Enforce IFAB Law 15: all opponents must be at least THROW_IN_OPPONENT_CLEARANCE (2.35 m)
  // from the throw-in spot and stay inside the pitch.
  const lineZ = side * HALF_H;
  for (let i = 0; i < players.length; i++) {
    const p = players[i];
    if (p.teamIndex === throwTeam || p.isGK || p.redCard) continue;
    const dx = p.x - clampedX;
    const dz = p.z - lineZ;
    const d = Math.hypot(dx, dz);
    if (d < THROW_IN_OPPONENT_CLEARANCE + 0.9 || Math.abs(p.z) > HALF_H - 0.6) {
      const pushDist = THROW_IN_OPPONENT_CLEARANCE + 1.15;
      const nx = d > 0.05 ? dx / d : -attackDir * 0.35;
      const nz = d > 0.05 ? dz / d : infieldDirZ;
      let ox = clampedX + nx * pushDist;
      let oz = lineZ + (Math.sign(nz) === Math.sign(infieldDirZ) ? nz : infieldDirZ * 0.85) * pushDist;
      ox = Math.max(-HALF_W + 2.0, Math.min(HALF_W - 2.0, ox));
      oz = Math.max(-HALF_H + 1.4, Math.min(HALF_H - 1.4, oz));
      // Guarantee strict Euclidean distance >= THROW_IN_OPPONENT_CLEARANCE from (clampedX, lineZ)
      const checkD = Math.hypot(ox - clampedX, oz - lineZ);
      if (checkD < THROW_IN_OPPONENT_CLEARANCE + 0.25) {
        oz = side * (HALF_H - (THROW_IN_OPPONENT_CLEARANCE + 0.55));
      }
      result.set(p.def.id, {
        x: ox,
        z: oz,
        rotY: Math.atan2(clampedX - ox, takerZ - oz),
      });
    }
  }

  return result;
}

/**
 * Selects the best throw-in receiver along the player's aim vector (or open lane for AI).
 */
export function selectThrowInTarget(
  players: ThrowInPlayerLike[],
  taker: ThrowInPlayerLike,
  aimX: number,
  aimZ: number,
  throwType: ThrowInType,
  attackDir: number
): ThrowInTargetOption | null {
  const aLen = Math.hypot(aimX, aimZ) || 1;
  const dirX = aimX / aLen;
  const dirZ = aimZ / aLen;

  const minRange = throwType === 'long' ? 10.0 : 3.2;
  const maxRange = throwType === 'long' ? 28.0 : throwType === 'leading' ? 21.0 : 15.5;
  const idealRange = throwType === 'long' ? 18.5 : throwType === 'leading' ? 11.5 : 7.5;

  let best: ThrowInTargetOption | null = null;
  let bestScore = -Infinity;

  for (let i = 0; i < players.length; i++) {
    const m = players[i];
    if (m.teamIndex !== taker.teamIndex || m.def.id === taker.def.id || m.isGK || m.redCard) continue;

    // Leading throws target space ahead of teammate's stride / attack direction
    const leadDist = throwType === 'leading' ? 3.2 : 0.45;
    const mSpd = Math.hypot(m.vx, m.vz);
    const leadDirX = mSpd > 0.6 ? m.vx / mSpd : attackDir * 0.85;
    const leadDirZ = mSpd > 0.6 ? m.vz / mSpd : -Math.sign(taker.z || 1) * 0.45;
    const tx = Math.max(-HALF_W + 1.8, Math.min(HALF_W - 1.8, m.x + leadDirX * leadDist));
    const tz = Math.max(-HALF_H + 1.6, Math.min(HALF_H - 1.6, m.z + leadDirZ * leadDist));

    const dx = tx - taker.x;
    const dz = tz - taker.z;
    const dist = Math.hypot(dx, dz);
    if (dist < minRange * 0.7 || dist > maxRange + 4.5) continue;

    const align = (dx * dirX + dz * dirZ) / Math.max(0.1, dist);
    if (align < 0.08) continue;

    // Check opponent marking tightness near target point
    let nearestOpp = 99;
    for (let j = 0; j < players.length; j++) {
      const o = players[j];
      if (o.teamIndex === taker.teamIndex || o.redCard) continue;
      const od = Math.hypot(o.x - tx, o.z - tz);
      if (od < nearestOpp) nearestOpp = od;
    }

    const distPenalty = Math.abs(dist - idealRange) * 0.055;
    const openness = Math.min(5.0, nearestOpp) * 0.32;
    const forwardBonus = ((tx - taker.x) * attackDir) * 0.03;
    const score = align * 3.4 + openness + forwardBonus - distPenalty;

    if (score > bestScore) {
      bestScore = score;
      best = { playerId: m.def.id, targetX: tx, targetZ: tz, dist, score };
    }
  }

  return best;
}

/**
 * Solves a realistic two-handed overhead throw-in trajectory from release height (~2.12 m)
 * to the desired target point, accounting for gravity and mild aerodynamic drag.
 * Produces authentic speeds (7.0 - 17.8 m/s) and parabolic arcs.
 */
export function solveOverheadThrowVelocity(
  takerX: number,
  takerZ: number,
  side: -1 | 1,
  targetX: number,
  targetZ: number,
  throwType: ThrowInType,
  power: number,
  _surface: TurfSurfacePreset = TURF_PRESETS.standard_grass
): ThrowInBallisticSolution {
  const infieldDirZ = -side;
  const releaseX = takerX;
  const releaseY = THROW_IN_RELEASE_HEIGHT;
  // Release slightly ahead of overhead head position along the throw direction
  const rawDx = targetX - takerX;
  const rawDz = targetZ - takerZ;
  const rawDist = Math.hypot(rawDx, rawDz) || 1;
  let dirX = rawDx / rawDist;
  let dirZ = rawDz / rawDist;

  // Guarantee throw always heads INTO the pitch (never backwards out of play!)
  if (dirZ * infieldDirZ < 0.18) {
    dirZ = infieldDirZ * 0.28;
    const dLen = Math.hypot(dirX, dirZ) || 1;
    dirX /= dLen;
    dirZ /= dLen;
  }

  const releaseZ = takerZ + dirZ * 0.24;
  const dx = targetX - releaseX;
  const dz = targetZ - releaseZ;
  const horizDist = Math.max(3.0, Math.min(28.5, Math.hypot(dx, dz)));

  const pClamped = Math.max(0.2, Math.min(1.0, power));
  const g = 9.81;

  // Desired arrival height: feet/chest height for short/leading, bouncing bounce-in for long
  const arriveY = throwType === 'long' ? 0.55 : throwType === 'leading' ? 0.35 : 0.78;
  // Choose authentic overhead horizontal speed by throw type & charge power
  const baseMinSpd = throwType === 'long' ? 12.2 : throwType === 'leading' ? 9.2 : 7.0;
  const baseMaxSpd = throwType === 'long' ? 17.4 : throwType === 'leading' ? 13.8 : 11.4;
  // Scale speed naturally with distance and power charge
  const distFactor = Math.max(0, Math.min(1, (horizDist - 4.0) / 18.0));
  const desiredHorizSpd =
    baseMinSpd + (baseMaxSpd - baseMinSpd) * Math.max(0.15, pClamped * 0.58 + distFactor * 0.42);

  // Flight time t = d / (v_h * dragCompensation)
  const dragComp = 0.94;
  const flightTime = Math.max(0.32, Math.min(2.15, horizDist / (desiredHorizSpd * dragComp)));

  // Solve vy so y(t) = releaseY + vy*t - 0.5*g*t^2 = arriveY
  let vy = (arriveY - releaseY + 0.5 * g * flightTime * flightTime) / flightTime;
  // Keep vertical launch angle natural for an overhead two-handed football throw
  vy = Math.max(1.2, Math.min(9.6, vy));

  const horizLaunchSpd = Math.min(17.8, horizDist / (flightTime * dragComp));
  const vx = (dx / Math.max(0.01, Math.hypot(dx, dz))) * horizLaunchSpd;
  const vz = (dz / Math.max(0.01, Math.hypot(dx, dz))) * horizLaunchSpd;

  return {
    vx,
    vy,
    vz,
    releaseX,
    releaseY,
    releaseZ,
    flightTime,
    speed: Math.hypot(vx, vy, vz),
  };
}

/**
 * Computes the world-space position of the ball while held overhead in two hands
 * during THROW_IN_READY and THROW_IN_PREPARATION (windup -> overhead swing).
 */
export function getOverheadHeldBallPosition(
  takerX: number,
  takerZ: number,
  rotY: number,
  state: MatchRestartState,
  releaseProgress: number // 0..1 during THROW_IN_PREPARATION
): { x: number; y: number; z: number } {
  const fx = Math.sin(rotY);
  const fz = Math.cos(rotY);

  if (state === 'THROW_IN_PREPARATION') {
    // Windup draws ball behind head (0..0.45), then whips forward overhead (0.45..1.0)
    const p = Math.max(0, Math.min(1, releaseProgress));
    let forwardOffset: number;
    let heightY: number;
    if (p < 0.45) {
      const k = p / 0.45;
      forwardOffset = 0.04 - 0.34 * k; // draws behind head
      heightY = 2.02 - 0.14 * k;
    } else {
      const k = (p - 0.45) / 0.55;
      forwardOffset = -0.30 + 0.62 * k; // whips overhead and forward to release point
      heightY = 1.88 + 0.28 * Math.sin(k * Math.PI * 0.68);
    }
    return {
      x: takerX + fx * forwardOffset,
      y: heightY,
      z: takerZ + fz * forwardOffset,
    };
  }

  // THROW_IN_READY / THROW_IN_SETUP: held cleanly in two hands at chest/above-head ready position
  return {
    x: takerX + fx * 0.18,
    y: 1.94,
    z: takerZ + fz * 0.18,
  };
}

/**
 * Evaluates IFAB Law 15 rule when the ball enters a goal directly from a throw-in
 * without touching any other player:
 * - Into opponents' goal -> Goal Kick (defending team)
 * - Into own goal -> Corner Kick (attacking/opponent team)
 */
export function resolveDirectThrowInGoal(
  throwTeam: number,
  goalSideScoredInto: number // 0 = home team would score (right goal), 1 = away team would score (left goal)
): 'goal_kick' | 'corner' {
  // If throwTeam would have "scored" directly into opponent goal -> goal kick
  if (throwTeam === goalSideScoredInto) {
    return 'goal_kick';
  }
  // If throwTeam threw directly into their own goal -> corner kick for opponent
  return 'corner';
}

export function isThrowInActiveState(state: MatchRestartState): boolean {
  return (
    state === 'THROW_IN_SETUP' ||
    state === 'THROW_IN_READY' ||
    state === 'THROW_IN_PREPARATION'
  );
}

export function isRestartHeldBallState(state: MatchRestartState): boolean {
  return state === 'THROW_IN_SETUP' || state === 'THROW_IN_READY' || state === 'THROW_IN_PREPARATION';
}

export function clampThrowInAimIntoField(
  aimX: number,
  aimZ: number,
  side: -1 | 1
): { x: number; z: number } {
  const infieldDirZ = -side;
  let ax = aimX;
  let az = aimZ;
  if (Math.hypot(ax, az) < 0.05) {
    return { x: 0, z: infieldDirZ };
  }
  const len = Math.hypot(ax, az);
  ax /= len;
  az /= len;
  if (az * infieldDirZ < 0.22) {
    az = infieldDirZ * 0.22;
    const nLen = Math.hypot(ax, az) || 1;
    ax /= nLen;
    az /= nLen;
  }
  return { x: ax, z: az };
}
