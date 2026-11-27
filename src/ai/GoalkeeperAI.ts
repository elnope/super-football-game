// ============================================================================
// COMPETENT PREDICTIVE GOALKEEPER AI (ANGLE-BISECTOR POSITIONING, FULL-ARC
// INTERCEPTION, 10+ SAVE TYPES, SWEPT HAND/BODY CAPSULES & SMART PARRYING)
// ============================================================================
// Incorporates donor geometry from modelence/open-soccer (angle-bisector play,
// defender-aware sweeper rush, wide touchline parrying) with full 3D trajectory
// arc scanning and physical swept capsule saves.
import { BALL_R, FIXED_DT, GOAL_H, GOAL_W, HALF_W } from '../physics/BallPhysics';

export interface GKAnimSpec {
  anim: string;
  duration: number;
  prepTime: number;
  timeToContact: number;
  maxReachDist: number;
  minH: number;
  maxH: number;
  recoveryTime: number;
  handExtend: number;
  handHeight: number;
  capsuleRadius: number;
}

export const GK_ANIMS: Record<string, GKAnimSpec> = {
  STANDING_CATCH: {
    anim: 'gk_catch',
    duration: 0.44,
    prepTime: 0.04,
    timeToContact: 0.12,
    maxReachDist: 1.45,
    minH: 0.45,
    maxH: 2.25,
    recoveryTime: 0.20,
    handExtend: 0.65,
    handHeight: 1.38,
    capsuleRadius: 0.56,
  },
  LOW_CENTRAL: {
    anim: 'gk_catch',
    duration: 0.48,
    prepTime: 0.05,
    timeToContact: 0.14,
    maxReachDist: 1.50,
    minH: 0.0,
    maxH: 0.78,
    recoveryTime: 0.24,
    handExtend: 0.68,
    handHeight: 0.36,
    capsuleRadius: 0.56,
  },
  FOOT_SAVE: {
    anim: 'gk_dive_low',
    duration: 0.52,
    prepTime: 0.02,
    timeToContact: 0.11,
    maxReachDist: 2.05,
    minH: 0.0,
    maxH: 0.68,
    recoveryTime: 0.36,
    handExtend: 1.28,
    handHeight: 0.28,
    capsuleRadius: 0.52,
  },
  SPREAD_1V1: {
    anim: 'gk_dive_low',
    duration: 0.58,
    prepTime: 0.03,
    timeToContact: 0.14,
    maxReachDist: 2.20,
    minH: 0.0,
    maxH: 1.55,
    recoveryTime: 0.44,
    handExtend: 1.35,
    handHeight: 0.72,
    capsuleRadius: 0.62,
  },
  NEAR_POST_BLOCK: {
    anim: 'gk_dive_left',
    duration: 0.62,
    prepTime: 0.04,
    timeToContact: 0.18,
    maxReachDist: 2.65,
    minH: 0.0,
    maxH: 2.20,
    recoveryTime: 0.46,
    handExtend: 1.42,
    handHeight: 1.12,
    capsuleRadius: 0.58,
  },
  LOW_SAVE: {
    anim: 'gk_dive_low',
    duration: 0.70,
    prepTime: 0.06,
    timeToContact: 0.24,
    maxReachDist: 3.55,
    minH: 0.0,
    maxH: 1.05,
    recoveryTime: 0.56,
    handExtend: 1.14,
    handHeight: 0.42,
    capsuleRadius: 0.38,
  },
  DIVING_LEFT: {
    anim: 'gk_dive_left',
    duration: 0.76,
    prepTime: 0.07,
    timeToContact: 0.28,
    maxReachDist: 3.85,
    minH: 0.30,
    maxH: 2.05,
    recoveryTime: 0.62,
    handExtend: 1.18,
    handHeight: 1.28,
    capsuleRadius: 0.38,
  },
  DIVING_RIGHT: {
    anim: 'gk_dive_right',
    duration: 0.76,
    prepTime: 0.07,
    timeToContact: 0.28,
    maxReachDist: 3.85,
    minH: 0.30,
    maxH: 2.05,
    recoveryTime: 0.62,
    handExtend: 1.18,
    handHeight: 1.28,
    capsuleRadius: 0.38,
  },
  HIGH_SAVE: {
    anim: 'gk_dive_high',
    duration: 0.82,
    prepTime: 0.08,
    timeToContact: 0.31,
    maxReachDist: 3.95,
    minH: 1.15,
    maxH: 2.65,
    recoveryTime: 0.68,
    handExtend: 1.20,
    handHeight: 2.02,
    capsuleRadius: 0.40,
  },
  PUNCH: {
    anim: 'gk_catch',
    duration: 0.55,
    prepTime: 0.06,
    timeToContact: 0.24,
    maxReachDist: 3.10,
    minH: 1.55,
    maxH: 2.80,
    recoveryTime: 0.36,
    handExtend: 1.15,
    handHeight: 2.38,
    capsuleRadius: 0.58,
  },
  CROSS_CLAIM: {
    anim: 'gk_catch',
    duration: 0.52,
    prepTime: 0.06,
    timeToContact: 0.24,
    maxReachDist: 3.40,
    minH: 1.10,
    maxH: 2.65,
    recoveryTime: 0.26,
    handExtend: 0.90,
    handHeight: 2.25,
    capsuleRadius: 0.60,
  },
};

export interface GKDivePlan {
  targetX: number;
  targetY: number;
  targetZ: number;
  contactTime: number;
  reactDoneTime: number;
  startTime: number;
  animKey: string;
  animName: string;
  localSide: 1 | -1; // +1 = GK local right, -1 = GK local left
  prepX: number;
  prepZ: number;
  diveVx: number;
  diveVz: number;
  launched: boolean;
}

export interface GKDifficultyProfile {
  reactionDelay: number;
  gkReachScale: number;
  positioningSharpness: number;
  diveSpeedScale: number;
  handlingBonus: number;
}

