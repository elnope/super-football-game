import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BallPhysics,
  FIXED_DT,
  GOAL_H,
  HALF_W,
  integrateBallSubstep,
  solveBallisticShot,
} from './BallPhysics';

test('normal shot elevation rises cleanly with shot power without staying low', () => {
  const powers = [0.22, 0.50, 0.78, 0.96];
  const heights = powers.map((power) => {
    const sol = solveBallisticShot({
      x0: 30,
      y0: 0.11,
      z0: 0,
      goalX: HALF_W,
      aimZ: 2.0,
      attackDir: 1,
      power,
      shotType: 'normal_shot',
      shotPowerAttr: 88,
      curveAttr: 85,
      curlSign: 1,
      errAngle: 0,
      knuckleSeed: 0,
    });
    return sol.predictedGoalY;
  });

  // Strict progressive rise from low -> mid -> upper corner -> over bar
  assert.ok(heights[0] < 1.2, `Low power should stay low, got ${heights[0]}`);
  assert.ok(heights[1] > 1.35 && heights[1] < 2.05, `Medium power should be mid-height, got ${heights[1]}`);
  assert.ok(heights[2] > 2.00 && heights[2] <= GOAL_H + 0.25, `High power should reach upper corner, got ${heights[2]}`);
  assert.ok(heights[3] > GOAL_H, `Overcharged power should sail over crossbar, got ${heights[3]}`);
  assert.ok(heights[0] < heights[1] && heights[1] < heights[2] && heights[2] < heights[3]);
});

test('low driven shot stays ultra-low regardless of high power', () => {
  const sol = solveBallisticShot({
    x0: 32,
    y0: 0.11,
    z0: -2,
    goalX: HALF_W,
    aimZ: 2.4,
    attackDir: 1,
    power: 0.88,
    shotType: 'low_driven_shot',
    shotPowerAttr: 90,
    curveAttr: 80,
    curlSign: 1,
    errAngle: 0,
    knuckleSeed: 0,
  });
  assert.ok(sol.predictedGoalY < 0.65, `Low driven should stay low, got ${sol.predictedGoalY}`);
  assert.ok(Math.hypot(sol.vx, sol.vz) > 28, 'Low driven should have brisk pace');
});

test('finesse and trivela produce pronounced opposite-direction Magnus lateral bend', () => {
  const finesse = solveBallisticShot({
    x0: 28,
    y0: 0.11,
    z0: 6,
    goalX: HALF_W,
    aimZ: -2.2,
    attackDir: 1,
    power: 0.72,
    shotType: 'finesse_shot',
    shotPowerAttr: 85,
    curveAttr: 90,
    curlSign: 1,
    errAngle: 0,
    knuckleSeed: 0,
  });
  const trivela = solveBallisticShot({
    x0: 28,
    y0: 0.11,
    z0: 6,
    goalX: HALF_W,
    aimZ: -2.2,
    attackDir: 1,
    power: 0.72,
    shotType: 'outside_shot',
    shotPowerAttr: 85,
    curveAttr: 90,
    curlSign: -1,
    errAngle: 0,
    knuckleSeed: 0,
  });

  assert.ok(Math.abs(finesse.lateralBend) > 1.6, `Finesse bend too weak: ${finesse.lateralBend}m`);
  assert.ok(Math.abs(trivela.lateralBend) > 1.4, `Trivela bend too weak: ${trivela.lateralBend}m`);
  assert.ok(Math.sign(finesse.lateralBend) === -Math.sign(trivela.lateralBend), 'Finesse and trivela should curve in opposite directions');
  assert.ok(Math.abs(finesse.predictedGoalZ - -2.2) < 0.65, `Finesse should bend back on target, got z=${finesse.predictedGoalZ}`);
});

test('dipping shot arcs above crossbar then plunges downward under the bar', () => {
  const sol = solveBallisticShot({
    x0: 26,
    y0: 0.11,
    z0: 0,
    goalX: HALF_W,
    aimZ: 1.5,
    attackDir: 1,
    power: 0.68,
    shotType: 'dipping_shot',
    shotPowerAttr: 90,
    curveAttr: 88,
    curlSign: 1,
    errAngle: 0,
    knuckleSeed: 0,
  });

  assert.ok(sol.peakY > GOAL_H + 0.35, `Dipping shot must peak clearly above bar, got peakY=${sol.peakY}`);
  assert.ok(sol.predictedGoalY < GOAL_H - 0.15, `Dipping shot must dip under bar, got y=${sol.predictedGoalY}`);
  assert.ok(sol.peakY - sol.predictedGoalY > 0.7, `Dipping drop too small: peak=${sol.peakY}, goal=${sol.predictedGoalY}`);
});

