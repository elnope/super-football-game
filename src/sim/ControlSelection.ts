// ============================================================================
// AUTHORITATIVE SINGLE-OWNER PLAYER CONTROL & IMMEDIATE ZERO-DROP SWITCHING
// ============================================================================
// Combines donor defender-selection geometry from:
//  - modelence/open-soccer `switchScore` (carrier-velocity + goal-line intercept + goal-side reward)
//  - google-research/football `AI_GetBestSwitchTargetPlayer` (goal-side defender preference)
// Adds shooting-lane blocking, momentum alignment, explicit SelectionReason tracking,
// zero-drop immediate manual switching, latency instrumentation, and throttled preview updates.
import { HALF_W } from '../physics/BallPhysics';

export const SWITCH_PRIORITY = {
  AUTO_DEFEND: 10,
  LOOSE_BALL: 18,
  POSSESSION: 30,
  MANUAL: 50,
  EMERGENCY: 100,
} as const;

export type SelectionReason =
  | 'MANUAL_SWITCH'
  | 'DIRECTIONAL_SWITCH'
  | 'PASS_RECEIVER'
  | 'LOOSE_BALL_RECOVERY'
  | 'POSSESSION_GAIN'
  | 'DEFENSIVE_AUTO_SWITCH'
  | 'GOALKEEPER_POSSESSION'
  | 'RESTART'
  | 'INIT';

export interface RankedSwitchCandidate {
  p: any;
  score: number;
  eta: number;
  goalSide: boolean;
  blocksShootingLane: boolean;
}

export interface SwitchLatencyRecord {
  seq: number;
  reason: SelectionReason;
  fromId: string | null;
  toId: string;
  inputTs: number;
  processTs: number;
  commitTs: number;
  renderTs: number;
  inputToCommitMs: number;
  inputToRenderMs: number;
  frameBeforeMs: number;
  frameDuringMs: number;
  frameAfterMs: number;
}

export interface SwitchTelemetry {
  controlledId: string | null;
  nextCandidateId: string | null;
  lastReason: SelectionReason;
  lastDetail: string;
  manualLockRemaining: number;
  manualRequests: number;
  manualExecuted: number;
  manualDropped: number;
  rejectedReasons: string[];
  lastInputToCommitMs: number;
  lastInputToRenderMs: number;
  avgInputToCommitMs: number;
  maxInputToCommitMs: number;
  switchSpikeCount: number;
  topCandidates: Array<{ id: string; score: number; eta: number; goalSide: boolean }>;
}

function nowMs(): number {
  return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
}

function inferSelectionReason(priority: number, detail: string): SelectionReason {
  const d = (detail || '').toLowerCase();
  if (d.includes('dir_switch')) return 'DIRECTIONAL_SWITCH';
  if (priority >= SWITCH_PRIORITY.MANUAL && priority < SWITCH_PRIORITY.EMERGENCY) return 'MANUAL_SWITCH';
  if (d.includes('pass') || d.includes('throw_in_receiver')) return 'PASS_RECEIVER';
  if (d.includes('loose')) return 'LOOSE_BALL_RECOVERY';
  if (d.includes('gk_catch') || d.includes('gk_hold')) return 'GOALKEEPER_POSSESSION';
  if (d.includes('kickoff') || d.includes('set_piece') || d.includes('throw_in_taker') || d.includes('restart')) {
    return 'RESTART';
  }
  if (d.includes('auto_def') || priority <= SWITCH_PRIORITY.AUTO_DEFEND) return 'DEFENSIVE_AUTO_SWITCH';
  if (d.includes('init')) return 'INIT';
  return 'POSSESSION_GAIN';
}

export class ControlSelectionManager {
  engine: any;
  controlledPlayerId: string | null = null;
  manualLockTimer = 0;
  autoSwitchCooldown = 0;
  recentManualIds: string[] = [];
  lastManualCycleTime = -10;
  nextCandidateId: string | null = null;
  lastSwitchReason: SelectionReason = 'INIT';
  lastSwitchDetail = 'init';
  onManualSwitch: ((newId: string, prevId: string | null, reason: SelectionReason) => void) | null = null;
  onSelectionChanged: ((newId: string, prevId: string | null, reason: SelectionReason) => void) | null = null;