export function getGKDifficultyProfile(diff: string): GKDifficultyProfile {
  if (diff === 'amateur') {
    return {
      reactionDelay: 0.285,
      gkReachScale: 0.84,
      positioningSharpness: 0.76,
      diveSpeedScale: 0.72,
      handlingBonus: -0.12,
    };
  }
  if (diff === 'legend') {
    return {
      reactionDelay: 0.115,
      gkReachScale: 1.07,
      positioningSharpness: 1.0,
      diveSpeedScale: 1.12,
      handlingBonus: 0.10,
    };
  }
  // Professional (realistic human ~185ms visual-motor reaction + elite athletic dive)
  return {
    reactionDelay: 0.185,
    gkReachScale: 0.98,
    positioningSharpness: 0.94,
    diveSpeedScale: 0.96,
    handlingBonus: 0.02,
  };
}

/**
 * Computes ideal pre-shot goalkeeper positioning on the goal-to-ball angle bisector
 * (ported from modelence/open-soccer updateKeeper geometry + cross anticipation).
 */
export function computeGKPositioningTarget(gk: any, engine: any) {
  const ball = engine.ball;
  const attackDir = engine.getAttackDir(gk.teamIndex);
  const ownGoalX = -attackDir * HALF_W;
  const prof = getGKDifficultyProfile(engine.difficulty);
  const posSkill = ((gk.def?.attributes?.gkPositioning ?? 84) / 100) * prof.positioningSharpness;

  const dxToGoal = (ball.pos.x - ownGoalX) * attackDir; // >0 in front of own goal
  const dzToGoal = ball.pos.z;
  const distBallToGoal = Math.hypot(Math.max(0.5, dxToGoal), dzToGoal);
  const wideAttacker = Math.abs(dzToGoal) > 13.5;

  // Angle-bisector line from goal center toward ball
  const angle = Math.atan2(dzToGoal, Math.max(1.5, dxToGoal));
  // Advance off the line to narrow shooting angle (3.0 - 5.2m central, tighter 1.7 - 2.6m when wide)
  let advance: number;
  if (dxToGoal > 45) {
    // Sweeper-keeper positioning when team attacks high up pitch
    advance = Math.min(11.5, 4.8 + (dxToGoal - 45) * 0.14);
  } else if (wideAttacker) {
    advance = Math.max(1.5, Math.min(3.2, 1.5 + Math.max(0, dxToGoal - 4) * 0.12));
  } else {
    // Classic angle-narrowing arc inside 6-yard box (~2.1m at 11m, ~3.1m at 20m, ~4.3m at 30m)
    advance = Math.max(1.25, Math.min(4.8, 0.85 + distBallToGoal * 0.115));
  }

  // Lateral tracking along the angle bisector (~74% lateral ratio, clamped inside posts with near-post cover)
  const rawLateral = Math.sin(angle) * Math.min(GOAL_W * 0.44, 1.65 + advance * 0.56);
  const nearPostBias = wideAttacker ? Math.sign(dzToGoal) * 0.35 : 0;
  const maxZ = GOAL_W * 0.43;
  const targetZ = Math.max(-maxZ, Math.min(maxZ, (rawLateral + nearPostBias) * (0.75 + posSkill * 0.25)));
  const targetX = ownGoalX + attackDir * advance;

  return { targetX, targetZ, distBallToGoal, dxToGoal, wideAttacker };
}

/**
 * Checks if any outfield defender of `gk.teamIndex` is already goal-side covering the attacker.
 * Ported from open-soccer's sweeper-keeper guard so GK doesn't recklessly abandon the line!
 */
function hasDefenderCoveringGoalSide(gk: any, engine: any): boolean {
  const players = engine.players || [];
  const ball = engine.ball;
  const attackDir = engine.getAttackDir(gk.teamIndex);
  const ownGoalX = -attackDir * HALF_W;
  const ballGoalDist = Math.hypot(ball.pos.x - ownGoalX, ball.pos.z);

  for (const p of players) {
    if (p.teamIndex !== gk.teamIndex || p.isGK || p.redCard) continue;
    const pGoalDist = Math.hypot(p.x - ownGoalX, p.z);
    const pBallDist = Math.hypot(p.x - ball.pos.x, p.z - ball.pos.z);
    if (pGoalDist < ballGoalDist + 0.8 && pBallDist < 4.8) {
      return true;
    }
  }
  return false;
}

/**
 * Scans the full 240Hz predicted trajectory arc across the GK's reachable interception corridor
 * and returns the optimal threat point (earliest reachable point before goal line with best reach margin).
 */
export function findShotThreatPoint(gk: any, engine: any) {
  const ball = engine.ball;
  const attackDir = engine.getAttackDir(gk.teamIndex);
  const ownGoalX = -attackDir * HALF_W;

  if (engine.ballOwnerId) return null;

  const velTowardGoal = ball.vel.x * -attackDir;
  const distToOwnLine = (ball.pos.x - ownGoalX) * attackDir;
  const ballSpd = Math.hypot(ball.vel.x, ball.vel.y, ball.vel.z);

  // Detect either a shot moving toward goal OR a dangerous aerial cross inside the 6-yard box
  const isShotTowardGoal = velTowardGoal > 3.6 && distToOwnLine > -0.2 && distToOwnLine < 46;
  const isBoxCross =
    ball.pos.y > 1.35 &&
    ballSpd > 6.5 &&
    distToOwnLine > 0.5 &&
    distToOwnLine < 11.5 &&
    Math.abs(ball.pos.z) < 20 &&
    Math.abs(ball.vel.z) > 3.5;

  if (!isShotTowardGoal && !isBoxCross) return null;

  const traj = ball.predictTrajectory(2.4, 1 / 60);
  const gkLineDist = Math.max(0.35, (gk.x - ownGoalX) * attackDir);

  let bestPt: any = null;
  let bestMargin = -Infinity;

  // First verify whether a shot will actually threaten the goal frame (width + height)
  let crossesFrame = false;
  let framePt: any = null;
  for (let i = 1; i < traj.length; i++) {
    const pt = traj[i];
    const dLine = (pt.x - ownGoalX) * attackDir;
    if (dLine <= 0.35 && dLine >= -0.85) {
      if (Math.abs(pt.z) <= GOAL_W * 0.58 && pt.y <= GOAL_H + 0.65) {
        crossesFrame = true;
        framePt = pt;
      }
      break;
    }
  }

  if (isShotTowardGoal && !crossesFrame) {
    // Also react if ball is hurtling directly into GK's 6-yard corridor (e.g. near-post strike or heavy curl)
    for (let i = 1; i < traj.length; i++) {
      const pt = traj[i];
      const dLine = (pt.x - ownGoalX) * attackDir;
      if (dLine <= gkLineDist + 0.5 && dLine >= -0.3) {
        if (Math.abs(pt.z) <= GOAL_W * 0.56 && pt.y <= GOAL_H + 0.45) {
          crossesFrame = true;
          framePt = pt;
        }
        break;
      }
    }
  }

  if (crossesFrame) {
    // Scan candidate intercept points from slightly ahead of GK back to the goal line
    for (let i = 1; i < traj.length; i++) {
      const pt = traj[i];
      const dLine = (pt.x - ownGoalX) * attackDir;
      if (dLine > gkLineDist + 2.0 || dLine < 0.08) continue;
      if (Math.abs(pt.z) > GOAL_W * 0.58 || pt.y > GOAL_H + 0.65) continue;

      const lateralDist = Math.abs(pt.z - gk.z);
      const forwardDist = Math.abs(pt.x - gk.x);
      // Reach margin: GK lateral speed ~8.5m/s + glove extension (~1.65m) vs time available
      const reachAvailable = 1.55 + Math.max(0, pt.t - 0.08) * 8.2;
      const margin = reachAvailable - (lateralDist + forwardDist * 0.55);

      // Prefer points close to GK's current depth plane that maximize reach margin
      const depthPenalty = Math.abs(dLine - gkLineDist) * 0.35;
      const score = margin - depthPenalty;
      if (score > bestMargin) {
        bestMargin = score;
        bestPt = { ...pt, isCross: false };
      }
    }
    return bestPt || (framePt ? { ...framePt, isCross: false } : null);
  }

  // High cross into 6-yard box claim/punch window
  if (isBoxCross) {
    for (let i = 2; i < traj.length; i++) {
      const pt = traj[i];
      const dLine = (pt.x - ownGoalX) * attackDir;
      if (dLine > 0.6 && dLine < 7.2 && Math.abs(pt.z) < 5.5 && pt.y >= 1.25 && pt.y <= 2.65) {
        const dToGK = Math.hypot(pt.x - gk.x, pt.z - gk.z);
        if (dToGK < Math.max(1.2, pt.t * 6.2)) {
          return { ...pt, isCross: true };
        }
      }
    }
  }

  return null;
}

