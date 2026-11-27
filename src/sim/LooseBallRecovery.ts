// ============================================================================
// DEDICATED LOOSE-BALL DETECTION & PREDICTIVE RECOVERY CONTROLLER
// ============================================================================
// Detects all unowned live loose-ball situations (deflections, GK parries,
// post/crossbar rebounds, heavy first touches, failed tackles, uncontrolled
// dribble touches, aerial drops), predicts earliest reachable interception
// points from BallPhysics.predictTrajectory(), and assigns at most 1 primary
// chaser + 1 optional support player per team symmetrically without swarming.
import { BALL_R, HALF_H, HALF_W, TrajectoryPoint } from '../physics/BallPhysics';
import { estimatePlayerArrivalTime } from '../physics/PassSolver';

export type LooseBallTrigger =
  | 'NONE'
  | 'GK_PARRY'
  | 'POST_REBOUND'
  | 'DEFLECTION'
  | 'HEAVY_TOUCH'
  | 'FAILED_TACKLE'
  | 'DRIBBLE_LOOSE'
  | 'AERIAL_DROP'
  | 'FREE_BALL';

export interface LooseBallAssignment {
  playerId: string;
  role: 'PRIMARY_CHASER' | 'SUPPORT_COVER';
  interceptX: number;
  interceptY: number;
  interceptZ: number;
  ballEta: number;
  playerEta: number;
  sprint: boolean;
}

export interface TeamLooseBallPlan {
  teamIndex: number;
  primary: LooseBallAssignment | null;
  support: LooseBallAssignment | null;
}

export interface LooseBallTelemetry {
  active: boolean;
  trigger: LooseBallTrigger;
  homePrimaryId: string | null;
  homeSupportId: string | null;
  awayPrimaryId: string | null;
  awaySupportId: string | null;
  interceptX: number;
  interceptY: number;
  interceptZ: number;
  ballEta: number;
  playerEta: number;
  recoveryCount: number;
  lastRecoveredBy: string | null;
}

const HYSTERESIS_SEC = 0.32;
const MAX_CHASER_RANGE_M = 28.0;

/**
 * Classifies why an unowned live ball is currently loose using authoritative ball
 * collision & impulse provenance.
 */
export function classifyLooseBallTrigger(
  ball: {
    pos: { x: number; y: number; z: number };
    vel: { x: number; y: number; z: number };
    lastCollisionEvent?: string;
    lastImpulseSource?: string;
    lastKickType?: string;
  },
  ballControlState?: string
): LooseBallTrigger {
  const evt = (ball.lastCollisionEvent || '').toLowerCase();
  const src = (ball.lastImpulseSource || '').toLowerCase();

  if (evt.includes('gk_parry') || evt.includes('gk_rebound') || evt.includes('gk_punch') || src.includes('gk:')) {
    return 'GK_PARRY';
  }
  if (evt.includes('goalpost') || evt.includes('crossbar')) {
    return 'POST_REBOUND';
  }
  if (evt.includes('tackle') || evt.includes('slide_tackle') || src.includes('tackle')) {
    return 'FAILED_TACKLE';
  }
  if (evt.includes('block') || evt.includes('deflect') || src.includes('deflect:')) {
    return 'DEFLECTION';
  }
  if (evt.includes('heavy') || evt.includes('cushion') || evt.includes('recoil')) {
    return 'HEAVY_TOUCH';
  }
  if (ballControlState === 'LOST_CONTROL' || evt.includes('dribble')) {
    return 'DRIBBLE_LOOSE';
  }
  if (ball.pos.y > 0.65 || Math.abs(ball.vel.y) > 1.8) {
    return 'AERIAL_DROP';
  }
  return 'FREE_BALL';
}

/**
 * Finds the earliest physically reachable interception point along the cached
 * BallPhysics trajectory for a given player.
 */
