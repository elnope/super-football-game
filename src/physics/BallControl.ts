// ============================================================================
// AUTHORITATIVE BALL CONTROL & TIMED-TOUCH DRIBBLING CONTROLLER
// ============================================================================
// Implements physically grounded timed-touch dribbling with dynamic control
// distances (Close Control, Normal Dribble, Sprint Dribble, Shielding),
// predicted next-touch targeting, gfootball AI_GetBallControlMovement player
// stride guidance, open-soccer possession hysteresis, unique touch event IDs,
// and full diagnostic telemetry for F9 inspection.
import {
  BALL_R,
  BallPhysics,
  BallSimState,
  FIXED_DT,
  HALF_H,
  HALF_W,
  integrateBallSubstep,
} from './BallPhysics';

export type BallControlState =
  | 'FREE_BALL'
  | 'APPROACHING_BALL'
  | 'FIRST_TOUCH'
  | 'CONTROLLED_DRIBBLE'
  | 'CLOSE_CONTROL'
  | 'SPRINT_DRIBBLE'
  | 'SHIELDING'
  | 'PREPARING_KICK'
  | 'KICK_RELEASE'
  | 'RECEIVING'
  | 'CONTESTED'
  | 'LOST_CONTROL'
  | 'RESTART_HELD';

export type DribbleFoot = 'L' | 'R';
export type DribbleTouchStyle = 'inside' | 'outside' | 'sole' | 'push' | 'cushion' | 'shield_roll';

export interface ControlEventRecord {
  time: number;
  kind: 'TOUCH' | 'GAIN' | 'LOSS' | 'UNDERPOWERED_PASS' | 'CONTEST';
  playerId: string | null;
  reason: string;
  sep: number;
  ballSpd: number;
}

export interface CarrierGuidanceResult {
  moveX: number;
  moveZ: number;
  speedCap: number;
  turnBrakeFactor: number;
  mode: BallControlState;
}

export class BallControlController {
  state: BallControlState = 'FREE_BALL';
  ownerId: string | null = null;
  lastOwnerId: string | null = null;
  possessionLossReason = 'none';

  // Touch cadence & animation sync
  touchEventId = 0;
  lastTouchTime = -10;
  nextTouchTime = 0;
  touchInterval = 0.28;
  lastTouchFoot: DribbleFoot = 'R';
  lastTouchStyle: DribbleTouchStyle = 'inside';
  nextTouchPos = { x: 0, z: 0 };

  // Hysteresis & anti-ping-pong possession protection (open-soccer resolvePossession pattern)
  stealProtectTimer = 0;
  dispossessedId: string | null = null;
  dispossessedTimer = 0;
  outOfReachTimer = 0;
  firstTouchGraceTimer = 0;

  // Diagnostic telemetry & authority enforcement
  currentSeparation = 0;
  currentRelSpeed = 0;
  touchCountSession = 0;
  unexpectedLossCount = 0;
  lastContactEvent = 'none';
  lastImpulseMag = 0;
  lastImpulseSource = 'none';
  touchesThisTick = 0;
  eventLog: ControlEventRecord[] = [];

  reset() {
    this.state = 'FREE_BALL';
    this.ownerId = null;
    this.lastOwnerId = null;
    this.possessionLossReason = 'none';
    this.lastTouchTime = -10;
    this.nextTouchTime = 0;
    this.touchInterval = 0.28;
    this.stealProtectTimer = 0;
    this.dispossessedId = null;
    this.dispossessedTimer = 0;
    this.outOfReachTimer = 0;
    this.firstTouchGraceTimer = 0;
    this.currentSeparation = 0;
    this.currentRelSpeed = 0;
    this.lastContactEvent = 'none';
    this.lastImpulseMag = 0;
    this.lastImpulseSource = 'none';
    this.touchesThisTick = 0;
    this.nextTouchPos = { x: 0, z: 0 };
  }

  /**
   * Authoritative restart hand-hold state (throw-in taker holding ball overhead).
   * Disables dribbling touches and normal outfield collision until throw release.
   */
  setRestartHeld(holderId: string, ball: BallPhysics) {
    this.ownerId = holderId;
    ball.ownerId = holderId;
    this.state = 'RESTART_HELD';
    this.outOfReachTimer = 0;
    this.firstTouchGraceTimer = 0;
    this.lastContactEvent = 'restart_held';
  }