  // Latency & zero-drop audit telemetry
  manualRequests = 0;
  manualExecuted = 0;
  manualDropped = 0;
  switchSpikeCount = 0;
  selectionSeq = 0;
  lastSwitchRecord: SwitchLatencyRecord | null = null;
  private pendingRenderRecord: SwitchLatencyRecord | null = null;
  private pendingAfterFrameRecord: SwitchLatencyRecord | null = null;
  private commitLatencySum = 0;
  private commitLatencyCount = 0;
  private maxCommitLatencyMs = 0;
  private rejectedReasons: string[] = [];
  private previewRefreshAccum = 0;
  private cachedCandidates: RankedSwitchCandidate[] = [];

  constructor(engine: any) {
    this.engine = engine;
  }

  reset() {
    this.controlledPlayerId = null;
    this.manualLockTimer = 0;
    this.autoSwitchCooldown = 0;
    this.recentManualIds = [];
    this.lastManualCycleTime = -10;
    this.nextCandidateId = null;
    this.lastSwitchReason = 'INIT';
    this.lastSwitchDetail = 'reset';
    this.pendingRenderRecord = null;
    this.pendingAfterFrameRecord = null;
    this.previewRefreshAccum = 0;
    this.cachedCandidates = [];
  }

  resetMetrics() {
    this.manualRequests = 0;
    this.manualExecuted = 0;
    this.manualDropped = 0;
    this.switchSpikeCount = 0;
    this.commitLatencySum = 0;
    this.commitLatencyCount = 0;
    this.maxCommitLatencyMs = 0;
    this.rejectedReasons = [];
  }

  private _logRejection(reason: string) {
    this.rejectedReasons.push(reason);
    if (this.rejectedReasons.length > 12) this.rejectedReasons.shift();
  }

  tickTimers(dt: number) {
    if (this.manualLockTimer > 0) this.manualLockTimer = Math.max(0, this.manualLockTimer - dt);
    if (this.autoSwitchCooldown > 0) this.autoSwitchCooldown = Math.max(0, this.autoSwitchCooldown - dt);
    if (this.engine.simTime - this.lastManualCycleTime > 2.4 && this.recentManualIds.length > 0) {
      this.recentManualIds.length = 0;
    }
    // Update visual next-candidate preview at ~15Hz instead of 60Hz to save CPU while staying crisp!
    this.previewRefreshAccum += dt;
    if (this.previewRefreshAccum >= 1 / 15) {
      this.previewRefreshAccum = 0;
      this.updateNextCandidatePreview();
    }
  }

  /**
   * Called by StadiumRenderer / GameApp immediately after the frame presenting the new cursor renders,
   * recording exact end-to-end input -> render latency and frame-time spike telemetry!
   */
  observeRenderedFrame(frameMs: number, prevFrameMs: number) {
    if (this.pendingAfterFrameRecord) {
      this.pendingAfterFrameRecord.frameAfterMs = frameMs;
      this.pendingAfterFrameRecord = null;
    }
    if (this.pendingRenderRecord) {
      const rec = this.pendingRenderRecord;
      rec.renderTs = nowMs();
      rec.inputToRenderMs = Math.max(0, rec.renderTs - rec.inputTs);
      rec.frameBeforeMs = prevFrameMs;
      rec.frameDuringMs = frameMs;
      // Flag a switch-induced spike if the switch frame jumped > 8ms above preceding frame AND > 20ms
      if (frameMs > 20.0 && frameMs > prevFrameMs + 8.0) {
        this.switchSpikeCount++;
      }
      this.pendingAfterFrameRecord = rec;
      this.pendingRenderRecord = null;
    }
  }