export function findEarliestPlayerInterception(
  player: any,
  traj: TrajectoryPoint[],
  allowHighCatch = false
): { x: number; y: number; z: number; ballEta: number; playerEta: number; margin: number } | null {
  if (!traj || traj.length === 0) return null;
  const maxReachY = allowHighCatch ? 2.45 : 2.05;

  let best: { x: number; y: number; z: number; ballEta: number; playerEta: number; margin: number } | null = null;
  let fallback: { x: number; y: number; z: number; ballEta: number; playerEta: number; margin: number } | null = null;

  for (let i = 0; i < traj.length; i++) {
    const pt = traj[i];
    if (Math.abs(pt.x) > HALF_W - 0.35 || Math.abs(pt.z) > HALF_H - 0.35) {
      // Stop searching once ball is predicted to go out of play
      break;
    }
    if (pt.y > maxReachY) continue;

    const pEta = estimatePlayerArrivalTime(player, pt.x, pt.z, true);
    const margin = pt.t - pEta; // >= 0 means player arrives before or right with the ball

    if (pEta <= pt.t + 0.14) {
      best = {
        x: pt.x,
        y: pt.y,
        z: pt.z,
        ballEta: pt.t,
        playerEta: pEta,
        margin,
      };
      break;
    }

    // Track lowest-ETA reachable settle point in case ball settles before player arrives
    if (!fallback || pEta < fallback.playerEta) {
      fallback = {
        x: pt.x,
        y: pt.y,
        z: pt.z,
        ballEta: pt.t,
        playerEta: pEta,
        margin,
      };
    }
  }

  return best || fallback;
}

export class LooseBallRecoveryController {
  active = false;
  trigger: LooseBallTrigger = 'NONE';
  plans: [TeamLooseBallPlan, TeamLooseBallPlan] = [
    { teamIndex: 0, primary: null, support: null },
    { teamIndex: 1, primary: null, support: null },
  ];
  recoveryCount = 0;
  lastRecoveredBy: string | null = null;

  private lockUntil: [number, number] = [0, 0];
  private lockedPrimaryId: [string | null, string | null] = [null, null];
  private lastTrajVersion = -1;
  private lastUpdateSimTime = -999;

  reset() {
    this.active = false;
    this.trigger = 'NONE';
    this.plans[0] = { teamIndex: 0, primary: null, support: null };
    this.plans[1] = { teamIndex: 1, primary: null, support: null };
    this.lockUntil = [0, 0];
    this.lockedPrimaryId = [null, null];
    this.lastTrajVersion = -1;
    this.lastUpdateSimTime = -999;
  }

  notifyRecovered(playerId: string) {
    if (this.active) {
      this.recoveryCount++;
      this.lastRecoveredBy = playerId;
    }
    this.active = false;
    this.trigger = 'NONE';
    this.plans[0].primary = null;
    this.plans[0].support = null;
    this.plans[1].primary = null;
    this.plans[1].support = null;
  }

  /**
   * Updates loose-ball detection and symmetric team recovery assignments once per tick.
   * Reuses BallPhysics's shared cached trajectory (zero redundant physics integration!).
   */
  update(params: {
    phase: string;
    simTime: number;
    ball: any;
    ballOwnerId: string | null;
    pendingPass: any | null;
    players: any[];
    ballControlState?: string;
    dispossessedId?: string | null;
    dispossessedTimer?: number;
    getAttackDir: (teamIdx: number) => number;
  }) {
    const { phase, simTime, ball, ballOwnerId, pendingPass, players, ballControlState } = params;

    // Exclude dead balls, goals, owned balls, and non-playing restart phases
    if (phase !== 'playing' || ballOwnerId !== null || ball.goalAwarded) {
      this.active = false;
      this.trigger = 'NONE';
      this.plans[0].primary = null;
      this.plans[0].support = null;
      this.plans[1].primary = null;
      this.plans[1].support = null;
      return;
    }

    // If a clean pass is actively traveling to an intended receiver who is closing normally,
    // only activate loose-ball recovery for the OPPOSING team OR if the pass stalled / deflected!
    const hasActivePass = !!(pendingPass && pendingPass.state !== 'CANCELLED' && pendingPass.state !== 'COMPLETED');
    const ballSpeed = Math.hypot(ball.vel.x, ball.vel.y, ball.vel.z);
    const passStalled = hasActivePass && simTime - (pendingPass.committedAt || 0) > 0.55 && ballSpeed < 1.2;

    // Exclude screaming shots still hurtling at > 26 m/s toward goal unless deflected/parried
    const trigger = classifyLooseBallTrigger(ball, ballControlState);
    const isUnclaimedLoose =
      !hasActivePass ||
      passStalled ||
      trigger === 'GK_PARRY' ||
      trigger === 'POST_REBOUND' ||
      trigger === 'DEFLECTION' ||
      trigger === 'HEAVY_TOUCH' ||
      trigger === 'FAILED_TACKLE';

    if (!isUnclaimedLoose) {
      // Pass is cleanly in flight: opposing team still gets 1 interceptor chaser, passing team uses passReceiver
      this.active = false;
      this.trigger = 'NONE';
      this.plans[0].primary = null;
      this.plans[0].support = null;
      this.plans[1].primary = null;
      this.plans[1].support = null;
      return;
    }

    // Only recompute full candidate ranking when trajectory version changed OR 60ms elapsed
    const traj = ball.predictTrajectory(2.8, 1 / 30);
    const trajVer = ball._trajVersion ?? -1;
    if (
      this.active &&
      trajVer === this.lastTrajVersion &&
      simTime - this.lastUpdateSimTime < 0.055 &&
      (this.plans[0].primary || this.plans[1].primary)
    ) {
      return;
    }
    this.lastTrajVersion = trajVer;
    this.lastUpdateSimTime = simTime;

    this.active = true;
    this.trigger = trigger;

    for (let teamIdx = 0; teamIdx < 2; teamIdx++) {
      this._assignTeamRecovery(teamIdx, traj, params);
    }
  }

