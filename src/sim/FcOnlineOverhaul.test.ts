import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BALL_R,
  BallPhysics,
  computeAeroCd,
  computeMagnusSpinScale,
  FIXED_DT,
  HALF_W,
  SHOT_PROFILES,
  solveBallisticShot,
  TURF_PRESETS,
} from '../physics/BallPhysics';
import {
  planThroughBallInterception,
  solvePassTrajectory,
} from '../physics/PassSolver';
import {
  ControlSelectionManager,
  SWITCH_PRIORITY,
} from './ControlSelection';
import {
  classifyLooseBallTrigger,
  LooseBallRecoveryController,
} from './LooseBallRecovery';
import {
  computeAssistedContainSteering,
  resolvePhysicalContest,
  resolveStandingTackleAttempt,
} from '../ai/DefensiveAI';
import {
  notifyGKContact,
  notifyGKDistribute,
  resetGoalkeeperForEvent,
  updatePredictiveGoalkeeper,
} from '../ai/GoalkeeperAI';

function makePlayer(
  id: string,
  teamIndex: number,
  x: number,
  z: number,
  role = 'CM',
  isGK = false,
  attrs: Record<string, number> = {}
) {
  return {
    def: {
      id,
      name: id,
      role,
      attributes: {
        pace: 80,
        acceleration: 80,
        agility: 80,
        dribbling: 80,
        balance: 78,
        strength: 78,
        standingTackle: 82,
        gkReflexes: 86,
        gkPositioning: 86,
        gkHandling: 84,
        ...attrs,
      },
    },
    teamIndex,
    isGK,
    redCard: false,
    x,
    z,
    prevX: x,
    prevZ: z,
    vx: 0,
    vz: 0,
    rotY: teamIndex === 0 ? Math.PI / 2 : -Math.PI / 2,
    prevRotY: teamIndex === 0 ? Math.PI / 2 : -Math.PI / 2,
    stamina: 100,
    stunTimer: 0,
    tackleCooldown: 0,
    animState: 'idle',
    animLock: 0,
    gkState: 'POSITIONING',
    gkStateTimer: 0,
    gkRecoveryTimer: 0,
    gkLandingTimer: 0,
    gkDistributeTimer: 0,
    gkStateEnteredAt: 0,
    gkDivePlan: null as any,
    gkTargetX: x,
    gkTargetZ: z,
    getMaxSpeed(sprint = false) {
      return sprint ? 8.6 : 6.5;
    },
    setAnim(name: string, lock = 0) {
      this.animState = name;
      this.animLock = Math.max(this.animLock, lock);
    },
  };
}

function makeMockEngine(players: any[], ball: BallPhysics) {
  const byId = new Map<string, any>();
  for (const p of players) byId.set(p.def.id, p);
  return {
    phase: 'playing',
    difficulty: 'professional',
    simTime: 0,
    ball,
    players,
    ballOwnerId: null as string | null,
    ballOwner: null as any,
    pendingPass: null as any,
    passReceiverId: null as string | null,
    getPlayerById(id: string | null) {
      return id ? byId.get(id) || null : null;
    },
    getAttackDir(teamIdx: number) {
      return teamIdx === 0 ? 1 : -1;
    },
    estimateArrivalTime(p: any, tx: number, tz: number, sprint = true) {
      const d = Math.hypot(tx - p.x, tz - p.z);
      return d / (sprint ? 8.2 : 6.2);
    },
    _clearPendingPass() {
      this.pendingPass = null;
      this.passReceiverId = null;
    },
    _lerpAngle(a: number, b: number, t: number) {
      let d = b - a;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      return a + d * t;
    },
  };
}

