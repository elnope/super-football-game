import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BallPhysics,
  BALL_R,
  FIXED_DT,
  GOAL_W,
  HALF_W,
  computeContextualShotDispersion,
  createSeededRng,
  solveBallisticShot,
} from '../physics/BallPhysics';
import { GoalNetSystem } from '../physics/GoalNetPhysics';
import { classifyTouchZone, resolveFirstTouch } from '../physics/FirstTouch';
import {
  classifyPassKind,
  selectAssistedPassReceiver,
  solvePassTrajectory,
} from '../physics/PassSolver';
import {
  checkGKPhysicalContact,
  computeGKPositioningTarget,
  getGKDifficultyProfile,
  resolveGKSaveOutcome,
  updatePredictiveGoalkeeper,
} from '../ai/GoalkeeperAI';
import {
  CoordinatedDefensiveAI,
  computeDefensiveShotPressure,
} from '../ai/DefensiveAI';
import { ControlSelectionManager } from './ControlSelection';

function makePlayer(overrides: Record<string, any> = {}) {
  const isGK = Boolean(overrides.isGK);
  const pid = overrides.id ?? 'p0';
  const roleStr = overrides.role ?? overrides.pos ?? (isGK ? 'GK' : 'CM');
  return {
    teamIndex: overrides.teamIndex ?? 0,
    isGK,
    x: overrides.x ?? 0,
    z: overrides.z ?? 0,
    vx: overrides.vx ?? 0,
    vz: overrides.vz ?? 0,
    rotY: overrides.rotY ?? 0,
    speed: overrides.speed ?? 0,
    stamina: overrides.stamina ?? 92,
    redCard: false,
    stunTimer: 0,
    animState: overrides.animState ?? 'idle',
    animTimer: 0,
    setAnim(state: string, dur = 0.4) {
      this.animState = state;
      this.animTimer = dur;
    },
    actionLock: 0,
    tackleCooldown: 0,
    isJumping: false,
    gkState: isGK ? 'IDLE' : undefined,
    gkDivePlan: null,
    gkDiveTimer: 0,
    gkDiveDuration: 0.72,
    gkDivePeakTime: 0.25,
    gkDiveTargetY: 1.0,
    gkDiveTargetX: overrides.x ?? (overrides.teamIndex === 1 ? HALF_W - 1.2 : -HALF_W + 1.2),
    gkDiveTargetZ: 0,
    gkDiveVz: 0,
    gkDiveVx: 0,
    gkDiveLocalSide: 0,
    gkAnimName: 'IDLE',
    gkAnimStartTime: 0,
    gkAnimTime: 0,
    gkAnimDuration: 0.5,
    gkReach: 1.95,
    gkReactionDelay: 0,
    gkReactTimer: 0,
    gkPendingPlan: null,
    gkSaveType: 'LOW_SAVE',
    gkRecoveryTimer: 0,
    gkHasTouchedBall: false,
    gkDebugTarget: null,
    def: {
      id: pid,
      name: overrides.name ?? 'Test Player',
      role: roleStr,
      pos: roleStr,
      foot: overrides.foot ?? 'R',
      attributes: {
        pace: 80,
        acceleration: 80,
        stamina: 82,
        dribbling: 82,
        ballControl: 83,
        shortPass: 82,
        longPass: 80,
        finishing: 82,
        shotPower: 83,
        curve: 82,
        tackling: 78,
        interceptions: 78,
        strength: 76,
        balance: 80,
        agility: 80,
        reactions: 82,
        gkDiving: 84,
        gkHandling: 83,
        gkReflexes: 85,
        gkPositioning: 84,
        ...(overrides.attributes || {}),
      },
    },
    ...overrides,
  };
}

function simpleSteer(p: any, tx: number, tz: number, sprint: boolean) {
  const dx = tx - p.x;
  const dz = tz - p.z;
  const d = Math.hypot(dx, dz);
  if (d < 0.05) {
    p.vx *= 0.7;
    p.vz *= 0.7;
    return;
  }
  const spd = sprint ? 6.4 : 4.2;
  p.vx = (dx / d) * Math.min(spd, d / FIXED_DT);
  p.vz = (dz / d) * Math.min(spd, d / FIXED_DT);
  p.x += p.vx * FIXED_DT;
  p.z += p.vz * FIXED_DT;
}

function lerpAngle(a: number, b: number, t: number) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

interface ShotScenarioConfig {
  name: string;
  count: number;
  x: number;
  z: number;
  power: number;
  shotType: string;
  aimDirZ: number;
  vx?: number;
  vz?: number;
  stamina?: number;
  weakFoot?: boolean;
  bodyAngleOffset?: number;
  finishing?: number;
  shotPower?: number;
  defenders?: Array<{ x: number; z: number }>;
  difficulty?: string;
  gkStartX?: number;
}

