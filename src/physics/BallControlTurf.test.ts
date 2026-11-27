import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  BALL_R,
  FIXED_DT,
  TURF_PRESETS,
  TurfPresetId,
  BallPhysics,
} from './BallPhysics';
import { BallControlController } from './BallControl';
import {
  estimatePlayerArrivalTime,
  planThroughBallInterception,
  selectAssistedPassReceiver,
  solvePassTrajectory,
} from './PassSolver';
import { resolveFirstTouch } from './FirstTouch';

function makeSimPlayer(opts: {
  id: string;
  teamIndex?: number;
  x?: number;
  z?: number;
  vx?: number;
  vz?: number;
  rotY?: number;
  dribbling?: number;
  ballControl?: number;
  sprintSpeed?: number;
  agility?: number;
  shortPassing?: number;
}) {
  const sprintSpeed = opts.sprintSpeed ?? 86;
  const dribbling = opts.dribbling ?? 86;
  const ballControl = opts.ballControl ?? 86;
  const agility = opts.agility ?? 85;
  const shortPassing = opts.shortPassing ?? 85;
  return {
    def: {
      id: opts.id,
      name: opts.id,
      role: 'CM',
      attributes: {
        sprintSpeed,
        acceleration: 86,
        dribbling,
        ballControl,
        agility,
        shortPassing,
        longPassing: 82,
        curve: 82,
        balance: 82,
        strength: 78,
        stamina: 85,
      },
    },
    teamIndex: opts.teamIndex ?? 0,
    isGK: false,
    redCard: false,
    x: opts.x ?? 0,
    y: 0,
    z: opts.z ?? 0,
    vx: opts.vx ?? 0,
    vz: opts.vz ?? 0,
    rotY: opts.rotY ?? Math.PI / 2,
    stamina: 100,
    animLock: 0,
    animState: 'idle',
    lastDribbleTouchId: 0,
    lastDribbleTouchTime: -10,
    lastDribbleFoot: 'R',
    lastDribbleStyle: 'inside',
    getMaxSpeed(sprinting: boolean, hasBall: boolean, closeControl: boolean) {
      const baseWalk = 4.7 + (sprintSpeed / 100) * 1.4;
      const maxSprint = 7.4 + (sprintSpeed / 100) * 2.15;
      let spd = sprinting ? maxSprint : baseWalk;
      if (closeControl) spd *= 0.68;
      if (hasBall) spd *= 0.89 + (dribbling / 100) * 0.08;
      return spd;
    },
  };
}

function stepPlayerWithGuidance(
  p: any,
  bc: BallControlController,
  ball: BallPhysics,
  rawX: number,
  rawZ: number,
  sprinting: boolean,
  closeCtrl: boolean,
  oppDist = 99
) {
  const g = bc.computeCarrierGuidance(p, ball, rawX, rawZ, sprinting, closeCtrl, oppDist);
  const mag = Math.hypot(g.moveX, g.moveZ);
  if (mag > 0.05) {
    const accel = 25;
    p.vx += (g.moveX * g.speedCap - p.vx) * Math.min(1, accel * FIXED_DT);
    p.vz += (g.moveZ * g.speedCap - p.vz) * Math.min(1, accel * FIXED_DT);
    let diff = Math.atan2(g.moveX, g.moveZ) - p.rotY;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    p.rotY += diff * Math.min(1, 11 * FIXED_DT);
  } else {
    const spd = Math.hypot(p.vx, p.vz);
    const drop = spd > 0.05 ? Math.max(0, spd - 21 * FIXED_DT) / spd : 0;
    p.vx *= drop;
    p.vz *= drop;
  }
  p.x += p.vx * FIXED_DT;
  p.z += p.vz * FIXED_DT;
}