// ============================================================================
// 1. RAPID MANUAL SWITCHING STRESS TEST (120+ SWITCHES, ZERO DROPS, LOCKS)
// ============================================================================
test('1. ControlSelection: 120 rapid S/Tab & directional switches execute with 0 drops and respect manual lock', () => {
  const ball = new BallPhysics();
  ball.reset(10, 2);

  const h1 = makePlayer('h_cb1', 0, -4, -3, 'CB');
  const h2 = makePlayer('h_cb2', 0, -2, 5, 'CB');
  const h3 = makePlayer('h_cdm', 0, 5, 1, 'CDM');
  const h4 = makePlayer('h_lb', 0, 2, -12, 'LB');
  const h5 = makePlayer('h_rb', 0, 3, 12, 'RB');
  const hGk = makePlayer('h_gk', 0, -50, 0, 'GK', true);
  const aSt = makePlayer('a_st', 1, 10, 2, 'ST');
  aSt.vx = -4.2;

  const engine = makeMockEngine([h1, h2, h3, h4, h5, hGk, aSt], ball);
  engine.ballOwnerId = aSt.def.id;
  engine.ballOwner = aSt;

  const ctrl = new ControlSelectionManager(engine);
  assert.equal(ctrl.request(h3.def.id, SWITCH_PRIORITY.INIT, 'init', 'INIT'), true);

  let callbackCount = 0;
  ctrl.onSelectionChanged = () => {
    callbackCount++;
  };

  // Run 80 rapid S/Tab manual cycle requests + 40 directional switches
  const visited = new Set<string>();
  const dirs = [
    { x: -1, z: 0 },
    { x: 0, z: 1 },
    { x: 0, z: -1 },
    { x: 1, z: 0.4 },
  ];

  for (let i = 0; i < 80; i++) {
    const prev = ctrl.controlledPlayerId;
    const tIn = performance.now();
    const ok = ctrl.cycleManualDefender(tIn);
    assert.equal(ok, true, `Manual cycle #${i} must not drop`);
    assert.notEqual(ctrl.controlledPlayerId, prev, `Manual cycle #${i} must switch to a distinct defender`);
    assert.notEqual(ctrl.controlledPlayerId, hGk.def.id, 'Manual cycle must never select GK');
    visited.add(ctrl.controlledPlayerId!);
    ctrl.observeRenderedFrame(16.6, 16.6);
    engine.simTime += 0.05;
    ctrl.tickTimers(0.05);
  }

  for (let i = 0; i < 40; i++) {
    const prev = ctrl.controlledPlayerId;
    const tIn = performance.now();
    const ok = ctrl.directionalSwitch(dirs[i % dirs.length], tIn);
    assert.equal(ok, true, `Directional switch #${i} must not drop`);
    assert.notEqual(ctrl.controlledPlayerId, prev, `Directional switch #${i} must change defender`);
    ctrl.observeRenderedFrame(16.5, 16.6);
    engine.simTime += 0.05;
    ctrl.tickTimers(0.05);
  }

  assert.ok(visited.size >= 4, `Expected cycling across >=4 outfield defenders, visited=${visited.size}`);

  // Verify manual lock strictly blocks lower-priority automatic defender switches!
  const lockedId = ctrl.controlledPlayerId;
  const autoBlocked = ctrl.request(h1.def.id === lockedId ? h2.def.id : h1.def.id, SWITCH_PRIORITY.AUTO_DEFEND, 'auto_def');
  assert.equal(autoBlocked, false, 'AUTO_DEFEND must never override an active manual switch lock');
  assert.equal(ctrl.controlledPlayerId, lockedId);

  const tel = ctrl.getTelemetry();
  assert.equal(tel.manualRequests, 120);
  assert.equal(tel.manualExecuted, 120);
  assert.equal(tel.manualDropped, 0);
  assert.equal(tel.switchSpikeCount, 0);
  assert.ok(callbackCount >= 120, 'onSelectionChanged must fire on every switch for 0-frame HUD sync');
  assert.ok(tel.maxInputToCommitMs < 5.0, `Expected <5ms input->commit, got ${tel.maxInputToCommitMs}ms`);
});