  logEvent(
    time: number,
    kind: ControlEventRecord['kind'],
    playerId: string | null,
    reason: string,
    sep = 0,
    ballSpd = 0
  ) {
    this.eventLog.push({
      time: +time.toFixed(2),
      kind,
      playerId,
      reason,
      sep: +sep.toFixed(2),
      ballSpd: +ballSpd.toFixed(2),
    });
    if (this.eventLog.length > 24) this.eventLog.shift();
  }

  /**
   * Authoritative transition: assign clean possession to a player.
   */
  assignPossession(
    player: any,
    ball: BallPhysics,
    simTime: number,
    reason: string,
    isTackleWin = false
  ) {
    const prev = this.ownerId;
    this.ownerId = player.def.id;
    ball.ownerId = player.def.id;
    this.state = reason === 'first_touch' ? 'FIRST_TOUCH' : 'CONTROLLED_DRIBBLE';
    this.firstTouchGraceTimer = reason === 'first_touch' ? 0.26 : 0.14;
    this.outOfReachTimer = 0;
    this.stealProtectTimer = isTackleWin ? 0.72 : 0.32;
    this.nextTouchTime = simTime + 0.08;
    if (prev && prev !== player.def.id && isTackleWin) {
      this.dispossessedId = prev;
      this.dispossessedTimer = 0.85;
    }
    const sep = Math.hypot(ball.pos.x - player.x, ball.pos.z - player.z);
    this.logEvent(simTime, 'GAIN', player.def.id, reason, sep, ball.getLinearSpeed());
  }

  /**
   * Authoritative transition: release possession explicitly with an audited reason.
   */
  releasePossession(
    ball: BallPhysics,
    simTime: number,
    reason: string,
    nextState: BallControlState = 'FREE_BALL',
    unexpected = false
  ) {
    const prevId = this.ownerId;
    if (prevId) {
      this.lastOwnerId = prevId;
      this.possessionLossReason = reason;
      if (unexpected) this.unexpectedLossCount++;
      this.logEvent(simTime, 'LOSS', prevId, reason, this.currentSeparation, ball.getLinearSpeed());
    }
    this.ownerId = null;
    ball.ownerId = null;
    this.state = nextState;
    this.outOfReachTimer = 0;
    this.firstTouchGraceTimer = 0;
  }

  canPlayerClaimLooseBall(playerId: string): boolean {
    if (this.dispossessedTimer > 0 && this.dispossessedId === playerId) return false;
    return true;
  }

  /**
   * Predicts ball position `horizonSec` ahead using the authoritative BallPhysics turf integrator.
   */
  predictBallFuture(ball: BallPhysics, horizonSec: number): { x: number; y: number; z: number; vx: number; vz: number } {
    const st: BallSimState = {
      x: ball.pos.x,
      y: ball.pos.y,
      z: ball.pos.z,
      vx: ball.vel.x,
      vy: ball.vel.y,
      vz: ball.vel.z,
      sx: ball.spin.x,
      sy: ball.spin.y,
      sz: ball.spin.z,
      knuckleSeed: 0,
      ft: ball.flightTime,
      regime: ball.regime,
    };
    const steps = Math.max(1, Math.min(24, Math.round(horizonSec / FIXED_DT)));
    const subDt = horizonSec / (steps * 2);
    for (let i = 0; i < steps * 2; i++) {
      integrateBallSubstep(st, subDt, ball.surface);
    }
    return { x: st.x, y: st.y, z: st.z, vx: st.vx, vz: st.vz };
  }

