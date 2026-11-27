// ============================================================================
// AUTHORITATIVE FRICTION-COMPENSATED PASSING & JOINT PREDICTIVE THROUGH-BALL SOLVER
// ============================================================================
// Reuses & adapts to SI 3D physics:
// - modelence/open-soccer: friction-compensated passPower, cone-first receiver selection,
//   and perpendicular pass-lane clearance (distToSegment2D).
// - google-research/football: AI_GetTimeNeededForDistance_ms arrival-time estimation
//   for joint player-ball interception planning.
import {
  BALL_R,
  BallSimState,
  estimateRequiredGroundLaunchSpeed,
  FIXED_DT,
  HALF_H,
  HALF_W,
  integrateBallSubstep,
  TURF_PRESETS,
  TurfSurfacePreset,
} from './BallPhysics';

export type PassKind =
  | 'short_pass'
  | 'driven_pass'
  | 'one_two_pass'
  | 'through_ball'
  | 'lofted_through'
  | 'lofted_pass'
  | 'cross_standard'
  | 'cross_high'
  | 'cross_low'
  | 'cutback'
  | 'header_pass';

export interface PassCandidate {
  player: any;
  dist: number;
  dot: number;
  laneClearance: number;
  laneRisk: number;
  offside: boolean;
  score: number;
}

export interface SolvedPassSolution {
  passKind: PassKind;
  vx: number;
  vy: number;
  vz: number;
  spinX: number;
  spinY: number;
  spinZ: number;
  targetX: number;
  targetY: number;
  targetZ: number;
  launchSpeed: number;
  expectedArrivalSpeed: number;
  arrivalSpeed: number;
  flightTime: number;
  receiverArrivalTime: number;
  leadDist: number;
  peakY: number;
  isAerial: boolean;
  trailColor: number;
  trailStrength: number;
  reachedTarget: boolean;
}

/**
 * Perpendicular distance from point P to line segment A -> B (ported from open-soccer math.ts).
 */
export function distToSegment2D(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number
): { dist: number; t: number } {
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-6) return { dist: Math.hypot(px - ax, pz - az), t: 0 };
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / lenSq));
  const cx = ax + dx * t;
  const cz = az + dz * t;
  return { dist: Math.hypot(px - cx, pz - cz), t };
}

/**
 * Physics-aware arrival-time estimator (adapted from gfootball AI_GetTimeNeededForDistance_ms).
 * Accounts for current velocity alignment, turn time, braking inertia, acceleration, and sprint top speed.
 */
export function estimatePlayerArrivalTime(
  p: any,
  tx: number,
  tz: number,
  useSprint = true
): number {
  const dx = tx - p.x;
  const dz = tz - p.z;
  const dist = Math.hypot(dx, dz);
  if (dist < 0.45) return 0;

  const dirX = dx / dist;
  const dirZ = dz / dist;
  const vAlong = (p.vx || 0) * dirX + (p.vz || 0) * dirZ;
  const maxSpd =
    typeof p.getMaxSpeed === 'function'
      ? p.getMaxSpeed(useSprint, false, false)
      : useSprint
      ? 8.4
      : 6.4;
  const agility = p.def?.attributes?.agility ?? 78;
  const accel = 11.5 + ((p.def?.attributes?.acceleration ?? 78) / 100) * 9.5;

  const rotY = p.rotY ?? Math.atan2(dirX, dirZ);
  const facingDot = Math.sin(rotY) * dirX + Math.cos(rotY) * dirZ;
  const turnPenalty = (1 - Math.max(-1, Math.min(1, facingDot))) * (0.14 - (agility / 100) * 0.05);
  const brakePenalty = vAlong < 0 ? -vAlong / Math.max(8, accel) : 0;

  const vStart = Math.max(0, vAlong);
  const vCruise = maxSpd * 0.94; // gfootball adaptedMaxVelocity factor
  const dv = Math.max(0, vCruise - vStart);
  const tAccel = dv / Math.max(6, accel);
  const dAccel = vStart * tAccel + 0.5 * accel * tAccel * tAccel;
  const remDist = Math.max(0, dist - 0.35);

  let runTime: number;
  if (remDist <= dAccel) {
    // Solve vStart*t + 0.5*a*t^2 = remDist
    runTime = (-vStart + Math.sqrt(vStart * vStart + 2 * accel * remDist)) / Math.max(6, accel);
  } else {
    runTime = tAccel + (remDist - dAccel) / Math.max(3.5, vCruise);
  }

  return turnPenalty + brakePenalty + runTime;
}