// ============================================================================
// 2. FC ONLINE TACTICAL VS LEGACY DEFENDING (D CONTAIN, SPACE TACKLE & CONTEST)
// ============================================================================
test('2. DefensiveAI: Tactical D contains without auto-tackle, Legacy D auto-challenges, Space tackle & physical contest work', () => {
  const def = makePlayer('h_cb', 0, -18, 1.0, 'CB', false, { standingTackle: 86, strength: 84 });
  const car = makePlayer('a_st', 1, -17.0, 1.0, 'ST', false, { dribbling: 80, balance: 78, strength: 76 });
  car.rotY = -Math.PI / 2; // facing home goal (-52.5)
  def.rotY = Math.PI / 2;  // facing carrier

  const ball = { pos: { x: -17.4, y: BALL_R, z: 1.0 }, vel: { x: -1.5, y: 0, z: 0 } };
  const ownGoalX = -HALF_W;

  // Tactical Defending: holding D close to carrier NEVER auto-tackles!
  const tactRes = computeAssistedContainSteering({
    defender: def,
    ball,
    ballOwner: car,
    opponents: [car],
    ownGoalX,
    manualX: 0,
    manualZ: 0,
    jockeyHeld: false,
    sprintHeld: false,
    style: 'tactical',
  });
  assert.equal(tactRes.mode, 'CONTAIN_CARRIER');
  assert.equal(tactRes.shouldAutoChallenge, false, 'Tactical Defending D must NOT auto-tackle');
  assert.ok(tactRes.targetX < car.x, 'Containment target must be positioned goal-side of carrier');

  // Legacy Assisted Defending: holding D within reach (< 1.42m) triggers assisted challenge
  const legacyRes = computeAssistedContainSteering({
    defender: def,
    ball,
    ballOwner: car,
    opponents: [car],
    ownGoalX,
    manualX: 0,
    manualZ: 0,
    jockeyHeld: false,
    sprintHeld: false,
    style: 'legacy',
  });
  assert.equal(legacyRes.shouldAutoChallenge, true, 'Legacy Defending D within reach should trigger assisted challenge');

  // Standing tackle (Space): out-of-reach whiffs with recovery penalty
  const farRes = resolveStandingTackleAttempt({
    defender: def,
    carrier: car,
    ballPos: { x: -14.0, y: BALL_R, z: 1.0 },
    carrierShielding: false,
    rng: () => 0.2,
  });
  assert.equal(farRes.wonBall, false);
  assert.equal(farRes.reason, 'out_of_reach');
  assert.ok(farRes.recoveryCooldown >= 0.45);

  // Standing tackle (Space): in-reach frontal challenge wins cleanly
  const cleanRes = resolveStandingTackleAttempt({
    defender: def,
    carrier: car,
    ballPos: { x: -17.2, y: BALL_R, z: 1.0 },
    carrierShielding: false,
    rng: () => 0.15,
  });
  assert.equal(cleanRes.wonBall, true);
  assert.equal(cleanRes.foul, false);
  assert.equal(cleanRes.reason, 'clean_standing_tackle');

  // Standing tackle (Space): shielding reduces win chance
  const shieldRes = resolveStandingTackleAttempt({
    defender: def,
    carrier: car,
    ballPos: { x: -17.2, y: BALL_R, z: 1.0 },
    carrierShielding: true,
    rng: () => 0.85,
  });
  assert.equal(shieldRes.wonBall, false);
  assert.equal(shieldRes.reason, 'blocked_by_shield');

  // Physical contest (hold Space): engages shoulder-to-shoulder with bounded impulse & stamina drain
  const stBeforeDef = def.stamina;
  const stBeforeCar = car.stamina;
  const phys = resolvePhysicalContest({
    defender: def,
    carrier: car,
    dt: 0.1,
    carrierShielding: false,
    rng: () => 0.01,
  });
  assert.equal(phys.engaged, true);
  assert.equal(phys.dispossessed, true);
  assert.ok(Math.hypot(phys.pushX, phys.pushZ) > 0 && Math.hypot(phys.pushX, phys.pushZ) < 0.5);
  assert.ok(def.stamina < stBeforeDef && car.stamina < stBeforeCar);
});

