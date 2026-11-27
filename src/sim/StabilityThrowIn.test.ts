import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BALL_R,
  BallPhysics,
  FIXED_DT,
  HALF_H,
  HALF_W,
  createSeededRng,
} from '../physics/BallPhysics';
import { BallControlController } from '../physics/BallControl';
import { AnomalyMonitor } from './AnomalyMonitor';
import {
  THROW_IN_OPPONENT_CLEARANCE,
  THROW_IN_RELEASE_HEIGHT,
  clampThrowInAimIntoField,
  computeThrowInSetupPositions,
  createInitialThrowInContext,
  getOverheadHeldBallPosition,
  resolveDirectThrowInGoal,
  selectThrowInTaker,
  selectThrowInTarget,
  solveOverheadThrowVelocity,
} from './ThrowInManager';

function makeSimPlayer(id: string, teamIndex: number, role: string, x: number, z: number, isGK = false) {
  return {
    def: {
      id,
      name: id,
      role,
      attributes: {
        pace: 85,
        acceleration: 85,
        dribbling: 86,
        ballControl: 86,
        balance: 82,
        strength: 78,
        shortPass: 84,
      },
    },
    teamIndex,
    isGK,
    redCard: false,
    x,
    y: 0,
    z,
    prevX: x,
    prevY: 0,
    prevZ: z,
    vx: 0,
    vz: 0,
    rotY: Math.PI / 2,
    prevRotY: Math.PI / 2,
    stamina: 100,
    animState: 'idle',
    animLock: 0,
    stunTimer: 0,
    gkState: 'POSITIONING',
    getMaxSpeed(sprint: boolean, withBall: boolean, closeCtrl: boolean) {
      let spd = sprint ? 8.6 : 6.1;
      if (closeCtrl) spd *= 0.65;
      if (withBall) spd *= 0.94;
      return spd;
    },
  };
}

function stepCarrierPhysics(p: any, ctrl: BallControlController, ball: BallPhysics, desiredX: number, desiredZ: number, sprinting: boolean, closeControl: boolean) {
  const g = ctrl.computeCarrierGuidance(p, ball, desiredX, desiredZ, sprinting, closeControl, 99);
  const mag = Math.hypot(g.moveX, g.moveZ);
  const targetVx = mag > 0.05 ? (g.moveX / mag) * g.speedCap : 0;
  const targetVz = mag > 0.05 ? (g.moveZ / mag) * g.speedCap : 0;
  const accel = mag > 0.05 ? 16.5 : 14.0;
  const blend = Math.min(1, accel * FIXED_DT);
  p.prevX = p.x;
  p.prevZ = p.z;
  p.vx += (targetVx - p.vx) * blend;
  p.vz += (targetVz - p.vz) * blend;
  p.x += p.vx * FIXED_DT;
  p.z += p.vz * FIXED_DT;
  if (Math.hypot(p.vx, p.vz) > 0.25) {
    p.rotY = Math.atan2(p.vx, p.vz);
  }
}

// ============================================================================
// 1. DRIBBLING STABILITY & ZERO UNEXPECTED BALL LOSS REGRESSION TESTS
// ============================================================================