  /**
   * Determines active dribble mode + dynamic ideal foot-ahead separation & touch cadence.
   */
  getModeProfile(
    carrier: any,
    sprinting: boolean,
    closeControl: boolean,
    nearestOppDist: number,
    inputMag: number
  ): {
    mode: BallControlState;
    idealAhead: number;
    maxControlRadius: number;
    touchCadence: number;
    speedMul: number;
  } {
    const dribAttr = (carrier.def?.attributes?.dribbling ?? 80) / 100;
    const ctrlAttr = (carrier.def?.attributes?.ballControl ?? 80) / 100;
    const speed = Math.hypot(carrier.vx, carrier.vz);
    const skillTightness = 1.0 - (dribAttr * 0.55 + ctrlAttr * 0.45) * 0.28; // elite 90 -> ~0.75x looser slack

    if (closeControl && nearestOppDist < 2.25) {
      return {
        mode: 'SHIELDING',
        idealAhead: 0.34 + 0.08 * skillTightness,
        maxControlRadius: Math.max(1.50, Math.min(2.45, 1.35 + speed * 0.13)),
        touchCadence: 0.19,
        speedMul: 0.56,
      };
    }

    if (closeControl) {
      return {
        mode: 'CLOSE_CONTROL',
        idealAhead: 0.34 + Math.min(0.18, speed * 0.032) * skillTightness,
        maxControlRadius: Math.max(1.60, Math.min(2.45, 1.40 + speed * 0.13)),
        touchCadence: 0.18 + (1 - ctrlAttr) * 0.05,
        speedMul: 0.64,
      };
    }

    if (sprinting && inputMag > 0.15 && speed > 5.4) {
      // Sprint dribble: 0.85 - 1.65 m ahead depending on speed & dribbling skill
      const sprintAhead = Math.min(1.68, 0.84 + Math.max(0, speed - 5.2) * 0.16 * skillTightness);
      return {
        mode: 'SPRINT_DRIBBLE',
        idealAhead: sprintAhead,
        maxControlRadius: 2.45,
        touchCadence: Math.max(0.32, 0.44 - (dribAttr - 0.7) * 0.16),
        speedMul: 0.96,
      };
    }

    // Normal dribbling: 0.48 - 0.92 m ahead; keep reach smooth while decelerating out of sprint
    const normAhead = 0.48 + Math.min(0.42, speed * 0.062) * skillTightness;
    const decelReach = Math.max(1.85, Math.min(2.45, 1.55 + speed * 0.11));
    return {
      mode: 'CONTROLLED_DRIBBLE',
      idealAhead: normAhead,
      maxControlRadius: decelReach,
      touchCadence: Math.max(0.22, 0.31 - (dribAttr - 0.7) * 0.08),
      speedMul: 0.90,
    };
  }

