// ============================================================================
// COORDINATED TACTICAL DEFENSIVE AI (SHARED BY BOTH HOME & AWAY TEAMS)
// ============================================================================
// Ports modelence/open-soccer's unique 1-to-1 goal-side/ball-side marking,
// containment, and passing-lane geometry into a full 11v11 role-coordinated
// defensive engine with role hysteresis, pressing triggers, shooting-lane
// blocking, compact back-line shifting, and strict human-control respect.
import { HALF_H, HALF_W } from '../physics/BallPhysics';
import { distToSegment2D } from '../physics/PassSolver';

export type DefensiveRole =
  | 'PRIMARY_PRESSER'
  | 'SECONDARY_CONTAIN'
  | 'PASS_LANE_BLOCKER'
  | 'MARKER'
  | 'COVER_DEFENDER'
  | 'BACK_LINE'
  | 'RECOVERY_RUNNER'
  | 'HUMAN_CONTROLLED';

export interface DefensiveAssignment {
  playerId: string;
  role: DefensiveRole;
  targetX: number;
  targetZ: number;
  sprint: boolean;
  markTargetId?: string | null;
  triggerReason?: string;
}

export interface TeamDefensivePlan {
  teamIndex: number;
  updatedAt: number;
  pressingTrigger: string;
  backLineX: number;
  assignments: Map<string, DefensiveAssignment>;
}

const ROLE_HYSTERESIS_SEC = 0.45;
const PLAN_REFRESH_SEC = 1 / 12; // ~12Hz staggered CPU-efficient tactical recalculation

export class CoordinatedDefensiveAI {
  private plans: [TeamDefensivePlan, TeamDefensivePlan];
  private roleLockUntil = new Map<string, { role: DefensiveRole; until: number }>();

  constructor() {
    this.plans = [this._emptyPlan(0), this._emptyPlan(1)];
  }

  private _emptyPlan(teamIndex: number): TeamDefensivePlan {
    return {
      teamIndex,
      updatedAt: -999,
      pressingTrigger: 'none',
      backLineX: 0,
      assignments: new Map(),
    };
  }

  reset() {
    this.plans = [this._emptyPlan(0), this._emptyPlan(1)];
    this.roleLockUntil.clear();
  }

  /**
   * Forces an immediate tactical role recomputation on next call (e.g., on manual player switch or turnover).
   */
  invalidateTeam(teamIndex: number) {
    if (this.plans[teamIndex]) {
      this.plans[teamIndex].updatedAt = -999;
    }
  }

  getPlan(teamIndex: number): TeamDefensivePlan {
    return this.plans[teamIndex];
  }

  getAssignment(teamIndex: number, playerId: string): DefensiveAssignment | undefined {
    return this.plans[teamIndex]?.assignments.get(playerId);
  }