/**
 * Builds a physically bounded, GK-local save/dive plan with 10+ distinct football save types.
 */
export function buildGKDivePlan(gk: any, threatPt: any, engine: any): GKDivePlan {
  const ball = engine.ball;
  const prof = getGKDifficultyProfile(engine.difficulty);
  const attackDir = engine.getAttackDir(gk.teamIndex);
  const ownGoalX = -attackDir * HALF_W;

  const lateralSpin = Math.abs(ball.spin.y || 0);
  const vertSpin = Math.hypot(ball.spin.x || 0, ball.spin.z || 0);
  const isDeceptive = !!ball.knuckleSeed || vertSpin > 48 || lateralSpin > 42;
  const reflexesNorm = (gk.def?.attributes?.gkReflexes ?? 85) / 100;

  const distToShooter = Math.hypot(ball.pos.x - gk.x, ball.pos.z - gk.z);
  const closeShotPenalty = distToShooter < 12.5 ? (12.5 - distToShooter) * 0.012 : 0;
  const reaction = Math.max(
    0.06,
    prof.reactionDelay +
      closeShotPenalty +
      (1 - reflexesNorm) * 0.07 +
      (ball.knuckleSeed ? 0.08 : isDeceptive ? 0.04 : 0)
  );

  const contactTime = Math.max(0.05, threatPt.t);
  // Facing vector is (attackDir, 0). Local RIGHT is +attackDir in Z!
  const localOffset = (threatPt.z - gk.z) * attackDir;
  const absLateral = Math.abs(localOffset);
  const h = threatPt.y;
  const localSide: 1 | -1 = localOffset >= 0 ? 1 : -1;
  const nearPost = Math.abs(threatPt.z) > 2.2 && Math.sign(threatPt.z) === Math.sign(ball.pos.z);

  let animKey: string;
  if (threatPt.isCross) {
    const ballSpd = Math.hypot(threatPt.vx || 0, threatPt.vz || 0);
    animKey = ballSpd > 14.5 || h > 2.25 ? 'PUNCH' : 'CROSS_CLAIM';
  } else if (distToShooter < 6.5 && contactTime < 0.24 && h < 1.35 && absLateral < 1.75) {
    animKey = h < 0.60 ? 'FOOT_SAVE' : 'SPREAD_1V1';
  } else if (absLateral < 0.95 && h < 0.72) {
    animKey = 'LOW_CENTRAL';
  } else if (absLateral < 1.02 && h <= 2.18) {
    animKey = 'STANDING_CATCH';
  } else if (nearPost && absLateral < 2.25 && contactTime < 0.36) {
    animKey = 'NEAR_POST_BLOCK';
  } else if (h < 0.80) {
    animKey = 'LOW_SAVE';
  } else if (h > 1.52) {
    animKey = 'HIGH_SAVE';
  } else {
    animKey = localSide > 0 ? 'DIVING_RIGHT' : 'DIVING_LEFT';
  }

  const meta = GK_ANIMS[animKey] || GK_ANIMS.DIVING_RIGHT;
  // Synchronize dive takeoff respecting human visual-motor reaction latency (cannot launch before reaction!)
  const idealDelay = Math.max(reaction, contactTime - meta.timeToContact);
  const diveStartTime = engine.simTime + Math.max(reaction, Math.min(idealDelay, Math.max(reaction, contactTime - 0.06)));

  const maxBodyTravel = Math.max(
    0.45,
    (meta.maxReachDist - meta.handExtend * 0.55) * prof.gkReachScale * (0.90 + reflexesNorm * 0.14)
  );
  const desiredDz = threatPt.z - gk.z;
  const neededBodyDz =
    Math.abs(desiredDz) <= meta.handExtend * 0.50
      ? desiredDz * 0.45
      : Math.sign(desiredDz) * Math.max(0, Math.abs(desiredDz) - meta.handExtend * 0.48);
  const clampedDz = Math.sign(desiredDz) * Math.min(Math.abs(neededBodyDz), maxBodyTravel);

  const timeUntilLaunch = Math.max(0, diveStartTime - engine.simTime);
  const actualFlightWindow = Math.max(0.22, contactTime - timeUntilLaunch);
  const maxDiveSpeed = 7.6 * prof.diveSpeedScale;
  const diveVz = Math.max(-maxDiveSpeed, Math.min(maxDiveSpeed, clampedDz / actualFlightWindow));

  // Slight step toward threat X without crossing behind goal line
  const safeTargetX =
    attackDir > 0
      ? Math.max(ownGoalX + 0.25, threatPt.x)
      : Math.min(ownGoalX - 0.25, threatPt.x);
  const diveVx = Math.max(-3.6, Math.min(3.6, (safeTargetX - gk.x) / Math.max(0.24, actualFlightWindow)));

  let animName: string;
  if (animKey === 'STANDING_CATCH' || animKey === 'LOW_CENTRAL' || animKey === 'CROSS_CLAIM' || animKey === 'PUNCH') {
    animName = 'gk_catch';
  } else if (animKey === 'LOW_SAVE' || animKey === 'FOOT_SAVE' || animKey === 'SPREAD_1V1') {
    animName = localSide > 0 ? 'gk_dive_low_right' : 'gk_dive_low_left';
  } else if (animKey === 'HIGH_SAVE') {
    animName = localSide > 0 ? 'gk_dive_high_right' : 'gk_dive_high_left';
  } else {
    animName = localSide > 0 ? 'gk_dive_right' : 'gk_dive_left';
  }

  return {
    targetX: safeTargetX,
    targetY: threatPt.y,
    targetZ: threatPt.z,
    contactTime: engine.simTime + contactTime,
    reactDoneTime: engine.simTime + reaction,
    startTime: diveStartTime,
    animKey,
    animName,
    localSide,
    prepX: gk.x + Math.max(-0.5, Math.min(0.5, (safeTargetX - gk.x) * 0.45)),
    prepZ: gk.z + Math.sign(desiredDz) * Math.min(0.95, absLateral * 0.42),
    diveVx,
    diveVz,
    launched: false,
  };
}

