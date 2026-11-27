// ============================================================================
// SIMULATION ANOMALY DETECTOR & ZERO-GC FRAME-TIME PROFILER
// ============================================================================
// Continuously monitors dribbling stability, ball impulse provenance, player
// displacement bounds, controller authority exclusivity, and browser frame
// pacing without allocating inside the 60 Hz simulation or render loops.

export type AnomalyKind =
  | 'UNEXPECTED_BALL_IMPULSE'
  | 'UNPRESSURED_POSSESSION_LOSS'
  | 'PLAYER_TELEPORT'
  | 'DUAL_CONTROLLER_WRITE'
  | 'FRAME_SPIKE'
  | 'SIM_OVERLOAD';

export interface SimEventRecord {
  tick: number;
  simTime: number;
  category: string;
  detail: string;
  value?: number;
}

export interface AnomalyRecord {
  tick: number;
  simTime: number;
  kind: AnomalyKind;
  detail: string;
  magnitude: number;
}

export interface FramePacingSnapshot {
  currentMs: number;
  medianMs: number;
  p95Ms: number;
  p99Ms: number;
  fps: number;
  onePercentLowFps: number;
  droppedFrames: number;
  spikeCount: number;
  simStepsLastFrame: number;
  overloadCount: number;
  sampleCount: number;
}

const EVENT_RING_SIZE = 240;
const ANOMALY_RING_SIZE = 48;
const FRAME_RING_SIZE = 240;

export class AnomalyMonitor {
  // Ring buffer for simulation audit events
  private events: SimEventRecord[] = [];
  // Ring buffer for detected anomalies
  private anomalies: AnomalyRecord[] = [];
  // Counts per anomaly category
  counts: Record<AnomalyKind, number> = {
    UNEXPECTED_BALL_IMPULSE: 0,
    UNPRESSURED_POSSESSION_LOSS: 0,
    PLAYER_TELEPORT: 0,
    DUAL_CONTROLLER_WRITE: 0,
    FRAME_SPIKE: 0,
    SIM_OVERLOAD: 0,
  };

  // Player displacement telemetry (simulation space)
  maxPlayerDispThisTick = 0;
  maxPlayerDispPlayerId: string | null = null;
  maxPlayerDispSession = 0;
  maxAllowedPlayerDispPerTick = 0.36; // ~21.6 m/s @ 60Hz (well above 11 m/s sprint, catches true warps)

  // Frame-time profiler (fixed typed arrays -> zero GC per frame!)
  private frameTimesMs = new Float64Array(FRAME_RING_SIZE);
  private scratchSort = new Float64Array(FRAME_RING_SIZE);
  private frameWriteIdx = 0;
  private frameSampleCount = 0;
  currentFrameMs = 16.67;
  droppedFrames = 0;
  spikeCount = 0;
  simStepsLastFrame = 1;
  overloadCount = 0;

  // Cached stats refreshed every ~15 frames to avoid sorting every frame
  private _cachedStats: FramePacingSnapshot = {
    currentMs: 16.67,
    medianMs: 16.67,
    p95Ms: 16.67,
    p99Ms: 16.67,
    fps: 60,
    onePercentLowFps: 60,
    droppedFrames: 0,
    spikeCount: 0,
    simStepsLastFrame: 1,
    overloadCount: 0,
    sampleCount: 0,
  };
  private _statsRefreshCountdown = 0;

  reset() {
    this.events.length = 0;
    this.anomalies.length = 0;
    this.counts = {
      UNEXPECTED_BALL_IMPULSE: 0,
      UNPRESSURED_POSSESSION_LOSS: 0,
      PLAYER_TELEPORT: 0,
      DUAL_CONTROLLER_WRITE: 0,
      FRAME_SPIKE: 0,
      SIM_OVERLOAD: 0,
    };
    this.maxPlayerDispThisTick = 0;
    this.maxPlayerDispPlayerId = null;
    this.maxPlayerDispSession = 0;
    this.frameWriteIdx = 0;
    this.frameSampleCount = 0;
    this.currentFrameMs = 16.67;
    this.droppedFrames = 0;
    this.spikeCount = 0;
    this.simStepsLastFrame = 1;
    this.overloadCount = 0;
    this._statsRefreshCountdown = 0;
  }

  recordEvent(tick: number, simTime: number, category: string, detail: string, value?: number) {
    if (this.events.length >= EVENT_RING_SIZE) {
      this.events.shift();
    }
    this.events.push({
      tick,
      simTime: Math.round(simTime * 100) / 100,
      category,
      detail,
      value: value !== undefined ? Math.round(value * 1000) / 1000 : undefined,
    });
  }