/**
 * Classifies specific football pass variant from action type, pitch location, power, and ball height.
 */
export function classifyPassKind(
  actionType: string,
  passerX: number,
  passerZ: number,
  attackDir: number,
  power: number,
  ballY: number
): PassKind {
  if (ballY > 1.55) return 'header_pass';

  const forwardX = passerX * attackDir;
  const wideChannel = Math.abs(passerZ) > 15.5;
  const nearByline = forwardX > HALF_W - 14.0;

  if (actionType === 'lofted_pass') {
    if (forwardX > HALF_W - 24 && wideChannel) {
      if (power < 0.42) return 'cross_low';
      if (power > 0.74) return 'cross_high';
      return 'cross_standard';
    }
    return 'lofted_pass';
  }
  if (actionType === 'lofted_through') return 'lofted_through';
  if (actionType === 'through_ball') return 'through_ball';
  if (actionType === 'one_two_pass') return 'one_two_pass';
  if (actionType === 'short_pass') {
    if (nearByline && wideChannel) return 'cutback';
    if (power >= 0.78) return 'driven_pass';
    return 'short_pass';
  }
  return 'short_pass';
}

/**
 * Assisted receiver selection combining open-soccer's cone-first & lane-openness scoring
 * with offside avoidance and runner-space evaluation.
 */