  /**
   * Single authoritative setter for controlledPlayerId.
   * Respects priority locks so lower-priority auto systems NEVER overwrite a manual switch!
   */
  request(
    targetId: string | null,
    priority: number,
    detail = '',
    explicitReason?: SelectionReason,
    inputTs?: number
  ): boolean {
    if (!targetId) {
      this._logRejection(`null_target:${detail}`);
      return false;
    }
    const target = this.engine.getPlayerById(targetId);
    if (!target || target.teamIndex !== 0 || target.redCard) {
      this._logRejection(`invalid_target:${targetId}:${detail}`);
      return false;
    }
    if (targetId === this.controlledPlayerId) {
      if (priority >= SWITCH_PRIORITY.MANUAL) {
        this.manualLockTimer = Math.max(this.manualLockTimer, 0.85);
      }
      return true;
    }

    const reason = explicitReason || inferSelectionReason(priority, detail);

    // Protect manual switch lock from automatic defender switching, loose-ball auto-switch, or stale pass locks!
    if (this.manualLockTimer > 0 && priority < SWITCH_PRIORITY.MANUAL) {
      const isTruePossession =
        priority >= SWITCH_PRIORITY.POSSESSION &&
        (this.engine.ballOwnerId === targetId ||
          reason === 'RESTART' ||
          reason === 'GOALKEEPER_POSSESSION' ||
          detail === 'pass_launch_transfer' ||
          detail === 'clean_pickup' ||
          detail === 'tackle_win' ||
          detail === 'ball_owner');
      if (!isTruePossession) {
        this._logRejection(`manual_lock_blocked:${detail}->${targetId}`);
        return false;
      }
    }

    if (priority <= SWITCH_PRIORITY.AUTO_DEFEND && this.autoSwitchCooldown > 0) {
      this._logRejection(`auto_cooldown:${detail}->${targetId}`);
      return false;
    }

    const prevId = this.controlledPlayerId;
    const processTs = nowMs();
    const effInputTs = inputTs !== undefined && inputTs > 0 ? inputTs : processTs;

    this.controlledPlayerId = targetId;
    this.lastSwitchReason = reason;
    this.lastSwitchDetail = detail || reason;
    this.selectionSeq++;

    if (priority >= SWITCH_PRIORITY.MANUAL && priority < SWITCH_PRIORITY.EMERGENCY) {
      // Manual switch ALWAYS clears stale passReceiver lock so auto-receive NEVER snaps control back!
      if (this.engine.pendingPass && this.engine.pendingPass.receiverId !== targetId) {
        this.engine._clearPendingPass('CANCELLED');
      } else if (this.engine.passReceiverId && this.engine.passReceiverId !== targetId) {
        this.engine.passReceiverId = null;
      }
      this.manualLockTimer = 0.85;
      this.autoSwitchCooldown = 0.45;
      const commitTs = nowMs();
      const inputToCommitMs = Math.max(0, commitTs - effInputTs);
      this.commitLatencySum += inputToCommitMs;
      this.commitLatencyCount++;
      if (inputToCommitMs > this.maxCommitLatencyMs) this.maxCommitLatencyMs = inputToCommitMs;

      const rec: SwitchLatencyRecord = {
        seq: this.selectionSeq,
        reason,
        fromId: prevId,
        toId: targetId,
        inputTs: effInputTs,
        processTs,
        commitTs,
        renderTs: 0,
        inputToCommitMs,
        inputToRenderMs: 0,
        frameBeforeMs: 0,
        frameDuringMs: 0,
        frameAfterMs: 0,
      };
      this.lastSwitchRecord = rec;
      this.pendingRenderRecord = rec;
      if (this.onManualSwitch) this.onManualSwitch(targetId, prevId, reason);
    } else if (priority <= SWITCH_PRIORITY.LOOSE_BALL) {
      this.autoSwitchCooldown = 0.55;
    } else if (priority >= SWITCH_PRIORITY.POSSESSION) {
      this.manualLockTimer = 0;
    }

    if (this.onSelectionChanged) {
      this.onSelectionChanged(targetId, prevId, reason);
    }
    this.updateNextCandidatePreview();
    return true;
  }