function runShotBatch(cfg: ShotScenarioConfig, seed: number) {
  const rng = createSeededRng(seed);
  const saveRng = createSeededRng(seed + 7919);
  const diff = cfg.difficulty || 'professional';
  const counts = {
    total: cfg.count,
    goals: 0,
    gkCatch: 0,
    gkParry: 0,
    gkTipOver: 0,
    gkRebound: 0,
    blocked: 0,
    postOrBar: 0,
    offTarget: 0,
    onTarget: 0,
  };

  const goalX = HALF_W;
  for (let i = 0; i < cfg.count; i++) {
    const ball = new BallPhysics();
    ball.pos = { x: cfg.x, y: BALL_R, z: cfg.z };
    ball.vel = { x: 0, y: 0, z: 0 };

    const gkX = cfg.gkStartX ?? (HALF_W - 2.1);
    const gk = makePlayer({
      id: 'away_gk',
      teamIndex: 1,
      isGK: true,
      x: gkX,
      z: Math.max(-2.1, Math.min(2.1, cfg.z * 0.22)),
      rotY: -Math.PI / 2,
      gkDiveTargetX: gkX,
    });

    const defenders = (cfg.defenders || []).map((d, idx) =>
      makePlayer({
        id: `away_def_${idx}`,
        teamIndex: 1,
        x: d.x,
        z: d.z,
        role: 'CB',
      })
    );

    const shooter = makePlayer({
      id: 'home_st',
      teamIndex: 0,
      role: 'ST',
      x: cfg.x - 0.35,
      z: cfg.z,
      vx: cfg.vx ?? 0,
      vz: cfg.vz ?? 0,
      stamina: cfg.stamina ?? 92,
      foot: cfg.weakFoot ? 'L' : 'R',
      attributes: {
        finishing: cfg.finishing ?? 82,
        shotPower: cfg.shotPower ?? 82,
        curve: 82,
        balance: 80,
      },
    });
    const toGoalAngle = Math.atan2(goalX - shooter.x, -shooter.z);
    shooter.rotY = toGoalAngle + (cfg.bodyAngleOffset ?? 0);

    const players = [shooter, gk, ...defenders];
    let resolved = false;

    const engine: any = {
      ball,
      ballOwnerId: null,
      passReceiverId: null,
      players,
      difficulty: diff,
      simTime: 0,
      homeAttackDir: 1,
      ai: {
        checkGKPhysicalContact: (p: any, st: any, eng: any, prev: any) =>
          checkGKPhysicalContact(p, st, eng, prev),
      },
      getAttackDir: (ti: number) => (ti === 0 ? 1 : -1),
      getPlayerById: (id: string | null) => players.find((p) => p.def.id === id) || null,
      _lerpAngle: lerpAngle,
      _resolveGKContact: (p: any, hit: any) => {
        if (resolved) return;
        counts.onTarget++;
        const save = resolveGKSaveOutcome(p, ball, hit, -1, diff, saveRng);
        if (save.outcome === 'CATCH') counts.gkCatch++;
        else if (save.outcome === 'TIP_OVER') counts.gkTipOver++;
        else if (save.outcome === 'PARRY_WIDE') counts.gkParry++;
        else counts.gkRebound++;
        resolved = true;
      },
      _resolveOutfieldBallContact: (p: any) => {
        if (resolved || p.teamIndex === 0) return;
        const ft = resolveFirstTouch({
          ballPos: ball.pos,
          ballVel: ball.vel,
          player: p,
          isIntendedReceiver: false,
          isShotDeflection: true,
          pressure: 0.6,
          desiredDir: null,
          sprinting: false,
          rng: saveRng,
        });
        ball.vel = ft.outVel;
        counts.blocked++;
        resolved = true;
      },
    };

    // Position GK using real angle-bisector positioning before shot is struck
    if (cfg.gkStartX === undefined) {
      const posTarget = computeGKPositioningTarget(gk, engine);
      gk.x = posTarget.targetX;
      gk.z = posTarget.targetZ;
      gk.gkDiveTargetX = gk.x;
      gk.gkDiveTargetZ = gk.z;
    }

    const pressureInfo = computeDefensiveShotPressure(shooter, defenders, goalX);
    const disp = computeContextualShotDispersion({
      shooterX: cfg.x,
      shooterZ: cfg.z,
      goalX,
      attackDir: 1,
      aimDirZ: cfg.aimDirZ,
      power: cfg.power,
      shotType: cfg.shotType,
      finishing: cfg.finishing ?? 82,
      shotPower: cfg.shotPower ?? 82,
      balance: 80,
      bodyAlignment: Math.cos(cfg.bodyAngleOffset ?? 0),
      usingWeakFoot: Boolean(cfg.weakFoot),
      sprintSpeed: Math.hypot(cfg.vx ?? 0, cfg.vz ?? 0),
      stamina: cfg.stamina ?? 92,
      defensivePressure: pressureInfo.pressure,
      ballHeight: BALL_R,
      incomingBallSpeed: 1.5,
      prepTime: 0.45,
      isHeader: cfg.shotType === 'header',
      rng,
    });

    const knuckleSeed = cfg.shotType === 'knuckleball' ? 1.0 + rng() * 100 : 0;
    const curlSign = cfg.aimDirZ >= 0 ? -1 : 1;

    const solved = solveBallisticShot({
      x0: cfg.x,
      y0: BALL_R,
      z0: cfg.z,
      goalX,
      aimZ: disp.aimZ,
      attackDir: 1,
      power: cfg.power,
      shotType: cfg.shotType,
      shotPowerAttr: cfg.shotPower ?? 82,
      curveAttr: 82,
      curlSign,
      errAngle: disp.errAngle,
      errElevY: disp.errElevY,
      knuckleSeed,
    });

    ball.kick(
      solved.vx,
      solved.vy,
      solved.vz,
      solved.spinX,
      solved.spinY,
      solved.spinZ,
      shooter,
      knuckleSeed,
      0xe2e8f0,
      0.8,
      'shot'
    );

    let hitPost = false;

    for (let tick = 0; tick < 160 && !resolved; tick++) {
      engine.simTime += FIXED_DT;
      updatePredictiveGoalkeeper(gk, engine, false, simpleSteer, () => {});
      if (gk.gkState === 'DIVING') {
        gk.x += (gk.gkDiveVx || 0) * FIXED_DT;
        gk.z += (gk.gkDiveVz || 0) * FIXED_DT;
      }

      ball.step(
        FIXED_DT,
        players,
        null,
        engine,
        () => {
          if (!resolved) {
            counts.onTarget++;
            counts.goals++;
            resolved = true;
          }
        },
        () => {
          if (!resolved) {
            if (hitPost) counts.postOrBar++;
            else counts.offTarget++;
            resolved = true;
          }
        },
        { simTime: engine.simTime }
      );
      if (ball.lastCollisionEvent === 'goalpost_rebound' || ball.lastCollisionEvent === 'crossbar_rebound') {
        hitPost = true;
      }
    }

    if (!resolved) {
      if (hitPost) counts.postOrBar++;
      else counts.offTarget++;
    }
  }

  return counts;
}