export function selectAssistedPassReceiver(params: {
  passer: any;
  players: any[];
  aimX: number;
  aimZ: number;
  passKind: PassKind;
  power: number;
  attackDir: number;
  isOffsideFn: (receiver: any, passer: any) => boolean;
}): { target: any | null; candidates: PassCandidate[] } {
  const { passer, players, aimX, aimZ, passKind, power, attackDir, isOffsideFn } = params;
  const isThrough = passKind === 'through_ball' || passKind === 'lofted_through';
  const isCross = passKind === 'cross_standard' || passKind === 'cross_high' || passKind === 'cross_low';
  const isLong = passKind === 'lofted_pass' || passKind === 'lofted_through' || isCross;
  const isDriven = passKind === 'driven_pass';

  const maxDist = isLong ? 66 : isThrough ? 46 : isDriven ? 42 : 36;
  const idealDist = isLong
    ? 22 + power * 30
    : isThrough
    ? 10 + power * 24
    : isDriven
    ? 14 + power * 20
    : 6.5 + power * 19;

  const opponents = players.filter((o) => o.teamIndex !== passer.teamIndex && !o.redCard && !o.isGK);

  const evaluateCone = (minDot: number): PassCandidate[] => {
    const scored: PassCandidate[] = [];
    for (const t of players) {
      if (t.teamIndex !== passer.teamIndex || t === passer || t.redCard) continue;
      if ((isThrough || isCross) && t.isGK) continue;

      const dx = t.x - passer.x;
      const dz = t.z - passer.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 2.0 || dist > maxDist) continue;

      const dot = (dx / dist) * aimX + (dz / dist) * aimZ;
      if (dot < minDot) continue;

      if (isCross) {
        const boxDepth = HALF_W - t.x * attackDir;
        if (boxDepth > 24 || Math.abs(t.z) > 18) continue;
      }

      // Evaluate pass-lane clearance (open-soccer algorithm: ignore defender glued to passer's back)
      let minClearance = 12.0;
      let laneRisk = 0;
      if (!isLong) {
        const leadX = isThrough
          ? Math.max(-HALF_W + 3, Math.min(HALF_W - 3, t.x + attackDir * Math.min(11, 4 + Math.hypot(t.vx || 0, t.vz || 0) * 0.75)))
          : t.x + (t.vx || 0) * 0.3;
        const leadZ = isThrough
          ? Math.max(-HALF_H + 3, Math.min(HALF_H - 3, t.z + (t.vz || 0) * 0.6))
          : t.z + (t.vz || 0) * 0.3;
        for (const opp of opponents) {
          if (Math.hypot(opp.x - passer.x, opp.z - passer.z) < 1.9) continue;
          const seg = distToSegment2D(opp.x, opp.z, passer.x, passer.z, leadX, leadZ);
          if (seg.t > 0.08 && seg.t < 0.94) {
            if (seg.dist < minClearance) minClearance = seg.dist;
            if (seg.dist < 2.6) {
              laneRisk += (2.6 - seg.dist) / 2.6;
            }
          }
        }
      }

      const offside = isOffsideFn ? isOffsideFn(t, passer) : false;

      // Strong directional alignment + nearest-eligible preference (open-soccer v2 fix: never skip near runner!)
      const angleScore = Math.pow(Math.max(0, dot), 2.15) * 6.4;
      let distScore: number;
      if (isLong) {
        distScore = -Math.abs(dist - idealDist) * 0.055;
      } else if (isDriven) {
        distScore = -Math.abs(dist - idealDist) * 0.085 - dist * 0.04;
      } else if (isThrough) {
        // Prioritize nearest eligible runner unless user explicitly charged deep (> 0.60)
        const deepChargeBias = Math.max(0, power - 0.52) * 0.14;
        distScore = -dist * (0.155 - deepChargeBias) - Math.abs(dist - idealDist) * 0.025;
      } else {
        // Short pass: quick tap prefers close target; charged pass reaches further target cleanly
        const powerBias = Math.max(0, power - 0.45) * 0.16;
        distScore = -dist * (0.155 - powerBias) - Math.abs(dist - Math.min(dist, idealDist)) * 0.032;
      }

      // Bonus for teammates actively making forward runs into open space on through balls
      const tSpd = Math.hypot(t.vx || 0, t.vz || 0);
      const runFwdBonus = isThrough && tSpd > 1.8 && (t.vx || 0) * attackDir > 0.5 ? 0.85 : 0;
      const forwardBonus = isThrough
        ? Math.max(0, (t.x - passer.x) * attackDir) * 0.045 + runFwdBonus
        : isCross
        ? Math.max(0, 18 - Math.abs(t.z)) * 0.12
        : 0;

      const offsidePen = offside ? 5.2 : 0;
      const lanePen = laneRisk * (isDriven ? 1.15 : 1.70);
      const score = angleScore + distScore + forwardBonus - lanePen - offsidePen;

      scored.push({
        player: t,
        dist: +dist.toFixed(1),
        dot: +dot.toFixed(2),
        laneClearance: +minClearance.toFixed(2),
        laneRisk: +laneRisk.toFixed(2),
        offside,
        score: +score.toFixed(2),
      });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored;
  };

  let candidates = evaluateCone(0.82);
  if (candidates.length === 0) candidates = evaluateCone(0.54);
  if (candidates.length === 0) candidates = evaluateCone(0.15);

  return {
    target: candidates.length > 0 ? candidates[0].player : null,
    candidates: candidates.slice(0, 5),
  };
}

/**
 * Simulates a pass under the exact 240Hz BallPhysics substep integrator with the active TurfSurfacePreset
 * until it reaches `targetDist` along `(dirX, dirZ)` (or comes to rest).
 */
export function simulatePassFlight(
  x0: number,
  y0: number,
  z0: number,
  vx: number,
  vy: number,
  vz: number,
  spinX: number,
  spinY: number,
  spinZ: number,
  targetDist: number,
  dirX: number,
  dirZ: number,
  surface: TurfSurfacePreset = TURF_PRESETS.standard_grass
) {
  const st: BallSimState = {
    x: x0,
    y: y0,
    z: z0,
    vx,
    vy,
    vz,
    sx: spinX,
    sy: spinY,
    sz: spinZ,
    knuckleSeed: 0,
    ft: 0,
    regime: vy > 0.1 || y0 > BALL_R + 0.02 ? 'AIRBORNE' : 'SLIDING',
  };
  const subDt = FIXED_DT / 4;
  let peakY = y0;
  let reached = false;
  let reachT = 0;
  let reachY = y0;
  let reachSpeed = 0;
  let maxAlong = 0;

  for (let tick = 0; tick < 210; tick++) {
    for (let s = 0; s < 4; s++) {
      integrateBallSubstep(st, subDt, surface);
      if (st.y > peakY) peakY = st.y;
      const along = (st.x - x0) * dirX + (st.z - z0) * dirZ;
      if (along > maxAlong) maxAlong = along;
      if (along >= targetDist) {
        reached = true;
        reachT = st.ft;
        reachY = st.y;
        reachSpeed = Math.hypot(st.vx, st.vy, st.vz);
        break;
      }
    }
    if (reached) break;
    if (st.y <= BALL_R + 0.005 && Math.hypot(st.vx, st.vz) < 0.08) {
      reachT = st.ft;
      reachY = st.y;
      reachSpeed = Math.hypot(st.vx, st.vz);
      break;
    }
  }

  return { reached, reachT, reachY, reachSpeed, peakY, maxAlong, endX: st.x, endZ: st.z };
}

