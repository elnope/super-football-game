import test from 'node:test';
import assert from 'node:assert/strict';
import { BallPhysics, FIXED_DT, HALF_W } from '../physics/BallPhysics';
import { checkGKPhysicalContact, updatePredictiveGoalkeeper } from './GoalkeeperAI';

function makeGK(teamIndex: number, x: number, z: number) {
  return {
    def: {
      id: teamIndex === 1 ? 'AWAY_GK' : 'HOME_GK',
      attributes: { gkReflexes: 90, gkPositioning: 89, acceleration: 80, sprintSpeed: 78 },
    },
    teamIndex,
    isGK: true,
    redCard: false,
    x,
    y: 0,
    z,
    vx: 0,
    vz: 0,
    rotY: teamIndex === 1 ? -Math.PI / 2 : Math.PI / 2,
    stamina: 100,
    animState: 'idle',
    animLock: 0,
    animTimer: 0,
    gkState: 'POSITIONING',
    gkStateTimer: 0,
    gkDivePlan: null as any,
    gkRecoveryTimer: 0,
    setAnim(st: string, lock = 0) {
      this.animState = st;
      if (lock > 0) {
        this.animLock = lock;
        this.animTimer = 0;
      }
    },
    getMaxSpeed() {
      return 6.8;
    },
  };
}

test('SET_STEP does NOT clobber diveVz and GK dives with full velocity at takeoff', () => {
  const ball = new BallPhysics();
  ball.reset(26, 0);
  // Long shot toward +X goal (z = +2.2, reachable corner)
  ball.kick(26, 4.6, 2.2, 0, 0, 0, { teamIndex: 0, def: { id: 'ST' } });

  const gk = makeGK(1, HALF_W - 2.0, 0);
  const engine: any = {
    simTime: 0,
    difficulty: 'professional',
    ball,
    ballOwnerId: null,
    ballOwner: null,
    getAttackDir: (teamIdx: number) => (teamIdx === 0 ? 1 : -1),
    _lerpAngle: (a: number, b: number, t: number) => a + (b - a) * t,
    _clampToPitch: () => {},
  };

  const steer = (p: any, tx: number, tz: number) => {
    // Deliberately sets small shuffle velocity during SET_STEP
    p.vx = Math.sign(tx - p.x) * 0.5;
    p.vz = Math.sign(tz - p.z) * 0.5;
    p.x += p.vx * FIXED_DT;
    p.z += p.vz * FIXED_DT;
  };

  let saved = false;
  let launchedSpeedZ = 0;
  for (let tick = 0; tick < 80; tick++) {
    engine.simTime += FIXED_DT;
    updatePredictiveGoalkeeper(gk, engine, false, steer, () => {});
    if (gk.gkDivePlan && gk.gkDivePlan.launched && launchedSpeedZ === 0) {
      launchedSpeedZ = Math.abs(gk.vz);
    }
    // Step ball manually to check contact
    const prevX = ball.pos.x;
    const sub = {
      x: ball.pos.x, y: ball.pos.y, z: ball.pos.z,
      vx: ball.vel.x, vy: ball.vel.y, vz: ball.vel.z,
      sx: 0, sy: 0, sz: 0, knuckleSeed: 0, ft: ball.flightTime,
    };
    ball.step(FIXED_DT, [], null, { ai: null, passReceiverId: null });
    const hit = checkGKPhysicalContact(gk, ball.pos, engine);
    if (hit) {
      saved = true;
      break;
    }
    if (prevX <= HALF_W && ball.pos.x > HALF_W) break;
  }

  assert.ok(launchedSpeedZ > 2.5, `Dive takeoff velocity was clobbered: ${launchedSpeedZ.toFixed(2)} m/s`);
  assert.equal(saved, true, `GK failed to physically intercept reachable shot (gk.z=${gk.z.toFixed(2)}, ball.z=${ball.pos.z.toFixed(2)})`);
});

test('GK local left/right dive orientation is symmetric for Home and Away GKs', () => {
  const ballHome = new BallPhysics();
  ballHome.reset(-28, 0);
  // Shot toward Home GK (-X) heading to z = +2.4 (Home GK faces +X, so +Z is Home GK's RIGHT!)
  ballHome.kick(-25, 4.4, 2.4, 0, 0, 0, { teamIndex: 1, def: { id: 'A_ST' } });

  const homeGK = makeGK(0, -HALF_W + 2.0, 0);
  const engine: any = {
    simTime: 0,
    difficulty: 'professional',
    ball: ballHome,
    ballOwnerId: null,
    ballOwner: null,
    getAttackDir: (teamIdx: number) => (teamIdx === 0 ? 1 : -1),
    _lerpAngle: (a: number, b: number, t: number) => a + (b - a) * t,
  };
  updatePredictiveGoalkeeper(homeGK, engine, false, () => {}, () => {});
  assert.ok(homeGK.gkDivePlan, 'Home GK should create dive plan');
  assert.equal(homeGK.gkDivePlan.localSide, 1, 'Home GK facing +X should treat +Z as local RIGHT (+1)');

  // Away GK faces -X, so +Z is Away GK's LEFT (-1)!
  const ballAway = new BallPhysics();
  ballAway.reset(28, 0);
  ballAway.kick(25, 4.4, 2.4, 0, 0, 0, { teamIndex: 0, def: { id: 'H_ST' } });
  const awayGK = makeGK(1, HALF_W - 2.0, 0);
  engine.ball = ballAway;
  updatePredictiveGoalkeeper(awayGK, engine, false, () => {}, () => {});
  assert.ok(awayGK.gkDivePlan, 'Away GK should create dive plan');
  assert.equal(awayGK.gkDivePlan.localSide, -1, 'Away GK facing -X should treat +Z as local LEFT (-1)');
});