  private _assignTeamRecovery(
    teamIndex: number,
    traj: TrajectoryPoint[],
    params: {
      simTime: number;
      ball: any;
      players: any[];
      dispossessedId?: string | null;
      dispossessedTimer?: number;
      getAttackDir: (teamIdx: number) => number;
    }
  ) {
    const { simTime, ball, players, dispossessedId, dispossessedTimer, getAttackDir } = params;
    const attackDir = getAttackDir(teamIndex);
    const ownGoalX = -attackDir * HALF_W;

    let bestPrimary: { p: any; inter: any; score: number } | null = null;
    let bestSupport: { p: any; inter: any; score: number } | null = null;

    const lockedId = this.lockUntil[teamIndex] > simTime ? this.lockedPrimaryId[teamIndex] : null;

    for (let i = 0; i < players.length; i++) {
      const p = players[i];
      if (p.teamIndex !== teamIndex || p.redCard || p.stunTimer > 0.25) continue;

      // Don't pull GK outside penalty box for random midfield loose balls
      if (p.isGK) {
        const ballDistFromOwnGoalX = (ball.pos.x - ownGoalX) * attackDir;
        if (ballDistFromOwnGoalX > 15.0 || Math.abs(ball.pos.z) > 16.5) continue;
      }

      // Freshly dispossessed player has brief hysteresis penalty so teammate steps in cleanly
      const isFreshDispossessed = dispossessedId === p.def.id && (dispossessedTimer || 0) > 0.1;

      const curDist = Math.hypot(p.x - ball.pos.x, p.z - ball.pos.z);
      if (curDist > MAX_CHASER_RANGE_M) continue;

      const inter = findEarliestPlayerInterception(p, traj, p.isGK);
      if (!inter) continue;

      // Score = effective ETA (lower is better), with mild goal-side & hysteresis bonus
      const effectiveEta = Math.max(inter.playerEta, inter.ballEta * 0.92);
      const gkPenalty = p.isGK ? 0.42 : 0;
      const dispPenalty = isFreshDispossessed ? 0.75 : 0;
      const hystBonus = lockedId === p.def.id ? -0.22 : 0;
      const score = effectiveEta + gkPenalty + dispPenalty + hystBonus;

      if (!bestPrimary || score < bestPrimary.score) {
        bestSupport = bestPrimary;
        bestPrimary = { p, inter, score };
      } else if (!bestSupport || score < bestSupport.score) {
        bestSupport = { p, inter, score };
      }
    }

    const plan = this.plans[teamIndex];
    if (bestPrimary) {
      plan.primary = {
        playerId: bestPrimary.p.def.id,
        role: 'PRIMARY_CHASER',
        interceptX: bestPrimary.inter.x,
        interceptY: bestPrimary.inter.y,
        interceptZ: bestPrimary.inter.z,
        ballEta: bestPrimary.inter.ballEta,
        playerEta: bestPrimary.inter.playerEta,
        sprint: true,
      };
      if (this.lockedPrimaryId[teamIndex] !== bestPrimary.p.def.id) {
        this.lockedPrimaryId[teamIndex] = bestPrimary.p.def.id;
        this.lockUntil[teamIndex] = simTime + HYSTERESIS_SEC;
      }
    } else {
      plan.primary = null;
    }

    // Assign at most 1 nearby support player shaded goal-side of the predicted interception point
    if (bestSupport && bestPrimary && !bestSupport.p.isGK && bestSupport.inter.playerEta < 3.4) {
      const ix = bestPrimary.inter.x;
      const iz = bestPrimary.inter.z;
      const gx = ownGoalX - ix;
      const gz = -iz;
      const gLen = Math.hypot(gx, gz) || 1;
      const supX = Math.max(-HALF_W + 2.5, Math.min(HALF_W - 2.5, ix + (gx / gLen) * 3.8));
      const supZ = Math.max(-HALF_H + 2.2, Math.min(HALF_H - 2.2, iz + (gz / gLen) * 3.8));
      plan.support = {
        playerId: bestSupport.p.def.id,
        role: 'SUPPORT_COVER',
        interceptX: supX,
        interceptY: BALL_R,
        interceptZ: supZ,
        ballEta: bestSupport.inter.ballEta,
        playerEta: bestSupport.inter.playerEta,
        sprint: bestSupport.inter.playerEta < 2.2,
      };
    } else {
      plan.support = null;
    }
  }