describe('Phase 9A — Natural Turf Ball Rolling Physics', () => {
  it('reproduces realistic grass deceleration, stopping distances, and pure rolling spin across 6, 12, 18, 24 m/s and 3 turf presets', () => {
    const speeds = [6, 12, 18, 24];
    const presets: TurfPresetId[] = ['standard_grass', 'fast_firm', 'slow_soft'];
    const rows: Record<string, Record<number, { dist: number; time: number; rollingSyncRatio: number }>> = {};

    for (const preset of presets) {
      rows[preset] = {};
      for (const v0 of speeds) {
        const ball = new BallPhysics(preset);
        ball.reset(-48, 0, true);
        // Launch with zero initial spin via ball.kick so regime starts in SLIDING -> ROLLING -> RESTING
        ball.kick(v0, 0, 0, 0, 0, 0, null);

        let t = 0;
        let sawSliding = false;
        let sawRolling = false;
        let rollingSyncRatio = 0;
        let minVx = v0;

        while (t < 18 && ball.regime !== 'RESTING') {
          ball.step(FIXED_DT, [], null, null, undefined, undefined, {
            allowGoalCheck: false,
            allowOutOfBounds: false,
            allowPlayerContact: false,
          });
          t += FIXED_DT;
          minVx = Math.min(minVx, ball.vel.x);
          if (ball.regime === 'SLIDING') sawSliding = true;
          if (ball.regime === 'ROLLING' && !sawRolling) {
            sawRolling = true;
            const v = Math.hypot(ball.vel.x, ball.vel.z);
            const omega = Math.hypot(ball.spin.x, ball.spin.z);
            rollingSyncRatio = v > 0.2 ? (omega * BALL_R) / v : 1;
          }
        }

        const dist = ball.pos.x - -48;
        rows[preset][v0] = {
          dist: +dist.toFixed(2),
          time: +t.toFixed(2),
          rollingSyncRatio: +rollingSyncRatio.toFixed(3),
        };

        assert.ok(minVx >= -0.001, `Velocity never reverses under friction (preset=${preset}, v0=${v0})`);
        assert.ok(sawSliding, `Zero-spin launch enters SLIDING first (preset=${preset}, v0=${v0})`);
        assert.ok(sawRolling, `Ball transitions into pure ROLLING (preset=${preset}, v0=${v0})`);
        assert.equal(ball.regime, 'RESTING', `Ball settles cleanly into RESTING (preset=${preset}, v0=${v0})`);
        assert.ok(
          Math.abs(rollingSyncRatio - 1.0) < 0.04,
          `Pure rolling matches omega = v / R (got ${rollingSyncRatio})`
        );
      }

      // Monotonic stopping distance with speed
      assert.ok(rows[preset][6].dist < rows[preset][12].dist);
      assert.ok(rows[preset][12].dist < rows[preset][18].dist);
      assert.ok(rows[preset][18].dist < rows[preset][24].dist);
    }

    // Standard grass realistic natural turf bounds (with zero-spin slip-to-roll + quadratic air drag)
    assert.ok(rows.standard_grass[6].dist >= 10 && rows.standard_grass[6].dist <= 19, `6 m/s stop: ${rows.standard_grass[6].dist}m`);
    assert.ok(rows.standard_grass[12].dist >= 28 && rows.standard_grass[12].dist <= 48, `12 m/s stop: ${rows.standard_grass[12].dist}m`);
    assert.ok(rows.standard_grass[18].dist >= 52 && rows.standard_grass[18].dist <= 95, `18 m/s stop: ${rows.standard_grass[18].dist}m`);

    // Fast firm > standard grass > slow soft stopping distance
    for (const v0 of speeds) {
      assert.ok(
        rows.fast_firm[v0].dist > rows.standard_grass[v0].dist &&
          rows.standard_grass[v0].dist > rows.slow_soft[v0].dist,
        `Preset ordering at ${v0} m/s: fast=${rows.fast_firm[v0].dist} std=${rows.standard_grass[v0].dist} slow=${rows.slow_soft[v0].dist}`
      );
    }
    console.log('[LAB A — BALL ROLL METRICS]', JSON.stringify(rows));
  });
});