  /**
   * Cursor invariant: guarantees controlledPlayerId always points to a valid active Home player.
   */
  ensureValidSelection(): boolean {
    const cur = this.controlledPlayerId ? this.engine.getPlayerById(this.controlledPlayerId) : null;
    if (cur && cur.teamIndex === 0 && !cur.redCard) return true;
    const ranked = this.rankDefenderCandidates(null);
    const fallback =
      ranked[0]?.p ||
      this.engine.players.find((p: any) => p.teamIndex === 0 && !p.isGK && !p.redCard) ||
      this.engine.players.find((p: any) => p.teamIndex === 0 && !p.redCard);
    if (!fallback) return false;
    return this.request(fallback.def.id, SWITCH_PRIORITY.EMERGENCY, 'ensure_valid_selection', 'DEFENSIVE_AUTO_SWITCH');
  }

  /**
   * Ranks eligible Home outfield defenders combining:
   *  - Predicted ball/carrier intercept position (~0.35s lookahead, open-soccer switchScore)
   *  - Goal-side positioning between threat and own goal (gfootball AI_GetBestSwitchTargetPlayer)
   *  - Shooting-lane blocking bonus when opponent is within 28m shooting zone
   *  - Momentum alignment toward the intercept point
   *  - Defensive role suitability (CB/CDM/LB/RB favored near own box)
   */
  rankDefenderCandidates(excludeId: string | null = null): RankedSwitchCandidate[] {
    const e = this.engine;
    const ball = e.ball;
    const owner = e.ballOwnerId ? e.getPlayerById(e.ballOwnerId) : null;
    const atkDir = e.getAttackDir(0);
    const ownGoalX = -atkDir * HALF_W;

    // Predict threat anchor (carrier velocity blended toward our goal, or free-ball trajectory)
    let predX: number;
    let predZ: number;
    if (owner && owner.teamIndex !== 0) {
      const gx = ownGoalX - owner.x;
      const gz = -owner.z;
      const gl = Math.hypot(gx, gz) || 1;
      let dirX = gx / gl;
      let dirZ = gz / gl;
      const cSpd = Math.hypot(owner.vx || 0, owner.vz || 0);
      if (cSpd > 0.8) {
        dirX = dirX * 0.52 + (owner.vx / cSpd) * 0.48;
        dirZ = dirZ * 0.52 + (owner.vz / cSpd) * 0.48;
        const dl = Math.hypot(dirX, dirZ) || 1;
        dirX /= dl;
        dirZ /= dl;
      }
      predX = Math.max(-HALF_W + 1, Math.min(HALF_W - 1, owner.x + dirX * 2.2));
      predZ = Math.max(-33, Math.min(33, owner.z + dirZ * 2.2));
    } else {
      predX = Math.max(-HALF_W + 1, Math.min(HALF_W - 1, ball.pos.x + ball.vel.x * 0.35));
      predZ = Math.max(-33, Math.min(33, ball.pos.z + ball.vel.z * 0.35));
    }

    const ballGoalDist = Math.hypot(predX - ownGoalX, predZ);
    const inShootingZone = ballGoalDist < 30.0;
    const toGoalX = (ownGoalX - predX) / Math.max(1, ballGoalDist);
    const toGoalZ = -predZ / Math.max(1, ballGoalDist);

    const out: RankedSwitchCandidate[] = [];
    for (let i = 0; i < e.players.length; i++) {
      const p = e.players[i];
      if (p.teamIndex !== 0 || p.isGK || p.redCard) continue;
      if (excludeId && p.def.id === excludeId) continue;

      const eta = e.estimateArrivalTime(p, predX, predZ, true);
      const pGoalDist = Math.hypot(p.x - ownGoalX, p.z);
      const goalSide = pGoalDist <= ballGoalDist + 1.8;

      // Shooting-lane blocking check: player positioned along vector from threat to own goal
      let blocksShootingLane = false;
      if (inShootingZone && goalSide) {
        const relX = p.x - predX;
        const relZ = p.z - predZ;
        const proj = relX * toGoalX + relZ * toGoalZ;
        if (proj > 0.4 && proj < ballGoalDist - 1.5) {
          const perp = Math.abs(relX * -toGoalZ + relZ * toGoalX);
          if (perp < 2.8) blocksShootingLane = true;
        }
      }

      // Momentum alignment bonus: reward defender already moving toward threat
      let momentumBonus = 0;
      const pSpd = Math.hypot(p.vx || 0, p.vz || 0);
      if (pSpd > 1.2) {
        const toThreatX = predX - p.x;
        const toThreatZ = predZ - p.z;
        const td = Math.hypot(toThreatX, toThreatZ) || 1;
        const dot = ((p.vx || 0) * toThreatX + (p.vz || 0) * toThreatZ) / (pSpd * td);
        momentumBonus = -dot * 0.14;
      }

      // Role bonus near own penalty area
      const role = p.def?.role || '';
      const isDefRole = role === 'CB' || role === 'LB' || role === 'RB' || role === 'CDM';
      const roleBonus = inShootingZone && isDefRole ? -0.16 : 0;

      const goalSideBonus = goalSide ? -0.32 : 0.45;
      const laneBonus = blocksShootingLane ? -0.28 : 0;
      const score = eta + goalSideBonus + laneBonus + momentumBonus + roleBonus;

      out.push({ p, score, eta, goalSide, blocksShootingLane });
    }
    out.sort((a, b) => a.score - b.score);
    this.cachedCandidates = out;
    return out;
  }