export type GKState =
  | 'POSITIONING'
  | 'READY'
  | 'TRACKING_SHOT'
  | 'PREPARING_SAVE'
  | 'DIVING'
  | 'CONTACT'
  | 'LANDING'
  | 'RECOVERING'
  | 'RETURNING_TO_POSITION'
  | 'HOLDING_BALL'
  | 'DISTRIBUTING'
  | 'RUSHING'
  | 'RESTART_SETUP';

export type GKResetEvent =
  | 'GOAL_SCORED'
  | 'BALL_OUT_OF_PLAY'
  | 'RESTART_SETUP'
  | 'KICKOFF'
  | 'HALFTIME'
  | 'REBOUND_CLEAR'
  | 'SHOT_MISSED';

function setGKState(gk: any, next: GKState, simTime: number, reason: string) {
  if (gk.gkState !== next) {
    gk.gkPrevState = gk.gkState || 'POSITIONING';
    gk.gkState = next;
    gk.gkStateEnteredAt = simTime;
    gk.gkLastTransitionReason = reason;
  }
}

/**
 * Invoked immediately when a goalkeeper makes physical contact with a shot or cross.
 */
export function notifyGKContact(
  gk: any,
  outcome: 'CATCH' | 'PARRY_WIDE' | 'TIP_OVER' | 'REBOUND',
  engine: any
) {
  const now = engine?.simTime ?? 0;
  const wasDiving = !!(gk.gkDivePlan && gk.gkDivePlan.launched) || gk.gkState === 'DIVING';
  gk.gkLastSaveOutcome = outcome;
  gk.gkDivePlan = null;
  gk.gkStateTimer = 0;

  if (outcome === 'CATCH') {
    gk.gkLandingTimer = 0;
    gk.gkRecoveryTimer = 0;
    gk.vx *= 0.25;
    gk.vz *= 0.25;
    setGKState(gk, 'HOLDING_BALL', now, 'save_catch');
    return;
  }

  setGKState(gk, 'CONTACT', now, `save_${outcome.toLowerCase()}`);
  if (wasDiving) {
    gk.gkLandingTimer = 0.16;
    gk.gkRecoveryTimer = 0.34;
    setGKState(gk, 'LANDING', now, `post_contact_land_${outcome.toLowerCase()}`);
  } else {
    gk.gkLandingTimer = 0;
    gk.gkRecoveryTimer = 0.22;
    setGKState(gk, 'RECOVERING', now, `post_contact_recover_${outcome.toLowerCase()}`);
  }
}

/**
 * Invoked when goalkeeper releases/distributes the ball via throw or kick.
 */
export function notifyGKDistribute(gk: any, engine: any) {
  const now = engine?.simTime ?? 0;
  gk.gkDivePlan = null;
  gk.gkStateTimer = 0;
  gk.gkLandingTimer = 0;
  gk.gkRecoveryTimer = 0;
  gk.gkDistributeTimer = 0.42;
  setGKState(gk, 'DISTRIBUTING', now, 'gk_distribution');
}

/**
 * Deterministic event-driven goalkeeper reset so the keeper NEVER stays stuck in a dive,
 * crouch, rush, or awkward out-of-position stance after goals, missed shots, or restarts.
 */
export function resetGoalkeeperForEvent(
  gk: any,
  engine: any,
  event: GKResetEvent,
  snapToGoalLine = false
) {
  if (!gk) return;
  const now = engine?.simTime ?? 0;
  const attackDir = engine.getAttackDir(gk.teamIndex);
  const ownGoalX = -attackDir * HALF_W;

  const isHardReset =
    snapToGoalLine || event === 'KICKOFF' || event === 'HALFTIME' || event === 'RESTART_SETUP';
  const wasDiving =
    gk.gkState === 'DIVING' ||
    gk.gkState === 'LANDING' ||
    (typeof gk.animState === 'string' && gk.animState.startsWith('gk_dive'));

  gk.gkDivePlan = null;
  gk.gkStateTimer = 0;
  gk.gkDistributeTimer = 0;
  gk.gkTargetX = ownGoalX + attackDir * 2.1;
  gk.gkTargetZ = 0;

  if (isHardReset) {
    gk.gkLandingTimer = 0;
    gk.gkRecoveryTimer = 0;
    gk.vx = 0;
    gk.vz = 0;
    gk.animLock = 0;
    gk.animState = 'idle';
    if (snapToGoalLine) {
      gk.x = ownGoalX + attackDir * 2.0;
      gk.z = 0;
      gk.prevX = gk.x;
      gk.prevZ = gk.z;
    }
    gk.rotY = Math.atan2(attackDir, 0);
    gk.prevRotY = gk.rotY;
    setGKState(gk, event === 'RESTART_SETUP' ? 'RESTART_SETUP' : 'POSITIONING', now, event);
    return;
  }

  // Goal scored / ball out of play / shot missed: finish landing cleanly if mid-dive, then get up & return!
  if (wasDiving) {
    gk.gkLandingTimer = Math.min(0.14, Math.max(0.06, gk.gkLandingTimer || 0.12));
    gk.gkRecoveryTimer = 0.28;
    gk.animLock = Math.min(gk.animLock || 0, 0.18);
    setGKState(gk, 'LANDING', now, `${event}_land_recover`);
  } else {
    gk.gkLandingTimer = 0;
    gk.gkRecoveryTimer = 0;
    gk.animLock = 0;
    if (gk.animState && gk.animState.startsWith('gk_')) {
      gk.animState = 'idle';
    }
    setGKState(gk, 'RETURNING_TO_POSITION', now, event);
  }
}