test('1. Shooting outcome distribution across 11 realistic scenarios is physically grounded (not auto-goals)', () => {
  const scenarios: ShotScenarioConfig[] = [
    { name: 'Close unpressured (11m)', count: 60, x: HALF_W - 11, z: 1.5, power: 0.62, shotType: 'normal_shot', aimDirZ: -0.95 },
    { name: 'Close pressured (11m)', count: 60, x: HALF_W - 11, z: 1.5, power: 0.62, shotType: 'normal_shot', aimDirZ: -0.95, defenders: [{ x: HALF_W - 9.2, z: 0.6 }] },
    { name: 'Medium central (19m)', count: 60, x: HALF_W - 19, z: 0.5, power: 0.65, shotType: 'normal_shot', aimDirZ: 0.75 },
    { name: 'Long range (29m)', count: 60, x: HALF_W - 29, z: 2.0, power: 0.80, shotType: 'power_shot', aimDirZ: 0.6 },
    { name: 'Weak-foot shot (17m)', count: 60, x: HALF_W - 17, z: -2.0, power: 0.65, shotType: 'normal_shot', aimDirZ: 0.7, weakFoot: true },
    { name: 'Sprinting full speed (18m)', count: 60, x: HALF_W - 18, z: 3.0, power: 0.68, shotType: 'normal_shot', aimDirZ: -0.6, vx: 7.4, vz: 2.2 },
    { name: 'Tight wide angle (13m, z=11)', count: 60, x: HALF_W - 13, z: 11.0, power: 0.62, shotType: 'normal_shot', aimDirZ: -0.5 },
    { name: 'Max-power blast (20m)', count: 60, x: HALF_W - 20, z: 0.0, power: 0.96, shotType: 'power_shot', aimDirZ: 0.8 },
    { name: 'Finesse curler (17m)', count: 60, x: HALF_W - 17, z: 4.5, power: 0.58, shotType: 'finesse_shot', aimDirZ: -0.8 },
    { name: 'Knuckleball (24m)', count: 60, x: HALF_W - 24, z: 0.0, power: 0.78, shotType: 'knuckleball_shot', aimDirZ: 0.4 },
    { name: '1v1 vs rushing GK (13m)', count: 60, x: HALF_W - 13, z: 1.8, power: 0.58, shotType: 'low_driven_shot', aimDirZ: -0.95, gkStartX: HALF_W - 7.5 },
  ];

  let totalShots = 0;
  let totalGoals = 0;
  let totalSaves = 0;
  let totalOffTarget = 0;
  let totalBlocked = 0;

  const summary: Record<string, any> = {};
  for (let i = 0; i < scenarios.length; i++) {
    const res = runShotBatch(scenarios[i], 202601 + i * 97);
    const saves = res.gkCatch + res.gkParry + res.gkTipOver + res.gkRebound;
    totalShots += res.total;
    totalGoals += res.goals;
    totalSaves += saves;
    totalOffTarget += res.offTarget + res.postOrBar;
    totalBlocked += res.blocked;
    summary[scenarios[i].name] = {
      goalPct: +((res.goals / res.total) * 100).toFixed(1),
      savePct: +((saves / res.total) * 100).toFixed(1),
      blockPct: +((res.blocked / res.total) * 100).toFixed(1),
      missPct: +(((res.offTarget + res.postOrBar) / res.total) * 100).toFixed(1),
      catch: res.gkCatch,
      parry: res.gkParry + res.gkTipOver,
      rebound: res.gkRebound,
    };
  }

  console.log('[SHOOTING_BATCH_SUMMARY]', JSON.stringify(summary));

  const overallGoalRate = totalGoals / totalShots;
  const overallSaveRate = totalSaves / totalShots;
  const overallMissRate = totalOffTarget / totalShots;
  console.log('[SHOOTING_OVERALL]', JSON.stringify({
    totalShots,
    goalPct: +(overallGoalRate * 100).toFixed(1),
    savePct: +(overallSaveRate * 100).toFixed(1),
    blockPct: +((totalBlocked / totalShots) * 100).toFixed(1),
    missPct: +(overallMissRate * 100).toFixed(1),
  }));

  // Overall conversion must be realistic — no longer 80-95% automatic goals!
  assert.ok(overallGoalRate >= 0.08 && overallGoalRate <= 0.48, `Overall goal rate should be realistic (8-48%), got ${(overallGoalRate * 100).toFixed(1)}%`);
  // GKs must save a meaningful share of shots across the batch
  assert.ok(overallSaveRate >= 0.20, `Overall GK save rate should be >= 20%, got ${(overallSaveRate * 100).toFixed(1)}%`);
  // Realistic misses/high/wide must happen across pressured/long/max-power shots
  assert.ok(overallMissRate >= 0.15, `Overall off-target/woodwork rate should be >= 15%, got ${(overallMissRate * 100).toFixed(1)}%`);
  // Close unpressured must convert meaningfully more often than long range
  assert.ok(
    summary['Close unpressured (11m)'].goalPct > summary['Long range (29m)'].goalPct,
    `Close unpressured (${summary['Close unpressured (11m)'].goalPct}%) should beat long range (${summary['Long range (29m)'].goalPct}%)`
  );
  // Pressured close shot must experience defender blocks or lower conversion than unpressured close shot
  assert.ok(
    summary['Close pressured (11m)'].blockPct > 0 ||
      summary['Close pressured (11m)'].goalPct < summary['Close unpressured (11m)'].goalPct,
    'Pressured close shots should suffer blocks or lower conversion than unpressured shots'
  );
  // Max-power blast must spray off-target more often than composed close finish
  assert.ok(
    summary['Max-power blast (20m)'].missPct > summary['Close unpressured (11m)'].missPct,
    'Max-power shots should spray off-target more often than composed close finishes'
  );
});