  /**
   * Computes the exact next defender that pressing S / Tab will switch to right now
   * (so the subtle pitch preview ring matches actual S behavior 100%).
   */
  getNextManualCandidate(): any | null {
    const curId = this.controlledPlayerId;
    const ranked = this.rankDefenderCandidates(null);
    if (ranked.length === 0) return null;

    const topPool = ranked.slice(0, Math.min(4, ranked.length));
    const fresh = topPool.find((c) => c.p.def.id !== curId && !this.recentManualIds.includes(c.p.def.id));
    if (fresh) return fresh.p;

    const nonCurrent = topPool.find((c) => c.p.def.id !== curId) || ranked.find((c) => c.p.def.id !== curId);
    return nonCurrent ? nonCurrent.p : null;
  }

  updateNextCandidatePreview() {
    const owner = this.engine.ballOwnerId ? this.engine.getPlayerById(this.engine.ballOwnerId) : null;
    if (owner && owner.teamIndex === 0) {
      this.nextCandidateId = null;
      return;
    }
    const next = this.getNextManualCandidate();
    this.nextCandidateId = next ? next.def.id : null;
  }

  /**
   * Immediate zero-drop manual switch (S or Tab):
   * Always cycles cleanly through top-4 non-GK outfield defenders without ping-ponging
   * and NEVER drops a valid request!
   */
  cycleManualDefender(inputTs?: number): boolean {
    this.manualRequests++;
    const curId = this.controlledPlayerId;
    const ranked = this.rankDefenderCandidates(null);
    if (ranked.length === 0) {
      this.manualDropped++;
      this._logRejection('no_eligible_defenders');
      return false;
    }

    const topPool = ranked.slice(0, Math.min(4, ranked.length));
    if (curId && !this.recentManualIds.includes(curId)) {
      this.recentManualIds.push(curId);
    }

    let chosen = topPool.find((c) => c.p.def.id !== curId && !this.recentManualIds.includes(c.p.def.id));
    if (!chosen) {
      this.recentManualIds = curId ? [curId] : [];
      chosen = topPool.find((c) => c.p.def.id !== curId) || ranked.find((c) => c.p.def.id !== curId);
    }
    if (!chosen) {
      this.manualDropped++;
      this._logRejection('only_one_eligible_defender');
      return false;
    }

    this.recentManualIds.push(chosen.p.def.id);
    if (this.recentManualIds.length > 4) this.recentManualIds.shift();
    this.lastManualCycleTime = this.engine.simTime;

    const ok = this.request(
      chosen.p.def.id,
      SWITCH_PRIORITY.MANUAL,
      'manual_s_cycle',
      'MANUAL_SWITCH',
      inputTs
    );
    if (ok) this.manualExecuted++;
    else this.manualDropped++;
    return ok;
  }