  /**
   * Computes or returns cached staggered defensive role plan for a defending team.
   * Works symmetrically for BOTH teamIndex === 0 (Home AI teammates) and teamIndex === 1 (Away AI).
   */
  computeTeamPlan(params: {
    teamIndex: number;
    simTime: number;
    players: any[];
    ball: { pos: { x: number; y: number; z: number }; vel: { x: number; y: number; z: number } };
    ballOwner: any | null;
    attackDir: number;
    controlledPlayerId: string | null;
    secondManPressActive: boolean;
    tactic: { pressIntensity: number; defLine: number; compactness: number };
    getAnchorFn: (p: any) => { x: number; z: number };
  }): TeamDefensivePlan {
    const {
      teamIndex,
      simTime,
      players,
      ball,
      ballOwner,
      attackDir,
      controlledPlayerId,
      secondManPressActive,
      tactic,
      getAnchorFn,
    } = params;

    const existing = this.plans[teamIndex];
    // Stagger Team 0 and Team 1 recomputation ticks by half a cadence for flat frame times!
    const staggerOffset = teamIndex === 1 ? PLAN_REFRESH_SEC * 0.5 : 0;
    if (simTime - existing.updatedAt < PLAN_REFRESH_SEC && existing.assignments.size > 0) {
      // Keep dynamic target coordinates smoothly tracked for presser/blockers without churning roles
      this._refreshDynamicPositions(existing, params);
      return existing;
    }

    const ownGoalX = -attackDir * HALF_W;
    const defenders = players.filter((p) => p.teamIndex === teamIndex && !p.isGK && !p.redCard);
    const opponents = players.filter((p) => p.teamIndex !== teamIndex && !p.isGK && !p.redCard);

    // 1. Evaluate pressing triggers
    const bx = ball.pos.x;
    const bz = ball.pos.z;
    const distBallToOwnGoal = Math.hypot(bx - ownGoalX, bz);
    const ballSpd = Math.hypot(ball.vel.x, ball.vel.z);

    let pressingTrigger = 'standard_block';
    let pressAggression = tactic.pressIntensity;
    if (!ballOwner && ballSpd < 12) {
      pressingTrigger = 'loose_ball';
      pressAggression = 1.0;
    } else if (distBallToOwnGoal < 26) {
      pressingTrigger = 'shooting_zone';
      pressAggression = Math.max(pressAggression, 0.92);
    } else if (ballOwner && Math.abs(bz) > HALF_H - 9.0) {
      pressingTrigger = 'touchline_trap';
      pressAggression = Math.max(pressAggression, 0.85);
    } else if (ballOwner) {
      // Check if carrier is facing away from our goal (poor orientation trigger)
      const toOwnX = (ownGoalX - ballOwner.x) / Math.max(1, distBallToOwnGoal);
      const toOwnZ = -ballOwner.z / Math.max(1, distBallToOwnGoal);
      const facingDot = Math.sin(ballOwner.rotY) * toOwnX + Math.cos(ballOwner.rotY) * toOwnZ;
      if (facingDot < 0.1) {
        pressingTrigger = 'back_to_goal';
        pressAggression = Math.max(pressAggression, 0.86);
      }
    }

    // 2. Compute compact defensive back line X
    // Never drop recklessly deeper than necessary or step absurdly ahead of ball
    const ballDepthFromOwn = (bx - ownGoalX) * attackDir;
    const desiredLineDepth = Math.max(
      7.5,
      Math.min(46.0, ballDepthFromOwn - 9.5 + (tactic.defLine - 0.5) * 16.0)
    );
    // Keep line aligned with deepest dangerous opponent runner inside our half (offside awareness)
    let deepestOppDepth = 999;
    for (const opp of opponents) {
      const d = (opp.x - ownGoalX) * attackDir;
      if (d < deepestOppDepth) deepestOppDepth = d;
    }
    const backLineDepth = Math.max(6.5, Math.min(desiredLineDepth, Math.max(12.0, deepestOppDepth + 1.4)));
    const backLineX = ownGoalX + attackDir * backLineDepth;

    const assignments = new Map<string, DefensiveAssignment>();
    const assigned = new Set<string>();

    // Respect human-controlled player strictly
    let humanAlreadyPressing = false;
    if (teamIndex === 0 && controlledPlayerId) {
      const hp = defenders.find((d) => d.def.id === controlledPlayerId);
      if (hp) {
        assigned.add(hp.def.id);
        assignments.set(hp.def.id, {
          playerId: hp.def.id,
          role: 'HUMAN_CONTROLLED',
          targetX: hp.x,
          targetZ: hp.z,
          sprint: false,
        });
        const distHpBall = Math.hypot(hp.x - bx, hp.z - bz);
        if (distHpBall < 7.5) humanAlreadyPressing = true;
      }
    }

    const available = () => defenders.filter((d) => !assigned.has(d.def.id));

    // Helper: goal-side score for pressing/containing (lower is better)
    const pressScore = (d: any) => {
      const distBall = Math.hypot(d.x - bx, d.z - bz);
      const dGoal = Math.hypot(d.x - ownGoalX, d.z);
      const wrongSidePen = dGoal > distBallToOwnGoal + 1.8 ? 4.2 : 0;
      const staminaPen = d.stamina < 30 ? 3.5 : 0;
      const lock = this.roleLockUntil.get(d.def.id);
      const hystBonus = lock && lock.until > simTime && lock.role === 'PRIMARY_PRESSER' ? -1.4 : 0;
      return distBall + wrongSidePen + staminaPen + hystBonus;
    };

    // 3. Assign PRIMARY_PRESSER (or SECONDARY_CONTAIN if human is already right on the ball!)
    const availForPress = available().sort((a, b) => pressScore(a) - pressScore(b));
    let presser: any = null;
    if (availForPress.length > 0) {
      if (!humanAlreadyPressing || secondManPressActive) {
        presser = availForPress[0];
        assigned.add(presser.def.id);
        const goalVecX = (ownGoalX - bx) / Math.max(1, distBallToOwnGoal);
        const goalVecZ = -bz / Math.max(1, distBallToOwnGoal);
        // Active shooting-lane closing when attacker is within 26m shooting zone!
        const closeDist =
          pressingTrigger === 'shooting_zone'
            ? 1.05
            : pressingTrigger === 'loose_ball'
            ? 0.0
            : Math.max(1.15, 2.35 - pressAggression * 1.15);
        assignments.set(presser.def.id, {
          playerId: presser.def.id,
          role: 'PRIMARY_PRESSER',
          targetX: bx + goalVecX * closeDist,
          targetZ: bz + goalVecZ * closeDist,
          sprint: distBallToOwnGoal < 30 || secondManPressActive || pressingTrigger === 'loose_ball',
          triggerReason: pressingTrigger,
        });
        this._lockRole(presser.def.id, 'PRIMARY_PRESSER', simTime);
      }
    }

    // 4. Assign SECONDARY_CONTAIN (goal-side angle containment + depth support behind presser)
    const availForContain = available().sort((a, b) => {
      const score = (p: any) => {
        const dBall = Math.hypot(p.x - bx, p.z - bz);
        const pGoal = Math.hypot(p.x - ownGoalX, p.z);
        const wrongSide = pGoal > distBallToOwnGoal + 1.0 ? 5.5 : 0;
        const lock = this.roleLockUntil.get(p.def.id);
        const hyst = lock && lock.until > simTime && lock.role === 'SECONDARY_CONTAIN' ? -1.2 : 0;
        return dBall + wrongSide + hyst;
      };
      return score(a) - score(b);
    });
    if (availForContain.length > 0) {
      const contain = availForContain[0];
      assigned.add(contain.def.id);
      const goalVecX = (ownGoalX - bx) / Math.max(1, distBallToOwnGoal);
      const goalVecZ = -bz / Math.max(1, distBallToOwnGoal);
      // Stand 3.8-4.8m goal-side, shaded slightly toward center to cut inside dribble & shooting lane!
      const containOffset = distBallToOwnGoal < 24 ? 3.2 : 4.6;
      const shadeZ = -Math.sign(bz || 1) * 1.15;
      assignments.set(contain.def.id, {
        playerId: contain.def.id,
        role: 'SECONDARY_CONTAIN',
        targetX: Math.max(-HALF_W + 2.5, Math.min(HALF_W - 2.5, bx + goalVecX * containOffset)),
        targetZ: Math.max(-HALF_H + 2.0, Math.min(HALF_H - 2.0, bz + goalVecZ * containOffset + shadeZ)),
        sprint: distBallToOwnGoal < 28 || Math.hypot(contain.x - bx, contain.z - bz) > 10,
      });
      this._lockRole(contain.def.id, 'SECONDARY_CONTAIN', simTime);
    }

    // 5. Assign PASS_LANE_BLOCKER (sits directly in the pass lane to the most dangerous open central outlet)
    const dangerousOutlets = opponents
      .filter((o) => o !== ballOwner)
      .map((o) => {
        const dGoal = Math.hypot(o.x - ownGoalX, o.z);
        const dBall = Math.hypot(o.x - bx, o.z - bz);
        const centralBonus = Math.max(0, 18 - Math.abs(o.z)) * 0.45;
        const threat = (55 - Math.min(55, dGoal)) + centralBonus - (dBall > 34 ? 14 : 0);
        return { opp: o, threat, dGoal, dBall };
      })
      .sort((a, b) => b.threat - a.threat);

    if (dangerousOutlets.length > 0 && available().length > 0) {
      const topOutlet = dangerousOutlets[0].opp;
      // Midpoint biased 42% toward outlet so blocker intercepts ground & through passes
      const laneX = bx + (topOutlet.x - bx) * 0.48;
      const laneZ = bz + (topOutlet.z - bz) * 0.48;
      const availLane = available().sort(
        (a, b) => Math.hypot(a.x - laneX, a.z - laneZ) - Math.hypot(b.x - laneX, b.z - laneZ)
      );
      const blocker = availLane[0];
      if (blocker && Math.hypot(blocker.x - laneX, blocker.z - laneZ) < 22) {
        assigned.add(blocker.def.id);
        assignments.set(blocker.def.id, {
          playerId: blocker.def.id,
          role: 'PASS_LANE_BLOCKER',
          targetX: Math.max(-HALF_W + 3, Math.min(HALF_W - 3, laneX)),
          targetZ: Math.max(-HALF_H + 2, Math.min(HALF_H - 2, laneZ)),
          sprint: distBallToOwnGoal < 30,
          markTargetId: topOutlet.def.id,
        });
        this._lockRole(blocker.def.id, 'PASS_LANE_BLOCKER', simTime);
      }
    }

    // 6. Unique 1-to-1 Goal-Side / Ball-Side Marking (ported from open-soccer computeMarking)
    // Mark up to 3 most dangerous remaining attackers in our defensive half without double-marking!
    const markedOpps = new Set<string>();
    const markThreats = dangerousOutlets.filter((o) => (o.opp.x - ownGoalX) * attackDir < 48).slice(0, 3);
    for (const threat of markThreats) {
      const opp = threat.opp;
      if (markedOpps.has(opp.def.id)) continue;
      // Prefer defenders/midfielders near the threat (never drag strikers back 45m to mark a CB)
      const candidates = available()
        .filter((d) => {
          const roleStr = d.def.role;
          const isDefOrMid =
            roleStr === 'CB' || roleStr === 'LB' || roleStr === 'RB' || roleStr === 'CDM' || roleStr === 'CM';
          return isDefOrMid || Math.hypot(d.x - opp.x, d.z - opp.z) < 12;
        })
        .sort((a, b) => Math.hypot(a.x - opp.x, a.z - opp.z) - Math.hypot(b.x - opp.x, b.z - opp.z));

      if (candidates.length === 0) break;
      const marker = candidates[0];
      if (Math.hypot(marker.x - opp.x, marker.z - opp.z) > 26) continue;

      assigned.add(marker.def.id);
      markedOpps.add(opp.def.id);

      // Goal-side + ball-side marking offset (1.6m toward own goal, 0.7m shaded toward ball!)
      const ogDist = Math.max(1, Math.hypot(ownGoalX - opp.x, -opp.z));
      const toGoalX = (ownGoalX - opp.x) / ogDist;
      const toGoalZ = -opp.z / ogDist;
      const bDist = Math.max(1, Math.hypot(bx - opp.x, bz - opp.z));
      const toBallX = (bx - opp.x) / bDist;
      const toBallZ = (bz - opp.z) / bDist;

      const tightness = ogDist < 22 ? 1.35 : 2.1;
      const mx = opp.x + toGoalX * tightness + toBallX * 0.65;
      const mz = opp.z + toGoalZ * tightness + toBallZ * 0.65;

      assignments.set(marker.def.id, {
        playerId: marker.def.id,
        role: 'MARKER',
        targetX: Math.max(-HALF_W + 2.2, Math.min(HALF_W - 2.2, mx)),
        targetZ: Math.max(-HALF_H + 1.8, Math.min(HALF_H - 1.8, mz)),
        sprint: ogDist < 26 || Math.hypot(marker.x - mx, marker.z - mz) > 5.0,
        markTargetId: opp.def.id,
      });
      this._lockRole(marker.def.id, 'MARKER', simTime);
    }

    // 7. Assign COVER_DEFENDER protecting central depth behind the ball / presser
    const availCover = available()
      .filter((d) => d.def.role === 'CB' || d.def.role === 'CDM' || d.def.role === 'LB' || d.def.role === 'RB')
      .sort((a, b) => Math.hypot(a.x - backLineX, a.z - bz * 0.45) - Math.hypot(b.x - backLineX, b.z - bz * 0.45));

    if (availCover.length > 0) {
      const cover = availCover[0];
      assigned.add(cover.def.id);
      const coverX = ownGoalX + attackDir * Math.max(5.5, backLineDepth - 2.2);
      const coverZ = Math.max(-11.5, Math.min(11.5, bz * 0.36));
      assignments.set(cover.def.id, {
        playerId: cover.def.id,
        role: 'COVER_DEFENDER',
        targetX: coverX,
        targetZ: coverZ,
        sprint: distBallToOwnGoal < 30 || Math.hypot(cover.x - coverX, cover.z - coverZ) > 7,
      });
      this._lockRole(cover.def.id, 'COVER_DEFENDER', simTime);
    }

    // 8. Remaining players: BACK_LINE compactness OR RECOVERY_RUNNER (if caught ahead of ball!)
    const ballShiftZ = bz * (0.28 + tactic.compactness * 0.16);
    for (const d of available()) {
      assigned.add(d.def.id);
      const anchor = getAnchorFn(d);
      const roleStr = d.def.role;
      const isBack = roleStr === 'CB' || roleStr === 'LB' || roleStr === 'RB';
      const isFwd = roleStr === 'ST' || roleStr === 'LW' || roleStr === 'RW';
      const caughtAhead = (d.x - bx) * attackDir > 8.0 && !isFwd;

      let tx: number;
      let tz: number;
      let role: DefensiveRole;
      let sprint = false;

      if (caughtAhead) {
        role = 'RECOVERY_RUNNER';
        tx = ownGoalX + attackDir * Math.max(10, Math.min(ballDepthFromOwn - 3, (anchor.x - ownGoalX) * attackDir));
        tz = anchor.z * (1 - tactic.compactness * 0.25) + ballShiftZ * 0.55;
        sprint = true;
      } else if (isBack) {
        role = 'BACK_LINE';
        tx = backLineX;
        // Shift horizontally toward ball side while preserving compact width
        tz = Math.max(-HALF_H + 3.5, Math.min(HALF_H - 3.5, anchor.z * (0.88 - tactic.compactness * 0.18) + ballShiftZ * 0.45));
        sprint = Math.hypot(d.x - tx, d.z - tz) > 7.5 && distBallToOwnGoal < 38;
      } else {
        role = 'BACK_LINE';
        // Midfielders hold compact midfield block; forwards stay ready for counter-attack without ball-chasing
        const blockOffset = isFwd ? 24.0 : 12.0;
        const desiredDepth = Math.min(72, Math.max(16, backLineDepth + blockOffset));
        tx = ownGoalX + attackDir * desiredDepth;
        tz = Math.max(-HALF_H + 4, Math.min(HALF_H - 4, anchor.z * (0.90 - tactic.compactness * 0.15) + ballShiftZ * 0.4));
        sprint = !isFwd && Math.hypot(d.x - tx, d.z - tz) > 10.0;
      }

      assignments.set(d.def.id, {
        playerId: d.def.id,
        role,
        targetX: Math.max(-HALF_W + 2.5, Math.min(HALF_W - 2.5, tx)),
        targetZ: Math.max(-HALF_H + 2.2, Math.min(HALF_H - 2.2, tz)),
        sprint,
      });
    }

    const plan: TeamDefensivePlan = {
      teamIndex,
      updatedAt: simTime + staggerOffset * 0, // store actual simTime
      pressingTrigger,
      backLineX,
      assignments,
    };
    this.plans[teamIndex] = plan;
    return plan;
  }