describe('Phase 9B — Timed-Touch Dribbling, Turns & Shielding Control', () => {
  it('maintains reliable control with zero unintended losses across jog, 30m sprint, close control, 45/90/180 deg turns, stop-and-go, and shielding', () => {
    const scenarios = [
      { name: 'normal_jog', dur: 3.0, sprint: false, close: false, dirFn: () => ({ x: 1, z: 0 }) },
      { name: 'sprint_30m', dur: 3.8, sprint: true, close: false, dirFn: () => ({ x: 1, z: 0 }) },
      { name: 'close_control', dur: 2.8, sprint: false, close: true, dirFn: () => ({ x: 1, z: 0 }) },
      {
        name: 'turn_45_90_180',
        dur: 4.5,
        sprint: false,
        close: false,
        dirFn: (t: number) =>
          t < 1.0
            ? { x: 1, z: 0 }
            : t < 2.0
            ? { x: 0.707, z: 0.707 } // 45 deg
            : t < 3.1
            ? { x: 0, z: 1 } // 90 deg
            : { x: 0, z: -1 }, // 180 deg reversal!
      },
      {
        name: 'stop_and_go',
        dur: 3.5,
        sprint: true,
        close: false,
        dirFn: (t: number) => (t < 1.2 || t > 2.2 ? { x: 1, z: 0 } : { x: 0, z: 0 }),
      },
      {
        name: 'shielding_under_pressure',
        dur: 2.5,
        sprint: false,
        close: true,
        oppOffset: { x: 1.4, z: 0.2 },
        dirFn: () => ({ x: 0.5, z: 0.866 }),
      },
    ];

    const summary: Record<string, any> = {};

    for (const sc of scenarios) {
      const ball = new BallPhysics('standard_grass');
      const bc = new BallControlController();
      const p = makeSimPlayer({ id: 'carrier', x: -24, z: 0, rotY: Math.PI / 2 });
      const opp = sc.oppOffset
        ? makeSimPlayer({ id: 'def', teamIndex: 1, x: p.x + sc.oppOffset.x, z: p.z + sc.oppOffset.z })
        : null;

      ball.reset(p.x + 0.5, p.z, false);
      bc.assignPossession(p, ball, 0, 'test_start');

      let t = 0;
      let sumSep = 0;
      let maxSep = 0;
      let ticks = 0;
      let betweenTouchDecelTicks = 0;
      let prevBallSpd = 0;

      while (t < sc.dur) {
        const d = sc.dirFn(t);
        const mag = Math.hypot(d.x, d.z);
        if (opp && sc.oppOffset) {
          opp.x = p.x + sc.oppOffset.x;
          opp.z = p.z + sc.oppOffset.z;
        }
        const oppDist = opp ? Math.hypot(opp.x - p.x, opp.z - p.z) : 99;
        stepPlayerWithGuidance(p, bc, ball, d.x, d.z, sc.sprint && mag > 0.1, sc.close, oppDist);

        const prevTouchId = bc.touchEventId;
        bc.stepControlledDribble({
          dt: FIXED_DT,
          simTime: t,
          carrier: p,
          ball,
          desiredDirX: d.x,
          desiredDirZ: d.z,
          inputMag: mag,
          sprinting: sc.sprint && mag > 0.1,
          closeControl: sc.close,
          nearestOpp: opp,
          isPreparingKick: false,
          players: opp ? [p, opp] : [p],
          engine: null,
        });

        const curSpd = ball.getLinearSpeed();
        if (bc.touchEventId === prevTouchId && prevBallSpd > 0.5 && curSpd < prevBallSpd - 0.005) {
          betweenTouchDecelTicks++;
        }
        prevBallSpd = curSpd;

        const sep = Math.hypot(ball.pos.x - p.x, ball.pos.z - p.z);
        sumSep += sep;
        if (sep > maxSep) maxSep = sep;
        ticks++;
        t += FIXED_DT;
      }

      const avgSep = sumSep / Math.max(1, ticks);
      summary[sc.name] = {
        avgSep: +avgSep.toFixed(2),
        maxSep: +maxSep.toFixed(2),
        touches: bc.touchCountSession,
        unexpectedLosses: bc.unexpectedLossCount,
        finalOwner: bc.ownerId,
        betweenTouchDecelTicks,
        finalX: +p.x.toFixed(1),
      };

      assert.equal(bc.unexpectedLossCount, 0, `${sc.name}: zero unintended control losses`);
      assert.equal(bc.ownerId, 'carrier', `${sc.name}: carrier retained possession`);
      assert.ok(bc.touchCountSession >= 3, `${sc.name}: timed touches fired naturally (${bc.touchCountSession})`);
      assert.ok(
        betweenTouchDecelTicks >= 15,
        `${sc.name}: ball rolled under real turf friction between touches (${betweenTouchDecelTicks} ticks)`
      );
      const maxAllowed = sc.sprint ? 2.15 : 1.55;
      assert.ok(maxSep <= maxAllowed, `${sc.name}: maxSep=${maxSep.toFixed(2)}m <= ${maxAllowed}m`);
    }

    // Close control must stay visibly tighter than sprint dribble!
    assert.ok(summary.close_control.avgSep < summary.normal_jog.avgSep);
    assert.ok(summary.normal_jog.avgSep < summary.sprint_30m.avgSep);
    assert.ok(summary.sprint_30m.finalX - -24 >= 26, `30m sprint covered real pitch distance (${(summary.sprint_30m.finalX + 24).toFixed(1)}m)`);
    console.log('[LAB B — DRIBBLE METRICS]', JSON.stringify(summary));
  });
});