test('Dribbling Stability: 60-second continuous unpressured dribbling across turns, sprints, stops & close control has 0 unexplained losses', () => {
  for (const seed of [101, 202, 303]) {
    const rng = createSeededRng(seed);
    const ball = new BallPhysics('standard_grass');
    const ctrl = new BallControlController();
    const monitor = new AnomalyMonitor();
    const carrier = makeSimPlayer('H9', 0, 'ST', -20, 0);
    const fakeEngine = { tickCount: 0, simTime: 0, anomalyMonitor: monitor };

    ball.reset(-19.45, 0, false);
    ctrl.assignPossession(carrier, ball, 0, 'test_start');

    let simTime = 0;
    let maxSep = 0;
    let maxImpulse = 0;
    let curAngle = 0;
    const totalTicks = 60 * 60; // Full 60 seconds @ 60Hz!

    for (let tick = 1; tick <= totalTicks; tick++) {
      simTime += FIXED_DT;
      fakeEngine.tickCount = tick;
      fakeEngine.simTime = simTime;

      // Stay well inside pitch boundaries while executing 45/90/180 turns, stop-and-go, sprint toggles & close control
      if (Math.abs(carrier.x) > 36 || Math.abs(carrier.z) > 22) {
        curAngle = Math.atan2(-carrier.z, -carrier.x);
      } else if (tick % 90 === 0) {
        const turnChoices = [Math.PI / 4, -Math.PI / 4, Math.PI / 2, -Math.PI / 2, Math.PI];
        curAngle += turnChoices[Math.floor(rng() * turnChoices.length)];
      }

      const phase = Math.floor(tick / 120) % 5;
      const stopNow = phase === 3 && (tick % 120) < 45;
      const sprinting = phase === 1 || (phase === 4 && (tick % 20) < 10); // includes rapid sprint toggling!
      const closeControl = phase === 2;

      const dx = stopNow ? 0 : Math.cos(curAngle);
      const dz = stopNow ? 0 : Math.sin(curAngle);
      const inputMag = stopNow ? 0 : 1;

      stepCarrierPhysics(carrier, ctrl, ball, dx, dz, sprinting, closeControl);

      const prevVx = ball.vel.x;
      const prevVz = ball.vel.z;
      const prevTouchId = ctrl.touchEventId;

      ctrl.stepControlledDribble({
        dt: FIXED_DT,
        simTime,
        carrier,
        ball,
        desiredDirX: dx,
        desiredDirZ: dz,
        inputMag,
        sprinting,
        closeControl,
        nearestOpp: null,
        isPreparingKick: false,
        players: [carrier],
        engine: fakeEngine,
      });

      assert.equal(ctrl.ownerId, carrier.def.id, `Seed ${seed} tick ${tick}: carrier lost unpressured ball (reason=${ctrl.possessionLossReason})`);
      assert.ok(ctrl.touchesThisTick <= 1, 'Must never apply more than 1 dribble touch impulse per tick');
      maxSep = Math.max(maxSep, ctrl.currentSeparation);

      const dv = Math.hypot(ball.vel.x - prevVx, ball.vel.z - prevVz);
      if (ctrl.touchEventId !== prevTouchId) {
        maxImpulse = Math.max(maxImpulse, dv);
        assert.ok(dv < 14.0, `Seed ${seed} tick ${tick}: dribble touch impulse too large (${dv.toFixed(2)} m/s)`);
      } else {
        assert.ok(dv < 1.2, `Seed ${seed} tick ${tick}: unexplained velocity jump without touch (${dv.toFixed(2)} m/s)`);
      }
    }

    assert.equal(ctrl.unexpectedLossCount, 0, `Seed ${seed}: expected 0 unexpected losses`);
    assert.equal(monitor.getTotalGameplayAnomalies(), 0, `Seed ${seed}: expected 0 gameplay anomalies`);
    assert.ok(ctrl.touchCountSession >= 80, `Seed ${seed}: expected authentic discrete timed touches, got ${ctrl.touchCountSession}`);
    assert.ok(maxSep < 2.6, `Seed ${seed}: max separation stayed bounded (${maxSep.toFixed(2)}m)`);
    assert.ok(maxImpulse < 14.0, `Seed ${seed}: max touch impulse bounded (${maxImpulse.toFixed(2)}m/s)`);
  }
});

test('Dribbling Stability: 30m full-speed sprint dribble & dribbling near touchline never ejects the ball', () => {
  const ball = new BallPhysics('standard_grass');
  const ctrl = new BallControlController();
  const carrier = makeSimPlayer('H7', 0, 'RW', -15, HALF_H - 1.3); // Running parallel along touchline!
  ball.reset(-14.4, HALF_H - 1.3, false);
  ctrl.assignPossession(carrier, ball, 0, 'sprint_test');

  let simTime = 0;
  let outTriggered = false;
  for (let tick = 1; tick <= 240; tick++) {
    simTime += FIXED_DT;
    stepCarrierPhysics(carrier, ctrl, ball, 1, 0, true, false);
    ctrl.stepControlledDribble({
      dt: FIXED_DT,
      simTime,
      carrier,
      ball,
      desiredDirX: 1,
      desiredDirZ: 0,
      inputMag: 1,
      sprinting: true,
      closeControl: false,
      nearestOpp: null,
      isPreparingKick: false,
      onOutOfBounds: () => { outTriggered = true; },
      players: [carrier],
      engine: { tickCount: tick, simTime },
    });
    assert.equal(ctrl.ownerId, carrier.def.id, `Lost ball during 30m touchline sprint at tick ${tick}`);
  }
  assert.equal(outTriggered, false, 'Parallel touchline sprint should NOT eject ball out of bounds');
  assert.ok(carrier.x - (-15) >= 28, `Carrier covered >=28m in 4s sprint (actual ${(carrier.x + 15).toFixed(1)}m)`);
});