  /**
   * Lightweight per-tick target tracking between 12Hz role-recompute ticks so pressers
   * and lane blockers track moving carriers smoothly with zero role churn.
   */
  private _refreshDynamicPositions(plan: TeamDefensivePlan, params: any) {
    const { ball, attackDir, players } = params;
    const ownGoalX = -attackDir * HALF_W;
    const bx = ball.pos.x;
    const bz = ball.pos.z;
    const distBallToOwnGoal = Math.max(1, Math.hypot(bx - ownGoalX, bz));
    const goalVecX = (ownGoalX - bx) / distBallToOwnGoal;
    const goalVecZ = -bz / distBallToOwnGoal;

    for (const a of plan.assignments.values()) {
      if (a.role === 'PRIMARY_PRESSER') {
        const closeDist = distBallToOwnGoal < 26 ? 1.0 : 1.45;
        a.targetX = bx + goalVecX * closeDist;
        a.targetZ = bz + goalVecZ * closeDist;
      } else if (a.role === 'SECONDARY_CONTAIN') {
        const containOffset = distBallToOwnGoal < 24 ? 3.2 : 4.5;
        a.targetX = Math.max(-HALF_W + 2.5, Math.min(HALF_W - 2.5, bx + goalVecX * containOffset));
        a.targetZ = Math.max(-HALF_H + 2.0, Math.min(HALF_H - 2.0, bz + goalVecZ * containOffset - Math.sign(bz || 1) * 1.1));
      } else if (a.role === 'MARKER' && a.markTargetId) {
        const opp = players.find((p: any) => p.def.id === a.markTargetId);
        if (opp) {
          const ogDist = Math.max(1, Math.hypot(ownGoalX - opp.x, -opp.z));
          a.targetX = Math.max(-HALF_W + 2.2, Math.min(HALF_W - 2.2, opp.x + ((ownGoalX - opp.x) / ogDist) * 1.55));
          a.targetZ = Math.max(-HALF_H + 1.8, Math.min(HALF_H - 1.8, opp.z + (-opp.z / ogDist) * 1.55));
        }
      }
    }
  }