  getAssignmentForPlayer(teamIndex: number, playerId: string): LooseBallAssignment | null {
    if (!this.active) return null;
    const plan = this.plans[teamIndex];
    if (!plan) return null;
    if (plan.primary && plan.primary.playerId === playerId) return plan.primary;
    if (plan.support && plan.support.playerId === playerId) return plan.support;
    return null;
  }

  /**
   * Computes non-magnetic automatic loose-ball chase guidance for the human-controlled player.
   * Respects manual directional override completely: if the user steers away (dot < 0.25),
   * manual input takes 100% precedence; if hands-off or aligned, smoothly guides player to intercept.
   */
  computeHumanChaseGuidance(
    player: any,
    ball: any,
    rawMx: number,
    rawMz: number,
    rawMag: number
  ): { active: boolean; moveX: number; moveZ: number; sprint: boolean; targetX: number; targetZ: number } | null {
    if (!this.active || !player || player.isGK) return null;
    const primary = this.plans[player.teamIndex]?.primary;
    const isPrimary = !!(primary && primary.playerId === player.def.id);

    // Also assist if human-controlled player is very close (< 9m) to a reachable loose ball
    const distBall = Math.hypot(ball.pos.x - player.x, ball.pos.z - player.z);
    if (!isPrimary && distBall > 9.0) return null;

    let tx = isPrimary ? primary!.interceptX : ball.pos.x;
    let tz = isPrimary ? primary!.interceptZ : ball.pos.z;
    if (!isPrimary) {
      const traj = ball.predictTrajectory(2.0, 1 / 30);
      const inter = findEarliestPlayerInterception(player, traj, false);
      if (inter) {
        tx = inter.x;
        tz = inter.z;
      }
    }

    const dx = tx - player.x;
    const dz = tz - player.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.22) {
      return { active: true, moveX: rawMx, moveZ: rawMz, sprint: false, targetX: tx, targetZ: tz };
    }

    const gx = dx / dist;
    const gz = dz / dist;

    if (rawMag > 0.15) {
      const dot = rawMx * gx + rawMz * gz;
      // User explicitly pulling away from loose ball -> yield 100% to manual input!
      if (dot < 0.25) {
        return null;
      }
      // User moving roughly toward ball -> subtle interception-angle assist
      const bx = rawMx * 0.72 + gx * 0.28;
      const bz = rawMz * 0.72 + gz * 0.28;
      const bLen = Math.hypot(bx, bz) || 1;
      return {
        active: true,
        moveX: bx / bLen,
        moveZ: bz / bLen,
        sprint: dist > 1.8,
        targetX: tx,
        targetZ: tz,
      };
    }

    // Hands-off / neutral stick -> automatic responsive loose-ball pursuit!
    return {
      active: true,
      moveX: gx,
      moveZ: gz,
      sprint: dist > 1.5,
      targetX: tx,
      targetZ: tz,
    };
  }

  getTelemetry(): LooseBallTelemetry {
    const hp = this.plans[0].primary;
    const hs = this.plans[0].support;
    const ap = this.plans[1].primary;
    const as = this.plans[1].support;
    const ref = hp || ap;
    return {
      active: this.active,
      trigger: this.trigger,
      homePrimaryId: hp ? hp.playerId : null,
      homeSupportId: hs ? hs.playerId : null,
      awayPrimaryId: ap ? ap.playerId : null,
      awaySupportId: as ? as.playerId : null,
      interceptX: ref ? ref.interceptX : 0,
      interceptY: ref ? ref.interceptY : 0,
      interceptZ: ref ? ref.interceptZ : 0,
      ballEta: ref ? ref.ballEta : 0,
      playerEta: ref ? ref.playerEta : 0,
      recoveryCount: this.recoveryCount,
      lastRecoveredBy: this.lastRecoveredBy,
    };
  }
}