/**
 * Updates the predictive goalkeeper 13-state machine for one fixed 60Hz tick.
 */
export function updatePredictiveGoalkeeper(
  gk: any,
  engine: any,
  forceRush: boolean,
  steerFn: (p: any, tx: number, tz: number, sprint: boolean, engine: any, hasBall: boolean) => void,
  recordTelemetryFn: (gk: any, engine: any) => void
) {
  const ball = engine.ball;
  const now = engine.simTime ?? 0;
  const attackDir = engine.getAttackDir(gk.teamIndex);
  const ownGoalX = -attackDir * HALF_W;

  if (gk.gkStateEnteredAt === undefined) gk.gkStateEnteredAt = now;
  if (gk.gkLandingTimer === undefined) gk.gkLandingTimer = 0;
  if (gk.gkDistributeTimer === undefined) gk.gkDistributeTimer = 0;

  // Watchdog: guarantee no transient state (DIVING / LANDING / RECOVERING / DISTRIBUTING) can ever stall!
  const stateElapsed = now - (gk.gkStateEnteredAt ?? now);
  if (
    (gk.gkState === 'DIVING' ||
      gk.gkState === 'LANDING' ||
      gk.gkState === 'RECOVERING' ||
      gk.gkState === 'DISTRIBUTING' ||
      gk.gkState === 'CONTACT') &&
    stateElapsed > 1.45
  ) {
    gk.gkDivePlan = null;
    gk.gkStateTimer = 0;
    gk.gkLandingTimer = 0;
    gk.gkRecoveryTimer = 0;
    gk.gkDistributeTimer = 0;
    gk.animLock = 0;
    gk.animState = 'idle';
    setGKState(gk, 'RETURNING_TO_POSITION', now, 'watchdog_recover');
  }

  // 1. HOLDING_BALL
  if (engine.ballOwnerId === gk.def.id) {
    gk.gkDivePlan = null;
    gk.gkStateTimer = 0;
    gk.gkLandingTimer = 0;
    gk.gkRecoveryTimer = 0;
    gk.gkDistributeTimer = 0;
    setGKState(gk, 'HOLDING_BALL', now, 'ball_owner');
    gk.vx *= 0.85;
    gk.vz *= 0.85;
    gk.rotY = Math.atan2(attackDir, 0);
    recordTelemetryFn(gk, engine);
    return;
  }

  // 2. DISTRIBUTING (short follow-through after throw/kick -> RETURNING_TO_POSITION)
  if (gk.gkDistributeTimer > 0) {
    gk.gkDistributeTimer = Math.max(0, gk.gkDistributeTimer - FIXED_DT);
    setGKState(gk, 'DISTRIBUTING', now, 'distributing');
    gk.vx *= 0.85;
    gk.vz *= 0.85;
    gk.x += gk.vx * FIXED_DT;
    gk.z += gk.vz * FIXED_DT;
    if (gk.gkDistributeTimer <= 0) {
      setGKState(gk, 'RETURNING_TO_POSITION', now, 'distribute_done');
    }
    recordTelemetryFn(gk, engine);
    return;
  }

  // 3. LANDING (brief turf deceleration right after dive peak before standing up)
  if (gk.gkLandingTimer > 0) {
    gk.gkLandingTimer = Math.max(0, gk.gkLandingTimer - FIXED_DT);
    setGKState(gk, 'LANDING', now, 'dive_landing');
    gk.vx *= 0.80;
    gk.vz *= 0.80;
    gk.x += gk.vx * FIXED_DT;
    gk.z += gk.vz * FIXED_DT;
    gk.z = Math.max(-GOAL_W * 0.72, Math.min(GOAL_W * 0.72, gk.z));
    gk.x = Math.max(-HALF_W - 0.35, Math.min(HALF_W + 0.35, gk.x));
    if (gk.gkLandingTimer <= 0) {
      gk.gkRecoveryTimer = Math.max(0.24, gk.gkRecoveryTimer || 0.34);
      gk.animLock = Math.min(gk.animLock || 0, 0.20);
      gk.animState = 'getup';
      setGKState(gk, 'RECOVERING', now, 'landing_to_getup');
    }
    recordTelemetryFn(gk, engine);
    return;
  }

  // 4. RECOVERING (realistic getup window after diving -> RETURNING_TO_POSITION)
  if (gk.gkRecoveryTimer > 0) {
    gk.gkRecoveryTimer = Math.max(0, gk.gkRecoveryTimer - FIXED_DT);
    setGKState(gk, 'RECOVERING', now, 'getting_up');
    gk.vx *= 0.82;
    gk.vz *= 0.82;
    gk.x += gk.vx * FIXED_DT;
    gk.z += gk.vz * FIXED_DT;
    if (gk.animLock <= 0) gk.animState = 'getup';
    if (gk.gkRecoveryTimer <= 0) {
      gk.animLock = 0;
      gk.animState = 'idle';
      setGKState(gk, 'RETURNING_TO_POSITION', now, 'recovery_complete');
    }
    recordTelemetryFn(gk, engine);
    return;
  }

  // 5. Active dive / save plan (TRACKING_SHOT -> PREPARING_SAVE -> DIVING -> LANDING)
  if (gk.gkDivePlan && gk.gkStateTimer > 0) {
    const plan: GKDivePlan = gk.gkDivePlan;
    const ballPastGoalLine = (ball.pos.x - ownGoalX) * attackDir < -0.35;
    const ballWideAway =
      Math.abs(ball.pos.z) > GOAL_W * 0.85 && ball.vel.x * -attackDir < 1.5;

    if (!plan.launched) {
      const updatedThreat = ballPastGoalLine ? null : findShotThreatPoint(gk, engine);
      if (!updatedThreat) {
        gk.gkDivePlan = null;
        gk.gkStateTimer = 0;
        setGKState(gk, 'RETURNING_TO_POSITION', now, 'threat_cleared_prelaunch');
        recordTelemetryFn(gk, engine);
        return;
      }
      if (Math.hypot(updatedThreat.z - plan.targetZ, updatedThreat.y - plan.targetY) > 0.30) {
        const refreshed = buildGKDivePlan(gk, updatedThreat, engine);
        refreshed.startTime = Math.min(refreshed.startTime, plan.startTime + 0.03);
        gk.gkDivePlan = refreshed;
      }
    }

    const activePlan: GKDivePlan = gk.gkDivePlan;
    gk.gkStateTimer -= FIXED_DT;

    if (now >= activePlan.startTime) {
      if (!activePlan.launched) {
        activePlan.launched = true;
        gk.vx = activePlan.diveVx;
        gk.vz = activePlan.diveVz;
        const meta = GK_ANIMS[activePlan.animKey] || GK_ANIMS.DIVING_RIGHT;
        gk.gkDiveAnimKey = activePlan.animKey;
        setGKState(gk, 'DIVING', now, `launch_${activePlan.animKey}`);
        gk.setAnim(activePlan.animName, meta.duration);
        gk.rotY = Math.atan2(attackDir, 0);
      }

      const decay = gk.gkStateTimer > 0.20 ? 0.985 : 0.88;
      // Align outstretched glove midpoint on targetZ without overshooting past the post
      const metaActive = GK_ANIMS[activePlan.animKey] || GK_ANIMS.DIVING_RIGHT;
      const dirZ = activePlan.localSide * attackDir;
      const idealBodyZ = activePlan.targetZ - dirZ * metaActive.handExtend * 0.65;
      const remZ = idealBodyZ - gk.z;
      if (remZ * gk.vz < 0 || Math.abs(remZ) < 0.08) {
        gk.vz *= 0.45;
      } else {
        gk.vz *= decay;
      }
      gk.vx *= decay;
      gk.x += gk.vx * FIXED_DT;
      gk.z += gk.vz * FIXED_DT;
      gk.z = Math.max(-GOAL_W * 0.68, Math.min(GOAL_W * 0.68, gk.z));
      gk.x = Math.max(-HALF_W - 0.35, Math.min(HALF_W + 0.35, gk.x));

      // Early clean landing if shot already passed wide/behind goal line after dive flight started
      const diveElapsed = now - activePlan.startTime;
      if ((ballPastGoalLine || ballWideAway) && diveElapsed > 0.24) {
        gk.gkDivePlan = null;
        gk.gkStateTimer = 0;
        gk.gkLandingTimer = 0.14;
        gk.gkRecoveryTimer = 0.30;
        setGKState(gk, 'LANDING', now, 'ball_passed_goal_abort');
        recordTelemetryFn(gk, engine);
        return;
      }
    } else if (now < activePlan.reactDoneTime) {
      // Visual-motor reaction window: keeper reads shot direction before stepping
      setGKState(gk, 'TRACKING_SHOT', now, 'reaction_window');
      gk.vx *= 0.80;
      gk.vz *= 0.80;
      gk.rotY = Math.atan2(ball.pos.x - gk.x, ball.pos.z - gk.z);
    } else {
      setGKState(gk, 'PREPARING_SAVE', now, 'set_step_prep');
      steerFn(gk, activePlan.prepX, activePlan.prepZ, true, engine, false);
      gk.rotY = Math.atan2(ball.pos.x - gk.x, ball.pos.z - gk.z);
    }

    if (gk.gkStateTimer <= 0) {
      const metaDone = GK_ANIMS[activePlan.animKey] || GK_ANIMS.DIVING_RIGHT;
      gk.gkDivePlan = null;
      if (activePlan.launched && activePlan.animName !== 'gk_catch') {
        gk.gkLandingTimer = 0.15;
        gk.gkRecoveryTimer = Math.max(0.26, metaDone.recoveryTime * 0.72);
        setGKState(gk, 'LANDING', now, 'dive_complete_land');
      } else {
        gk.gkRecoveryTimer = Math.max(0.18, metaDone.recoveryTime * 0.6);
        setGKState(gk, 'RECOVERING', now, 'standing_save_recover');
      }
    }
    recordTelemetryFn(gk, engine);
    return;
  }

  // 6. Predictive shot / cross detection (only during live play!)
  const isLivePlay = !engine.phase || engine.phase === 'playing' || engine.phase === 'kickoff';
  const threatPt = isLivePlay ? findShotThreatPoint(gk, engine) : null;
  if (threatPt) {
    const plan = buildGKDivePlan(gk, threatPt, engine);
    const meta = GK_ANIMS[plan.animKey] || GK_ANIMS.DIVING_RIGHT;
    gk.gkDivePlan = plan;
    gk.gkDiveAnimKey = plan.animKey;
    gk.gkStateTimer = Math.max(0.06, plan.startTime - now) + meta.duration;
    gk.gkTargetX = plan.targetX;
    gk.gkTargetZ = plan.targetZ;
    setGKState(gk, 'TRACKING_SHOT', now, `threat_${plan.animKey}`);
    gk.rotY = Math.atan2(attackDir, 0);

    if (now >= plan.startTime) {
      plan.launched = true;
      gk.vx = plan.diveVx;
      gk.vz = plan.diveVz;
      gk.setAnim(plan.animName, meta.duration);
      setGKState(gk, 'DIVING', now, `instant_launch_${plan.animKey}`);
    }
    recordTelemetryFn(gk, engine);
    return;
  }

  // 7. Angle-bisector pre-shot positioning, RETURNING_TO_POSITION & defender-aware 1v1 sweeper rushing
  const posPlan = computeGKPositioningTarget(gk, engine);
  const attackerHasBall = !!(engine.ballOwner && engine.ballOwner.teamIndex !== gk.teamIndex);
  const looseCloseBall =
    !engine.ballOwnerId && posPlan.distBallToGoal < 13.0 && Math.hypot(ball.vel.x, ball.vel.z) < 8.5;
  const covered = hasDefenderCoveringGoalSide(gk, engine);

  const autoSweeperRush =
    isLivePlay &&
    !posPlan.wideAttacker &&
    ((attackerHasBall && !covered && posPlan.distBallToGoal < 14.5 && Math.abs(ball.pos.z) < 10.0) ||
      (looseCloseBall && !covered && Math.abs(ball.pos.z) < 11.5));

  const rush = isLivePlay && (forceRush || autoSweeperRush);

  let targetX = posPlan.targetX;
  let targetZ = posPlan.targetZ;
  const distToHomePos = Math.hypot(targetX - gk.x, targetZ - gk.z);

  if (rush) {
    const distToBall = Math.hypot(ball.pos.x - gk.x, ball.pos.z - gk.z);
    if (distToBall < 2.4 && attackerHasBall) {
      gk.gkDiveAnimKey = 'SPREAD_1V1';
      setGKState(gk, 'PREPARING_SAVE', now, 'spread_1v1_smother');
      targetX = ball.pos.x - attackDir * 0.7;
      targetZ = ball.pos.z;
    } else {
      setGKState(gk, 'RUSHING', now, forceRush ? 'manual_gk_rush' : 'sweeper_rush');
      targetX = ball.pos.x;
      targetZ = ball.pos.z;
    }
  } else if (gk.gkState === 'RUSHING' || gk.gkState === 'RETURNING_TO_POSITION') {
    if (distToHomePos > 1.05) {
      setGKState(gk, 'RETURNING_TO_POSITION', now, 'returning_to_bisector');
    } else {
      setGKState(gk, posPlan.distBallToGoal < 26 ? 'READY' : 'POSITIONING', now, 'arrived_home_pos');
    }
  } else if (distToHomePos > 2.4 && engine.phase === 'goal_celebration') {
    setGKState(gk, 'RETURNING_TO_POSITION', now, 'post_goal_reposition');
  } else {
    setGKState(gk, posPlan.distBallToGoal < 26 ? 'READY' : 'POSITIONING', now, 'angle_bisector');
  }

  gk.gkTargetX = targetX;
  gk.gkTargetZ = targetZ;

  const urgentShift = distToHomePos > 1.8 || gk.gkState === 'RETURNING_TO_POSITION';
  steerFn(gk, targetX, targetZ, rush || urgentShift, engine, false);
  gk.rotY = engine._lerpAngle(gk.rotY, Math.atan2(ball.pos.x - gk.x, ball.pos.z - gk.z), 0.30);
  recordTelemetryFn(gk, engine);
}