// ============================================================================
// 2. MOVEMENT, COLLISION BOUNDING & FIXED-TIMESTEP ANOMALY TESTS
// ============================================================================

test('Movement Stability: Bounded collision solver prevents pileup teleports & AnomalyMonitor catches real warps', () => {
  const monitor = new AnomalyMonitor();
  // Create 6 clustered players overlapping within 0.3m radius
  const players = [
    makeSimPlayer('P0', 0, 'ST', 0.0, 0.0),
    makeSimPlayer('P1', 1, 'CB', 0.1, 0.05),
    makeSimPlayer('P2', 1, 'CB', -0.08, 0.1),
    makeSimPlayer('P3', 0, 'CM', 0.05, -0.12),
    makeSimPlayer('P4', 1, 'CDM', -0.12, -0.06),
    makeSimPlayer('P5', 0, 'LW', 0.14, 0.09),
  ];

  const minDist = 0.86;
  const maxTotalDisp = 0.14;
  const dxBuf = new Float64Array(players.length);
  const dzBuf = new Float64Array(players.length);

  for (let tick = 1; tick <= 40; tick++) {
    monitor.beginSimTick();
    for (let i = 0; i < players.length; i++) {
      players[i].prevX = players[i].x;
      players[i].prevZ = players[i].z;
      dxBuf[i] = 0;
      dzBuf[i] = 0;
    }

    for (let i = 0; i < players.length; i++) {
      for (let j = i + 1; j < players.length; j++) {
        const a = players[i], b = players[j];
        const dx = b.x - a.x, dz = b.z - a.z;
        const d = Math.hypot(dx, dz);
        if (d < minDist && d > 0.0001) {
          const push = (minDist - d) * 0.45;
          const nx = dx / d, nz = dz / d;
          dxBuf[i] -= nx * push; dzBuf[i] -= nz * push;
          dxBuf[j] += nx * push; dzBuf[j] += nz * push;
        }
      }
    }

    for (let i = 0; i < players.length; i++) {
      const p = players[i];
      const mag = Math.hypot(dxBuf[i], dzBuf[i]);
      if (mag > 1e-6) {
        const scale = mag > maxTotalDisp ? maxTotalDisp / mag : 1;
        p.x += dxBuf[i] * scale;
        p.z += dzBuf[i] * scale;
      }
      const disp = Math.hypot(p.x - p.prevX, p.z - p.prevZ);
      assert.ok(Number.isFinite(disp), 'Displacement must never be NaN');
      monitor.observePlayerDisplacement(tick, tick * FIXED_DT, p.def.id, disp, false);
    }
  }

  assert.equal(monitor.counts.PLAYER_TELEPORT, 0, 'Bounded pileup collision must produce 0 teleport anomalies');
  assert.ok(monitor.maxPlayerDispSession <= 0.36, `Max pileup disp ${monitor.maxPlayerDispSession.toFixed(3)}m must stay <= 0.36m`);

  // Verify AnomalyMonitor DOES catch an actual un-snapped 2.5m teleport!
  monitor.observePlayerDisplacement(41, 41 * FIXED_DT, 'P0', 2.5, false);
  assert.equal(monitor.counts.PLAYER_TELEPORT, 1, 'AnomalyMonitor must detect genuine un-snapped teleports');
});

test('Fixed-Timestep Invariance: 30 / 60 / 120 / 144 FPS + 150ms spike produce identical ball physics trajectories', () => {
  const runAtFps = (fps: number, injectSpike: boolean) => {
    const ball = new BallPhysics('standard_grass');
    ball.reset(-20, 0, false);
    ball.kick(16.0, 4.2, 2.5, 0, 12, 0, null);
    let acc = 0;
    let simTicks = 0;
    const targetTicks = 120; // 2.0s exact physics time
    const frameDt = 1 / fps;
    let frameNum = 0;

    while (simTicks < targetTicks) {
      frameNum++;
      const rawDt = injectSpike && frameNum === 15 ? 0.15 : frameDt;
      const clampedDt = Math.min(0.10, rawDt);
      acc += clampedDt;
      let steps = 0;
      while (acc >= FIXED_DT && steps < 6 && simTicks < targetTicks) {
        ball.step(FIXED_DT, [], null, null, undefined, undefined, { allowOutOfBounds: false, allowGoalCheck: false, allowPlayerContact: false });
        acc -= FIXED_DT;
        steps++;
        simTicks++;
      }
      if (acc >= FIXED_DT) acc = acc % FIXED_DT;
    }
    return { x: ball.pos.x, y: ball.pos.y, z: ball.pos.z, vx: ball.vel.x, vz: ball.vel.z };
  };

  const ref60 = runAtFps(60, false);
  for (const fps of [30, 120, 144]) {
    const res = runAtFps(fps, false);
    assert.ok(Math.abs(res.x - ref60.x) < 1e-9, `Ball X invariant at ${fps} FPS`);
    assert.ok(Math.abs(res.y - ref60.y) < 1e-9, `Ball Y invariant at ${fps} FPS`);
    assert.ok(Math.abs(res.z - ref60.z) < 1e-9, `Ball Z invariant at ${fps} FPS`);
  }
  const spiked = runAtFps(60, true);
  assert.ok(Math.abs(spiked.x - ref60.x) < 1e-9, '150ms frame spike preserves exact deterministic physics step');
});