// ============================================================================
// 3. PASS CHARGE VS LAUNCH SPEED MATRIX (S & W AT 5 / 10 / 20 / 30m)
// ============================================================================
test('3. PassSolver: S and W passes scale monotonically across 10%..100% power at 5/10/20/30m and always reach target', () => {
  const distances = [5, 10, 20, 30];
  const powers = [0.10, 0.25, 0.50, 0.75, 1.00];
  const surface = TURF_PRESETS.standard_grass;

  const summaryRows: string[] = [];

  for (const kind of ['short_pass', 'through_ball'] as const) {
    for (const dist of distances) {
      let prevLaunch = 0;
      let prevArr = 0;
      const cells: string[] = [];

      for (const pwr of powers) {
        const sol = solvePassTrajectory({
          passKind: kind,
          x0: -10,
          y0: BALL_R,
          z0: 0,
          targetX: -10 + dist,
          targetZ: 0,
          power: pwr,
          passSkill: 0.84,
          curveSkill: 0.78,
          errAngle: 0,
          attackDir: 1,
          surface,
          receiverArrivalTime: kind === 'through_ball' ? dist / 8.0 : undefined,
        });

        assert.equal(
          sol.reachedTarget,
          true,
          `${kind} dist=${dist}m pwr=${pwr} failed to reach target (launch=${sol.launchSpeed.toFixed(2)})`
        );
        assert.ok(
          sol.launchSpeed > prevLaunch + 0.15,
          `${kind} dist=${dist}m launchSpeed not monotonic at pwr=${pwr}: ${sol.launchSpeed.toFixed(2)} <= ${prevLaunch.toFixed(2)}`
        );
        assert.ok(
          sol.arrivalSpeed >= prevArr + 0.10,
          `${kind} dist=${dist}m arrivalSpeed not monotonic at pwr=${pwr}: ${sol.arrivalSpeed.toFixed(2)} < ${prevArr.toFixed(2)}`
        );

        prevLaunch = sol.launchSpeed;
        prevArr = sol.arrivalSpeed;
        cells.push(`${Math.round(pwr * 100)}%:${sol.launchSpeed.toFixed(1)}/${sol.arrivalSpeed.toFixed(1)}`);
      }

      // Verify 5m short_pass stays controllable even at 75% power (~<=12.5 m/s) while 20-30m full power is crisp & firm!
      if (kind === 'short_pass' && dist === 5) {
        const sol72 = solvePassTrajectory({
          passKind: 'short_pass',
          x0: 0,
          y0: BALL_R,
          z0: 0,
          targetX: 5,
          targetZ: 0,
          power: 0.72,
          passSkill: 0.84,
          curveSkill: 0.78,
          errAngle: 0,
          attackDir: 1,
          surface,
        });
        assert.ok(sol72.launchSpeed <= 12.5, `5m @72% must stay <=12.5 m/s, got ${sol72.launchSpeed.toFixed(2)}`);
      }
      if (dist === 20) {
        assert.ok(prevLaunch >= 20.0, `${kind} 20m @100% must launch >=20.0 m/s, got ${prevLaunch.toFixed(2)}`);
      }
      if (dist === 30) {
        assert.ok(prevLaunch >= 25.0, `${kind} 30m @100% must launch >=25.0 m/s, got ${prevLaunch.toFixed(2)}`);
      }

      summaryRows.push(`${kind.padEnd(12)} ${String(dist).padStart(2)}m | ${cells.join(' | ')}`);
    }
  }

  // Also test full planThroughBallInterception -> solvePassTrajectory pipeline at 25% vs 100% charge
  const passer = makePlayer('h_cm', 0, -5, 0, 'CM');
  const runner = makePlayer('h_st', 0, 8, 2, 'ST');
  runner.vx = 5.5;
  const opp = makePlayer('a_cb', 1, 14, -4, 'CB');
  const lowPlan = planThroughBallInterception({
    passer,
    receiver: runner,
    players: [passer, runner, opp],
    power: 0.25,
    attackDir: 1,
    aimX: 1,
    aimZ: 0,
  });
  const highPlan = planThroughBallInterception({
    passer,
    receiver: runner,
    players: [passer, runner, opp],
    power: 1.0,
    attackDir: 1,
    aimX: 1,
    aimZ: 0,
  });
  assert.ok(highPlan.desiredArrivalSpeed > lowPlan.desiredArrivalSpeed + 2.5);
  assert.ok(highPlan.leadDist >= lowPlan.leadDist);

  console.log('\n[PASS MATRIX launch/arrival m/s]\n' + summaryRows.join('\n'));
});