  private _lockRole(playerId: string, role: DefensiveRole, simTime: number) {
    const prev = this.roleLockUntil.get(playerId);
    if (!prev || prev.role !== role || prev.until < simTime) {
      this.roleLockUntil.set(playerId, { role, until: simTime + ROLE_HYSTERESIS_SEC });
    }
  }
}

/**
 * Evaluates how many contesting defenders are pressuring a shooter AND actively closing the shooting lane.
 * Used by BallPhysics contextual shot dispersion and shot-blocking logic.
 */
export function computeDefensiveShotPressure(
  shooter: any,
  players: any[],
  goalX: number
): { pressure: number; closestDefenderDist: number; laneBlockerCount: number } {
  let pressure = 0;
  let closest = 99;
  let laneBlockers = 0;

  for (const opp of players) {
    if (opp.teamIndex === shooter.teamIndex || opp.isGK || opp.redCard) continue;
    const d = Math.hypot(opp.x - shooter.x, opp.z - shooter.z);
    if (d < closest) closest = d;

    if (d < 4.8) {
      // Closer defenders exert quadratic physical pressure
      const prox = Math.pow(Math.max(0, 1 - d / 4.8), 1.35);
      // Defenders between shooter and goal exert even higher visual/shot-blocking pressure
      const seg = distToSegment2D(opp.x, opp.z, shooter.x, shooter.z, goalX, 0);
      const inLane = seg.t > 0.02 && seg.t < 0.75 && seg.dist < 1.65;
      if (inLane) laneBlockers++;
      pressure += prox * (inLane ? 1.25 : 0.72);
    }
  }

  return {
    pressure: Math.max(0, Math.min(1, pressure)),
    closestDefenderDist: closest,
    laneBlockerCount: laneBlockers,
  };
}