  /**
   * Computes carrier stride guidance (ported & adapted from gfootball AI_GetBallControlMovement).
   * Prevents players from running past their own dribbled ball while staying crisp on 8-way turns.
   */
  computeCarrierGuidance(
    carrier: any,
    ball: BallPhysics,
    desiredX: number,
    desiredZ: number,
    sprinting: boolean,
    closeControl: boolean,
    nearestOppDist: number
  ): CarrierGuidanceResult {
    const inputMag = Math.hypot(desiredX, desiredZ);
    const prof = this.getModeProfile(carrier, sprinting, closeControl, nearestOppDist, inputMag);

    const dxBall = ball.pos.x - carrier.x;
    const dzBall = ball.pos.z - carrier.z;
    const distBall = Math.hypot(dxBall, dzBall);

    // Predict where the ball will be ~0.22s ahead under live turf friction
    const futureBall = this.predictBallFuture(ball, 0.22);
    const toFutureX = futureBall.x - carrier.x;
    const toFutureZ = futureBall.z - carrier.z;
    const toFutureDist = Math.hypot(toFutureX, toFutureZ);

    let outX = desiredX;
    let outZ = desiredZ;
    let turnBrakeFactor = 1.0;

    const curSpd = Math.hypot(carrier.vx, carrier.vz);
    if (inputMag > 0.1) {
      const ix = desiredX / inputMag;
      const iz = desiredZ / inputMag;

      // Check turn sharpness vs current velocity (90 deg slows modestly; 180 deg brakes sharply)
      if (curSpd > 2.2) {
        const align = (carrier.vx * ix + carrier.vz * iz) / curSpd;
        if (align < -0.35) {
          // 135-180 deg turn: brake sprint momentum cleanly so carrier cuts ball underneath
          turnBrakeFactor = closeControl ? 0.82 : sprinting ? 0.56 : 0.70;
        } else if (align < 0.35) {
          // ~90 deg cut: smooth speed adjustment for crisp inside/outside foot turn
          turnBrakeFactor = closeControl ? 0.92 : sprinting ? 0.72 : 0.84;
        }
      }

      // gfootball AI_GetBallControlMovement: if the ball is drifting slightly off-line from desired stride,
      // blend a subtle steering correction toward the ball's predicted touch point so the player NEVER
      // runs past the ball, while keeping manual 8-way direction changes responsive.
      const ballSpdNow = Math.hypot(ball.vel.x, ball.vel.z);
      const autoX = toFutureDist > 0.05 ? toFutureX / toFutureDist : ix;
      const autoZ = toFutureDist > 0.05 ? toFutureZ / toFutureDist : iz;
      const dotFuture = autoX * ix + autoZ * iz;

      if (dotFuture <= -0.25 && distBall > 0.38 && ballSpdNow > 1.8) {
        // User reversed sharply (135-180 deg) while ball is still moving along the previous vector:
        // immediately step toward the ball to hook it back with the sole/inside foot instead of running away!
        const aimX = distBall > 0.78 && ballSpdNow > 2.2 && toFutureDist > 0.15 ? autoX : distBall > 0.05 ? dxBall / distBall : ix;
        const aimZ = distBall > 0.78 && ballSpdNow > 2.2 && toFutureDist > 0.15 ? autoZ : distBall > 0.05 ? dzBall / distBall : iz;
        const pullWeight = distBall > 0.78 ? 0.96 : distBall > 0.50 ? 0.85 : 0.65;
        outX = ix * (1 - pullWeight) + aimX * pullWeight;
        outZ = iz * (1 - pullWeight) + aimZ * pullWeight;
        const oLen = Math.hypot(outX, outZ) || 1;
        outX /= oLen;
        outZ /= oLen;
      } else if (distBall > prof.idealAhead * 0.92 && toFutureDist > 0.22 && dotFuture > -0.25) {
        const driftRatio = Math.min(1, Math.max(0, (distBall - prof.idealAhead * 0.9) / 0.85));
        const beyondReachRatio = Math.min(1, Math.max(0, (distBall - 1.10) / 0.55));
        const bias = Math.min(0.94, Math.max(driftRatio * 0.45, 0.45 + beyondReachRatio * 0.49));
        outX = ix * (1 - bias) + autoX * bias;
        outZ = iz * (1 - bias) + autoZ * bias;
        const oLen = Math.hypot(outX, outZ) || 1;
        outX /= oLen;
        outZ /= oLen;
      }
    } else if (distBall > 0.42 && distBall < prof.maxControlRadius + 1.45) {
      // Player stopped pressing arrows while ball is still rolling ahead (e.g. sprint stop-and-go):
      // take a natural collecting stride to catch up and trap the ball cleanly under the sole!
      const ballSpdNow = Math.hypot(ball.vel.x, ball.vel.z);
      const catchWeight = distBall > 0.72 || ballSpdNow > 2.5 ? 1.0 : 0.65;
      const aimToX = toFutureDist > 0.25 && ballSpdNow > 2.0 ? toFutureX / toFutureDist : dxBall / distBall;
      const aimToZ = toFutureDist > 0.25 && ballSpdNow > 2.0 ? toFutureZ / toFutureDist : dzBall / distBall;
      outX = aimToX * catchWeight;
      outZ = aimToZ * catchWeight;
    }

    // Prevent carrier from physically outrunning a ball that is behind or right underneath their toes,
    // while ALWAYS allowing a full catch-up stride if the ball is currently further than 0.85m away!
    const baseMax = carrier.getMaxSpeed(sprinting, true, closeControl) * prof.speedMul;
    let speedCap = baseMax * turnBrakeFactor;
    if (distBall > 0.85) {
      // Ball was pushed ahead (e.g. sprint touch or sprint-toggle reversal) -> allow full catch-up stride to hook it!
      speedCap = Math.max(speedCap, carrier.getMaxSpeed(true, false, false) * 0.96);
    } else if (inputMag > 0.1 && distBall > 0.35) {
      const ix = desiredX / inputMag;
      const iz = desiredZ / inputMag;
      const ballAheadProj = dxBall * ix + dzBall * iz;
      if (ballAheadProj < 0.12) {
        // Ball is close and slightly behind intended direction -> slow stride briefly to collect & redirect it!
        speedCap = Math.min(speedCap, Math.max(2.6, baseMax * 0.58));
      } else if (ballAheadProj > prof.idealAhead + 0.35) {
        speedCap = Math.max(speedCap, carrier.getMaxSpeed(sprinting, false, closeControl) * 0.98);
      }
    }

    return {
      moveX: outX,
      moveZ: outZ,
      speedCap,
      turnBrakeFactor,
      mode: prof.mode,
    };
  }