// ============================================================================
// 4. LOOSE-BALL DETECTION & PREDICTIVE RECOVERY (SYMMETRIC + MANUAL OVERRIDE)
// ============================================================================
test('4. LooseBallRecovery: detects all triggers, assigns 1 primary + 1 support per team, and yields to manual pull-away', () => {
  const ball = new BallPhysics();
  ball.reset(12, 4);
  ball.vel = { x: 4.5, y: 0, z: -2.0 };
  ball.lastCollisionEvent = 'gk_parry_wide';

  assert.equal(classifyLooseBallTrigger(ball), 'GK_PARRY');
  ball.lastCollisionEvent = 'goalpost_left';
  assert.equal(classifyLooseBallTrigger(ball), 'POST_REBOUND');
  ball.lastCollisionEvent = 'deflect_block';
  assert.equal(classifyLooseBallTrigger(ball), 'DEFLECTION');
  ball.lastCollisionEvent = 'heavy_touch';
  assert.equal(classifyLooseBallTrigger(ball), 'HEAVY_TOUCH');
  ball.lastCollisionEvent = 'standing_tackle_deflect';
  assert.equal(classifyLooseBallTrigger(ball), 'FAILED_TACKLE');

  ball.lastCollisionEvent = 'gk_parry_wide';
  const h1 = makePlayer('h_st', 0, 8, 5, 'ST');
  const h2 = makePlayer('h_cm', 0, 3, 2, 'CM');
  const h3 = makePlayer('h_cb', 0, -25, 0, 'CB');
  const a1 = makePlayer('a_cb', 1, 18, 2, 'CB');
  const a2 = makePlayer('a_cdm', 1, 22, 6, 'CDM');
  const a3 = makePlayer('a_st', 1, -20, 0, 'ST');

  const mgr = new LooseBallRecoveryController();
  mgr.update({
    phase: 'playing',
    simTime: 10.0,
    ball,
    ballOwnerId: null,
    pendingPass: null,
    players: [h1, h2, h3, a1, a2, a3],
    getAttackDir: (t) => (t === 0 ? 1 : -1),
  });

  const tel = mgr.getTelemetry();
  assert.equal(tel.active, true);
  assert.equal(tel.trigger, 'GK_PARRY');
  assert.equal(tel.homePrimaryId, 'h_st');
  assert.equal(tel.homeSupportId, 'h_cm');
  assert.equal(tel.awayPrimaryId, 'a_cb');
  assert.equal(tel.awaySupportId, 'a_cdm');

  // Verify zero-swarming: distant 3rd players have NO assignment
  assert.equal(mgr.getAssignmentForPlayer(0, 'h_cb'), null);
  assert.equal(mgr.getAssignmentForPlayer(1, 'a_st'), null);

  // Human auto-chase when hands-off -> actively guides toward predicted intercept
  const handsOff = mgr.computeHumanChaseGuidance(h1, ball, 0, 0, 0);
  assert.ok(handsOff && handsOff.active, 'Hands-off human primary chaser must receive auto-chase guidance');

  // Human pulling strongly AWAY from intercept (dot < 0.25) -> yields 100% to manual input!
  const pullAway = mgr.computeHumanChaseGuidance(h1, ball, -handsOff!.moveX, -handsOff!.moveZ, 1.0);
  assert.equal(pullAway, null, 'Manual steering away from loose ball must override auto-chase 100%');

  // Recovery notification clears active state & increments counter
  mgr.notifyRecovered('h_st');
  assert.equal(mgr.active, false);
  assert.equal(mgr.recoveryCount, 1);
  assert.equal(mgr.lastRecoveredBy, 'h_st');
});