export type DefendingStyle = 'tactical' | 'legacy';

export interface AssistedContainResult {
  moveX: number;
  moveZ: number;
  faceX: number;
  faceZ: number;
  targetX: number;
  targetZ: number;
  speedCap: number;
  mode: 'CONTAIN_CARRIER' | 'MARK_RUNNER' | 'CLOSE_LOOSE';
  shouldAutoChallenge: boolean;
}

/**
 * FC Online Assisted Containment & Marking (`D` or `C+D` during defense).
 * Donor-adapted from modelence/open-soccer `containTarget`:
 * - Positions the controlled defender on the goal-side / inside-shoulder containment cushion
 *   between the opponent ball carrier and our goal (`1.45 - 2.25 m` standoff).
 * - Blends user manual directional input smoothly so the player retains full micro-positioning
 *   without snapping or teleporting.
 * - In Tactical Defending (default), `shouldAutoChallenge` is strictly `false` (user triggers
 *   `Space` for standing tackle or `A` for slide tackle). In Legacy Assisted Defending mode,
 *   holding `D` within clean reach (`< 1.42 m`) triggers an assisted standing challenge.
 */
export function computeAssistedContainSteering(params: {
  defender: any;
  ball: { pos: { x: number; y: number; z: number }; vel: { x: number; y: number; z: number } };
  ballOwner: any | null;
  opponents: any[];
  ownGoalX: number;
  manualX: number;
  manualZ: number;
  jockeyHeld: boolean;
  sprintHeld: boolean;
  style: DefendingStyle;
}): AssistedContainResult {
  const {
    defender,
    ball,
    ballOwner,
    opponents,
    ownGoalX,
    manualX,
    manualZ,
    jockeyHeld,
    sprintHeld,
    style,
  } = params;

  const hasCarrier = !!(ballOwner && ballOwner.teamIndex !== defender.teamIndex);
  let targetX = ball.pos.x;
  let targetZ = ball.pos.z;
  let faceX = ball.pos.x - defender.x;
  let faceZ = ball.pos.z - defender.z;
  let mode: AssistedContainResult['mode'] = 'CLOSE_LOOSE';

  if (hasCarrier) {
    mode = 'CONTAIN_CARRIER';
    // Lead carrier slightly using their current velocity (0.14s anticipation)
    const cx = ballOwner.x + (ballOwner.vx || 0) * 0.14;
    const cz = ballOwner.z + (ballOwner.vz || 0) * 0.14;
    const dxGoal = ownGoalX - cx;
    const dzGoal = -cz;
    const distGoal = Math.max(1, Math.hypot(dxGoal, dzGoal));
    const gx = dxGoal / distGoal;
    const gz = dzGoal / distGoal;

    // Stand closer inside the shooting zone (< 24m) and slightly looser in midfield
    const standoff = jockeyHeld ? 1.85 : distGoal < 24 ? 1.45 : 2.15;
    // Slight inside-shoulder shade to cut central shooting/cut-in lane
    const insideShadeZ = Math.abs(cz) > 4.5 ? -Math.sign(cz) * 0.42 : 0;

    targetX = Math.max(-HALF_W + 1.4, Math.min(HALF_W - 1.4, cx + gx * standoff));
    targetZ = Math.max(-HALF_H + 1.2, Math.min(HALF_H - 1.2, cz + gz * standoff + insideShadeZ));
    faceX = ballOwner.x - defender.x;
    faceZ = ballOwner.z - defender.z;
  } else {
    // If no opponent carrier (e.g. opponent pass in flight or marking a nearby runner),
    // track nearest threatening opponent runner goal-side unless ball is right nearby.
    const distBall = Math.hypot(ball.pos.x - defender.x, ball.pos.z - defender.z);
    let nearestOpp: any = null;
    let nearestOppDist = 99;
    for (const opp of opponents) {
      if (opp.teamIndex === defender.teamIndex || opp.isGK || opp.redCard) continue;
      const d = Math.hypot(opp.x - defender.x, opp.z - defender.z);
      if (d < nearestOppDist) {
        nearestOppDist = d;
        nearestOpp = opp;
      }
    }
    if (nearestOpp && distBall > 6.0 && nearestOppDist < 9.5) {
      mode = 'MARK_RUNNER';
      const ogDist = Math.max(1, Math.hypot(ownGoalX - nearestOpp.x, -nearestOpp.z));
      targetX = nearestOpp.x + ((ownGoalX - nearestOpp.x) / ogDist) * 1.45;
      targetZ = nearestOpp.z + (-nearestOpp.z / ogDist) * 1.45;
      faceX = ball.pos.x - defender.x;
      faceZ = ball.pos.z - defender.z;
    } else {
      mode = 'CLOSE_LOOSE';
      targetX = ball.pos.x + ball.vel.x * 0.12;
      targetZ = ball.pos.z + ball.vel.z * 0.12;
    }
  }

  const dx = targetX - defender.x;
  const dz = targetZ - defender.z;
  const distToSpot = Math.hypot(dx, dz);
  const autoX = distToSpot > 0.18 ? dx / distToSpot : 0;
  const autoZ = distToSpot > 0.18 ? dz / distToSpot : 0;

  // Blend manual arrows with containment guidance (user keeps 45% authority when steering!)
  const manualMag = Math.hypot(manualX, manualZ);
  let moveX = autoX;
  let moveZ = autoZ;
  if (manualMag > 0.12) {
    moveX = autoX * 0.58 + (manualX / manualMag) * 0.42;
    moveZ = autoZ * 0.58 + (manualZ / manualMag) * 0.42;
    const len = Math.hypot(moveX, moveZ);
    if (len > 0.01) {
      moveX /= len;
      moveZ /= len;
    }
  }

  const baseMax = typeof defender.getMaxSpeed === 'function' ? defender.getMaxSpeed(sprintHeld && !jockeyHeld) : 7.2;
  // Scale speed smoothly down near the containment cushion so the defender mirrors without oscillating!
  const cushionScale = distToSpot < 0.9 ? Math.max(0.28, distToSpot / 0.9) : 1.0;
  const speedCap = (jockeyHeld ? baseMax * 0.78 : baseMax * (sprintHeld ? 0.96 : 0.88)) * cushionScale;

  const distToBall = Math.hypot(ball.pos.x - defender.x, ball.pos.z - defender.z);
  const shouldAutoChallenge =
    style === 'legacy' &&
    hasCarrier &&
    distToBall < 1.42 &&
    (defender.tackleCooldown || 0) <= 0;

  return {
    moveX,
    moveZ,
    faceX,
    faceZ,
    targetX,
    targetZ,
    speedCap,
    mode,
    shouldAutoChallenge,
  };
}