test('2. Goalkeeper difficulty scaling (amateur < professional < legend) and wide parry safety', () => {
  const amat = getGKDifficultyProfile('amateur');
  const pro = getGKDifficultyProfile('professional');
  const leg = getGKDifficultyProfile('legend');

  assert.ok(amat.reactionDelay > pro.reactionDelay && pro.reactionDelay > leg.reactionDelay);
  assert.ok(amat.diveSpeedScale < pro.diveSpeedScale && pro.diveSpeedScale < leg.diveSpeedScale);

  const amatRes = runShotBatch(
    { name: 'Amat bench', count: 50, x: HALF_W - 16, z: 1.5, power: 0.62, shotType: 'normal_shot', aimDirZ: 0.72, difficulty: 'amateur' },
    9911
  );
  const proRes = runShotBatch(
    { name: 'Pro bench', count: 50, x: HALF_W - 16, z: 1.5, power: 0.62, shotType: 'normal_shot', aimDirZ: 0.72, difficulty: 'professional' },
    9911
  );
  const legRes = runShotBatch(
    { name: 'Legend bench', count: 50, x: HALF_W - 16, z: 1.5, power: 0.62, shotType: 'normal_shot', aimDirZ: 0.72, difficulty: 'legend' },
    9911
  );
  const amatSaves = amatRes.gkCatch + amatRes.gkParry + amatRes.gkTipOver + amatRes.gkRebound;
  const proSaves = proRes.gkCatch + proRes.gkParry + proRes.gkTipOver + proRes.gkRebound;
  const legSaves = legRes.gkCatch + legRes.gkParry + legRes.gkTipOver + legRes.gkRebound;
  console.log('[GK_DIFFICULTY_SCALING]', JSON.stringify({
    amateur: { saves: amatSaves, goals: amatRes.goals, catch: amatRes.gkCatch, parry: amatRes.gkParry + amatRes.gkTipOver },
    professional: { saves: proSaves, goals: proRes.goals, catch: proRes.gkCatch, parry: proRes.gkParry + proRes.gkTipOver },
    legend: { saves: legSaves, goals: legRes.goals, catch: legRes.gkCatch, parry: legRes.gkParry + legRes.gkTipOver },
  }));
  assert.ok(legSaves >= amatSaves, `Legend GK (${legSaves}) should save at least as many as Amateur GK (${amatSaves})`);

  // Verify PARRY_WIDE directs ball away from central penalty-spot danger zone!
  const gk = makePlayer({ id: 'gk1', teamIndex: 1, isGK: true, x: HALF_W - 1.5, z: 0.8 });
  const res = resolveGKSaveOutcome(
    gk,
    { pos: { x: HALF_W - 1.5, y: 1.1, z: 1.6 }, vel: { x: 28, y: 0.6, z: 2.2 }, spin: { x: 0, y: 20, z: 0 }, knuckleSeed: 0 },
    { distFromCore: 1.35, isDiving: true, saveType: 'DIVING_RIGHT' },
    -1,
    'professional',
    () => 0.5
  );
  assert.equal(res.outcome, 'PARRY_WIDE');
  assert.ok(Math.abs(res.vel.z) > 6.0, `Wide parry should clear laterally away from central corridor, got vz=${res.vel.z.toFixed(2)}`);
});