// ============================================================================
// 5. GOALKEEPER 13-STATE MACHINE & POST-SHOT / POST-GOAL / RESTART RECOVERY
// ============================================================================
test('5. GoalkeeperAI: cleanly recovers through LANDING -> RECOVERING -> RETURNING_TO_POSITION across saves, goals, misses & restarts', () => {
  const ball = new BallPhysics();
  const gk = makePlayer('a_gk', 1, HALF_W - 2.2, 0, 'GK', true);
  const engine = makeMockEngine([gk], ball);

  const steerFn = (p: any, tx: number, tz: number, sprint: boolean) => {
    const dx = tx - p.x;
    const dz = tz - p.z;
    const d = Math.hypot(dx, dz);
    if (d > 0.05) {
      const spd = sprint ? 7.2 : 4.8;
      p.vx = (dx / d) * spd;
      p.vz = (dz / d) * spd;
      p.x += p.vx * FIXED_DT;
      p.z += p.vz * FIXED_DT;
    } else {
      p.vx = 0;
      p.vz = 0;
    }
  };
  const noopTel = () => {};

  // Scenario A: Shot triggers dive -> PARRY_WIDE contact -> LANDING -> RECOVERING -> RETURNING -> READY
  ball.reset(HALF_W - 18, 0);
  ball.pos.y = 1.1;
  ball.vel = { x: 24, y: 0.4, z: 2.2 };
  const seenStates = new Set<string>();

  for (let i = 0; i < 45; i++) {
    engine.simTime += FIXED_DT;
    ball.step(FIXED_DT, []);
    updatePredictiveGoalkeeper(gk, engine, false, steerFn, noopTel);
    seenStates.add(gk.gkState);
    if (gk.gkState === 'DIVING') {
      notifyGKContact(gk, 'PARRY_WIDE', engine);
      seenStates.add(gk.gkState);
      ball.vel = { x: -8, y: 2, z: 8 }; // ball parried wide
      break;
    }
  }
  assert.ok(seenStates.has('DIVING'), 'GK should enter DIVING on dangerous shot');
  assert.equal(gk.gkState, 'LANDING', 'Post-dive parry must transition into LANDING');

  // Step 2.2s after parry: must reach RECOVERING -> RETURNING_TO_POSITION -> READY/POSITIONING
  for (let i = 0; i < 132; i++) {
    engine.simTime += FIXED_DT;
    ball.step(FIXED_DT, []);
    if (gk.animLock > 0) gk.animLock = Math.max(0, gk.animLock - FIXED_DT);
    updatePredictiveGoalkeeper(gk, engine, false, steerFn, noopTel);
    seenStates.add(gk.gkState);
  }
  assert.ok(seenStates.has('RECOVERING'), 'GK must pass through RECOVERING getup phase');
  assert.ok(seenStates.has('RETURNING_TO_POSITION'), 'GK must return to goal-line bisector');
  assert.ok(
    gk.gkState === 'READY' || gk.gkState === 'POSITIONING',
    `GK must settle in READY/POSITIONING after recovery, got ${gk.gkState}`
  );
  assert.equal(gk.animLock, 0, 'GK animLock must be cleared after recovery');

  // Scenario B: Mid-dive GOAL_SCORED -> resetGoalkeeperForEvent -> steps during goal_celebration -> recovers upright!
  gk.gkState = 'DIVING';
  gk.animState = 'gk_dive_right';
  gk.animLock = 0.65;
  gk.z = 3.2;
  engine.phase = 'goal_celebration';
  resetGoalkeeperForEvent(gk, engine, 'GOAL_SCORED', false);
  assert.equal(gk.gkState, 'LANDING');
  for (let i = 0; i < 90; i++) {
    engine.simTime += FIXED_DT;
    if (gk.animLock > 0) gk.animLock = Math.max(0, gk.animLock - FIXED_DT);
    updatePredictiveGoalkeeper(gk, engine, false, steerFn, noopTel);
  }
  assert.ok(
    gk.gkState === 'RETURNING_TO_POSITION' || gk.gkState === 'READY' || gk.gkState === 'POSITIONING',
    `Post-goal GK must not stay stuck diving, got ${gk.gkState}`
  );

  // Scenario C: CATCH -> HOLDING_BALL -> DISTRIBUTE -> DISTRIBUTING -> RETURNING_TO_POSITION
  engine.phase = 'playing';
  notifyGKContact(gk, 'CATCH', engine);
  assert.equal(gk.gkState, 'HOLDING_BALL');
  notifyGKDistribute(gk, engine);
  assert.equal(gk.gkState, 'DISTRIBUTING');
  for (let i = 0; i < 40; i++) {
    engine.simTime += FIXED_DT;
    updatePredictiveGoalkeeper(gk, engine, false, steerFn, noopTel);
  }
  assert.ok(
    gk.gkState === 'RETURNING_TO_POSITION' || gk.gkState === 'READY' || gk.gkState === 'POSITIONING',
    `Post-distribution GK should return to position, got ${gk.gkState}`
  );

  // Scenario D: Hard KICKOFF / RESTART_SETUP resets position, velocity, and animLock immediately
  resetGoalkeeperForEvent(gk, engine, 'KICKOFF', true);
  assert.equal(gk.gkState, 'POSITIONING');
  assert.equal(gk.animState, 'idle');
  assert.equal(gk.animLock, 0);
  assert.ok(Math.abs(gk.z) < 0.05);
});