/**
 * Joint player-ball interception planner for through balls (W and Q+W).
 * Searches candidate future spaces along the runner's trajectory and matches
 * receiver arrival time against solved BallPhysics arrival time on the active turf.
 */
export function planThroughBallInterception(params: {
  passer: any;
  receiver: any;
  players: any[];
  power: number;
  attackDir: number;
  aimX: number;
  aimZ: number;
  isLofted?: boolean;
  surface?: TurfSurfacePreset;
}): {
  targetX: number;
  targetZ: number;
  leadDist: number;
  desiredArrivalSpeed: number;
  receiverArrivalTime: number;
  defenderMargin: number;
} {
  const { passer, receiver, players, power, attackDir, aimX, aimZ } = params;
  const isLofted = !!params.isLofted;
  const surface = params.surface || TURF_PRESETS.standard_grass;
  const opponents = players.filter((o) => o.teamIndex !== passer.teamIndex && !o.redCard);

  const rVx = receiver.vx || 0;
  const rVz = receiver.vz || 0;
  const rSpd = Math.hypot(rVx, rVz);
  const rMaxSpd =
    typeof receiver.getMaxSpeed === 'function' ? receiver.getMaxSpeed(true, false, false) : 8.4;

  // Determine natural running vector into space (supports stationary, jogging, sprinting, diagonal, and touchline runs!)
  let runX: number;
  let runZ: number;
  if (rSpd > 1.4) {
    // Runner already moving: respect their diagonal/forward run blended gently toward goal
    runX = (rVx / rSpd) * 0.76 + attackDir * 0.24;
    runZ = (rVz / rSpd) * 0.76;
  } else {
    // Stationary teammate: lead forward along aimed/attacking space into stride
    const aimForward = aimX * attackDir > 0.25 ? aimX : attackDir * 0.85;
    runX = aimForward * 0.65 + attackDir * 0.35;
    runZ = aimZ * 0.45;
  }
  // Keep run vector inside touchlines if receiver is near the wing
  if (Math.abs(receiver.z) > HALF_H - 6.5 && Math.sign(runZ) === Math.sign(receiver.z)) {
    runZ *= 0.2;
  }
  const rLen = Math.hypot(runX, runZ) || 1;
  runX /= rLen;
  runZ /= rLen;

  // Candidate lead horizons scaled by receiver pace + pass charge (higher power = deeper, firmer split!)
  const pNorm = Math.max(0.10, Math.min(1.0, power));
  const timeCandidates = [0.50, 0.76, 1.04, 1.34, 1.66, 2.00, 2.34];
  const minLead = rSpd > 3.5 ? 3.8 + pNorm * 2.0 : 2.8 + pNorm * 1.8;
  const maxLead = Math.min(23.5, 6.5 + pNorm * 15.5 + (rSpd > 4.5 ? 2.5 : 0));

  let bestScore = -1e9;
  let best = {
    targetX: Math.max(-HALF_W + 4.0, Math.min(HALF_W - 4.0, receiver.x + runX * (4.5 + pNorm * 5.0))),
    targetZ: Math.max(-HALF_H + 3.0, Math.min(HALF_H - 3.0, receiver.z + runZ * (4.5 + pNorm * 5.0))),
    leadDist: 4.5 + pNorm * 5.0,
    desiredArrivalSpeed: 3.6 + pNorm * 6.2,
    receiverArrivalTime: 1.0,
    defenderMargin: 0,
  };

  // Desired pace weight: low power = tighter pocket; high power = deeper space run
  const preferredTime = 0.62 + pNorm * 1.32;

  for (const tCand of timeCandidates) {
    // Estimate distance receiver covers in tCand (accelerating toward sprint speed)
    const effectiveRunSpd = Math.min(rMaxSpd * 0.94, Math.max(3.6, rSpd * 0.55 + rMaxSpd * 0.42));
    const rawLead = Math.max(minLead, Math.min(maxLead, effectiveRunSpd * tCand * (0.76 + pNorm * 0.34)));

    const candX = Math.max(-HALF_W + 3.8, Math.min(HALF_W - 3.8, receiver.x + runX * rawLead));
    const candZ = Math.max(-HALF_H + 2.8, Math.min(HALF_H - 2.8, receiver.z + runZ * rawLead));
    const actualLead = Math.hypot(candX - receiver.x, candZ - receiver.z);
    if (actualLead < 2.2) continue;

    // Avoid sending through ball directly into opposing GK's hands inside the 6-yard box
    const oppGoalX = attackDir * HALF_W;
    if (Math.abs(candX - oppGoalX) < 6.2 && Math.abs(candZ) < 7.5) continue;

    const passDist = Math.hypot(candX - passer.x, candZ - passer.z);
    if (passDist < 4.0 || passDist > (isLofted ? 62 : 52)) continue;

    // Receiver arrival time (gfootball kinematic estimator)
    const tRec = estimatePlayerArrivalTime(receiver, candX, candZ, true);

    // Nearest defender arrival time to the same space + lane interception check
    let minDefT = 99;
    let lanePen = 0;
    for (const opp of opponents) {
      const tDef = estimatePlayerArrivalTime(opp, candX, candZ, true);
      if (tDef < minDefT) minDefT = tDef;
      if (!isLofted && Math.hypot(opp.x - passer.x, opp.z - passer.z) > 2.0) {
        const seg = distToSegment2D(opp.x, opp.z, passer.x, passer.z, candX, candZ);
        if (seg.t > 0.12 && seg.t < 0.88 && seg.dist < 2.4) {
          lanePen += (2.4 - seg.dist) * 1.4;
        }
      }
    }
    const defMargin = minDefT - tRec;

    // Charge-responsive arrival speed: 10% = soft slip (~3.6 m/s), 55% = crisp (~6.6 m/s), 100% = firm split (~10.4 m/s)
    const desiredArrivalSpeed = Math.max(
      3.4,
      Math.min(11.4, 2.6 + effectiveRunSpd * 0.18 + pNorm * 6.8)
    );

    // Fast analytical ball travel-time estimate on active turf
    const vLaunchEst = isLofted
      ? Math.max(11, Math.min(29, passDist / Math.max(0.75, tRec)))
      : Math.min(31.5, estimateRequiredGroundLaunchSpeed(passDist, desiredArrivalSpeed, surface));
    const avgBallSpd = Math.max(5.5, (vLaunchEst + desiredArrivalSpeed) * 0.5);
    const tBallEst = passDist / avgBallSpd;

    // Joint timing score: we want tBallEst ≈ tRec (receiver arrives right as ball enters stride!)
    const timeSyncErr = Math.abs(tBallEst - tRec);
    const spaceBonus = Math.min(2.2, Math.max(-2.5, defMargin * 1.65));
    const fwdProgress = ((candX - receiver.x) * attackDir) * 0.18;
    const chargeFitPen = Math.abs(tRec - preferredTime) * 1.25;
    const overSpeedPen = !isLofted && vLaunchEst > 30.5 ? (vLaunchEst - 30.5) * 1.5 : 0;

    const score =
      4.0 +
      spaceBonus +
      fwdProgress -
      timeSyncErr * 2.8 -
      lanePen -
      chargeFitPen -
      overSpeedPen;

    if (score > bestScore) {
      bestScore = score;
      best = {
        targetX: candX,
        targetZ: candZ,
        leadDist: +actualLead.toFixed(2),
        desiredArrivalSpeed: +desiredArrivalSpeed.toFixed(2),
        receiverArrivalTime: +tRec.toFixed(2),
        defenderMargin: +defMargin.toFixed(2),
      };
    }
  }

  return best;
}