export interface StandingTackleOutcome {
  attempted: boolean;
  wonBall: boolean;
  foul: boolean;
  deflectedLoose: boolean;
  recoveryCooldown: number;
  reason: string;
}

/**
 * Resolves an explicit FC Online `Space` standing tackle attempt.
 * Evaluates reach cone, approach angle, carrier shielding, and defender/attacker attributes
 * with realistic failed-tackle recovery penalty (never teleports or magnetically steals).
 */
export function resolveStandingTackleAttempt(params: {
  defender: any;
  carrier: any | null;
  ballPos: { x: number; y: number; z: number };
  carrierShielding: boolean;
  rng?: () => number;
}): StandingTackleOutcome {
  const { defender, carrier, ballPos, carrierShielding, rng = Math.random } = params;
  const dxBall = ballPos.x - defender.x;
  const dzBall = ballPos.z - defender.z;
  const distToBall = Math.hypot(dxBall, dzBall);

  // Reach envelope: clean standing leg extension ~1.62m horizontally, ball <= 1.25m high
  if (distToBall > 1.72 || ballPos.y > 1.35) {
    return {
      attempted: true,
      wonBall: false,
      foul: false,
      deflectedLoose: false,
      recoveryCooldown: 0.52,
      reason: 'out_of_reach',
    };
  }

  // Loose ball tap: crisp poke/claim
  if (!carrier) {
    return {
      attempted: true,
      wonBall: distToBall <= 1.55,
      foul: false,
      deflectedLoose: distToBall > 1.55,
      recoveryCooldown: 0.30,
      reason: distToBall <= 1.55 ? 'loose_ball_poke_win' : 'loose_ball_reach',
    };
  }

  const defFwdX = Math.sin(defender.rotY);
  const defFwdZ = Math.cos(defender.rotY);
  const toBallDot = distToBall > 0.05 ? (defFwdX * dxBall + defFwdZ * dzBall) / distToBall : 1;

  // Check if tackling from directly behind the carrier (higher foul risk)
  const carFwdX = Math.sin(carrier.rotY);
  const carFwdZ = Math.cos(carrier.rotY);
  const fromCarrierX = defender.x - carrier.x;
  const fromCarrierZ = defender.z - carrier.z;
  const distCarrier = Math.max(0.1, Math.hypot(fromCarrierX, fromCarrierZ));
  const approachDot = (carFwdX * fromCarrierX + carFwdZ * fromCarrierZ) / distCarrier; // < -0.55 means behind
  const fromBehind = approachDot < -0.55;

  const defAttr = defender.def?.attributes || {};
  const carAttr = carrier.def?.attributes || {};
  const tackleSkill = (defAttr.standingTackle ?? 76) / 100;
  const defStrength = (defAttr.strength ?? 76) / 100;
  const carControl = ((carAttr.dribbling ?? 78) * 0.55 + (carAttr.balance ?? 76) * 0.45) / 100;
  const carStrength = (carAttr.strength ?? 75) / 100;

  let winChance =
    0.58 +
    (tackleSkill - carControl) * 0.34 +
    (defStrength - carStrength) * 0.14 +
    Math.max(0, 1.55 - distToBall) * 0.16 +
    Math.max(-0.18, (toBallDot - 0.5) * 0.22);

  if (carrierShielding) winChance -= 0.24;
  if (fromBehind) winChance -= 0.22;
  winChance = Math.max(0.12, Math.min(0.92, winChance));

  const roll = rng();
  if (fromBehind && distToBall > 1.15 && roll > winChance + 0.16) {
    return {
      attempted: true,
      wonBall: false,
      foul: true,
      deflectedLoose: false,
      recoveryCooldown: 0.64,
      reason: 'foul_from_behind',
    };
  }

  if (roll <= winChance) {
    // Clean win: 72% clean takeaway, 28% hard tackle deflection into loose ball!
    const cleanTakeaway = rng() < 0.72;
    return {
      attempted: true,
      wonBall: cleanTakeaway,
      foul: false,
      deflectedLoose: !cleanTakeaway,
      recoveryCooldown: 0.38,
      reason: cleanTakeaway ? 'clean_standing_tackle' : 'tackle_deflection_loose',
    };
  }

  return {
    attempted: true,
    wonBall: false,
    foul: false,
    deflectedLoose: false,
    recoveryCooldown: 0.58,
    reason: carrierShielding ? 'blocked_by_shield' : 'whiffed_standing_tackle',
  };
}