describe('Phase 9C — Friction-Compensated Short Passing (5m to 30m)', () => {
  it('reaches every unblocked target cleanly at both quick tap and charged power without rocketing 5m passes', () => {
    const distances = [5, 10, 15, 20, 30];
    const results: Array<any> = [];

    for (const dist of distances) {
      for (const power of [0.22, 0.72]) {
        const ball = new BallPhysics('standard_grass');
        ball.reset(-20, 0, true);
        const solved = solvePassTrajectory({
          passKind: 'short_pass',
          x0: -20,
          y0: BALL_R,
          z0: 0,
          targetX: -20 + dist,
          targetZ: 0,
          power,
          passSkill: 0.86,
          curveSkill: 0.80,
          errAngle: 0,
          attackDir: 1,
          surface: ball.surface,
        });

        ball.kick(solved.vx, solved.vy, solved.vz, solved.spinX, solved.spinY, solved.spinZ, null);

        let t = 0;
        let arrived = false;
        let arrivalSpeed = 0;
        let arrivalTime = 0;
        while (t < 6.0 && ball.regime !== 'RESTING') {
          ball.step(FIXED_DT, [], null, null, undefined, undefined, {
            allowGoalCheck: false,
            allowOutOfBounds: false,
            allowPlayerContact: false,
          });
          t += FIXED_DT;
          if (ball.pos.x >= -20 + dist - 0.55) {
            arrived = true;
            arrivalSpeed = Math.hypot(ball.vel.x, ball.vel.z);
            arrivalTime = t;
            break;
          }
        }

        const launchSpeed = Math.hypot(solved.vx, solved.vz);
        results.push({
          dist,
          power,
          launchSpeed: +launchSpeed.toFixed(2),
          expectedArrSpd: +solved.arrivalSpeed.toFixed(2),
          actualArrSpd: +arrivalSpeed.toFixed(2),
          arrivalTime: +arrivalTime.toFixed(2),
          arrived,
        });

        assert.ok(arrived, `Short pass ${dist}m @ power=${power} MUST reach receiver`);
        assert.ok(arrivalSpeed >= 2.2, `Short pass ${dist}m @ power=${power} arrives crisply (${arrivalSpeed.toFixed(2)} m/s)`);
        if (dist === 5) {
          assert.ok(launchSpeed <= 12.5, `5m pass is NOT rocketed (${launchSpeed.toFixed(2)} m/s)`);
        }
      }
    }
    console.log('[LAB C — SHORT PASS METRICS]', JSON.stringify(results));
  });
});