test('rising shot launches low and climbs steeply upward via backspin lift', () => {
  const sol = solveBallisticShot({
    x0: 28,
    y0: 0.11,
    z0: 0,
    goalX: HALF_W,
    aimZ: 1.0,
    attackDir: 1,
    power: 0.72,
    shotType: 'rising_shot',
    shotPowerAttr: 92,
    curveAttr: 90,
    curlSign: 1,
    errAngle: 0,
    knuckleSeed: 0,
  });

  assert.ok(sol.launchElevDeg < 6.0, `Rising shot should launch flat/low, got ${sol.launchElevDeg} deg`);
  assert.ok(sol.predictedGoalY > 1.75 && sol.predictedGoalY <= GOAL_H + 0.1, `Rising shot should climb into upper net, got ${sol.predictedGoalY}`);
});

test('knuckleball flies with near-zero spin and produces unmistakable lateral sway', () => {
  const sol = solveBallisticShot({
    x0: 25,
    y0: 0.11,
    z0: 0,
    goalX: HALF_W,
    aimZ: 0,
    attackDir: 1,
    power: 0.75,
    shotType: 'knuckleball_shot',
    shotPowerAttr: 90,
    curveAttr: 85,
    curlSign: 1,
    errAngle: 0,
    knuckleSeed: 1.7,
  });

  assert.equal(sol.spinX, 0);
  assert.equal(sol.spinY, 0);
  assert.equal(sol.spinZ, 0);

  // Measure lateral velocity sign changes / sway across flight
  const st = { x: 25, y: 0.11, z: 0, vx: sol.vx, vy: sol.vy, vz: sol.vz, sx: 0, sy: 0, sz: 0, knuckleSeed: 1.7, ft: 0 };
  let minVz = Infinity;
  let maxVz = -Infinity;
  for (let i = 0; i < 240; i++) {
    integrateBallSubstep(st, FIXED_DT / 4);
    if (st.vz < minVz) minVz = st.vz;
    if (st.vz > maxVz) maxVz = st.vz;
    if (st.x >= HALF_W) break;
  }
  assert.ok(maxVz - minVz > 2.2, `Knuckleball lateral sway delta too weak: ${(maxVz - minVz).toFixed(2)} m/s`);
});

test('chip shot clears rushing keeper height and drops into goal', () => {
  const sol = solveBallisticShot({
    x0: 36,
    y0: 0.11,
    z0: 0,
    goalX: HALF_W,
    aimZ: 0,
    attackDir: 1,
    power: 0.55,
    shotType: 'chip_shot',
    shotPowerAttr: 85,
    curveAttr: 85,
    curlSign: 1,
    errAngle: 0,
    knuckleSeed: 0,
  });
  assert.ok(sol.peakY > 3.2, `Chip peak should clear rushing GK, got ${sol.peakY}`);
  assert.ok(sol.launchElevDeg > 20, `Chip launch angle should be lofted, got ${sol.launchElevDeg}`);
});

test('BallPhysics predictTrajectory matches live step positions closely', () => {
  const ball = new BallPhysics();
  ball.reset(28, 2);
  ball.kick(25, 6.2, -2.5, 0, 48, 0, null, 0);
  const pred = ball.predictTrajectory(0.6, 1 / 60);
  const dummyEngine = { ai: null, passReceiverId: null };
  for (let i = 0; i < 36; i++) {
    ball.step(FIXED_DT, [], null, dummyEngine);
  }
  const predEnd = pred[Math.min(pred.length - 1, 36)];
  const err = Math.hypot(ball.pos.x - predEnd.x, ball.pos.y - predEnd.y, ball.pos.z - predEnd.z);
  assert.ok(err < 0.05, `Trajectory prediction diverged from live step by ${err.toFixed(4)}m`);
});