// ============================================================================
// 6. ALL 9 SHOT PROFILES + REYNOLDS DRAG CRISIS + BOUNDED MAGNUS + TRAJ CACHE
// ============================================================================
test('6. BallPhysics: Reynolds drag transition, bounded Magnus lift, 9 distinct shot flights, and shared trajectory cache', () => {
  // Verify Reynolds drag crisis transition: Cd(low) > Cd(high)
  const cdSlow = computeAeroCd(6.0);
  const cdMid = computeAeroCd(11.5);
  const cdFast = computeAeroCd(28.0);
  assert.ok(cdSlow > 0.40 && cdMid > 0.30 && cdMid < 0.36 && cdFast < 0.24, `Unexpected Cd curve: ${cdSlow}, ${cdMid}, ${cdFast}`);

  // Verify bounded Magnus lift scale
  const mLow = computeMagnusSpinScale(10, 22);
  const mHigh = computeMagnusSpinScale(120, 22);
  assert.ok(mLow > 0.5 && mLow <= 1.22);
  assert.ok(mHigh >= 0.55 && mHigh <= 1.22);

  // Simulate all 9 shot types from 22m out (x0 = 30.5 -> goalX = 52.5)
  const x0 = 30.5;
  const goalX = HALF_W;
  const rows: string[] = [];
  const results: Record<string, any> = {};

  for (const shotType of Object.keys(SHOT_PROFILES)) {
    const sol = solveBallisticShot({
      x0,
      y0: BALL_R,
      z0: 2.0,
      goalX,
      aimZ: -2.2,
      attackDir: 1,
      power: 0.72,
      shotType,
      shotPowerAttr: 85,
      curveAttr: 86,
      curlSign: 1,
      errAngle: 0,
      knuckleSeed: shotType === 'knuckleball_shot' ? 2.15 : 0,
    });
    const launchSpd = Math.hypot(sol.vx, sol.vy, sol.vz);
    results[shotType] = { ...sol, launchSpd };
    rows.push(
      `${shotType.padEnd(17)} | spd=${launchSpd.toFixed(1).padStart(4)}m/s elev=${sol.launchElevDeg.toFixed(1).padStart(4)}deg peakY=${sol.peakY.toFixed(2)}m goalY=${sol.predictedGoalY.toFixed(2)}m bend=${sol.lateralBend.toFixed(2)}m`
    );
  }

  console.log('\n[9 SHOT PROFILES @ 22m, 72% POWER]\n' + rows.join('\n'));

  // Distinct physical flight invariants across shot types
  assert.ok(results.low_driven_shot.predictedGoalY < 0.55 && results.low_driven_shot.peakY < 0.78, `Low driven must stay low (peakY=${results.low_driven_shot.peakY}, goalY=${results.low_driven_shot.predictedGoalY})`);
  assert.ok(results.chip_shot.peakY > 3.1, 'Chip shot must soar cleanly above GK');
  assert.ok(Math.abs(results.finesse_shot.lateralBend) > 0.75, 'Finesse shot must show real Magnus curl');
  assert.ok(Math.abs(results.outside_shot.lateralBend) > 0.65, 'Trivela shot must show real opposite Magnus curl');
  assert.ok(results.power_shot.launchSpd > results.normal_shot.launchSpd + 3.0, 'Power shot faster than normal shot');
  assert.ok(results.dipping_shot.peakY > results.dipping_shot.predictedGoalY + 0.35, 'Dipping shot must peak then drop');
  assert.ok(Math.abs(results.knuckleball_shot.lateralBend) > 0.25, 'Knuckleball must exhibit aerodynamic lateral sway');

  // Verify shared trajectory prediction cache avoids redundant integration within the same physics version
  const ball = new BallPhysics();
  ball.reset(0, 0);
  ball.pos.y = 1.5;
  ball.vel = { x: 18, y: 4, z: 2 };
  ball._trajDirty = true;
  const t1 = ball.predictTrajectory(2.0, 1 / 30);
  const t2 = ball.predictTrajectory(2.0, 1 / 30);
  assert.equal(t1, t2, 'Identical predictTrajectory call on unchanged ball version must return cached array reference');
  const vBefore = ball._trajVersion;
  ball.step(FIXED_DT, []);
  const t3 = ball.predictTrajectory(2.0, 1 / 30);
  assert.ok(t3.length > 0 && ball._trajVersion > vBefore, 'Stepping ball invalidates trajectory cache cleanly');
});