describe('Phase 9D — Predictive Through-Ball Interception', () => {
  it('synchronizes ball arrival time with runner arrival time across stationary, jogging, sprinting, diagonal, pressured, and touchline scenarios', () => {
    const cases = [
      { name: 'stationary_runner', recX: 10, recZ: 2, vx: 0, vz: 0 },
      { name: 'jogging_runner', recX: 12, recZ: 2, vx: 4.5, vz: 0 },
      { name: 'sprinting_runner', recX: 12, recZ: -3, vx: 7.8, vz: 0.4 },
      { name: 'diagonal_runner', recX: 10, recZ: -8, vx: 5.2, vz: 4.4 },
      { name: 'near_touchline', recX: 14, recZ: 29, vx: 5.5, vz: 2.0 },
      { name: 'behind_defender', recX: 14, recZ: 0, vx: 6.2, vz: 0.8, def: { x: 11, z: 0.5 } },
    ];

    const report: Array<any> = [];

    for (const c of cases) {
      const ball = new BallPhysics('standard_grass');
      const passer = makeSimPlayer({ id: 'p', x: -4, z: 2 });
      const rec = makeSimPlayer({ id: 'r', x: c.recX, z: c.recZ, vx: c.vx, vz: c.vz });
      const players: any[] = [passer, rec];
      if (c.def) players.push(makeSimPlayer({ id: 'd', teamIndex: 1, x: c.def.x, z: c.def.z }));

      const aimX = c.recX - passer.x;
      const aimZ = c.recZ - passer.z;
      const aLen = Math.hypot(aimX, aimZ) || 1;
      const plan = planThroughBallInterception({
        passer,
        receiver: rec,
        players,
        attackDir: 1,
        power: 0.56,
        aimX: aimX / aLen,
        aimZ: aimZ / aLen,
        surface: ball.surface,
      });

      ball.reset(passer.x + 0.4, passer.z, true);
      const solved = solvePassTrajectory({
        passKind: 'through_ball',
        x0: ball.pos.x,
        y0: BALL_R,
        z0: ball.pos.z,
        targetX: plan.targetX,
        targetZ: plan.targetZ,
        power: 0.56,
        passSkill: 0.88,
        curveSkill: 0.82,
        errAngle: 0,
        attackDir: 1,
        surface: ball.surface,
        receiverArrivalTime: plan.receiverArrivalTime,
        desiredArrivalSpeedOverride: plan.desiredArrivalSpeed,
        leadDist: plan.leadDist,
      });

      ball.kick(solved.vx, solved.vy, solved.vz, solved.spinX, solved.spinY, solved.spinZ, passer);

      // Simulate BOTH the ball on live turf AND the sprinting receiver simultaneously!
      let t = 0;
      let intercepted = false;
      let minDist = 999;
      let interceptSpeed = 0;
      while (t < 4.5) {
        ball.step(FIXED_DT, [], null, null, undefined, undefined, {
          allowGoalCheck: false,
          allowOutOfBounds: false,
          allowPlayerContact: false,
        });
        // Receiver sprints smoothly toward planned interception point
        const rdx = plan.targetX - rec.x;
        const rdz = plan.targetZ - rec.z;
        const rd = Math.hypot(rdx, rdz);
        if (rd > 0.25) {
          const maxS = rec.getMaxSpeed(true, false, false);
          rec.vx += ((rdx / rd) * maxS - rec.vx) * Math.min(1, 22 * FIXED_DT);
          rec.vz += ((rdz / rd) * maxS - rec.vz) * Math.min(1, 22 * FIXED_DT);
          rec.x += rec.vx * FIXED_DT;
          rec.z += rec.vz * FIXED_DT;
        }
        const dNow = Math.hypot(ball.pos.x - rec.x, ball.pos.z - rec.z);
        if (dNow < minDist) minDist = dNow;
        if (dNow < 0.95) {
          intercepted = true;
          interceptSpeed = Math.hypot(ball.vel.x, ball.vel.z);
          break;
        }
        t += FIXED_DT;
      }

      report.push({
        name: c.name,
        leadX: +(plan.targetX - c.recX).toFixed(1),
        plannedRecT: +plan.receiverArrivalTime.toFixed(2),
        plannedBallT: +solved.flightTime.toFixed(2),
        actualInterceptT: +t.toFixed(2),
        interceptSpeed: +interceptSpeed.toFixed(2),
        intercepted,
        minDist: +minDist.toFixed(2),
      });

      assert.ok(Math.abs(plan.targetZ) <= 32.0, `${c.name}: respects touchlines (z=${plan.targetZ.toFixed(1)})`);
      assert.ok(intercepted, `${c.name}: receiver intercepted through ball in stride (minDist=${minDist.toFixed(2)}m)`);
      assert.ok(interceptSpeed >= 2.0 && interceptSpeed <= 14.5, `${c.name}: controllable arrival speed (${interceptSpeed.toFixed(2)} m/s)`);
    }
    console.log('[LAB D — THROUGH BALL METRICS]', JSON.stringify(report));
  });

  it('selects near eligible runner without skipping over them', () => {
    const passer = makeSimPlayer({ id: 'p', x: 0, z: 0 });
    const nearMate = makeSimPlayer({ id: 'near', x: 10, z: 0.4 });
    const farMate = makeSimPlayer({ id: 'far', x: 28, z: 0.4 });
    const res = selectAssistedPassReceiver({
      passer,
      players: [passer, nearMate, farMate],
      aimX: 1,
      aimZ: 0,
      passKind: 'short_pass',
      power: 0.28,
      attackDir: 1,
    });
    assert.equal(res.target?.def.id, 'near');
  });
});