  /**
   * Immediate zero-drop directional switch (Shift + Arrows):
   * Evaluates angle cone + distance from current controlled player along input direction,
   * falling back to best-aligned teammate across the pitch if cone is sparse so it NEVER drops!
   */
  directionalSwitch(dir: { x: number; z: number; mag?: number }, inputTs?: number): boolean {
    this.manualRequests++;
    const cur = this.engine.getPlayerById(this.controlledPlayerId);
    const len = Math.hypot(dir.x, dir.z);
    if (!cur || len < 0.08) {
      // Fallback to manual cycle rather than silently dropping!
      this.manualRequests--; // cycleManualDefender increments manualRequests
      return this.cycleManualDefender(inputTs);
    }

    const nx = dir.x / len;
    const nz = dir.z / len;
    let bestCone: any = null;
    let bestConeScore = -1e9;
    let bestAny: any = null;
    let bestAnyScore = -1e9;

    for (let i = 0; i < this.engine.players.length; i++) {
      const p = this.engine.players[i];
      if (p.teamIndex !== 0 || p.isGK || p.redCard || p.def.id === cur.def.id) continue;
      const dx = p.x - cur.x;
      const dz = p.z - cur.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.5) continue;
      const dot = (dx * nx + dz * nz) / d;
      const score = dot * 3.0 - d * 0.045;
      if (dot > 0.25 && score > bestConeScore) {
        bestConeScore = score;
        bestCone = p;
      }
      if (score > bestAnyScore) {
        bestAnyScore = score;
        bestAny = p;
      }
    }

    const chosen = bestCone || bestAny;
    if (!chosen) {
      this.manualDropped++;
      this._logRejection('dir_switch_no_candidate');
      return false;
    }

    this.recentManualIds = [cur.def.id, chosen.def.id];
    this.lastManualCycleTime = this.engine.simTime;
    const ok = this.request(
      chosen.def.id,
      SWITCH_PRIORITY.MANUAL,
      'manual_dir_switch',
      'DIRECTIONAL_SWITCH',
      inputTs
    );
    if (ok) this.manualExecuted++;
    else this.manualDropped++;
    return ok;
  }

  getTelemetry(): SwitchTelemetry {
    const rec = this.lastSwitchRecord;
    return {
      controlledId: this.controlledPlayerId,
      nextCandidateId: this.nextCandidateId,
      lastReason: this.lastSwitchReason,
      lastDetail: this.lastSwitchDetail,
      manualLockRemaining: +this.manualLockTimer.toFixed(2),
      manualRequests: this.manualRequests,
      manualExecuted: this.manualExecuted,
      manualDropped: this.manualDropped,
      rejectedReasons: this.rejectedReasons.slice(-4),
      lastInputToCommitMs: rec ? +rec.inputToCommitMs.toFixed(2) : 0,
      lastInputToRenderMs: rec ? +rec.inputToRenderMs.toFixed(2) : 0,
      avgInputToCommitMs:
        this.commitLatencyCount > 0 ? +(this.commitLatencySum / this.commitLatencyCount).toFixed(2) : 0,
      maxInputToCommitMs: +this.maxCommitLatencyMs.toFixed(2),
      switchSpikeCount: this.switchSpikeCount,
      topCandidates: this.cachedCandidates.slice(0, 3).map((c) => ({
        id: c.p.def.id,
        score: +c.score.toFixed(2),
        eta: +c.eta.toFixed(2),
        goalSide: c.goalSide,
      })),
    };
  }
}