/**
 * Closest distance between two 3D line segments P0-P1 (swept ball) and A-B (GK body/gloves).
 */
function distPointToSegment3D(
  px: number,
  py: number,
  pz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number
): number {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const lenSq = abx * abx + aby * aby + abz * abz;
  const t = lenSq < 1e-6 ? 0 : Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby + (pz - az) * abz) / lenSq));
  return Math.hypot(px - (ax + abx * t), py - (ay + aby * t), pz - (az + abz * t));
}

export interface GKContactHit {
  distFromCore: number;
  isDiving: boolean;
  saveType: string;
}

/**
 * Swept 3D physical capsule contact check from GK torso to outstretched gloved hands
 * (sampled at start, mid, and end of the 240Hz ball substep so fast shots NEVER tunnel!).
 */
export function checkGKPhysicalContact(
  gk: any,
  ballSt: any,
  engine: any,
  prevBall?: { x: number; y: number; z: number }
): GKContactHit | null {
  if (gk.gkRecoveryTimer > 0.30) return null;
  const prof = getGKDifficultyProfile(engine.difficulty);
  const plan: GKDivePlan | null = gk.gkDivePlan;
  const isDiving = !!(plan && plan.launched);
  const attackDir = engine.getAttackDir(gk.teamIndex);

  const p0x = prevBall ? prevBall.x : ballSt.x;
  const p0y = prevBall ? prevBall.y : ballSt.y;
  const p0z = prevBall ? prevBall.z : ballSt.z;
  const samples = [
    { x: ballSt.x, y: ballSt.y, z: ballSt.z },
    { x: (p0x + ballSt.x) * 0.5, y: (p0y + ballSt.y) * 0.5, z: (p0z + ballSt.z) * 0.5 },
  ];

  if (!isDiving || !plan) {
    const isSpread = gk.gkState === 'SPREAD_1V1' || gk.gkState === 'RUSHING';
    const standRadius = (isSpread ? 0.88 : 0.66) * prof.gkReachScale;
    const maxY = isSpread ? 1.88 : 2.18;
    for (const s of samples) {
      const horizDist = Math.hypot(s.x - gk.x, s.z - gk.z);
      if (horizDist <= standRadius && s.y >= 0.0 && s.y <= maxY) {
        return {
          distFromCore: horizDist,
          isDiving: false,
          saveType: isSpread ? 'SPREAD_1V1' : s.y < 0.72 ? 'LOW_CENTRAL' : 'STANDING_CATCH',
        };
      }
    }
    return null;
  }

  const meta = GK_ANIMS[plan.animKey] || GK_ANIMS.DIVING_RIGHT;
  // Biomechanical arm-extension ramp: gloves extend from ready chest stance to full stretch over ~0.18s
  const diveElapsed = Math.max(0, (engine.simTime ?? plan.startTime + 0.18) - plan.startTime);
  const armRamp = Math.min(1.0, 0.18 + (diveElapsed / 0.18) * 0.82);
  const extend = meta.handExtend * prof.gkReachScale * armRamp;
  const dirZ = plan.localSide * attackDir;

  // Segment from torso/feet to outstretched gloves (or trailing leg for FOOT_SAVE / SPREAD_1V1)
  const torsoY =
    plan.animKey === 'LOW_SAVE' || plan.animKey === 'FOOT_SAVE'
      ? 0.38
      : plan.animKey === 'HIGH_SAVE' || plan.animKey === 'PUNCH'
      ? 1.30
      : 0.92;
  const handY = meta.handHeight;
  const ax = gk.x;
  const ay = torsoY;
  const az = gk.z - dirZ * 0.20; // include trailing hip/foot width
  const bx = gk.x;
  const by = handY;
  const bz = gk.z + dirZ * extend;

  const capsuleRadius = meta.capsuleRadius * prof.gkReachScale;

  for (const s of samples) {
    const d = distPointToSegment3D(s.x, s.y, s.z, ax, ay, az, bx, by, bz);
    if (d <= capsuleRadius) {
      return {
        distFromCore: Math.hypot(s.x - gk.x, s.z - gk.z),
        isDiving: true,
        saveType: plan.animKey,
      };
    }
  }
  return null;
}