export interface PhysicalContestResult {
  engaged: boolean;
  dispossessed: boolean;
  foul: boolean;
  pushX: number;
  pushZ: number;
}

/**
 * Contextual shoulder-to-shoulder physical contest when holding `Space` alongside an opponent carrier.
 * Applies bounded momentum/balance contest and stamina drain without teleportation or jitter.
 */
export function resolvePhysicalContest(params: {
  defender: any;
  carrier: any | null;
  dt: number;
  carrierShielding: boolean;
  rng?: () => number;
}): PhysicalContestResult {
  const { defender, carrier, dt, carrierShielding, rng = Math.random } = params;
  if (!carrier) {
    return { engaged: false, dispossessed: false, foul: false, pushX: 0, pushZ: 0 };
  }

  const dx = carrier.x - defender.x;
  const dz = carrier.z - defender.z;
  const dist = Math.hypot(dx, dz);
  if (dist > 1.48 || dist < 0.05) {
    return { engaged: false, dispossessed: false, foul: false, pushX: 0, pushZ: 0 };
  }

  const nx = dx / dist;
  const nz = dz / dist;
  const defStr = (defender.def?.attributes?.strength ?? 76) / 100;
  const carStr = (carrier.def?.attributes?.strength ?? 75) / 100;
  const carBal = (carrier.def?.attributes?.balance ?? 76) / 100;
  const leverage = defStr - (carStr * 0.6 + carBal * 0.4) - (carrierShielding ? 0.14 : 0);

  // Bounded shoulder jostle impulse (smooth velocity nudge, never a teleport)
  const pushForce = Math.max(0.8, Math.min(2.8, 1.65 + leverage * 1.4)) * dt;
  defender.stamina = Math.max(0, (defender.stamina ?? 100) - 5.2 * dt);
  carrier.stamina = Math.max(0, (carrier.stamina ?? 100) - 6.0 * dt);

  // Continuous chance per second to knock carrier off-stride and win the ball
  const dispossessRate = Math.max(0.35, Math.min(2.4, 1.15 + leverage * 1.6)) * (dist < 1.05 ? 1.35 : 0.85);
  const dispossessed = rng() < dispossessRate * dt;

  return {
    engaged: true,
    dispossessed,
    foul: false,
    pushX: nx * pushForce,
    pushZ: nz * pushForce,
  };
}