test('3. GoalNetPhysics Verlet deformation scales with shot power and Law 10 avoids duplicate goals', () => {
  const net = new GoalNetSystem();
  net.reset();

  // Weak rolling shot into back net
  const weakSt = { x: HALF_W + 2.38, y: 0.25, z: 0.4, vx: 6.5, vy: 0, vz: 0.2 };
  net.resolveBallCollision(weakSt, 0.1);
  for (let i = 0; i < 6; i++) net.step(FIXED_DT);
  const weakDisp = net.getPanel(1, 'back')!.peakDisplacement;

  // Powerful top-corner shot into back/top net
  net.reset();
  const hardSt = { x: HALF_W + 2.38, y: 2.05, z: 2.9, vx: 30.0, vy: 1.5, vz: 1.2 };
  net.resolveBallCollision(hardSt, 0.2);
  for (let i = 0; i < 8; i++) net.step(FIXED_DT);
  const hardDisp = net.getPanel(1, 'back')!.peakDisplacement;

  console.log('[GOAL_NET_DISPLACEMENT]', JSON.stringify({ weakDisp: +weakDisp.toFixed(3), hardDisp: +hardDisp.toFixed(3) }));
  assert.ok(weakDisp > 0.02, `Weak shot should deform net visibly, got ${weakDisp}`);
  assert.ok(hardDisp > weakDisp * 1.8, `Hard top-corner shot (${hardDisp.toFixed(3)}m) must deform net much more than weak shot (${weakDisp.toFixed(3)}m)`);
  assert.ok(hardDisp < 1.8, `Net displacement must remain physically bounded, got ${hardDisp.toFixed(3)}m`);

  // Verify pinned post/crossbar edge vertices never detach from frame
  const awayBack = net.getPanel(1, 'back')!;
  for (let i = 0; i < awayBack.pinned.length; i++) {
    if (awayBack.pinned[i]) {
      const i3 = i * 3;
      const err = Math.hypot(
        awayBack.pos[i3] - awayBack.restPos[i3],
        awayBack.pos[i3 + 1] - awayBack.restPos[i3 + 1],
        awayBack.pos[i3 + 2] - awayBack.restPos[i3 + 2]
      );
      assert.ok(err < 1e-5, `Pinned net vertex ${i} detached by ${err}`);
    }
  }

  // Exterior side-netting impact deflects ball outward WITHOUT registering a goal!
  const ball = new BallPhysics();
  ball.pos = { x: HALF_W + 0.85, y: 1.1, z: GOAL_W / 2 + BALL_R + 0.02 };
  ball.vel = { x: 4, y: 0, z: -14 };
  let extGoal = 0;
  ball.step(FIXED_DT, [], null, {}, () => { extGoal++; }, undefined, { simTime: 1.0, allowOutOfBounds: false });
  assert.equal(extGoal, 0, 'Exterior side-netting hit must NOT count as a goal');
  assert.ok(ball.vel.z > 0, `Exterior side-netting should deflect ball outward (+z), got vz=${ball.vel.z}`);

  // IFAB Law 10 whole-ball crossing: triggers ONCE and lets ball continue into back netting
  const goalBall = new BallPhysics();
  goalBall.pos = { x: HALF_W - 0.15, y: 1.2, z: 0.5 };
  goalBall.vel = { x: 24, y: 0.4, z: 0.2 };
  let goalEvents = 0;
  for (let t = 0; t < 45; t++) {
    goalBall.step(
      FIXED_DT,
      [],
      null,
      {},
      () => { goalEvents++; },
      undefined,
      { simTime: t * FIXED_DT, allowOutOfBounds: false }
    );
  }
  assert.equal(goalEvents, 1, 'Whole-ball crossing must award exactly ONE goal event');
  assert.ok(goalBall.goalNet.getPanel(1, 'back')!.peakDisplacement > 0.08, 'Ball must continue past goal line and deform the back net');
});