  recordAnomaly(tick: number, simTime: number, kind: AnomalyKind, detail: string, magnitude: number) {
    this.counts[kind] = (this.counts[kind] || 0) + 1;
    if (this.anomalies.length >= ANOMALY_RING_SIZE) {
      this.anomalies.shift();
    }
    this.anomalies.push({
      tick,
      simTime: Math.round(simTime * 100) / 100,
      kind,
      detail,
      magnitude: Math.round(magnitude * 1000) / 1000,
    });
    this.recordEvent(tick, simTime, `ANOMALY:${kind}`, detail, magnitude);
  }

  beginSimTick() {
    this.maxPlayerDispThisTick = 0;
    this.maxPlayerDispPlayerId = null;
  }

  observePlayerDisplacement(
    tick: number,
    simTime: number,
    playerId: string,
    disp: number,
    wasIntentionalSnap: boolean
  ) {
    if (wasIntentionalSnap) return;
    if (disp > this.maxPlayerDispThisTick) {
      this.maxPlayerDispThisTick = disp;
      this.maxPlayerDispPlayerId = playerId;
    }
    if (disp > this.maxPlayerDispSession) {
      this.maxPlayerDispSession = disp;
    }
    if (disp > this.maxAllowedPlayerDispPerTick) {
      this.recordAnomaly(
        tick,
        simTime,
        'PLAYER_TELEPORT',
        `Player ${playerId} moved ${disp.toFixed(3)}m in 1 tick (limit ${this.maxAllowedPlayerDispPerTick.toFixed(2)}m)`,
        disp
      );
    }
  }

  observeFrameTime(rawFrameMs: number, simSteps: number, overloaded: boolean, tick: number, simTime: number) {
    // Ignore huge resume/tab-switch gaps > 500ms if caller already paused; still cap for stats
    const clampedMs = Math.max(0.1, Math.min(250, rawFrameMs));
    this.currentFrameMs = clampedMs;
    this.simStepsLastFrame = simSteps;
    this.frameTimesMs[this.frameWriteIdx] = clampedMs;
    this.frameWriteIdx = (this.frameWriteIdx + 1) % FRAME_RING_SIZE;
    if (this.frameSampleCount < FRAME_RING_SIZE) this.frameSampleCount++;

    if (clampedMs > 25.0) {
      this.droppedFrames++;
    }
    if (clampedMs > 33.34) {
      this.spikeCount++;
    }
    if (overloaded) {
      this.overloadCount++;
      this.recordAnomaly(tick, simTime, 'SIM_OVERLOAD', `Substep cap reached (${simSteps} steps, ${clampedMs.toFixed(1)}ms)`, clampedMs);
    }

    this._statsRefreshCountdown--;
    if (this._statsRefreshCountdown <= 0) {
      this._statsRefreshCountdown = 12;
      this._recomputeFrameStats();
    }
  }

  private _recomputeFrameStats() {
    const n = this.frameSampleCount;
    if (n === 0) return;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const v = this.frameTimesMs[i];
      this.scratchSort[i] = v;
      sum += v;
    }
    // Sort active slice in-place using subarray view (no array allocation!)
    const view = this.scratchSort.subarray(0, n);
    view.sort();

    const medianMs = view[Math.floor(n * 0.5)];
    const p95Ms = view[Math.min(n - 1, Math.floor(n * 0.95))];
    const p99Ms = view[Math.min(n - 1, Math.floor(n * 0.99))];
    const avgMs = sum / n;

    this._cachedStats = {
      currentMs: this.currentFrameMs,
      medianMs,
      p95Ms,
      p99Ms,
      fps: avgMs > 0.01 ? 1000 / avgMs : 60,
      onePercentLowFps: p99Ms > 0.01 ? 1000 / p99Ms : 60,
      droppedFrames: this.droppedFrames,
      spikeCount: this.spikeCount,
      simStepsLastFrame: this.simStepsLastFrame,
      overloadCount: this.overloadCount,
      sampleCount: n,
    };
  }

  getFramePacingStats(): FramePacingSnapshot {
    if (this.frameSampleCount > 0 && this._cachedStats.sampleCount !== this.frameSampleCount) {
      this._recomputeFrameStats();
    }
    return this._cachedStats;
  }

  getTotalGameplayAnomalies(): number {
    return (
      this.counts.UNEXPECTED_BALL_IMPULSE +
      this.counts.UNPRESSURED_POSSESSION_LOSS +
      this.counts.PLAYER_TELEPORT +
      this.counts.DUAL_CONTROLLER_WRITE
    );
  }

  getLastAnomaly(): AnomalyRecord | null {
    return this.anomalies.length > 0 ? this.anomalies[this.anomalies.length - 1] : null;
  }

  getRecentAnomalies(): AnomalyRecord[] {
    return this.anomalies.slice();
  }

  getRecentEvents(limit = 32): SimEventRecord[] {
    return this.events.slice(-limit);
  }
}