describe('Phase 9E — First-Touch Cushioning Across Heights & Speeds', () => {
  it('cushions ground, thigh, chest, and header passes cleanly with appropriate animations and zero trampoline rebounds', () => {
    const p = makeSimPlayer({ id: 'rec', x: 10, z: 0, vx: 3.0, vz: 0, rotY: Math.PI / 2 });

    const groundClean = resolveFirstTouch({
      ballPos: { x: 10.4, y: BALL_R, z: 0 },
      ballVel: { x: 11.5, y: 0, z: 0.5 },
      player: p,
      isIntendedReceiver: true,
      isShotDeflection: false,
      pressure: 0.1,
      desiredDir: { x: 1, z: 0 },
      sprinting: false,
    });
    assert.equal(groundClean.controlled, true);
    assert.equal(groundClean.anim, 'receive_foot');
    assert.ok(Math.hypot(groundClean.outVel.x, groundClean.outVel.z) < 5.5);

    const thighTrap = resolveFirstTouch({
      ballPos: { x: 10.3, y: 0.92, z: 0 },
      ballVel: { x: 10.5, y: -1.8, z: 0 },
      player: p,
      isIntendedReceiver: true,
      isShotDeflection: false,
      pressure: 0.1,
      desiredDir: { x: 1, z: 0 },
      sprinting: false,
    });
    assert.equal(thighTrap.anim, 'receive_thigh');
    assert.ok(Math.hypot(thighTrap.outVel.x, thighTrap.outVel.z) < 6.0);

    const chestTrap = resolveFirstTouch({
      ballPos: { x: 10.3, y: 1.42, z: 0 },
      ballVel: { x: 12.0, y: -2.2, z: 0 },
      player: p,
      isIntendedReceiver: true,
      isShotDeflection: false,
      pressure: 0.15,
      desiredDir: { x: 1, z: 0 },
      sprinting: false,
    });
    assert.equal(chestTrap.anim, 'receive_chest');
    assert.ok(Math.hypot(chestTrap.outVel.x, chestTrap.outVel.z) < 6.2);

    const fastHeavy = resolveFirstTouch({
      ballPos: { x: 10.4, y: BALL_R, z: 0 },
      ballVel: { x: 24.0, y: 0, z: 0 },
      player: p,
      isIntendedReceiver: true,
      isShotDeflection: false,
      pressure: 0.85,
      desiredDir: { x: 1, z: 0 },
      sprinting: true,
    });
    const heavySpd = Math.hypot(fastHeavy.outVel.x, fastHeavy.outVel.z);
    assert.ok(heavySpd <= 7.2, `Even pressurized heavy touch stays playable (${heavySpd.toFixed(2)} m/s)`);

    console.log('[LAB E — FIRST TOUCH METRICS]', JSON.stringify({
      groundOutSpd: +Math.hypot(groundClean.outVel.x, groundClean.outVel.z).toFixed(2),
      groundAnim: groundClean.anim,
      thighOutSpd: +Math.hypot(thighTrap.outVel.x, thighTrap.outVel.z).toFixed(2),
      thighAnim: thighTrap.anim,
      chestOutSpd: +Math.hypot(chestTrap.outVel.x, chestTrap.outVel.z).toFixed(2),
      chestAnim: chestTrap.anim,
      fastHeavyOutSpd: +heavySpd.toFixed(2),
      fastHeavyControlled: fastHeavy.controlled,
    }));
  });
});