test('4. Context-sensitive FirstTouch smoothly cushions aerial/bouncing balls without wild rebounds', () => {
  assert.equal(classifyTouchZone(0.15, 0, false), 'FOOT_GROUND');
  assert.equal(classifyTouchZone(0.50, -2.5, false), 'FOOT_BOUNCE');
  assert.equal(classifyTouchZone(0.92, -3.0, false), 'THIGH_CUSHION');
  assert.equal(classifyTouchZone(1.42, -3.5, false), 'CHEST_CUSHION');
  assert.equal(classifyTouchZone(1.92, -2.0, false), 'HEADER_CONTROL');
  assert.equal(classifyTouchZone(2.55, 0, false), 'UNREACHABLE');

  const receiver = makePlayer({
    id: 'rc1',
    x: 10,
    z: 0,
    vx: 2.0,
    vz: 0,
    rotY: -Math.PI / 2,
    attributes: { ballControl: 85, balance: 82, dribbling: 83, agility: 81 },
  });

  // Chest-height descending lofted pass (14 m/s incoming)
  const chestRes = resolveFirstTouch({
    ballPos: { x: 10.2, y: 1.38, z: 0 },
    ballVel: { x: -13.5, y: -4.2, z: 0.6 },
    player: receiver,
    isIntendedReceiver: true,
    isShotDeflection: false,
    pressure: 0.05,
    desiredDir: { x: 1, z: 0 },
    sprinting: false,
    rng: () => 0.5,
  });
  assert.equal(chestRes.zone, 'CHEST_CUSHION');
  const outSpeed = Math.hypot(chestRes.outVel.x, chestRes.outVel.y, chestRes.outVel.z);
  assert.ok(outSpeed < 4.6, `Chest cushion must absorb incoming 14 m/s velocity cleanly, got ${outSpeed.toFixed(2)} m/s`);

  // Pressured sprinting aerial ball: heavier touch relative to runner velocity stays tightly controlled (no 10m wild rebound!)
  const sprintingReceiver = { ...receiver, vx: 7.2, rotY: Math.PI / 2 };
  const hardAerial = resolveFirstTouch({
    ballPos: { x: 10.2, y: 1.44, z: 0.1 },
    ballVel: { x: -16.0, y: -5.0, z: 1.0 },
    player: sprintingReceiver,
    isIntendedReceiver: true,
    isShotDeflection: false,
    pressure: 0.85,
    desiredDir: { x: 1, z: 0 },
    sprinting: true,
    rng: () => 0.5,
  });
  const relExitSpeed = Math.hypot(
    hardAerial.outVel.x - sprintingReceiver.vx,
    hardAerial.outVel.y,
    hardAerial.outVel.z - sprintingReceiver.vz
  );
  assert.ok(relExitSpeed < 5.5, `Even pressured sprinting aerial trap must stay close to runner stride, relSpeed=${relExitSpeed.toFixed(2)} m/s`);
});

test('5. Multi-type PassSolver selects open lanes, avoids offside, and solves distinct trajectories', () => {
  const passer = makePlayer({ id: 'p_cm', teamIndex: 0, x: 0, z: 0 });
  const mateBlocked = makePlayer({ id: 'p_blk', teamIndex: 0, x: 14, z: 0.3 });
  const mateOpen = makePlayer({ id: 'p_open', teamIndex: 0, x: 13.5, z: 3.4 });
  const mateOffside = makePlayer({ id: 'p_off', teamIndex: 0, x: 24, z: 0.5 });
  const blocker = makePlayer({ id: 'opp_1', teamIndex: 1, x: 7.0, z: 0.15 });

  const sel = selectAssistedPassReceiver({
    passer,
    players: [passer, mateBlocked, mateOpen, mateOffside, blocker],
    aimX: 0.98,
    aimZ: 0.15,
    passKind: 'short_pass',
    power: 0.45,
    attackDir: 1,
    isOffsideFn: (r) => r.def.id === 'p_off',
  });
  assert.equal(sel.target?.def.id, 'p_open', 'Pass assistant should favor open passing lane over obstructed lane');

  // Verify distinct physical profiles across pass categories
  const shortSol = solvePassTrajectory({
    passKind: 'short_pass',
    x0: 0, y0: BALL_R, z0: 0, targetX: 16, targetZ: 0,
    power: 0.45, passSkill: 0.84, curveSkill: 0.8, errAngle: 0, attackDir: 1,
  });
  const drivenSol = solvePassTrajectory({
    passKind: 'driven_pass',
    x0: 0, y0: BALL_R, z0: 0, targetX: 16, targetZ: 0,
    power: 0.82, passSkill: 0.84, curveSkill: 0.8, errAngle: 0, attackDir: 1,
  });
  const crossHighSol = solvePassTrajectory({
    passKind: 'cross_high',
    x0: 36, y0: BALL_R, z0: 24, targetX: 43, targetZ: 1,
    power: 0.80, passSkill: 0.84, curveSkill: 0.84, errAngle: 0, attackDir: 1,
  });
  const loftedThrough = solvePassTrajectory({
    passKind: 'lofted_through',
    x0: 10, y0: BALL_R, z0: 0, targetX: 34, targetZ: 4,
    power: 0.60, passSkill: 0.84, curveSkill: 0.82, errAngle: 0, attackDir: 1,
  });

  const shortSpeed = Math.hypot(shortSol.vx, shortSol.vz);
  const drivenSpeed = Math.hypot(drivenSol.vx, drivenSol.vz);
  assert.ok(drivenSpeed > shortSpeed * 1.25, `Driven pass (${drivenSpeed.toFixed(1)}) must be substantially crisper than short pass (${shortSpeed.toFixed(1)})`);
  assert.ok(crossHighSol.peakY > 3.0, `High cross must clear defenders aerially, peakY=${crossHighSol.peakY.toFixed(2)}`);
  assert.ok(loftedThrough.peakY > 3.2 && loftedThrough.vy > 7.0, `Lofted through ball must arc cleanly, peakY=${loftedThrough.peakY.toFixed(2)}`);

  assert.equal(classifyPassKind('lofted_pass', 40, 22, 1, 0.60, BALL_R), 'cross_standard');
  assert.equal(classifyPassKind('lofted_pass', 40, 22, 1, 0.85, BALL_R), 'cross_high');
  assert.equal(classifyPassKind('lofted_pass', 40, 22, 1, 0.30, BALL_R), 'cross_low');
  assert.equal(classifyPassKind('short_pass', 44, 22, 1, 0.45, BALL_R), 'cutback');
  assert.equal(classifyPassKind('short_pass', 10, 0, 1, 0.82, BALL_R), 'driven_pass');
  assert.equal(classifyPassKind('short_pass', 10, 0, 1, 0.50, 1.85), 'header_pass');
});