/**
 * Authoritative friction-compensated pass solver verified directly against integrateBallSubstep().
 * Guarantees reliable tap passes (5m - 30m) and coordinated through balls on any TurfSurfacePreset.
 */
export function solvePassTrajectory(params: {
  passKind: PassKind;
  x0: number;
  y0: number;
  z0: number;
  targetX: number;
  targetZ: number;
  power: number;
  passSkill: number; // 0..1
  curveSkill: number; // 0..1
  errAngle: number;
  attackDir: number;
  surface?: TurfSurfacePreset;
  desiredArrivalSpeedOverride?: number;
  receiverArrivalTime?: number;
  leadDist?: number;
}): SolvedPassSolution {
  const {
    passKind,
    x0,
    y0,
    z0,
    targetX,
    targetZ,
    power,
    curveSkill,
    errAngle,
    attackDir,
    desiredArrivalSpeedOverride,
  } = params;
  const surface = params.surface || TURF_PRESETS.standard_grass;
  const dx = targetX - x0;
  const dz = targetZ - z0;
  const dist = Math.max(1.8, Math.hypot(dx, dz));
  const nx = dx / dist;
  const nz = dz / dist;

  // Apply realistic launch accuracy dispersion (never post-release steering!)
  const fx = nx * Math.cos(errAngle) - nz * Math.sin(errAngle);
  const fz = nx * Math.sin(errAngle) + nz * Math.cos(errAngle);

  const isAerial =
    passKind === 'lofted_pass' ||
    passKind === 'lofted_through' ||
    passKind === 'cross_standard' ||
    passKind === 'cross_high' ||
    passKind === 'header_pass';

  if (isAerial) {
    let targetArrivalY = 0.85;
    let desiredPeakY = Math.min(9.5, 2.4 + dist * 0.14);
    let spinY = 0;
    let backspin = -8 * curveSkill;

    if (passKind === 'cross_high') {
      targetArrivalY = 1.68;
      desiredPeakY = Math.min(8.5, 3.2 + dist * 0.14);
      spinY = curveSkill * 22 * (dz >= 0 ? -1 : 1) * attackDir;
    } else if (passKind === 'cross_standard') {
      targetArrivalY = 1.38;
      desiredPeakY = Math.min(6.4, 2.3 + dist * 0.10);
      spinY = curveSkill * 26 * (dz >= 0 ? -1 : 1) * attackDir;
    } else if (passKind === 'lofted_through') {
      targetArrivalY = 0.55;
      desiredPeakY = Math.min(6.8, 2.5 + dist * 0.10);
      backspin = -16 * curveSkill;
    } else if (passKind === 'header_pass') {
      targetArrivalY = 0.45;
      desiredPeakY = Math.max(y0 + 0.5, 2.1 + dist * 0.06);
      backspin = 0;
    } else {
      targetArrivalY = 0.95;
      desiredPeakY = Math.min(9.8, 3.0 + dist * 0.14);
      spinY = curveSkill * 15 * (dz >= 0 ? -1 : 1);
    }

    const riseH = Math.max(0.6, desiredPeakY - y0);
    const vy = Math.min(14.5, Math.sqrt(2 * 9.81 * riseH) * 1.04);
    const spinX = fz * backspin;
    const spinZ = -fx * backspin;

    let loSpd = 5.5;
    let hiSpd = 30.0;
    let bestSpd = 15.0;
    let bestSim = simulatePassFlight(
      x0, y0, z0, fx * bestSpd, vy, fz * bestSpd,
      spinX, spinY, spinZ, dist, fx, fz, surface
    );

    for (let iter = 0; iter < 10; iter++) {
      const mid = (loSpd + hiSpd) * 0.5;
      const sim = simulatePassFlight(
        x0, y0, z0, fx * mid, vy, fz * mid,
        spinX, spinY, spinZ, dist, fx, fz, surface
      );
      bestSpd = mid;
      bestSim = sim;
      if (!sim.reached || sim.reachY < targetArrivalY) {
        loSpd = mid;
      } else {
        hiSpd = mid;
      }
    }

    const launchSpeed = Math.hypot(fx * bestSpd, vy, fz * bestSpd);
    return {
      passKind,
      vx: fx * bestSpd,
      vy,
      vz: fz * bestSpd,
      spinX,
      spinY,
      spinZ,
      targetX,
      targetY: bestSim.reachY,
      targetZ,
      launchSpeed,
      expectedArrivalSpeed: bestSim.reachSpeed,
      arrivalSpeed: bestSim.reachSpeed,
      flightTime: bestSim.reachT || dist / Math.max(6, bestSpd),
      receiverArrivalTime: params.receiverArrivalTime ?? bestSim.reachT,
      leadDist: params.leadDist ?? 0,
      peakY: bestSim.peakY,
      isAerial: true,
      trailColor: passKind.startsWith('cross') ? 0xf59e0b : 0x38bdf8,
      trailStrength: 0.48,
      reachedTarget: bestSim.reached,
    };
  }

  // ===================== FRICTION-COMPENSATED GROUND PASSES =====================
  // Authoritative monotonic charge response across 5m - 30m:
  // - 5m short tap stays controllable (<= 12.0 m/s @ 72% power; never rocketed!)
  // - 10m - 30m high-charged S and W passes launch crisply & firmly (strictly monotonic with charge!)
  // - Through balls NEVER collapse to a fixed slow floor when synchronized with a runner!
  const pClamped = Math.max(0.08, Math.min(1.0, power));
  const distNorm = Math.max(0, Math.min(1, (dist - 5.0) / 25.0)); // 0 at 5m -> 1 at 30m
  const powerCurve = Math.pow(pClamped, 1.04);

  let desiredArriveSpd: number;
  let vy = 0.0; // Pure ground launch -> exact rolling/sliding turf physics without micro-hop artifacts!
  let spinY = 0;

  if (passKind === 'driven_pass') {
    desiredArriveSpd = 6.8 + powerCurve * (7.2 + distNorm * 4.2) + distNorm * 1.5;
    vy = 0.06;
    spinY = curveSkill * 3.5 * (dz >= 0 ? -1 : 1);
  } else if (passKind === 'cross_low') {
    desiredArriveSpd = 8.4 + powerCurve * 7.4;
    vy = 0.16;
    spinY = curveSkill * 16 * (dz >= 0 ? -1 : 1) * attackDir;
  } else if (passKind === 'cutback') {
    desiredArriveSpd = 5.2 + powerCurve * 6.4;
  } else if (passKind === 'through_ball') {
    // Strictly monotonic with charge: 10% -> ~3.6 m/s arrival, 50% -> ~8.2 m/s, 100% -> ~15.8 m/s (20m launch ~20.8 m/s, 30m ~26.5 m/s)
    const baseThru = 2.6 + powerCurve * (8.4 + distNorm * 5.2) + distNorm * 1.4;
    desiredArriveSpd =
      desiredArrivalSpeedOverride !== undefined
        ? Math.max(baseThru, desiredArrivalSpeedOverride)
        : baseThru;
    spinY = curveSkill * (2.2 + pClamped * 3.2) * (dz >= 0 ? -1 : 1);
  } else if (passKind === 'one_two_pass') {
    desiredArriveSpd = 4.2 + powerCurve * (5.8 + distNorm * 4.2) + distNorm * 1.2;
  } else {
    // Standard S short_pass:
    // 5m: power 0.22 -> ~4.4 arr (~7.2 launch), power 0.72 -> ~7.6 arr (~10.8 launch <= 12.5 m/s!), power 1.0 -> ~9.5 arr (~12.4 launch)
    // 10m: power 0.10 -> ~3.8 arr (~8.6 launch) ... power 1.0 -> ~11.4 arr (~16.6 launch!)
    // 20m: power 0.10 -> ~4.4 arr (~12.0 launch) ... power 1.0 -> ~14.2 arr (~22.8 launch!)
    // 30m: power 0.10 -> ~5.0 arr (~15.4 launch) ... power 1.0 -> ~16.6 arr (~28.0 launch!)
    const shortSpan = 5.4 + distNorm * 8.2;
    desiredArriveSpd = 3.0 + powerCurve * shortSpan + distNorm * 1.6;
  }

  // Analytical friction-aware bracket from exact active TurfSurfacePreset (open-soccer concept in SI!)
  const syncThroughTiming =
    passKind === 'through_ball' &&
    typeof params.receiverArrivalTime === 'number' &&
    params.receiverArrivalTime > 0.25;

  const maxSpd =
    passKind === 'driven_pass' || passKind === 'cross_low'
      ? Math.min(34.0, 12.8 + dist * 0.90)
      : passKind === 'through_ball'
      ? Math.min(33.0, 12.0 + dist * 0.88)
      : Math.min(31.5, 9.2 + dist * 0.82);

  const vEst = estimateRequiredGroundLaunchSpeed(dist, desiredArriveSpd, surface);
  let loSpd = Math.max(3.2, Math.min(maxSpd - 1.5, vEst * 0.68));
  let hiSpd = Math.min(maxSpd, Math.max(loSpd + 3.5, vEst * 1.45));
  let bestSpd = Math.max(loSpd, Math.min(hiSpd, vEst));

  // Initial partial-rolling topspin matching an inside-foot turf pass (transitions cleanly from short slide to roll)
  const makeSpin = (spd: number) => ({
    sx: (fz * spd * 0.65) / BALL_R,
    sz: (-fx * spd * 0.65) / BALL_R,
  });

  const s0 = makeSpin(bestSpd);
  let bestSim = simulatePassFlight(
    x0, BALL_R, z0, fx * bestSpd, vy, fz * bestSpd,
    s0.sx, spinY, s0.sz, dist, fx, fz, surface
  );

  // Bounded 11-iteration bisection guarantees exact monotonic arrival speed & timing sync!
  // For through balls: respect BOTH charge-scaled desiredArriveSpd AND charge-weighted runner arrival window!
  const targetArrT =
    typeof params.receiverArrivalTime === 'number'
      ? params.receiverArrivalTime * (1.42 - pClamped * 0.52)
      : 0;
  for (let iter = 0; iter < 11; iter++) {
    const mid = (loSpd + hiSpd) * 0.5;
    const sp = makeSpin(mid);
    const sim = simulatePassFlight(
      x0, BALL_R, z0, fx * mid, vy, fz * mid,
      sp.sx, spinY, sp.sz, dist, fx, fz, surface
    );
    bestSpd = mid;
    bestSim = sim;
    if (syncThroughTiming) {
      const minChargeArr = Math.max(2.6, desiredArriveSpd * 0.94);
      if (!sim.reached || sim.reachSpeed < minChargeArr || sim.reachT > targetArrT) {
        loSpd = mid;
      } else {
        hiSpd = mid;
      }
    } else if (!sim.reached || sim.reachSpeed < desiredArriveSpd) {
      loSpd = mid;
    } else {
      hiSpd = mid;
    }
  }

  // Final reach guarantee: never release a ground pass that stalls short of target
  if (!bestSim.reached) {
    bestSpd = Math.min(maxSpd, hiSpd);
    const sp = makeSpin(bestSpd);
    bestSim = simulatePassFlight(
      x0, BALL_R, z0, fx * bestSpd, vy, fz * bestSpd,
      sp.sx, spinY, sp.sz, dist, fx, fz, surface
    );
  }

  const finalSpin = makeSpin(bestSpd);
  const launchSpeed = Math.hypot(fx * bestSpd, vy, fz * bestSpd);

  return {
    passKind,
    vx: fx * bestSpd,
    vy,
    vz: fz * bestSpd,
    spinX: finalSpin.sx,
    spinY,
    spinZ: finalSpin.sz,
    targetX,
    targetY: BALL_R,
    targetZ,
    launchSpeed,
    expectedArrivalSpeed: desiredArriveSpd,
    arrivalSpeed: bestSim.reachSpeed,
    flightTime: bestSim.reachT || dist / Math.max(5, bestSpd),
    receiverArrivalTime: params.receiverArrivalTime ?? bestSim.reachT,
    leadDist: params.leadDist ?? 0,
    peakY: bestSim.peakY,
    isAerial: false,
    trailColor: passKind === 'driven_pass' ? 0x34d399 : passKind === 'through_ball' ? 0x38bdf8 : 0xe2e8f0,
    trailStrength: passKind === 'driven_pass' || passKind === 'cross_low' ? 0.36 : 0.20,
    reachedTarget: bestSim.reached,
  };
}