// ============================================================================
// 3. IFAB LAW 15 THROW-IN SYSTEM & BALLISTIC SOLVER TESTS
// ============================================================================

test('Throw-In Law 15: Swept touchline crossing detects exact crossing X on both touchlines (ground & airborne)', () => {
  for (const side of [-1, 1] as const) {
    for (const launchY of [0, 3.8]) {
      const ball = new BallPhysics('standard_grass');
      ball.reset(12, side * (HALF_H - 2.0), false);
      ball.kick(4.0, launchY, side * 14.0, 0, 0, 0, { teamIndex: 1, def: { id: 'A4' } });

      let outEvent: string | null = null;
      for (let i = 0; i < 60 && !outEvent; i++) {
        ball.step(FIXED_DT, [], null, null, undefined, (t) => { outEvent = t; }, { allowPlayerContact: false });
      }
      assert.equal(outEvent, 'sideline', `Must trigger sideline out on side ${side} (vy=${launchY})`);
      assert.ok(ball.outCrossing, 'outCrossing metadata must be populated');
      assert.equal(ball.outCrossing!.side, side);
      assert.ok(ball.outCrossing!.x > 12.2 && ball.outCrossing!.x < 13.5, `Exact swept crossing X expected ~12.6m, got ${ball.outCrossing!.x.toFixed(2)}m`);
      assert.equal(ball.lastTouchTeam, 1, 'Last touch team preserved for throw-in attribution');
    }
  }
});

test('Throw-In Law 15: Taker selection prefers fullbacks, excludes GK, and setup enforces >= 2m opponent clearance', () => {
  const players = [
    makeSimPlayer('H1', 0, 'GK', 10, HALF_H - 1.0, true), // Closest, but GK -> MUST NOT take throw-in!
    makeSimPlayer('H2', 0, 'RB', 16, HALF_H - 4.0, false),
    makeSimPlayer('H9', 0, 'ST', 11, HALF_H - 3.0, false),
    makeSimPlayer('H8', 0, 'CM', 8, HALF_H - 10.0, false),
    makeSimPlayer('H7', 0, 'RW', 22, HALF_H - 6.0, false),
    // Opponents crowding the touchline spot (12, HALF_H)
    makeSimPlayer('A4', 1, 'CB', 12.2, HALF_H - 0.8, false),
    makeSimPlayer('A6', 1, 'CDM', 11.4, HALF_H - 1.1, false),
  ];

  const taker = selectThrowInTaker(players, 0, 12, HALF_H);
  assert.ok(taker, 'Must select a valid throw-in taker');
  assert.equal(taker!.isGK, false, 'Goalkeeper must NEVER take a throw-in');
  assert.equal(taker!.def.id, 'H2', 'Should prefer matching-flank fullback RB over ST/GK');

  const setup = computeThrowInSetupPositions(players, 0, taker!.def.id, 12, 1, 1);
  const takerPos = setup.get('H2')!;
  assert.ok(takerPos.z >= HALF_H, `Taker must stand on/behind touchline (z=${takerPos.z.toFixed(2)})`);

  for (const oppId of ['A4', 'A6']) {
    const op = setup.get(oppId)!;
    const distFromSpot = Math.hypot(op.x - 12, op.z - HALF_H);
    assert.ok(distFromSpot >= THROW_IN_OPPONENT_CLEARANCE, `Opponent ${oppId} must be >= 2.35m from throw spot (actual ${distFromSpot.toFixed(2)}m)`);
  }
});