test('6. CoordinatedDefensiveAI runs symmetrically for BOTH teams with distinct roles and no swarming', () => {
  const ai = new CoordinatedDefensiveAI();

  for (const defTeam of [0, 1]) {
    const attTeam = 1 - defTeam;
    const attackDir = defTeam === 0 ? 1 : -1;
    const ownGoalX = -attackDir * HALF_W;

    const defenders: any[] = [];
    const attackers: any[] = [];

    // 10 outfield defenders in realistic 4-2-3-1 shape (2 CDMs + 4 backline)
    const defCoords: Array<[number, number, string]> = [
      [-32, -16, 'LB'], [-34, -5, 'CB'], [-34, 5, 'CB'], [-32, 16, 'RB'],
      [-21, -7, 'CDM'], [-21, 7, 'CDM'], [-14, 0, 'CM'],
      [-4, -14, 'LW'], [-2, 0, 'ST'], [-4, 14, 'RW'],
    ];
    defCoords.forEach(([lx, lz, role], idx) => {
      defenders.push(
        makePlayer({
          id: `t${defTeam}_p${idx}`,
          teamIndex: defTeam,
          x: lx * attackDir,
          z: lz,
          role,
        })
      );
    });

    // Opponent carrier near edge of defending box + 4 supporting attackers
    const carrier = makePlayer({
      id: `t${attTeam}_st`,
      teamIndex: attTeam,
      x: ownGoalX + attackDir * 23,
      z: 2,
      role: 'ST',
    });
    attackers.push(
      carrier,
      makePlayer({ id: `t${attTeam}_lw`, teamIndex: attTeam, x: ownGoalX + attackDir * 17, z: -13, role: 'LW' }),
      makePlayer({ id: `t${attTeam}_rw`, teamIndex: attTeam, x: ownGoalX + attackDir * 18, z: 14, role: 'RW' })
    );

    const players = [...defenders, ...attackers];
    const plan = ai.computeTeamPlan({
      teamIndex: defTeam,
      simTime: 5.0 + defTeam * 0.2,
      players,
      ball: { pos: { x: carrier.x, y: BALL_R, z: carrier.z }, vel: { x: 0, y: 0, z: 0 } },
      ballOwner: carrier,
      attackDir,
      controlledPlayerId: defTeam === 0 ? defenders[6].def.id : null,
      secondManPressActive: false,
      tactic: { pressIntensity: 0.65, defLine: 0.5, compactness: 0.72 },
      getAnchorFn: (p) => ({ x: p.x, z: p.z }),
    });

    const roleCounts = new Map<string, number>();
    const markedIds = new Set<string>();
    for (const a of plan.assignments.values()) {
      roleCounts.set(a.role, (roleCounts.get(a.role) || 0) + 1);
      if (a.role === 'MARKER' && a.markTargetId) {
        assert.ok(!markedIds.has(a.markTargetId), `Team ${defTeam} double-marked attacker ${a.markTargetId}`);
        markedIds.add(a.markTargetId);
      }
    }

    assert.ok((roleCounts.get('PRIMARY_PRESSER') || 0) <= 1, `Team ${defTeam} must assign at most 1 primary presser`);
    assert.ok((roleCounts.get('SECONDARY_CONTAIN') || 0) >= 1, `Team ${defTeam} should assign SECONDARY_CONTAIN`);
    assert.ok((roleCounts.get('PASS_LANE_BLOCKER') || 0) >= 1, `Team ${defTeam} should assign PASS_LANE_BLOCKER`);
    assert.ok((roleCounts.get('MARKER') || 0) >= 1, `Team ${defTeam} should assign 1-to-1 MARKERs`);
    assert.ok((roleCounts.get('COVER_DEFENDER') || 0) >= 1, `Team ${defTeam} should assign COVER_DEFENDER`);
    if (defTeam === 0) {
      assert.equal(plan.assignments.get(defenders[6].def.id)?.role, 'HUMAN_CONTROLLED');
    }
  }
});