  /**
   * Steps the controlled ball through REAL turf physics and executes timed foot touches.
   * Replaces artificial teleport/spring-glue dribbling completely!
   */
  stepControlledDribble(params: {
    dt: number;
    simTime: number;
    carrier: any;
    ball: BallPhysics;
    desiredDirX: number;
    desiredDirZ: number;
    inputMag: number;
    sprinting: boolean;
    closeControl: boolean;
    nearestOpp: any | null;
    isPreparingKick: boolean;
    onTouchAudio?: (strength: number) => void;
    onGoal?: (team: number) => void;
    onOutOfBounds?: (boundType: string) => void;
    players: any[];
    engine: any;
  }) {
    const {
      dt,
      simTime,
      carrier,
      ball,
      desiredDirX,
      desiredDirZ,
      inputMag,
      sprinting,
      closeControl,
      nearestOpp,
      isPreparingKick,
      onTouchAudio,
      onGoal,
      onOutOfBounds,
      players,
      engine,
    } = params;

    this.touchesThisTick = 0;

    if (this.state === 'RESTART_HELD') {
      // Throw-in or restart holds manage ball placement explicitly; never dribble-kick it!
      this.currentSeparation = Math.hypot(ball.pos.x - carrier.x, ball.pos.z - carrier.z);
      this.currentRelSpeed = 0;
      return;
    }

    if (this.stealProtectTimer > 0) this.stealProtectTimer = Math.max(0, this.stealProtectTimer - dt);
    if (this.dispossessedTimer > 0) {
      this.dispossessedTimer = Math.max(0, this.dispossessedTimer - dt);
      if (this.dispossessedTimer <= 0) this.dispossessedId = null;
    }
    if (this.firstTouchGraceTimer > 0) this.firstTouchGraceTimer = Math.max(0, this.firstTouchGraceTimer - dt);

    // Goalkeeper holding the ball in hands is a distinct non-dribble hold state
    if (carrier.isGK && carrier.gkState === 'HOLDING_BALL') {
      const fx = Math.sin(carrier.rotY);
      const fz = Math.cos(carrier.rotY);
      ball.holdAt(carrier.x + fx * 0.42, 1.15, carrier.z + fz * 0.42, carrier.vx, 0, carrier.vz, false);
      ball.goalNet.step(dt);
      this.state = 'RESTART_HELD';
      this.currentSeparation = 0.42;
      this.currentRelSpeed = 0;
      return;
    }

    // 1. Advance the ball through REAL 240Hz BallPhysics turf integration (no player-contact override while owned!)
    ball.step(dt, players, null, engine, onGoal, onOutOfBounds, {
      allowGoalCheck: true,
      allowOutOfBounds: true,
      allowPlayerContact: false,
      simTime,
    });

    // If ball went out-of-bounds or scored while dribbling, release cleanly
    if (ball.goalAwarded || !this.ownerId) return;

    const nearestOppDist = nearestOpp
      ? Math.hypot(nearestOpp.x - carrier.x, nearestOpp.z - carrier.z)
      : 99;
    const prof = this.getModeProfile(carrier, sprinting, closeControl, nearestOppDist, inputMag);
    this.touchInterval = prof.touchCadence;

    // Update active state machine label
    if (isPreparingKick) {
      this.state = 'PREPARING_KICK';
    } else if (this.firstTouchGraceTimer > 0) {
      this.state = 'FIRST_TOUCH';
    } else if (nearestOppDist < 1.35 && !closeControl) {
      this.state = 'CONTESTED';
    } else {
      this.state = prof.mode;
    }

    // Compute real separation & relative speed
    const dx = ball.pos.x - carrier.x;
    const dz = ball.pos.z - carrier.z;
    const sep = Math.hypot(dx, dz);
    const relSpeed = Math.hypot(ball.vel.x - carrier.vx, ball.vel.z - carrier.vz);
    this.currentSeparation = sep;
    this.currentRelSpeed = relSpeed;

    // 2. Genuine reachability with predictive possession hysteresis:
    // Never drop unpressured possession while carrier is closing on the ball or between timed touches!
    const closingRate = sep > 0.05 ? ((ball.vel.x - carrier.vx) * dx + (ball.vel.z - carrier.vz) * dz) / sep : 0;
    const isUnpressured = nearestOppDist > 2.4;
    const reachLimit =
      prof.maxControlRadius +
      (this.firstTouchGraceTimer > 0 ? 0.65 : 0) +
      (isUnpressured && closingRate < 1.2 ? 0.45 : 0);

    if (sep > reachLimit || ball.pos.y > 1.95) {
      this.outOfReachTimer += dt;
      const lossTimeout = isUnpressured ? 0.42 : 0.24;
      if (this.outOfReachTimer > lossTimeout || sep > reachLimit + 1.15) {
        this.releasePossession(ball, simTime, 'OUT_OF_REACH', 'LOST_CONTROL', true);
        if (engine?.anomalyMonitor && isUnpressured) {
          engine.anomalyMonitor.recordAnomaly(
            engine.tickCount ?? 0,
            simTime,
            'UNPRESSURED_POSSESSION_LOSS',
            `Carrier ${carrier.def?.id} lost ball unpressured (sep=${sep.toFixed(2)}m, relSpd=${relSpeed.toFixed(2)}m/s, oppDist=${nearestOppDist.toFixed(2)}m)`,
            sep
          );
        }
        return;
      }
    } else {
      this.outOfReachTimer = Math.max(0, this.outOfReachTimer - dt * 2.5);
    }

    // 3. Determine desired dribble touch direction
    const fx = Math.sin(carrier.rotY);
    const fz = Math.cos(carrier.rotY);
    let dirX = inputMag > 0.1 ? desiredDirX / inputMag : fx;
    let dirZ = inputMag > 0.1 ? desiredDirZ / inputMag : fz;

    // In SHIELDING mode, angle the ball pocket slightly away from the nearest defender!
    if (prof.mode === 'SHIELDING' && nearestOpp && nearestOppDist < 2.6) {
      const awayX = carrier.x - nearestOpp.x;
      const awayZ = carrier.z - nearestOpp.z;
      const aLen = Math.hypot(awayX, awayZ) || 1;
      dirX = dirX * 0.45 + (awayX / aLen) * 0.55;
      dirZ = dirZ * 0.45 + (awayZ / aLen) * 0.55;
      const dLen = Math.hypot(dirX, dirZ) || 1;
      dirX /= dLen;
      dirZ /= dLen;
    }

    // Desired next-touch pocket ahead of the carrier's predicted position.
    // Keep touchline margin realistic (0.18m inside line) without clamping far backwards into carrier!
    const playerSpd = Math.hypot(carrier.vx, carrier.vz);
    const horizon = Math.max(0.18, Math.min(0.46, prof.touchCadence));
    const predPlayerX = carrier.x + carrier.vx * horizon;
    const predPlayerZ = carrier.z + carrier.vz * horizon;
    const rawTargetX = predPlayerX + dirX * prof.idealAhead;
    const rawTargetZ = predPlayerZ + dirZ * prof.idealAhead;
    // Allow natural dribbling up to the touchline (if user intentionally runs out, ball crosses cleanly for throw-in)
    const targetNextX = Math.max(-HALF_W - 0.12, Math.min(HALF_W + 0.12, rawTargetX));
    const targetNextZ = Math.max(-HALF_H - 0.12, Math.min(HALF_H + 0.12, rawTargetZ));
    this.nextTouchPos.x = targetNextX;
    this.nextTouchPos.z = targetNextZ;

    // 4. Evaluate whether a legitimate timed foot touch should fire on this tick
    const ballSpd = Math.hypot(ball.vel.x, ball.vel.z);
    const ballDirAlign =
      ballSpd > 0.6 ? (ball.vel.x * dirX + ball.vel.z * dirZ) / ballSpd : 1.0;

    // Detect sharp direction turn, sudden braking, or ball drifting laterally/behind
    const sharpTurnNeeded = inputMag > 0.15 && ballSpd > 1.2 && ballDirAlign < 0.68;
    const isReversal = inputMag > 0.15 && ballDirAlign < -0.20;
    const footReach =
      isReversal ? 1.34 : prof.mode === 'SPRINT_DRIBBLE' ? 1.30 : inputMag <= 0.1 ? 1.26 : 1.10;
    const cushionBrakeNeeded = inputMag <= 0.1 && ballSpd > 1.15 && sep > 0.36;
    const ballTooFarBehind = sep > 0.34 && (dx * dirX + dz * dirZ) < 0.12;
    const ballDriftingOut = sep > prof.idealAhead * 1.15 && (dx * ball.vel.x + dz * ball.vel.z) > 0;
    const timeSinceLastTouch = simTime - this.lastTouchTime;
    const minPhysicalTouchGap =
      isReversal || cushionBrakeNeeded ? 0.08 : prof.mode === 'CLOSE_CONTROL' || prof.mode === 'SHIELDING' ? 0.11 : 0.14;

    const scheduledReady = simTime >= this.nextTouchTime;
    const urgentTouch = (sharpTurnNeeded || cushionBrakeNeeded || ballTooFarBehind || ballDriftingOut) && timeSinceLastTouch >= minPhysicalTouchGap;

    if (ball.pos.y <= 0.52 && sep <= footReach && (scheduledReady || urgentTouch)) {
      // Compute friction-compensated velocity needed to roll from ball.pos -> targetNext in `horizon` seconds!
      const toNextX = targetNextX - ball.pos.x;
      const toNextZ = targetNextZ - ball.pos.z;
      const toNextDist = Math.hypot(toNextX, toNextZ);

      let touchVx = 0;
      let touchVz = 0;
      let touchStyle: DribbleTouchStyle = 'inside';

      if (inputMag <= 0.1) {
        // Player stopped or decelerating -> sole trap / cushion touch brings ball calmly into standing pocket
        const standX = carrier.x + fx * 0.44 + carrier.vx * 0.14;
        const standZ = carrier.z + fz * 0.44 + carrier.vz * 0.14;
        const sdx = standX - ball.pos.x;
        const sdz = standZ - ball.pos.z;
        const sd = Math.hypot(sdx, sdz);
        if (sd > 0.05) {
          const softSpd = Math.min(Math.max(2.4, playerSpd * 0.72), sd * 3.2 + 0.35);
          touchVx = (sdx / sd) * softSpd;
          touchVz = (sdz / sd) * softSpd;
        }
        touchStyle = 'sole';
      } else {
        // Active dribble touch: exact average speed + half rolling deceleration over `horizon`,
        // strictly bounded to carrier's physical dribble envelope so a touch NEVER ejects the ball!
        const aRoll = ball.surface.rollingDecel + ball.surface.rollingViscous * Math.max(1.5, playerSpd);
        const rawNeedSpd = toNextDist / horizon + 0.5 * aRoll * horizon;
        const sprintCap = carrier.getMaxSpeed(true, false, false);
        let maxTouchSpd =
          prof.mode === 'SPRINT_DRIBBLE'
            ? Math.min(sprintCap * 1.12, Math.max(playerSpd + 1.85, sprintCap * 1.02))
            : prof.mode === 'CLOSE_CONTROL' || prof.mode === 'SHIELDING'
            ? Math.min(5.2, Math.max(2.8, playerSpd * 1.08 + 1.15))
            : Math.min(sprintCap * 1.04, Math.max(3.8, playerSpd * 1.12 + 1.45));
        const touchAlign =
          toNextDist > 0.04 && ballSpd > 0.6
            ? ((toNextX / toNextDist) * ball.vel.x + (toNextZ / toNextDist) * ball.vel.z) / ballSpd
            : 1.0;

        if (touchAlign < -0.15 && ballDirAlign > 0.45) {
          // Ball is still moving in our desired direction, just slightly ahead of our new tighter pocket
          // (e.g. sprint -> close control): cushion/decelerate forward gently instead of kicking backward!
          const cushionSpd = Math.max(0.8, Math.min(maxTouchSpd, playerSpd * 0.72));
          touchVx = dirX * cushionSpd;
          touchVz = dirZ * cushionSpd;
          touchStyle = 'cushion';
        } else {
          if (isReversal || touchAlign < -0.25) {
            // 180-deg pull-back / Cruyff cut absorbs incoming momentum instead of rebounding at sprint speed
            maxTouchSpd = Math.min(maxTouchSpd, 4.2);
          } else if (sharpTurnNeeded) {
            // 90-deg cut keeps the ball within easy reach on the new vector
            maxTouchSpd = Math.min(maxTouchSpd, 6.2);
          }

          const clampedSpd = Math.max(0.4, Math.min(maxTouchSpd, rawNeedSpd));
          if (toNextDist > 0.04) {
            touchVx = (toNextX / toNextDist) * clampedSpd;
            touchVz = (toNextZ / toNextDist) * clampedSpd;
          } else {
            const fallbackSpd = Math.min(maxTouchSpd, Math.max(1.2, playerSpd));
            touchVx = dirX * fallbackSpd;
            touchVz = dirZ * fallbackSpd;
          }

          // Classify authentic football foot-touch style for animation sync
          if (prof.mode === 'SHIELDING') touchStyle = 'shield_roll';
          else if (cushionBrakeNeeded) touchStyle = 'cushion';
          else if (sharpTurnNeeded) touchStyle = ballDirAlign < -0.25 ? 'sole' : 'outside';
          else if (prof.mode === 'SPRINT_DRIBBLE') touchStyle = 'push';
          else touchStyle = 'inside';
        }
      }

      // Unique contact event ID guarantees zero duplicate impulses per foot swing!
      this.touchEventId++;
      this.touchesThisTick = 1;
      this.lastTouchTime = simTime;
      this.nextTouchTime = simTime + prof.touchCadence;
      this.lastTouchStyle = touchStyle;
      // Alternate feet naturally during straight runs; use outside/inside foot on cuts
      const cross = fx * dirZ - fz * dirX;
      if (Math.abs(cross) > 0.25) {
        this.lastTouchFoot = cross > 0 ? 'R' : 'L';
      } else {
        this.lastTouchFoot = this.lastTouchFoot === 'R' ? 'L' : 'R';
      }
      this.touchCountSession++;

      // Apply physical velocity impulse to the ball (NEVER teleports position!)
      if (ball.pos.y < BALL_R + 0.06) ball.pos.y = BALL_R;
      ball.applyControlledTouch(touchVx, 0, touchVz, carrier, `dribble_${touchStyle}`);
      this.lastContactEvent = `dribble_${touchStyle}(${this.lastTouchFoot})`;
      this.lastImpulseMag = ball.lastImpulseMag;
      this.lastImpulseSource = ball.lastImpulseSource;

      // Sync touch info onto player for HumanoidRig foot-contact synchronization!
      carrier.lastDribbleTouchId = this.touchEventId;
      carrier.lastDribbleTouchTime = simTime;
      carrier.lastDribbleFoot = this.lastTouchFoot;
      carrier.lastDribbleStyle = touchStyle;

      if (onTouchAudio && (Math.hypot(touchVx, touchVz) > 1.4 || sharpTurnNeeded)) {
        onTouchAudio(prof.mode === 'SPRINT_DRIBBLE' ? 0.24 : 0.14);
      }
    } else if (sep < 0.22 && ball.pos.y <= 0.45 && timeSinceLastTouch >= 0.06) {
      // Gentle velocity-only ankle clearance (zero hard position teleport!)
      const clearVx = carrier.vx * 0.92 + dirX * 1.15;
      const clearVz = carrier.vz * 0.92 + dirZ * 1.15;
      ball.applyControlledTouch(clearVx, 0, clearVz, carrier, 'dribble_clear');
      this.touchEventId++;
      this.touchesThisTick = 1;
      this.lastTouchTime = simTime;
      this.lastContactEvent = 'dribble_clear';
      this.lastImpulseMag = ball.lastImpulseMag;
      this.lastImpulseSource = ball.lastImpulseSource;
    }
  }
}
