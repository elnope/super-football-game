import test from 'node:test';
import assert from 'node:assert/strict';
import { ControlSelectionManager, SWITCH_PRIORITY } from './ControlSelection';

function makeMockEngine() {
  const players = [
    { def: { id: 'H_GK' }, teamIndex: 0, isGK: true, redCard: false, x: -50, z: 0 },
    { def: { id: 'H_1' }, teamIndex: 0, isGK: false, redCard: false, x: 5, z: 0 },
    { def: { id: 'H_2' }, teamIndex: 0, isGK: false, redCard: false, x: 8, z: 2 },
    { def: { id: 'H_3' }, teamIndex: 0, isGK: false, redCard: false, x: 11, z: -3 },
    { def: { id: 'H_4' }, teamIndex: 0, isGK: false, redCard: false, x: 14, z: 4 },
    { def: { id: 'H_5' }, teamIndex: 0, isGK: false, redCard: false, x: -10, z: -12 },
  ];
  const byId = new Map(players.map((p) => [p.def.id, p]));
  const engine = {
    simTime: 10.0,
    players,
    ball: { pos: { x: 6, z: 0 }, vel: { x: 0, z: 0 } },
    ballOwnerId: null as string | null,
    pendingPass: null as any,
    passReceiverId: null as string | null,
    getPlayerById: (id: string | null) => (id ? byId.get(id) || null : null),
    getAttackDir: () => 1,
    estimateArrivalTime: (p: any, tx: number, tz: number) => Math.hypot(p.x - tx, p.z - tz) / 8,
    _clearPendingPass() {
      engine.pendingPass = null;
      engine.passReceiverId = null;
    },
  };
  return engine;
}

test('manual switch S cycles cleanly through top 4 defenders without ping-ponging', () => {
  const engine = makeMockEngine();
  const mgr = new ControlSelectionManager(engine);
  mgr.request('H_1', SWITCH_PRIORITY.POSSESSION, 'init');

  const visited = new Set<string>([mgr.controlledPlayerId!]);
  for (let i = 0; i < 3; i++) {
    engine.simTime += 0.25;
    const ok = mgr.cycleManualDefender();
    assert.equal(ok, true);
    visited.add(mgr.controlledPlayerId!);
  }
  assert.equal(visited.size, 4, `Expected 4 distinct defenders cycled, got ${Array.from(visited).join(',')}`);
});

test('manual switch is NOT overwritten on next tick by auto-defend or stale pass lock', () => {
  const engine = makeMockEngine();
  engine.passReceiverId = 'H_1';
  engine.pendingPass = { receiverId: 'H_1' };
  const mgr = new ControlSelectionManager(engine);
  mgr.request('H_1', SWITCH_PRIORITY.POSSESSION, 'pass');

  // User manually switches away
  engine.simTime += 0.1;
  mgr.cycleManualDefender();
  const chosen = mgr.controlledPlayerId;
  assert.notEqual(chosen, 'H_1');
  assert.equal(engine.passReceiverId, null, 'Manual switch should clear stale passReceiverId');

  // Advance a tick and attempt auto-defend + pass_flight_lock overrides
  engine.simTime += 1 / 60;
  mgr.tickTimers(1 / 60);
  assert.equal(mgr.request('H_1', SWITCH_PRIORITY.AUTO_DEFEND, 'auto_defensive_closer'), false);
  assert.equal(mgr.request('H_1', SWITCH_PRIORITY.POSSESSION, 'pass_flight_lock'), false);
  assert.equal(mgr.controlledPlayerId, chosen);
});

test('directional switch picks teammate in arrow direction', () => {
  const engine = makeMockEngine();
  const mgr = new ControlSelectionManager(engine);
  mgr.request('H_1', SWITCH_PRIORITY.POSSESSION, 'init');

  // Point toward (-X, -Z) where H_5 sits
  const ok = mgr.directionalSwitch({ x: -1, z: -1 });
  assert.equal(ok, true);
  assert.equal(mgr.controlledPlayerId, 'H_5');
});