test('7. ControlSelectionManager prefers goal-side defenders over trailing attackers', () => {
  const carrier = makePlayer({ id: 'opp_st', teamIndex: 1, x: -25, z: 0, vx: -5, vz: 0 });
  const trailingMid = makePlayer({ id: 'home_cm', teamIndex: 0, x: -21.5, z: 0.5, role: 'CM' });
  const goalSideCB = makePlayer({ id: 'home_cb', teamIndex: 0, x: -30.5, z: 0.5, role: 'CB' });
  const farWinger = makePlayer({ id: 'home_lw', teamIndex: 0, x: 10, z: -20, role: 'LW' });
  const players = [trailingMid, goalSideCB, farWinger, carrier];

  const engine: any = {
    players,
    ball: { pos: { x: carrier.x, y: BALL_R, z: carrier.z }, vel: { x: -5, y: 0, z: 0 }, ownerId: carrier.def.id },
    ballOwnerId: carrier.def.id,
    homeAttackDir: 1,
    simTime: 10,
    controlledPlayerId: null,
    nextSwitchPlayerId: null,
    controlState: {
      controlledPlayerId: null,
      ballOwnerId: carrier.def.id,
      possessionTeam: 1,
      intendedReceiverId: null,
      passLockTimer: 0,
      manualSwitchOverrideTimer: 0,
      isAttacking: false,
      lastSwitchReason: 'init',
    },
    getAttackDir: (ti: number) => (ti === 0 ? 1 : -1),
    getPlayerById: (id: string | null) => players.find((p) => p.def.id === id) || null,
    estimateArrivalTime: (p: any, tx: number, tz: number) => Math.hypot(p.x - tx, p.z - tz) / 7.5,
  };

  const mgr = new ControlSelectionManager(engine);
  const ranked = mgr.rankDefenderCandidates();
  assert.equal(ranked[0].p.def.id, 'home_cb', `Goal-side CB must outrank trailing midfielder; top was ${ranked[0].p.def.id}`);
  mgr.ensureValidSelection();
  assert.equal(mgr.controlledPlayerId, 'home_cb', 'Cursor invariant must recover null selection to best goal-side defender');
});

test('8. BallPhysics is frame-rate invariant across 30 / 60 / 120 / 144 FPS accumulators', () => {
  const runAtFps = (fps: number) => {
    const ball = new BallPhysics();
    const solved = solveBallisticShot({
      x0: 30, y0: BALL_R, z0: 4, goalX: HALF_W, aimZ: -1.5,
      attackDir: 1, power: 0.68, shotType: 'finesse_shot',
      shotPowerAttr: 84, curveAttr: 86, curlSign: 1,
      errAngle: 0, errElevY: 0, knuckleSeed: 0,
    });
    ball.pos = { x: 30, y: BALL_R, z: 4 };
    ball.kick(solved.vx, solved.vy, solved.vz, solved.spinX, solved.spinY, solved.spinZ, null, 0, 0xe2e8f0, 0.8, 'shot');

    const frameDt = 1 / fps;
    let accum = 0;
    let totalSim = 0;
    const totalFrames = Math.round(1.0 * fps);
    for (let f = 0; f < totalFrames; f++) {
      accum += frameDt;
      while (accum >= FIXED_DT - 1e-9) {
        ball.step(FIXED_DT, [], null, {}, undefined, undefined, { simTime: totalSim, allowGoalCheck: false, allowOutOfBounds: false });
        accum -= FIXED_DT;
        totalSim += FIXED_DT;
      }
    }
    return { x: ball.pos.x, y: ball.pos.y, z: ball.pos.z };
  };

  const r30 = runAtFps(30);
  const r60 = runAtFps(60);
  const r120 = runAtFps(120);
  const r144 = runAtFps(144);

  for (const [label, r] of [['30', r30], ['120', r120], ['144', r144]] as const) {
    const err = Math.hypot(r.x - r60.x, r.y - r60.y, r.z - r60.z);
    assert.ok(err < 1e-6, `${label} FPS trajectory must match 60 FPS exactly, diff=${err}`);
  }
});