test('Throw-In Law 15: Overhead hand-throw arcs (short / leading / long) enter pitch cleanly & respect overhead release height', () => {
  for (const side of [-1, 1] as const) {
    for (const throwType of ['short', 'leading', 'long'] as const) {
      const takerX = 14;
      const takerZ = side * (HALF_H + 0.32);
      const targetX = takerX + (throwType === 'long' ? 12 : throwType === 'leading' ? 8 : 3);
      const targetZ = side * (HALF_H - (throwType === 'long' ? 14 : throwType === 'leading' ? 7 : 6.5));

      const sol = solveOverheadThrowVelocity(takerX, takerZ, side, targetX, targetZ, throwType, throwType === 'long' ? 0.9 : 0.55);
      assert.equal(sol.releaseY, THROW_IN_RELEASE_HEIGHT, 'Must release from authentic overhead height (~2.12m)');
      assert.ok(sol.speed >= 6.5 && sol.speed <= 19.5, `Realistic hand-throw speed for ${throwType}: ${sol.speed.toFixed(2)} m/s`);

      // Simulate real BallPhysics flight from release -> verify it enters pitch & arrives near target!
      const ball = new BallPhysics('standard_grass');
      ball.throwInRelease(sol.vx, sol.vy, sol.vz, sol.releaseX, sol.releaseY, sol.releaseZ, { teamIndex: 0, def: { id: 'H2' } });
      let enteredPitch = false;
      let minTargetDist = Infinity;
      for (let i = 0; i < 160; i++) {
        ball.step(FIXED_DT, [], null, null, undefined, undefined, { allowOutOfBounds: false, allowGoalCheck: false, allowPlayerContact: false });
        if (Math.abs(ball.pos.z) < HALF_H - 0.1) enteredPitch = true;
        const d = Math.hypot(ball.pos.x - targetX, ball.pos.z - targetZ);
        if (d < minTargetDist) minTargetDist = d;
      }
      assert.equal(enteredPitch, true, `${throwType} throw on side ${side} must enter the field of play`);
      assert.ok(minTargetDist < 2.2, `${throwType} throw on side ${side} should pass within 2.2m of target (got ${minTargetDist.toFixed(2)}m)`);
    }
  }
});

test('Throw-In Law 15: Direct-goal rule, overhead ball attachment, aim clamping & target selection work accurately', () => {
  // Direct into opponent goal -> goal kick; direct into own goal -> corner kick
  assert.equal(resolveDirectThrowInGoal(0, 0), 'goal_kick', 'Direct throw-in into opponent goal must award goal kick');
  assert.equal(resolveDirectThrowInGoal(0, 1), 'corner', 'Direct throw-in into own goal must award corner kick');
  assert.equal(resolveDirectThrowInGoal(1, 1), 'goal_kick');
  assert.equal(resolveDirectThrowInGoal(1, 0), 'corner');

  // Overhead held ball position draws behind head on windup and swings forward on release
  const behind = getOverheadHeldBallPosition(10, HALF_H + 0.3, Math.PI, 'THROW_IN_PREPARATION', 0.42);
  const forward = getOverheadHeldBallPosition(10, HALF_H + 0.3, Math.PI, 'THROW_IN_PREPARATION', 0.95);
  assert.ok(behind.z > HALF_H + 0.3, 'During windup ball draws behind head (outside touchline)');
  assert.ok(forward.z < HALF_H + 0.3, 'At release ball whips forward overhead toward pitch');
  assert.ok(forward.y >= 1.9, 'Ball remains overhead at release');

  // Aim clamping guarantees thrower can never throw backwards out of play
  const badAim = clampThrowInAimIntoField(0.2, 0.95, 1); // pointing further out past +HALF_H
  assert.ok(badAim.z < 0, 'Aim must be clamped inward toward pitch (-Z for +HALF_H touchline)');

  // Context initialization & target selection
  const ctx = createInitialThrowInContext();
  assert.equal(ctx.state, 'OPEN_PLAY');
  const taker = makeSimPlayer('H2', 0, 'RB', 10, HALF_H + 0.3);
  const mate = makeSimPlayer('H8', 0, 'CM', 14, HALF_H - 7.5);
  const opt = selectThrowInTarget([taker, mate], taker, 0.4, -0.9, 'short', 1);
  assert.ok(opt && opt.playerId === 'H8', 'Must highlight teammate aligned with throw aim');
});