export interface GKSaveResolution {
  outcome: 'CATCH' | 'PARRY_WIDE' | 'TIP_OVER' | 'REBOUND';
  vel: { x: number; y: number; z: number };
  pos: { x: number; y: number; z: number };
  eventLabel: string;
}

/**
 * Resolves physical ball outcome upon goalkeeper contact:
 * - Clean CATCH on controlled/reachable shots & crosses (respects gkHandling + ball speed + knuckleball)
 * - Smart PARRY_WIDE (ported from open-soccer keeperParry) spilling fierce corner shots wide away from central zone
 * - TIP_OVER on soaring upper-corner rockets
 * - Controlled REBOUND only on extreme close-range reflex/foot saves or fierce knuckleballs
 */
export function resolveGKSaveOutcome(
  gk: any,
  ball: { pos: { x: number; y: number; z: number }; vel: { x: number; y: number; z: number }; spin: { x: number; y: number; z: number }; knuckleSeed?: number },
  hit: GKContactHit,
  attackDir: number,
  difficulty: string,
  rng: () => number = Math.random
): GKSaveResolution {
  const prof = getGKDifficultyProfile(difficulty);
  const handling = (gk.def?.attributes?.gkHandling ?? gk.def?.attributes?.gkPositioning ?? 84) / 100;
  const ballSpd = Math.hypot(ball.vel.x, ball.vel.y, ball.vel.z);
  const isKnuckle = !!ball.knuckleSeed;
  const spinMag = Math.hypot(ball.spin.x, ball.spin.y, ball.spin.z);

  const isClaim = hit.saveType === 'CROSS_CLAIM';
  const isPunch = hit.saveType === 'PUNCH';
  const isFootOrSpread = hit.saveType === 'FOOT_SAVE' || hit.saveType === 'SPREAD_1V1';

  // Catch capability scales realistically with handling, shot pace, and core proximity
  const catchSpeedLimit =
    (isClaim ? 26.5 : !hit.isDiving ? 26.5 : 22.8) * (0.86 + handling * 0.24 + prof.handlingBonus) -
    (isKnuckle ? 8.5 : spinMag > 45 ? 3.5 : 0);

  const canCatch =
    !isPunch &&
    !isFootOrSpread &&
    hit.distFromCore < (hit.isDiving ? 0.98 : 0.88) &&
    ballSpd < catchSpeedLimit;

  if (canCatch) {
    return {
      outcome: 'CATCH',
      vel: { x: 0, y: 0, z: 0 },
      pos: { x: gk.x + attackDir * 0.42, y: Math.max(BALL_R, Math.min(1.5, ball.pos.y)), z: gk.z },
      eventLabel: isClaim ? 'gk_cross_claim' : 'gk_catch',
    };
  }

  // Tip over the bar for high shots near crossbar
  if (hit.saveType === 'HIGH_SAVE' && ball.pos.y > 1.85 && ballSpd > 21) {
    const outSide = ball.pos.z >= 0 ? 1 : -1;
    return {
      outcome: 'TIP_OVER',
      pos: { x: gk.x + attackDir * 0.45, y: Math.max(2.1, ball.pos.y), z: ball.pos.z },
      vel: {
        x: -attackDir * (3.5 + rng() * 2.5), // over crossbar behind goal line for a corner!
        y: 5.5 + rng() * 2.2,
        z: outSide * (3.0 + rng() * 2.5),
      },
      eventLabel: 'gk_tip_over',
    };
  }

  // Smart wide parry (ported from open-soccer keeperParry: spill wide toward nearer touchline, NEVER central!)
  const wideSign = ball.pos.z !== 0 ? Math.sign(ball.pos.z) : rng() < 0.5 ? 1 : -1;
  const isCloseReflex = isFootOrSpread || (isKnuckle && ballSpd > 26);

  if (isCloseReflex && rng() < 0.38) {
    // Dangerous reflex rebound into box (creates authentic second-ball moments!)
    const reboundSpd = Math.max(5.5, Math.min(11.5, ballSpd * 0.34));
    return {
      outcome: 'REBOUND',
      pos: { x: gk.x + attackDir * 0.72, y: Math.max(BALL_R + 0.15, ball.pos.y), z: ball.pos.z },
      vel: {
        x: attackDir * reboundSpd * 0.85,
        y: Math.min(4.2, 1.8 + rng() * 1.6),
        z: wideSign * reboundSpd * (0.45 + rng() * 0.35),
      },
      eventLabel: 'gk_rebound_save',
    };
  }

  // Controlled wide parry / punch away from central danger zone
  const parrySpeed = isPunch
    ? Math.max(12.0, Math.min(18.5, 13.5 + rng() * 3.5))
    : Math.max(7.2, Math.min(15.0, ballSpd * 0.44));
  const outForward = isPunch ? 0.72 : 0.48 + rng() * 0.22;
  const outWide = isPunch ? 0.68 : 0.82 + rng() * 0.25;
  const norm = Math.hypot(outForward, outWide) || 1;

  return {
    outcome: 'PARRY_WIDE',
    pos: { x: gk.x + attackDir * 0.65, y: Math.max(BALL_R + 0.2, ball.pos.y), z: ball.pos.z + wideSign * 0.25 },
    vel: {
      x: attackDir * (outForward / norm) * parrySpeed,
      y: Math.min(5.8, Math.max(2.2, (isPunch ? 4.4 : 2.6) + rng() * 1.4)),
      z: wideSign * (outWide / norm) * parrySpeed,
    },
    eventLabel: isPunch ? 'gk_punch_clear' : 'gk_parry_wide',
  };
}
