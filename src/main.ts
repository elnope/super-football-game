// @ts-nocheck
import './ui/styles.css';
import { GAME_TEMPLATE } from './ui/template';
import { FORMATIONS } from './data/formations';
import { TEAMS } from './data/teams';
import {
  BALL_R,
  FIXED_DT,
  GOAL_H,
  GOAL_W,
  HALF_H,
  HALF_W,
  PITCH_H,
  PITCH_W,
  ROLLING_DECEL,
  SHOT_PROFILES,
  TURF_PRESETS,
  BallPhysics,
  computeContextualShotDispersion,
  solveBallisticShot,
} from './physics/BallPhysics';
import { BallControlController } from './physics/BallControl';
import { resolveFirstTouch } from './physics/FirstTouch';
import {
  classifyPassKind,
  estimatePlayerArrivalTime,
  planThroughBallInterception,
  selectAssistedPassReceiver,
  solvePassTrajectory,
} from './physics/PassSolver';
import { ControlSelectionManager, SWITCH_PRIORITY } from './sim/ControlSelection';
import { AnomalyMonitor } from './sim/AnomalyMonitor';
import { LooseBallRecoveryController } from './sim/LooseBallRecovery';
import {
  THROW_IN_BALL_OUT_COAST_SEC,
  THROW_IN_DELAY_LIMIT_SEC,
  THROW_IN_OPPONENT_CLEARANCE,
  clampThrowInAimIntoField,
  computeThrowInSetupPositions,
  createInitialThrowInContext,
  getOverheadHeldBallPosition,
  isThrowInActiveState,
  resolveDirectThrowInGoal,
  selectThrowInTaker,
  selectThrowInTarget,
  solveOverheadThrowVelocity,
} from './sim/ThrowInManager';
import {
  checkGKPhysicalContact,
  notifyGKContact,
  notifyGKDistribute,
  resetGoalkeeperForEvent,
  resolveGKSaveOutcome,
  updatePredictiveGoalkeeper,
} from './ai/GoalkeeperAI';
import {
  CoordinatedDefensiveAI,
  computeAssistedContainSteering,
  computeDefensiveShotPressure,
  resolvePhysicalContest,
  resolveStandingTackleAttempt,
} from './ai/DefensiveAI';
import { StadiumRenderer } from './render/StadiumRenderer';

const appRoot = document.getElementById('app');
if (appRoot) appRoot.innerHTML = GAME_TEMPLATE;

// ============================================================================
// 1. WEB AUDIO DYNAMIC SPORTS SOUND ENGINE
// ============================================================================
class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.crowdGain = null;
    this.crowdFilter = null;
    this.muted = false;
    this.volume = 0.7;
    this.initialized = false;
  }

  unlock() {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return;
    }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : this.volume;
      this.master.connect(this.ctx.destination);

      const bufSize = this.ctx.sampleRate * 2;
      const noiseBuf = this.ctx.createBuffer(1, bufSize, this.ctx.sampleRate);
      const out = noiseBuf.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < bufSize; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + w * 0.029;
        b1 = 0.985 * b1 + w * 0.032;
        b2 = 0.950 * b2 + w * 0.048;
        out[i] = (b0 + b1 + b2 + w * 0.02) * 0.45;
      }
      const src = this.ctx.createBufferSource();
      src.buffer = noiseBuf;
      src.loop = true;

      this.crowdFilter = this.ctx.createBiquadFilter();
      this.crowdFilter.type = 'bandpass';
      this.crowdFilter.frequency.value = 520;
      this.crowdFilter.Q.value = 0.7;

      this.crowdGain = this.ctx.createGain();
      this.crowdGain.gain.value = 0.14;

      src.connect(this.crowdFilter);
      this.crowdFilter.connect(this.crowdGain);
      this.crowdGain.connect(this.master);
      src.start();
      this.initialized = true;
    } catch (_) {}
  }

  setVolume(v) {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.master && !this.muted) this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.04);
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.04);
    return this.muted;
  }

  setCrowdExcitement(level) {
    if (!this.initialized || !this.crowdGain) return;
    const t = this.ctx.currentTime;
    const clamped = Math.max(0, Math.min(1, level));
    this.crowdGain.gain.setTargetAtTime(0.12 + clamped * 0.32, t, 0.25);
    this.crowdFilter.frequency.setTargetAtTime(480 + clamped * 760, t, 0.25);
  }

  playKick(power = 0.6) {
    if (!this.initialized || this.muted) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(145 + power * 60, t);
    osc.frequency.exponentialRampToValueAtTime(38, t + 0.11);
    g.gain.setValueAtTime(0.35 + power * 0.45, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
    osc.connect(g); g.connect(this.master);
    osc.start(t); osc.stop(t + 0.13);
  }

  playFootstep() {
    if (!this.initialized || this.muted) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(85, t);
    osc.frequency.exponentialRampToValueAtTime(35, t + 0.04);
    g.gain.setValueAtTime(0.06, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.045);
    osc.connect(g); g.connect(this.master);
    osc.start(t); osc.stop(t + 0.05);
  }

  playWhistle(long = false) {
    if (!this.initialized || this.muted) return;
    const t = this.ctx.currentTime;
    const dur = long ? 0.55 : 0.22;
    const osc = this.ctx.createOscillator();
    const lfo = this.ctx.createOscillator();
    const lfoG = this.ctx.createGain();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(2880, t);
    lfo.frequency.value = 34;
    lfoG.gain.value = 110;
    lfo.connect(lfoG); lfoG.connect(osc.frequency);
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.24, t + 0.025);
    g.gain.setValueAtTime(0.22, t + dur - 0.04);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(g); g.connect(this.master);
    osc.start(t); lfo.start(t);
    osc.stop(t + dur + 0.02); lfo.stop(t + dur + 0.02);
  }

  playPostHit() {
    if (!this.initialized || this.muted) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(420, t);
    osc.frequency.exponentialRampToValueAtTime(190, t + 0.24);
    g.gain.setValueAtTime(0.35, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
    osc.connect(g); g.connect(this.master);
    osc.start(t); osc.stop(t + 0.29);
  }

  playGoalRoar() {
    if (!this.initialized || this.muted) return;
    this.setCrowdExcitement(1.0);
    setTimeout(() => this.setCrowdExcitement(0.25), 3200);
  }

  playMenuClick() {
    if (!this.initialized || this.muted) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(620, t);
    osc.frequency.exponentialRampToValueAtTime(920, t + 0.05);
    g.gain.setValueAtTime(0.12, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
    osc.connect(g); g.connect(this.master);
    osc.start(t); osc.stop(t + 0.065);
  }
}

// ============================================================================
// 2. FC ONLINE CLASSIC KEYBOARD INPUT MANAGER (REBINDABLE + CONTEXTUAL)
// ============================================================================
const DEFAULT_BINDS = {
  moveUp: 'ArrowUp',
  moveDown: 'ArrowDown',
  moveLeft: 'ArrowLeft',
  moveRight: 'ArrowRight',
  sprint: 'KeyE',
  closeControl: 'KeyC',
  shortPass: 'KeyS',
  throughBall: 'KeyW',
  loftedPass: 'KeyA',
  shoot: 'KeyD',
  standingTackle: 'Space',
  finesseMod: 'KeyZ',
  modifierQ: 'KeyQ',
  skillMod: 'ShiftLeft',
  pause: 'Escape',
  cameraCycle: 'KeyV',
};

const BIND_LABELS = {
  moveUp: 'Move Up',
  moveDown: 'Move Down',
  moveLeft: 'Move Left',
  moveRight: 'Move Right',
  sprint: 'Sprint (E)',
  closeControl: 'Close Control / Jockey (C)',
  shortPass: 'Short Pass / Switch (S)',
  throughBall: 'Through Ball / GK Rush (W)',
  loftedPass: 'Lofted Pass / Slide Tackle (A)',
  shoot: 'Shoot / Assisted Contain (D)',
  standingTackle: 'Standing Tackle / Contest (Space)',
  finesseMod: 'Finesse Modifier (Z)',
  modifierQ: 'Chip / One-Two / 2nd Press (Q)',
  skillMod: 'Skill / Dir Switch (Shift)',
  pause: 'Pause / Cancel (Esc)',
  cameraCycle: 'Cycle Camera (V)',
};

class InputManager {
  constructor() {
    this.binds = { ...DEFAULT_BINDS };
    try {
      const saved = localStorage.getItem('ngwf26_binds');
      if (saved) Object.assign(this.binds, JSON.parse(saved));
    } catch (_) {}
    if (!this.binds.standingTackle) this.binds.standingTackle = 'Space';

    this.held = new Set();
    this.justPressed = new Set();
    this.justReleased = new Set();
    this.keyDownTimestamps = new Map();

    // Single authoritative ChargeState shared between HUD power gauge & kick execution
    this.charging = null;
    this.lastCommittedCharge = null;
    this.lastShootTapTime = -10;
    this.doubleTapWindow = 0.26;
    this.spaceDownTime = -10;
    this.pendingActions = [];
    this.rebindTarget = null;
    this.onRebindDone = null;
    this.onTacticKey = null;
    this.onPauseKey = null;
    this.onCameraKey = null;
    this.onDebugKey = null;
    this.isGameplayActive = null;
    this.lastMoveDir = { x: 1, z: 0 };

    this._bindEvents();
  }

  saveBinds() {
    try { localStorage.setItem('ngwf26_binds', JSON.stringify(this.binds)); } catch (_) {}
  }

  resetBinds() {
    this.binds = { ...DEFAULT_BINDS };
    this.saveBinds();
  }

  isCodeBoundTo(code, action) {
    if (action === 'skillMod') return code === this.binds.skillMod || code === 'ShiftRight';
    return code === this.binds[action];
  }

  isActionHeld(action) {
    if (action === 'skillMod') return this.held.has(this.binds.skillMod) || this.held.has('ShiftRight');
    return this.held.has(this.binds[action]);
  }

  clearAllKeys() {
    this.held.clear();
    this.justPressed.clear();
    this.justReleased.clear();
    this.keyDownTimestamps.clear();
    this.charging = null;
    this.pendingActions.length = 0;
  }

  _bindEvents() {
    const GAMEPLAY_PREVENT_CODES = new Set([
      'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
      'Space', 'Tab',
    ]);
    const ALWAYS_PREVENT_CODES = new Set(['F1', 'F2', 'F3', 'F4', 'F9']);

    window.addEventListener('keydown', (e) => {
      if (this.rebindTarget) {
        e.preventDefault();
        this.binds[this.rebindTarget] = e.code;
        this.saveBinds();
        const cb = this.onRebindDone;
        this.rebindTarget = null;
        if (cb) cb();
        return;
      }

      const gameplayActive = !this.isGameplayActive || this.isGameplayActive();
      if (ALWAYS_PREVENT_CODES.has(e.code) || (gameplayActive && GAMEPLAY_PREVENT_CODES.has(e.code))) {
        e.preventDefault();
      }
      if (e.repeat) return;

      if (e.code === 'F1' && this.onTacticKey) { this.onTacticKey('balanced'); return; }
      if (e.code === 'F2' && this.onTacticKey) { this.onTacticKey('attacking'); return; }
      if (e.code === 'F3' && this.onTacticKey) { this.onTacticKey('counter'); return; }
      if (e.code === 'F4' && this.onTacticKey) { this.onTacticKey('defensive'); return; }
      if (e.code === 'F9' && this.onDebugKey) { this.onDebugKey(); return; }
      if (this.isCodeBoundTo(e.code, 'pause')) {
        if (this.charging) {
          // Esc while charging cancels the pending kick cleanly instead of opening pause!
          this.charging = null;
          this.pendingActions.push({ type: 'manual_cancel' });
          return;
        }
        if (this.onPauseKey) { this.onPauseKey(); return; }
      }
      if (this.isCodeBoundTo(e.code, 'cameraCycle') && gameplayActive && this.onCameraKey) {
        this.onCameraKey();
        return;
      }

      this.held.add(e.code);
      this.justPressed.add(e.code);
      this.keyDownTimestamps.set(e.code, performance.now());
    }, { passive: false });

    window.addEventListener('keyup', (e) => {
      const gameplayActive = !this.isGameplayActive || this.isGameplayActive();
      if (ALWAYS_PREVENT_CODES.has(e.code) || (gameplayActive && GAMEPLAY_PREVENT_CODES.has(e.code))) {
        e.preventDefault();
      }
      this.held.delete(e.code);
      this.justReleased.add(e.code);
    }, { passive: false });

    window.addEventListener('blur', () => {
      this.held.clear();
      this.justPressed.clear();
      this.justReleased.clear();
      this.keyDownTimestamps.clear();
      this.charging = null;
    });
  }

  getMoveVector() {
    let x = 0, z = 0;
    if (this.isActionHeld('moveRight')) x += 1;
    if (this.isActionHeld('moveLeft'))  x -= 1;
    if (this.isActionHeld('moveUp'))    z -= 1;
    if (this.isActionHeld('moveDown'))  z += 1;
    const len = Math.hypot(x, z);
    if (len > 0) {
      x /= len; z /= len;
      this.lastMoveDir.x = x;
      this.lastMoveDir.z = z;
    }
    return { x, z, mag: len > 0 ? 1 : 0, lastX: this.lastMoveDir.x, lastZ: this.lastMoveDir.z };
  }

  resolveTick(hasPossession, nowSec, isReceiving = false, canAttackLoose = false, canDefensiveClear = false) {
    // CRITICAL FIX: Loose balls must NEVER hijack S as a pass when user wants an instant defender switch!
    // Only true possession, active pass reception, or an already-active charge puts S in attacking mode.
    const isStrictAttacking = hasPossession || isReceiving;
    const attackingContext = isStrictAttacking || !!this.charging;

    const pressed = (act) => this.justPressed.has(this.binds[act]);
    const released = (act) => this.justReleased.has(this.binds[act]);
    const getInputTs = (code) => this.keyDownTimestamps.get(code) ?? performance.now();

    if (pressed('standingTackle')) {
      this.spaceDownTime = nowSec;
    }
    const spaceHeld = this.isActionHeld('standingTackle');
    const spaceHoldDuration = spaceHeld ? Math.max(0, nowSec - this.spaceDownTime) : 0;

    const out = {
      move: this.getMoveVector(),
      sprint: this.isActionHeld('sprint'),
      closeControl: this.isActionHeld('closeControl'),
      jockey: !attackingContext && this.isActionHeld('closeControl'),
      fastJockey: !attackingContext && this.isActionHeld('closeControl') && this.isActionHeld('sprint'),
      assistedContain: !attackingContext && this.isActionHeld('shoot'),
      controlledContain: !attackingContext && this.isActionHeld('shoot') && this.isActionHeld('closeControl'),
      physicalContest: !attackingContext && spaceHeld && spaceHoldDuration >= 0.14,
      sprintPressure: !attackingContext && this.isActionHeld('shoot') && this.isActionHeld('sprint'),
      secondManPress: !attackingContext && this.isActionHeld('modifierQ'),
      gkRush: !attackingContext && this.isActionHeld('throughBall'),
      cancelReceive: isReceiving && this.isActionHeld('closeControl') && this.isActionHeld('sprint'),
      firedAction: null,
      firedActions: [],
      chargePower: 0,
      chargeStyle: 'normal',
      chargeActionKey: null,
    };

    const pushAct = (act) => {
      if (!act) return;
      out.firedActions.push(act);
      if (!out.firedAction) out.firedAction = act;
    };

    // Dedicated Tab ALWAYS switches defender immediately when not strictly holding ball possession
    if (!hasPossession && this.justPressed.has('Tab')) {
      this.charging = null;
      pushAct({ type: 'switch_player', inputTs: getInputTs('Tab') });
    }

    // Shift + Arrows: Skill move (attacking) or instant directional switch (defending)
    if (this.isActionHeld('skillMod') && (pressed('moveUp') || pressed('moveDown') || pressed('moveLeft') || pressed('moveRight'))) {
      const dirCode =
        pressed('moveRight') ? this.binds.moveRight :
        pressed('moveLeft') ? this.binds.moveLeft :
        pressed('moveUp') ? this.binds.moveUp : this.binds.moveDown;
      if (isStrictAttacking) {
        pushAct({ type: 'skill_move', dir: out.move });
      } else {
        pushAct({ type: 'dir_switch', dir: out.move, inputTs: getInputTs(dirCode) });
      }
    }

    if (attackingContext) {
      if (pressed('modifierQ') && !this.charging && hasPossession) {
        pushAct({ type: 'trigger_run' });
      }

      const chargeKeys = ['shoot', 'shortPass', 'throughBall', 'loftedPass'];
      if (!this.charging) {
        for (const k of chargeKeys) {
          if (pressed(k)) {
            const isDoubleTapShoot = (k === 'shoot' && (nowSec - this.lastShootTapTime) <= this.doubleTapWindow && !this.isActionHeld('skillMod'));
            if (k === 'shoot') this.lastShootTapTime = nowSec;
            this.charging = {
              key: k,
              startTime: nowSec,
              keyDownTs: getInputTs(this.binds[k]),
              modZ: this.isActionHeld('finesseMod'),
              modQ: this.isActionHeld('modifierQ'),
              modC: this.isActionHeld('closeControl'),
              modShift: this.isActionHeld('skillMod'),
              isDoubleTap: isDoubleTapShoot,
              normalizedPower: 0.14,
            };
            break;
          }
        }
      } else if (this.charging.key === 'shoot' && pressed('shoot') && !this.charging.modShift) {
        this.charging.isDoubleTap = true;
      }

      if (this.charging) {
        // FC Online Manual Cancel (C + E during charge)
        if (this.isActionHeld('closeControl') && this.isActionHeld('sprint') && (pressed('closeControl') || pressed('sprint'))) {
          this.charging = null;
          pushAct({ type: 'manual_cancel' });
        } else if (
          hasPossession &&
          (this.charging.key === 'shoot' || this.charging.key === 'loftedPass') &&
          pressed('shortPass')
        ) {
          // FC Online Fake Shot (D -> S + Dir) & Fake Cross (A -> S + Dir)
          const feintType = this.charging.key === 'shoot' ? 'fake_shot' : 'fake_cross';
          this.charging = null;
          pushAct({ type: feintType, dir: out.move });
        } else {
          if (this.isActionHeld('finesseMod')) this.charging.modZ = true;
          if (this.isActionHeld('modifierQ')) this.charging.modQ = true;
          if (this.isActionHeld('closeControl')) this.charging.modC = true;
          if (this.isActionHeld('skillMod')) this.charging.modShift = true;

          const elapsed = Math.max(0, nowSec - this.charging.startTime);
          const power = Math.min(1, 0.14 + (elapsed / 0.72) * 0.86);
          this.charging.normalizedPower = power;
          out.chargePower = power;
          out.chargeActionKey = this.charging.key;

          if (this.charging.key === 'shoot') {
            if (this.charging.modShift) {
              if (this.charging.modZ) out.chargeStyle = 'knuckleball';
              else if (this.charging.modQ) out.chargeStyle = 'dipping';
              else if (this.charging.modC) out.chargeStyle = 'rising';
              else out.chargeStyle = 'power';
            } else if (this.charging.isDoubleTap) out.chargeStyle = 'low_driven';
            else if (this.charging.modZ) out.chargeStyle = 'finesse';
            else if (this.charging.modQ) out.chargeStyle = 'chip';
            else if (this.charging.modC) out.chargeStyle = 'trivela';
          }

          if (released(this.charging.key) || elapsed >= 0.94) {
            const c = this.charging;
            this.charging = null;
            this.lastCommittedCharge = {
              key: c.key,
              hudPower: power,
              committedPower: power,
              duration: elapsed,
              style: out.chargeStyle,
              committedAt: nowSec,
            };
            if (c.key === 'shoot') {
              if (c.modShift) {
                if (c.modZ) pushAct({ type: 'knuckleball_shot', power, hudChargePower: power });
                else if (c.modQ) pushAct({ type: 'dipping_shot', power, hudChargePower: power });
                else if (c.modC) pushAct({ type: 'rising_shot', power, hudChargePower: power });
                else pushAct({ type: 'power_shot', power, hudChargePower: power });
              } else if (c.isDoubleTap) {
                pushAct({ type: 'low_driven_shot', power: Math.max(0.45, power), hudChargePower: power });
              } else if (c.modZ) pushAct({ type: 'finesse_shot', power, hudChargePower: power });
              else if (c.modQ) pushAct({ type: 'chip_shot', power, hudChargePower: power });
              else if (c.modC) pushAct({ type: 'outside_shot', power, hudChargePower: power });
              else pushAct({ type: 'normal_shot', power, hudChargePower: power });
            } else if (c.key === 'shortPass') {
              pushAct({ type: c.modQ ? 'one_two_pass' : 'short_pass', power, hudChargePower: power });
            } else if (c.key === 'throughBall') {
              pushAct({ type: c.modQ ? 'lofted_through' : 'through_ball', power, hudChargePower: power });
            } else if (c.key === 'loftedPass') {
              pushAct({ type: 'lofted_pass', power, hudChargePower: power });
            }
          }
        }
      }
    } else {
      // Defending / Loose-ball context:
      // - S / Tab: Instant player switch on keydown (ZERO drops!)
      // - Space: Standing tackle on press; hold Space -> physical shoulder contest
      // - D (held): Assisted containment & marking (Tactical default; auto-challenge only in Legacy)
      // - A: Slide tackle (or contextual defensive clearance if contesting aerial/box loose ball)
      this.charging = null;
      if (pressed('shortPass')) {
        pushAct({ type: 'switch_player', inputTs: getInputTs(this.binds.shortPass) });
      }
      if (pressed('standingTackle')) {
        pushAct({ type: 'standing_tackle', inputTs: getInputTs(this.binds.standingTackle) });
      }
      if (pressed('loftedPass')) {
        if (canDefensiveClear) {
          pushAct({ type: 'defensive_clearance', power: 0.80 });
        } else {
          pushAct({ type: 'slide_tackle' });
        }
      }
      if (canDefensiveClear && pressed('shoot')) {
        pushAct({ type: 'defensive_clearance', power: 0.76 });
      }
    }

    while (this.pendingActions.length > 0) {
      pushAct(this.pendingActions.shift());
    }

    this.justPressed.clear();
    this.justReleased.clear();
    return out;
  }

  triggerTouchAction(code, hasPossession) {
    if (hasPossession) {
      if (code === 'S') this.pendingActions.push({ type: 'short_pass', power: 0.52 });
      if (code === 'W') this.pendingActions.push({ type: 'through_ball', power: 0.62 });
      if (code === 'A') this.pendingActions.push({ type: 'lofted_pass', power: 0.68 });
      if (code === 'D') this.pendingActions.push({ type: 'normal_shot', power: 0.68 });
    } else {
      if (code === 'S') this.pendingActions.push({ type: 'switch_player', inputTs: performance.now() });
      if (code === 'A') this.pendingActions.push({ type: 'slide_tackle' });
      if (code === 'D') this.pendingActions.push({ type: 'standing_tackle' });
    }
  }
}

// ============================================================================
// 3. PLAYER ENTITY & AUTHORITATIVE 11v11 MATCH SIMULATION ENGINE
// ============================================================================
class SimPlayer {
  constructor(def, teamIndex, slotIndex, formationSlot) {
    this.def = def;
    this.teamIndex = teamIndex;
    this.slotIndex = slotIndex;
    this.isGK = def.role === 'GK';
    this.slot = formationSlot;

    this.x = 0; this.y = 0; this.z = 0;
    this.prevX = 0; this.prevY = 0; this.prevZ = 0;
    this.vx = 0; this.vz = 0;
    this.rotY = teamIndex === 0 ? Math.PI / 2 : -Math.PI / 2;
    this.prevRotY = this.rotY;
    this.stamina = 100;
    this.yellowCards = 0;
    this.redCard = false;

    this.animState = 'idle';
    this.animTimer = 0;
    this.animLock = 0;
    this.animPhase = Math.random() * Math.PI * 2;
    this.stunTimer = 0;
    this.tackleCooldown = 0;
    this.slideTimer = 0;
    this.slideDir = { x: 1, z: 0 };

    // Predictive Goalkeeper & Coordinated Defensive AI fields
    this.gkState = 'POSITIONING';
    this.gkPrevState = 'POSITIONING';
    this.gkStateEnteredAt = 0;
    this.gkLastTransitionReason = 'init';
    this.gkDiveAnimKey = 'NONE';
    this.gkStateTimer = 0;
    this.gkDivePlan = null;
    this.gkHoldTimer = 0;
    this.gkLandingTimer = 0;
    this.gkRecoveryTimer = 0;
    this.gkDistributeTimer = 0;
    this.gkTargetX = 0;
    this.gkTargetZ = 0;
    this.gkLastSaveOutcome = 'NONE';
    this.defensiveRole = 'BACK_LINE';
    this.markTargetId = null;
    this.feintBiteTimer = 0;

    this.runTriggerTimer = 0;
    this.oneTwoTimer = 0;
    this.dribbleTouchTimer = 0;
    this.lastDribbleTouchId = 0;
    this.lastDribbleTouchTime = -10;
    this.lastDribbleFoot = 'R';
    this.lastDribbleStyle = 'inside';
    this.dribbleInputX = 0;
    this.dribbleInputZ = 0;
    this.dribbleInputMag = 0;
    this.dribbleSprinting = false;
    this.dribbleCloseControl = false;
    this.onSave = null;
  }

  setAnim(state, lockDuration = 0) {
    if (this.animLock > 0 && lockDuration <= 0) return;
    this.animState = state;
    if (lockDuration > 0) {
      this.animLock = lockDuration;
      this.animTimer = 0;
    }
  }

  getMaxSpeed(sprinting, hasBall, closeControl) {
    const a = this.def.attributes;
    const baseWalk = 4.7 + (a.sprintSpeed / 100) * 1.4;
    const maxSprint = 7.4 + (a.sprintSpeed / 100) * 2.15;
    const fatigue = 0.78 + 0.22 * (this.stamina / 100);
    let spd = sprinting ? maxSprint : baseWalk;
    if (closeControl) spd *= 0.68;
    if (hasBall) spd *= 0.89 + (a.dribbling / 100) * 0.08;
    return spd * fatigue;
  }
}

class MatchEngine {
  constructor(audio) {
    this.audio = audio;
    this.ball = new BallPhysics();
    this.ballControl = new BallControlController();
    this.rollLabSpeedIdx = 0;
    this.players = [];
    this.playersById = new Map();
    this.homeTeam = TEAMS[0];
    this.awayTeam = TEAMS[1];
    this.homeFormation = '4-3-3';
    this.awayFormation = '4-2-3-1';
    this.difficulty = 'professional';
    this.defendingStyle = 'tactical';
    this.tactic = 'balanced';
    this.mode = 'match';
    this.halfLengthRealSec = 180;

    this.phase = 'menu';
    this.half = 1;
    this.matchClockSec = 0;
    this.simTime = 0;
    this.phaseTimer = 0;

    // Single authoritative owner of controlledPlayerId
    this.controlMgr = new ControlSelectionManager(this);
    this.selectionDirty = false;
    this.controlMgr.onManualSwitch = () => {
      if (this.ai && this.ai.defensiveAI) this.ai.defensiveAI.invalidateTeam(0);
    };
    this.controlMgr.onSelectionChanged = () => {
      this.selectionDirty = true;
    };
    this.looseBallMgr = new LooseBallRecoveryController();
    this.passReceiverId = null;
    this.lastKickerId = null;
    this.lastTouchPlayerId = null;
    this.possessionTeam = null;
    this.secondPressPlayerId = null;

    // Persistent Auto-Receiving ("Ball Gravity") & Audited Attacking Input Buffer
    this.pendingPass = null;
    this.bufferedAction = null;
    this.commandAuditLog = [];
    this.eventLog = [];
    this.lastPassCandidates = [];
    this.lastPassTelemetry = null;
    this.lastChargeAudit = null;
    this.lastContainMode = 'IDLE';
    this.lastTackleOutcome = 'NONE';

    // Authoritative IFAB Law 8 Restart Protection State Machine
    this.restartState = 'OPEN_PLAY';
    this.kickoffTakerId = null;
    this.kickoffSingleTouchLock = false;
    this.kickoffWaitTimer = 0;

    this.setPieceTeam = 0;
    this.setPiecePos = { x: 0, z: 0 };
    this.setPieceTakerId = null;
    this.kickoffTeam = 0;
    this.lastScorerId = null;

    // Authoritative IFAB Law 15 Throw-In Manager + Real-Time Anomaly & Movement Guard
    this.throwIn = createInitialThrowInContext();
    this.anomalyMonitor = new AnomalyMonitor();
    this.tickCount = 0;
    this.lastAlpha = 1;

    this.stats = this._emptyStats();
    this.replayCap = 260;
    this.replayPool = [];
    this.replayHead = 0;
    this.replayCount = 0;
    this.replayFrames = [];
    this.replayIndex = 0;
    this.replaySpeed = 0.42;

    this.onBanner = null;
    this.onPhaseChange = null;
    this.onCameraShake = null;
    this.ai = null;
  }

  /**
   * Synchronizes a player's interpolation snapshot to their current transform on
   * intentional teleports/resets (prevents streaks/warps and false teleport alarms!).
   */
  _snapPlayer(p) {
    if (!p) return;
    p.prevX = p.x;
    p.prevY = p.y;
    p.prevZ = p.z;
    p.prevRotY = p.rotY;
    p._intentionalSnapTick = this.tickCount;
  }

  _snapAllPlayers() {
    for (let i = 0; i < this.players.length; i++) {
      this._snapPlayer(this.players[i]);
    }
    this.ball.prevPos.x = this.ball.pos.x;
    this.ball.prevPos.y = this.ball.pos.y;
    this.ball.prevPos.z = this.ball.pos.z;
  }

  /**
   * Zero-GC O(N) lookup for the 2nd-last defender line (replaces filter/map/sort!).
   */
  _getSecondLastDefenderX(defendingTeam, attackDir) {
    let max1 = -999;
    let max2 = -999;
    for (let i = 0; i < this.players.length; i++) {
      const o = this.players[i];
      if (o.teamIndex !== defendingTeam || o.redCard) continue;
      const proj = o.x * attackDir;
      if (proj >= max1) {
        max2 = max1;
        max1 = proj;
      } else if (proj > max2) {
        max2 = proj;
      }
    }
    return max2 > -900 ? max2 : HALF_W;
  }

  getPlayerById(id) { return id ? (this.playersById.get(id) || null) : null; }
  get controlledPlayerId() { return this.controlMgr.controlledPlayerId; }
  set controlledPlayerId(id) { this.controlMgr.request(id, SWITCH_PRIORITY.POSSESSION, 'direct_assign'); }
  get controlledPlayer() { return this.getPlayerById(this.controlMgr.controlledPlayerId); }
  set controlledPlayer(p) { if (p && !p.redCard) this.controlMgr.request(p.def.id, SWITCH_PRIORITY.POSSESSION, 'direct_player_assign'); }
  get ballOwnerId() { return this.ball.ownerId; }
  set ballOwnerId(id) { this.ball.ownerId = id; }
  get ballOwner() { return this.getPlayerById(this.ball.ownerId); }
  get passReceiver() { return this.getPlayerById(this.passReceiverId); }
  get secondPressPlayer() { return this.getPlayerById(this.secondPressPlayerId); }

  _setBallOwner(p, reason = 'possession', isTackleWin = false) {
    if (p) {
      if (this.ballControl.ownerId !== p.def.id) {
        this.ballControl.assignPossession(p, this.ball, this.simTime, reason, isTackleWin);
      } else {
        this.ball.ownerId = p.def.id;
      }
      this.possessionTeam = p.teamIndex;
      this.lastTouchPlayerId = p.def.id;
      this.ball.lastTouchPlayerId = p.def.id;
      this.ball.lastTouchTeam = p.teamIndex;
    } else {
      if (this.ballControl.ownerId !== null) {
        const nextSt =
          reason.includes('pass') || reason.includes('shot') || reason.includes('through') || reason.includes('cross')
            ? 'KICK_RELEASE'
            : 'FREE_BALL';
        this.ballControl.releasePossession(this.ball, this.simTime, reason, nextSt, false);
      } else {
        this.ball.ownerId = null;
      }
    }
  }

  _clearPendingPass(reasonState = 'CANCELLED') {
    if (this.pendingPass) {
      this.pendingPass.state = reasonState;
    }
    this.pendingPass = null;
    this.passReceiverId = null;
  }

  _emptyStats() {
    return {
      goals: [0, 0], shots: [0, 0], shotsOnTarget: [0, 0],
      possessionTicks: [1, 1], passesAttempted: [0, 0], passesCompleted: [0, 0],
      tackles: [0, 0], fouls: [0, 0], yellowCards: [0, 0], redCards: [0, 0],
      corners: [0, 0], offsides: [0, 0], saves: [0, 0],
    };
  }

  startMatch(opts) {
    this.homeTeam = TEAMS[opts.homeIdx] || TEAMS[0];
    this.awayTeam = TEAMS[opts.awayIdx] || TEAMS[1];
    this.homeFormation = opts.homeFormation || this.homeTeam.defaultFormation;
    this.awayFormation = this.awayTeam.defaultFormation;
    this.difficulty = opts.difficulty || 'professional';
    this.halfLengthRealSec = (opts.halfMins || 3) * 60;
    this.mode = opts.mode || 'match';
    this.tactic = 'balanced';

    this.half = 1;
    this.matchClockSec = 0;
    this.simTime = 0;
    this.tickCount = 0;
    this.stats = this._emptyStats();
    this.replayHead = 0;
    this.replayCount = 0;
    this.replayPool = [];
    this.kickoffTeam = 0;
    this.controlMgr.reset();
    this.ballControl.reset();
    this.looseBallMgr.reset();
    this.throwIn = createInitialThrowInContext();
    this.anomalyMonitor.reset();
    this._clearPendingPass('CANCELLED');
    this.bufferedAction = null;
    this.commandAuditLog = [];
    this.eventLog = [];
    if (this.ai && this.ai.defensiveAI) this.ai.defensiveAI.reset();

    this._spawnTeams();
    this._setupKickoff(0);
    if (this.audio) this.audio.playWhistle(true);
    this._notifyPhase();
  }

  _pushEvent(tag, detail) {
    this.eventLog.push(`[${this.simTime.toFixed(1)}s] ${tag}: ${detail}`);
    if (this.eventLog.length > 14) this.eventLog.shift();
  }

  _spawnTeams() {
    this.players = [];
    this.playersById.clear();
    const hf = FORMATIONS[this.homeFormation];
    const af = FORMATIONS[this.awayFormation];

    const addP = (def, teamIdx, idx, slot) => {
      const p = new SimPlayer(def, teamIdx, idx, slot);
      p.onSave = () => { this.stats.saves[teamIdx]++; this._showBanner('GREAT SAVE!', p.def.name, 1.5); };
      this.players.push(p);
      this.playersById.set(def.id, p);
    };

    for (let i = 0; i < 11; i++) addP(this.homeTeam.players[i], 0, i, hf[i]);
    if (this.mode === 'match') {
      for (let i = 0; i < 11; i++) addP(this.awayTeam.players[i], 1, i, af[i]);
    } else {
      for (const i of [0, 2, 3, 5]) addP(this.awayTeam.players[i], 1, i, af[i]);
    }
  }

  getAttackDir(teamIndex) {
    const base = teamIndex === 0 ? 1 : -1;
    return this.half === 1 ? base : -base;
  }

  _auditCommand(stage, actionType, note = '') {
    this.commandAuditLog.push({
      tick: Math.round(this.simTime * 60),
      stage,
      actionType,
      note,
    });
    if (this.commandAuditLog.length > 32) this.commandAuditLog.shift();
  }

  /**
   * Authoritative IFAB Law 8 Kickoff Setup:
   * - Ball stationary at exact center spot (0, BALL_R, 0), NOT live until kicked!
   * - ALL players strictly in their own half.
   * - ALL opponents strictly outside the 9.15m center circle (>= 9.55m).
   * - Kicking team striker stands just behind the ball with a close midfield support option.
   */
  _setupKickoff(teamIndex) {
    this.phase = 'kickoff';
    this.restartState = 'RESTART_SETUP';
    this.phaseTimer = 0.45;
    this.kickoffWaitTimer = 0;
    this.kickoffTeam = teamIndex;
    this.kickoffSingleTouchLock = false;
    this.kickoffTakerId = null;

    this.ball.reset(0, 0, true);
    this.ballControl.reset();
    this._setBallOwner(null, 'kickoff_reset');
    this._clearPendingPass('CANCELLED');
    this.bufferedAction = null;
    this.controlMgr.reset();
    this.looseBallMgr.reset();
    if (this.ai && this.ai.defensiveAI) this.ai.defensiveAI.reset();

    const striker = this._findBestStriker(teamIndex);
    const support = this.players.find(
      (p) => p.teamIndex === teamIndex && !p.isGK && !p.redCard && p !== striker && (p.def.role === 'CM' || p.def.role === 'CAM' || p.def.role === 'CDM')
    ) || this.players.find((p) => p.teamIndex === teamIndex && !p.isGK && !p.redCard && p !== striker);

    for (const p of this.players) {
      if (p.redCard) continue;
      const dir = this.getAttackDir(p.teamIndex);
      let kx = p.slot.x * HALF_W * 0.78;
      // Ensure every player starts strictly inside their own half
      if (kx > -2.4) kx = -2.4 - (p.slotIndex % 3) * 2.6;
      let kz = p.slot.z * HALF_H * 0.86;
      if (p.isGK) {
        kx = -HALF_W + 2.8;
        kz = 0;
        resetGoalkeeperForEvent(p, this, 'KICKOFF', true);
      }

      let wx = kx * dir;
      let wz = kz * dir;

      // IFAB Law 8: defending team MUST be outside the 9.15m center circle AND inside own half!
      if (p.teamIndex !== teamIndex && !p.isGK) {
        if (wx * dir > -1.2) wx = -1.2 * dir;
        const distCenter = Math.hypot(wx, wz);
        if (distCenter < 9.65) {
          const ang = Math.atan2(wz, Math.abs(wx) < 0.5 ? -dir : wx);
          // Push radially into their own half beyond 9.65m
          const pushX = -dir * Math.max(4.5, Math.abs(Math.cos(ang)) * 9.8);
          const pushZ = Math.sin(ang) * 9.8;
          const r = Math.hypot(pushX, pushZ) || 1;
          wx = (pushX / r) * 9.85;
          wz = (pushZ / r) * 9.85;
        }
      }

      p.x = wx;
      p.y = 0;
      p.z = wz;
      p.vx = 0;
      p.vz = 0;
      p.rotY = dir > 0 ? Math.PI / 2 : -Math.PI / 2;
      p.prevX = p.x;
      p.prevY = p.y;
      p.prevZ = p.z;
      p.prevRotY = p.rotY;
      p.animLock = 0;
      p.animState = 'idle';
      p.stunTimer = 0;
      p.slideTimer = 0;
    }

    if (striker) {
      const kickDir = this.getAttackDir(teamIndex);
      striker.x = -kickDir * 0.52;
      striker.z = 0;
      striker.prevX = striker.x;
      striker.prevZ = striker.z;
      striker.rotY = kickDir > 0 ? Math.PI / 2 : -Math.PI / 2;
      striker.prevRotY = striker.rotY;
      this.kickoffTakerId = striker.def.id;
      if (teamIndex === 0) {
        this.controlMgr.request(striker.def.id, SWITCH_PRIORITY.POSSESSION, 'kickoff_striker');
      }
    }

    if (support) {
      const kickDir = this.getAttackDir(teamIndex);
      support.x = -kickDir * 4.6;
      support.z = 4.2;
      support.prevX = support.x;
      support.prevZ = support.z;
    }

    if (teamIndex !== 0) {
      const bestHomeDef = this.controlMgr.rankDefenderCandidates(null)[0]?.p;
      if (bestHomeDef) {
        this.controlMgr.request(bestHomeDef.def.id, SWITCH_PRIORITY.POSSESSION, 'kickoff_defend_select');
      }
    }
    this._ensureValidControlledPlayer();
  }

  /**
   * Hard-enforces IFAB Law 8 spatial boundaries every tick while waiting for kickoff.
   * Opponents cannot enter the 9.15m circle, cross halfway, press, or touch the ball.
   */
  _enforceKickoffBoundary() {
    this.ball.holdAt(0, BALL_R, 0, 0, 0, 0, true);
    this._setBallOwner(null);

    for (const p of this.players) {
      if (p.redCard) continue;
      const dir = this.getAttackDir(p.teamIndex);
      p.vx = 0;
      p.vz = 0;
      if (p.def.id === this.kickoffTakerId) {
        p.x = -dir * 0.52;
        p.z = 0;
        this._snapPlayer(p);
        continue;
      }
      let moved = false;
      // Every non-taker stays strictly in their own half
      if (p.x * dir > -0.8) { p.x = -0.8 * dir; moved = true; }
      // Defending team stays strictly >= 9.35m from center mark (IFAB 9.15m + clearance)
      if (p.teamIndex !== this.kickoffTeam) {
        const d = Math.hypot(p.x, p.z);
        if (d < 9.35) {
          const rx = p.x * dir <= -0.5 ? p.x : -dir * 5.0;
          const rz = p.z;
          const len = Math.hypot(rx, rz) || 1;
          p.x = (rx / len) * 9.55;
          p.z = (rz / len) * 9.55;
          if (p.x * dir > -0.8) p.x = -0.8 * dir;
          moved = true;
        }
      }
      if (moved) this._snapPlayer(p);
    }
  }

  _executeKickoffKick(taker, action, moveVec) {
    this.restartState = 'KICKOFF_COMMITTED';
    this._setBallOwner(taker);
    this.ball.pos.x = 0;
    this.ball.pos.y = BALL_R;
    this.ball.pos.z = 0;

    // Default kickoff aim toward support midfielder if user didn't hold an arrow
    const kickDir = this.getAttackDir(taker.teamIndex);
    const aim = moveVec && moveVec.mag > 0.08 ? moveVec : { x: -kickDir * 0.72, z: 0.69, mag: 1 };
    this._executePlayerAction(taker, action, aim);

    // Ensure ball actually moved cleanly into play (IFAB Law 8)
    if (Math.hypot(this.ball.vel.x, this.ball.vel.z) < 2.0) {
      this.ball.kick(-kickDir * 7.5, 0.14, 5.5, 0, 0, 0, taker, 0, 0xe2e8f0, 0.25, 'kickoff_pass');
    }

    this.kickoffTakerId = taker.def.id;
    this.kickoffSingleTouchLock = true;
    this.restartState = 'BALL_IN_PLAY';
    this.phase = 'playing';
    this._auditCommand('COMPLETED', action.type, 'legal_kickoff');
    this._notifyPhase();
  }

  _ensureValidControlledPlayer() {
    const cur = this.getPlayerById(this.controlledPlayerId);
    if (cur && cur.teamIndex === 0 && !cur.redCard) return;
    const fallback = this._findNearestPlayer(0, this.ball.pos.x, this.ball.pos.z, true) || this.players.find(p => p.teamIndex === 0 && !p.redCard);
    if (fallback) this.controlMgr.request(fallback.def.id, SWITCH_PRIORITY.EMERGENCY, 'ensure_valid_player');
  }

  _findBestStriker(teamIndex) {
    const team = this.players.filter(p => p.teamIndex === teamIndex && !p.isGK && !p.redCard);
    return team.find(p => p.def.role.includes('ST')) || team[team.length - 1] || team[0];
  }

  _showBanner(title, sub, duration = 2.0) {
    if (this.onBanner) this.onBanner(title, sub, duration);
  }

  _notifyPhase() {
    if (this.onPhaseChange) this.onPhaseChange(this.phase);
  }

  // ==================== FIXED 60Hz SIMULATION STEP ====================
  step(inputState) {
    if (this.phase === 'menu' || this.phase === 'paused' || this.phase === 'halftime' || this.phase === 'fulltime') {
      return;
    }

    this.tickCount++;
    this.anomalyMonitor.beginSimTick();

    // Snapshot previous positions/rotations for smooth 60/120/144 FPS sub-tick interpolation
    for (let i = 0; i < this.players.length; i++) {
      const p = this.players[i];
      p.prevX = p.x;
      p.prevY = p.y;
      p.prevZ = p.z;
      p.prevRotY = p.rotY;
      p._movedByThisTick = null;
    }

    const ballStartVx = this.ball.vel.x;
    const ballStartVy = this.ball.vel.y;
    const ballStartVz = this.ball.vel.z;
    const prevImpulseSource = this.ball.lastImpulseSource;
    const prevCollisionEvent = this.ball.lastCollisionEvent;
    const prevTouchId = this.ballControl.touchEventId;

    this.simTime += FIXED_DT;
    if (this.throwIn.outDebounceTimer > 0) {
      this.throwIn.outDebounceTimer = Math.max(0, this.throwIn.outDebounceTimer - FIXED_DT);
    }

    if (this.phase === 'replay') {
      this.replayIndex += this.replaySpeed;
      if (this.replayIndex >= this.replayFrames.length - 1) this.skipReplay();
      return;
    }

    if (this.phase === 'goal_celebration') {
      this.restartState = 'CELEBRATION';
      this.phaseTimer -= FIXED_DT;

      this.ball.step(FIXED_DT, this.players, this.audio, this, undefined, undefined, {
        allowGoalCheck: false,
        allowOutOfBounds: false,
        allowPlayerContact: false,
        simTime: this.simTime,
      });

      // Keep goalkeepers stepping through LANDING -> RECOVERING -> RETURNING_TO_POSITION during celebration
      // so a keeper NEVER freezes mid-dive or crouched after conceding!
      for (let i = 0; i < this.players.length; i++) {
        const p = this.players[i];
        if (p.animLock > 0) p.animLock = Math.max(0, p.animLock - FIXED_DT);
        if (p.isGK && this.ai) {
          this.ai.updatePlayer(p, this, false, false);
        }
      }

      const scorer = this.getPlayerById(this.lastScorerId);
      if (scorer) { scorer.setAnim('celebrate', 0.2); scorer.animPhase += FIXED_DT * 8; }
      this._recordReplayFrame();

      if (this.phaseTimer <= 0) {
        if (this.replayCount > 35 && this.mode === 'match') {
          this.replayFrames = this._exportReplayFrames(210);
          this.replayIndex = 0;
          this.phase = 'replay';
          this._notifyPhase();
        } else {
          this._setupKickoff(scorer ? 1 - scorer.teamIndex : 1);
          this._notifyPhase();
        }
      }
      return;
    }

    // ==================== AUTHORITATIVE IFAB LAW 8 KICKOFF STATE MACHINE ====================
    if (this.phase === 'kickoff') {
      this._enforceKickoffBoundary();
      this.ball.goalNet.step(FIXED_DT);

      if (this.restartState === 'RESTART_SETUP') {
        this.phaseTimer -= FIXED_DT;
        if (this.phaseTimer <= 0) {
          this.restartState = 'WAITING_FOR_KICKOFF';
          this.kickoffWaitTimer = 0;
          if (this.kickoffTeam === 0) {
            this._showBanner('KICK OFF', 'Press S to Pass (or W/A/D to Kick Off)', 2.2);
          }
        }
        return;
      }

      if (this.restartState === 'WAITING_FOR_KICKOFF') {
        this.kickoffWaitTimer += FIXED_DT;
        const taker = this.getPlayerById(this.kickoffTakerId) || this._findBestStriker(this.kickoffTeam);

        if (this.kickoffTeam === 0 && taker) {
          if (this.controlledPlayerId !== taker.def.id) {
            this.controlMgr.request(taker.def.id, SWITCH_PRIORITY.POSSESSION, 'kickoff_hold');
          }
          const actions = inputState
            ? (inputState.firedActions && inputState.firedActions.length > 0
                ? inputState.firedActions
                : inputState.firedAction ? [inputState.firedAction] : [])
            : [];
          const kickAct = actions.find((a) =>
            a.type === 'short_pass' ||
            a.type === 'one_two_pass' ||
            a.type === 'through_ball' ||
            a.type === 'lofted_through' ||
            a.type === 'lofted_pass' ||
            a.type.endsWith('_shot')
          );
          if (kickAct) {
            this._executeKickoffKick(taker, kickAct, inputState.move);
          }
        } else if (this.kickoffTeam === 1 && taker) {
          if (this.kickoffWaitTimer >= 0.65) {
            const kickDir = this.getAttackDir(1);
            this._executeKickoffKick(
              taker,
              { type: 'short_pass', power: 0.36 },
              { x: -kickDir * 0.72, z: 0.69, mag: 1 }
            );
          }
        }
      }
      return;
    }

    // ==================== AUTHORITATIVE IFAB LAW 15 THROW-IN STATE MACHINE ====================
    if (this.phase === 'ball_out' || this.phase === 'throw_in') {
      this._stepThrowInStateMachine(inputState);
      this._auditPlayerDisplacements();
      this._recordReplayFrame();
      return;
    }

    // ==================== OTHER SET PIECES (CORNER / GOAL KICK / FREE KICK / PENALTY) ====================
    if (this.phase === 'corner' || this.phase === 'goal_kick' || this.phase === 'free_kick' || this.phase === 'penalty') {
      this.restartState = 'SET_PIECE_WAIT';
      this.phaseTimer -= FIXED_DT;
      const taker = this.getPlayerById(this.setPieceTakerId);
      if (taker) {
        this.ball.holdAt(this.setPiecePos.x, BALL_R, this.setPiecePos.z, 0, 0, 0, true);
        this.ballControl.setRestartHeld(taker.def.id, this.ball);
        this._enforceSetPieceDistance(taker, 9.35);

        const isHuman = taker.teamIndex === 0;
        if (isHuman) this.controlMgr.request(taker.def.id, SWITCH_PRIORITY.POSSESSION, 'set_piece_taker');

        const actions = inputState
          ? (inputState.firedActions && inputState.firedActions.length > 0
              ? inputState.firedActions
              : inputState.firedAction ? [inputState.firedAction] : [])
          : [];
        const humanKick = actions.find((a) =>
          a.type === 'short_pass' || a.type === 'one_two_pass' || a.type === 'through_ball' ||
          a.type === 'lofted_through' || a.type === 'lofted_pass' || a.type.endsWith('_shot')
        );

        if ((isHuman && humanKick) || (!isHuman && this.phaseTimer <= 0) || (isHuman && this.phaseTimer <= -4.5)) {
          const act = (isHuman && humanKick)
            ? humanKick
            : { type: this.phase === 'penalty' ? 'normal_shot' : (this.phase === 'corner' ? 'lofted_pass' : 'short_pass'), power: 0.60 };
          this._executePlayerAction(taker, act, inputState ? inputState.move : { x: this.getAttackDir(taker.teamIndex), z: 0, mag: 1 });
          this.restartState = 'OPEN_PLAY';
          this.phase = 'playing';
          this._notifyPhase();
        }
      } else {
        this.restartState = 'OPEN_PLAY';
        this.phase = 'playing';
      }
      return;
    }

    // ==================== ACTIVE PLAYING STATE ====================
    if (this.mode === 'match') {
      const clockScale = 2700 / this.halfLengthRealSec;
      this.matchClockSec += FIXED_DT * clockScale;
      if (this.half === 1 && this.matchClockSec >= 2700) {
        this.matchClockSec = 2700;
        this.phase = 'halftime';
        for (const p of this.players) {
          if (p.isGK) resetGoalkeeperForEvent(p, this, 'HALFTIME', false);
        }
        if (this.audio) this.audio.playWhistle(true);
        this._showBanner('HALF TIME', `${this.homeTeam.shortName} ${this.stats.goals[0]} - ${this.stats.goals[1]} ${this.awayTeam.shortName}`, 3.0);
        this._notifyPhase();
        return;
      } else if (this.half === 2 && this.matchClockSec >= 5400) {
        this.matchClockSec = 5400;
        this.phase = 'fulltime';
        if (this.audio) this.audio.playWhistle(true);
        this._showBanner('FULL TIME', `${this.homeTeam.shortName} ${this.stats.goals[0]} - ${this.stats.goals[1]} ${this.awayTeam.shortName}`, 4.0);
        this._notifyPhase();
        return;
      }
    }

    // Track IFAB Law 15 post-throw pitch entry & delivery timeout
    if (this.throwIn.isThrowInDelivery) {
      this.throwIn.directDeliveryTimer = Math.max(0, this.throwIn.directDeliveryTimer - FIXED_DT);
      if (!this.throwIn.ballEnteredPitch && Math.abs(this.ball.pos.z) < HALF_H - 0.02) {
        this.throwIn.ballEnteredPitch = true;
        this.throwIn.state = 'BALL_IN_PLAY';
        this.restartState = 'BALL_IN_PLAY';
      } else if (!this.throwIn.ballEnteredPitch && this.ball.flightTime > 0.45 && Math.abs(this.ball.pos.z) >= HALF_H) {
        // Ball never entered pitch on throw-in -> retake throw-in cleanly (IFAB Law 15)
        this._beginThrowInSequence(this.throwIn.side, this.throwIn.crossingX, this.throwIn.throwTeam, false);
        return;
      }
      if (this.throwIn.directDeliveryTimer <= 0) {
        this.throwIn.isThrowInDelivery = false;
        this.throwIn.activeThrowTakerId = null;
        this.throwIn.state = 'OPEN_PLAY';
        this.restartState = 'OPEN_PLAY';
      }
    }

    const owner = this.ballOwner;
    if (owner) this.stats.possessionTicks[owner.teamIndex]++;

    // Shared loose-ball interception & recovery assignment (symmetric for Home & Away!)
    this.looseBallMgr.update({
      simTime: this.simTime,
      ball: this.ball,
      ballOwner: owner,
      pendingPass: this.pendingPass,
      players: this.players,
      controlledPlayerId: this.controlledPlayerId,
      lastTouchPlayerId: this.ball.lastTouchPlayerId,
      lastCollisionEvent: this.ball.lastCollisionEvent,
    });

    this.controlMgr.tickTimers(FIXED_DT);
    this._updateControlledPlayerSelection();

    // Update pending pass interception plan ("Ball Gravity" auto-receive state)
    if (this.pendingPass) {
      if (inputState && inputState.cancelReceive && this.controlledPlayerId === this.pendingPass.receiverId) {
        this._clearPendingPass('CANCELLED');
      } else {
        this._updatePendingPassState();
      }
    }

    // Expire stale buffered command cleanly with audit record
    if (this.bufferedAction && this.simTime > this.bufferedAction.expiresAt) {
      this._auditCommand('EXPIRED', this.bufferedAction.action.type, 'timeout');
      this.bufferedAction = null;
    }

    // Drain ALL fired actions this tick (zero dropped simultaneous inputs!)
    const actions = inputState
      ? (inputState.firedActions && inputState.firedActions.length > 0
          ? inputState.firedActions
          : inputState.firedAction ? [inputState.firedAction] : [])
      : [];
    for (const act of actions) {
      this._handleHumanAction(act, inputState.move);
    }

    // Execute buffered attacking action ONLY when carrier owns ball or ball is genuinely in clean foot strike zone!
    if (this.bufferedAction) {
      const cp = this.controlledPlayer;
      if (cp) {
        const dxB = this.ball.pos.x - cp.x;
        const dzB = this.ball.pos.z - cp.z;
        const dBall = Math.hypot(dxB, dzB);
        const relMoveAway = dBall > 0.05 ? ((this.ball.vel.x - cp.vx) * dxB + (this.ball.vel.z - cp.vz) * dzB) / dBall : 0;
        const canStrikeLoose =
          !this.ballOwnerId &&
          this.ball.postDeflectLock <= 0 &&
          dBall < 1.18 &&
          this.ball.pos.y < 1.95 &&
          relMoveAway < 4.5 &&
          this.ballControl.canPlayerClaimLooseBall(cp.def.id);
        if (this.ballOwnerId === cp.def.id || canStrikeLoose) {
          const buf = this.bufferedAction;
          this.bufferedAction = null;
          this._auditCommand('CONTACT', buf.action.type, 'buffer_exec');
          this._setBallOwner(cp);
          this._executePlayerAction(cp, buf.action, buf.aimDir);
          this._auditCommand('COMPLETED', buf.action.type, 'buffer_done');
        }
      }
    }

    // Second-man press (Q while defending)
    this.secondPressPlayerId = null;
    if (inputState && inputState.secondManPress) {
      const sp = this._findNearestPlayer(0, this.ball.pos.x, this.ball.pos.z, true, this.controlledPlayer);
      if (sp) this.secondPressPlayerId = sp.def.id;
    }

    // Coordinated Defensive AI role planner for BOTH teams (staggered ~12Hz, respects human control)
    const tAi0 = performance.now();
    if (this.ai && this.ai.prepareDefensivePlans) {
      this.ai.prepareDefensivePlans(this, !!(inputState && inputState.secondManPress));
    }

    // Update all players with strict single-controller-per-tick authority audit!
    for (const p of this.players) {
      if (p.redCard) continue;
      if (p.animLock > 0) p.animLock = Math.max(0, p.animLock - FIXED_DT);
      if (p.stunTimer > 0) p.stunTimer = Math.max(0, p.stunTimer - FIXED_DT);
      if (p.tackleCooldown > 0) p.tackleCooldown = Math.max(0, p.tackleCooldown - FIXED_DT);
      if (p.runTriggerTimer > 0) p.runTriggerTimer = Math.max(0, p.runTriggerTimer - FIXED_DT);
      if (p.oneTwoTimer > 0) p.oneTwoTimer = Math.max(0, p.oneTwoTimer - FIXED_DT);
      if (p.feintBiteTimer > 0) p.feintBiteTimer = Math.max(0, p.feintBiteTimer - FIXED_DT);

      if (p.def.id === this.controlledPlayerId) {
        if (p._movedByThisTick) {
          this.anomalyMonitor.recordAnomaly(this.tickCount, this.simTime, 'DUAL_CONTROLLER_WRITE', `Player ${p.def.id} written by ${p._movedByThisTick} & HUMAN`, 1);
        }
        p._movedByThisTick = 'HUMAN';
        this._updateHumanPlayer(p, inputState);
      } else if (this.ai) {
        if (p._movedByThisTick) {
          this.anomalyMonitor.recordAnomaly(this.tickCount, this.simTime, 'DUAL_CONTROLLER_WRITE', `Player ${p.def.id} written by ${p._movedByThisTick} & AI`, 1);
        }
        p._movedByThisTick = 'AI';
        const isSecondPress = p.def.id === this.secondPressPlayerId;
        const forceGKRush = p.isGK && p.teamIndex === 0 && inputState && inputState.gkRush;
        this.ai.updatePlayer(p, this, isSecondPress, forceGKRush);
      }

      if (p.isGK && this.ballOwnerId === p.def.id) {
        p.gkHoldTimer -= FIXED_DT;
        if (p.gkHoldTimer <= 0) {
          notifyGKDistribute(p, this);
          this._executePlayerAction(p, { type: 'lofted_pass', power: 0.60 }, { x: this.getAttackDir(p.teamIndex), z: 0, mag: 1 });
          p.setAnim('gk_throw', 0.42);
        }
      }
    }
    this.lastAiMs = performance.now() - tAi0;

    this._resolvePlayerCollisions();

    // Update ball (authoritative timed-touch BallControlController vs free 240Hz SI turf flight)
    const curOwner = this.ballOwner;
    if (curOwner) {
      this._updateDribbleBall(curOwner, inputState);
    } else {
      if (this.ballControl.stealProtectTimer > 0) {
        this.ballControl.stealProtectTimer = Math.max(0, this.ballControl.stealProtectTimer - FIXED_DT);
      }
      if (this.ballControl.dispossessedTimer > 0) {
        this.ballControl.dispossessedTimer = Math.max(0, this.ballControl.dispossessedTimer - FIXED_DT);
        if (this.ballControl.dispossessedTimer <= 0) this.ballControl.dispossessedId = null;
      }

      const prevEvt = this.ball.lastCollisionEvent;
      this.ball.step(
        FIXED_DT,
        this.players,
        this.audio,
        this,
        (scoringTeam) => this._onGoalScored(scoringTeam),
        (boundType) => this._onOutOfBounds(boundType),
        {
          allowGoalCheck: true,
          allowOutOfBounds: !this.throwIn.isThrowInDelivery || this.throwIn.ballEnteredPitch,
          allowPlayerContact: !this.throwIn.isThrowInDelivery || this.throwIn.ballEnteredPitch,
          simTime: this.simTime,
        }
      );

      // Update free-ball state machine telemetry cleanly
      if (!this.ballOwnerId) {
        const cpNow = this.controlledPlayer;
        const cpSep = cpNow ? Math.hypot(this.ball.pos.x - cpNow.x, this.ball.pos.z - cpNow.z) : 99;
        this.ballControl.currentSeparation = cpSep;
        this.ballControl.currentRelSpeed = cpNow
          ? Math.hypot(this.ball.vel.x - cpNow.vx, this.ball.vel.z - cpNow.vz)
          : this.ball.getLinearSpeed();
        if (this.pendingPass) {
          this.ballControl.state = 'RECEIVING';
        } else if (cpSep < 3.4) {
          this.ballControl.state = 'APPROACHING_BALL';
        } else if (this.ballControl.state !== 'KICK_RELEASE' && this.ballControl.state !== 'LOST_CONTROL') {
          this.ballControl.state = 'FREE_BALL';
        } else if (this.ball.flightTime > 0.28) {
          this.ballControl.state = 'FREE_BALL';
        }
      }

      if (
        this.onCameraShake &&
        this.ball.lastCollisionEvent !== prevEvt &&
        (this.ball.lastCollisionEvent === 'goalpost_rebound' || this.ball.lastCollisionEvent === 'crossbar_rebound')
      ) {
        this.onCameraShake(0.55);
      }
    }

    // Continuous Movement & Impulse Anomaly Audits
    this._auditPlayerDisplacements();
    const ballDv = Math.hypot(
      this.ball.vel.x - ballStartVx,
      this.ball.vel.y - ballStartVy,
      this.ball.vel.z - ballStartVz
    );
    const authorizedImpulse =
      this.ball.lastImpulseSource !== prevImpulseSource ||
      this.ball.lastCollisionEvent !== prevCollisionEvent ||
      this.ballControl.touchEventId !== prevTouchId ||
      this.ballControl.touchesThisTick > 0 ||
      this.phase !== 'playing';
    if (ballDv > 6.5 && !authorizedImpulse) {
      this.anomalyMonitor.recordAnomaly(
        this.tickCount,
        this.simTime,
        'UNEXPECTED_BALL_IMPULSE',
        `Unexplained ball Δv=${ballDv.toFixed(2)}m/s (owner=${this.ballOwnerId || 'FREE'}, state=${this.ballControl.state})`,
        ballDv
      );
    }

    if (this.audio) {
      const boxDist = HALF_W - Math.abs(this.ball.pos.x);
      this.audio.setCrowdExcitement(Math.max(0, Math.min(0.85, (24 - boxDist) / 22)));
    }

    this._recordReplayFrame();
  }

  _auditPlayerDisplacements() {
    for (let i = 0; i < this.players.length; i++) {
      const p = this.players[i];
      if (p.redCard) continue;
      const disp = Math.hypot(p.x - p.prevX, p.z - p.prevZ);
      const wasSnap = p._intentionalSnapTick === this.tickCount;
      this.anomalyMonitor.observePlayerDisplacement(this.tickCount, this.simTime, p.def.id, disp, wasSnap);
    }
  }

  // ==================== COMPLETE IFAB LAW 15 THROW-IN EXECUTION ====================
  _beginThrowInSequence(side, crossingX, throwTeam, coastFirst = true) {
    this.throwIn.eventSequenceId++;
    this.throwIn.side = side >= 0 ? 1 : -1;
    this.throwIn.crossingX = Math.max(-HALF_W + 0.8, Math.min(HALF_W - 0.8, crossingX));
    this.throwIn.crossingZ = this.throwIn.side * HALF_H;
    this.throwIn.throwTeam = throwTeam;
    this.throwIn.takerId = null;
    this.throwIn.targetId = null;
    this.throwIn.aimX = 0;
    this.throwIn.aimZ = -this.throwIn.side;
    this.throwIn.throwType = 'short';
    this.throwIn.power = 0.52;
    this.throwIn.releaseElapsed = 0;
    this.throwIn.delayCountdown = THROW_IN_DELAY_LIMIT_SEC;
    this.throwIn.ballEnteredPitch = false;
    this.throwIn.activeThrowTakerId = null;
    this.throwIn.activeThrowTeam = -1;
    this.throwIn.isThrowInDelivery = false;
    this.throwIn.outDebounceTimer = 0.45;
    this._clearPendingPass('CANCELLED');
    this.bufferedAction = null;
    this._setBallOwner(null, 'throw_in_ball_out');

    if (coastFirst) {
      this.phase = 'ball_out';
      this.throwIn.state = 'BALL_OUT';
      this.restartState = 'BALL_OUT';
      this.throwIn.stateTimer = THROW_IN_BALL_OUT_COAST_SEC;
      this._showBanner('THROW-IN', (throwTeam === 0 ? this.homeTeam : this.awayTeam).name, 1.8);
    } else {
      this.phase = 'throw_in';
      this.throwIn.state = 'THROW_IN_SETUP';
      this.restartState = 'THROW_IN_SETUP';
      this.throwIn.stateTimer = 0;
    }
    this._notifyPhase();
  }

  _stepThrowInStateMachine(inputState) {
    const ti = this.throwIn;

    // 1. BALL_OUT: Natural brief coasting continuation after whole ball crosses touchline
    if (ti.state === 'BALL_OUT') {
      ti.stateTimer -= FIXED_DT;
      this.ball.step(FIXED_DT, this.players, null, this, undefined, undefined, {
        allowGoalCheck: false,
        allowOutOfBounds: false,
        allowPlayerContact: false,
        simTime: this.simTime,
      });
      // Soft turf damping beyond touchline so ball settles naturally
      this.ball.vel.x *= 0.94;
      this.ball.vel.z *= 0.94;

      // Players decelerate smoothly instead of freezing abruptly
      for (let i = 0; i < this.players.length; i++) {
        const p = this.players[i];
        if (p.redCard) continue;
        p.vx *= 0.88;
        p.vz *= 0.88;
        p.x += p.vx * FIXED_DT;
        p.z += p.vz * FIXED_DT;
        if (Math.hypot(p.vx, p.vz) < 0.25) p.setAnim('idle', 0);
      }

      if (ti.stateTimer <= 0) {
        ti.state = 'RESTART_PENDING';
        this.restartState = 'RESTART_PENDING';
        this.phase = 'throw_in';
      }
      return;
    }

    // 2. RESTART_PENDING -> THROW_IN_SETUP: Assign legal taker, position support & enforce >= 2m clearance
    if (ti.state === 'RESTART_PENDING' || ti.state === 'THROW_IN_SETUP') {
      const taker = selectThrowInTaker(this.players, ti.throwTeam, ti.crossingX, ti.crossingZ);
      if (!taker) {
        ti.state = 'OPEN_PLAY';
        this.restartState = 'OPEN_PLAY';
        this.phase = 'playing';
        this._notifyPhase();
        return;
      }
      ti.takerId = taker.def.id;
      const atkDir = this.getAttackDir(ti.throwTeam);
      const posMap = computeThrowInSetupPositions(
        this.players,
        ti.throwTeam,
        taker.def.id,
        ti.crossingX,
        ti.side,
        atkDir
      );

      for (let i = 0; i < this.players.length; i++) {
        const p = this.players[i];
        if (p.redCard) continue;
        p.vx = 0;
        p.vz = 0;
        p.animLock = 0;
        p.stunTimer = 0;
        p.slideTimer = 0;
        const targetPos = posMap.get(p.def.id);
        if (targetPos) {
          p.x = targetPos.x;
          p.z = targetPos.z;
          p.rotY = targetPos.rotY;
        }
        p.animState = p.def.id === taker.def.id ? 'throw_in_hold' : 'idle';
        this._snapPlayer(p);
      }

      // Initialize aim cleanly into the field toward best teammate
      const clampedAim = clampThrowInAimIntoField(atkDir * 0.28, -ti.side, ti.side);
      ti.aimX = clampedAim.x;
      ti.aimZ = clampedAim.z;
      const bestOpt = selectThrowInTarget(this.players, taker, ti.aimX, ti.aimZ, 'short', atkDir);
      if (bestOpt) {
        ti.targetId = bestOpt.playerId;
        const dx = bestOpt.targetX - taker.x;
        const dz = bestOpt.targetZ - taker.z;
        const d = Math.hypot(dx, dz) || 1;
        const refined = clampThrowInAimIntoField(dx / d, dz / d, ti.side);
        ti.aimX = refined.x;
        ti.aimZ = refined.z;
        taker.rotY = Math.atan2(ti.aimX, ti.aimZ);
        this._snapPlayer(taker);
      }

      // Hold ball overhead in taker's two hands via RESTART_HELD state (disables dribbling/kicking!)
      const holdPos = getOverheadHeldBallPosition(taker.x, taker.z, taker.rotY, 'THROW_IN_READY', 0);
      this.ball.holdAt(holdPos.x, holdPos.y, holdPos.z, 0, 0, 0, true);
      this.ballControl.setRestartHeld(taker.def.id, this.ball);

      if (ti.throwTeam === 0) {
        this.controlMgr.request(taker.def.id, SWITCH_PRIORITY.POSSESSION, 'throw_in_taker');
        this._showBanner('THROW-IN', 'Arrows: Aim · S: Short · W: Leading · A: Long', 2.4);
      }

      ti.state = 'THROW_IN_READY';
      this.restartState = 'THROW_IN_READY';
      ti.stateTimer = ti.throwTeam === 0 ? 0 : 0.85;
      ti.delayCountdown = THROW_IN_DELAY_LIMIT_SEC;
      this.setPieceTeam = ti.throwTeam;
      this.setPiecePos = { x: taker.x, z: taker.z };
      this.setPieceTakerId = taker.def.id;
      this._notifyPhase();
      return;
    }

    const taker = this.getPlayerById(ti.takerId);
    if (!taker) {
      ti.state = 'OPEN_PLAY';
      this.restartState = 'OPEN_PLAY';
      this.phase = 'playing';
      return;
    }

    const atkDir = this.getAttackDir(ti.throwTeam);

    // 3. THROW_IN_READY: Taker stands planted on touchline holding ball overhead, aiming & selecting receiver
    if (ti.state === 'THROW_IN_READY') {
      // Keep taker legally stationary on/behind touchline with both feet down
      taker.vx = 0;
      taker.vz = 0;
      taker.animState = 'throw_in_hold';

      // Keep opponents strictly >= 2.0 m from throw-in point (IFAB Law 15)
      for (let i = 0; i < this.players.length; i++) {
        const p = this.players[i];
        if (p.redCard || p.def.id === taker.def.id || p.isGK) continue;
        p.vx *= 0.85;
        p.vz *= 0.85;
        if (p.teamIndex !== ti.throwTeam) {
          const dx = p.x - ti.crossingX;
          const dz = p.z - ti.crossingZ;
          const d = Math.hypot(dx, dz);
          if (d < THROW_IN_OPPONENT_CLEARANCE) {
            const nx = d > 0.05 ? dx / d : 0;
            const nz = d > 0.05 ? dz / d : -ti.side;
            p.x = ti.crossingX + nx * THROW_IN_OPPONENT_CLEARANCE;
            p.z = Math.max(-HALF_H + 1.2, Math.min(HALF_H - 1.2, ti.crossingZ + nz * THROW_IN_OPPONENT_CLEARANCE));
            this._snapPlayer(p);
          }
        }
      }

      if (ti.throwTeam === 0) {
        if (this.controlledPlayerId !== taker.def.id) {
          this.controlMgr.request(taker.def.id, SWITCH_PRIORITY.POSSESSION, 'throw_in_hold_control');
        }
        // Arrows aim cleanly into the pitch & rotate taker smoothly
        if (inputState && inputState.move && inputState.move.mag > 0.12) {
          const nextAim = clampThrowInAimIntoField(inputState.move.x, inputState.move.z, ti.side);
          ti.aimX = ti.aimX * 0.72 + nextAim.x * 0.28;
          ti.aimZ = ti.aimZ * 0.72 + nextAim.z * 0.28;
          const aLen = Math.hypot(ti.aimX, ti.aimZ) || 1;
          ti.aimX /= aLen;
          ti.aimZ /= aLen;
        }
        const targetRot = Math.atan2(ti.aimX, ti.aimZ);
        taker.rotY = this._lerpAngle(taker.rotY, targetRot, 0.22);

        const targetOpt = selectThrowInTarget(this.players, taker, ti.aimX, ti.aimZ, ti.throwType, atkDir);
        ti.targetId = targetOpt ? targetOpt.playerId : null;

        // Contextual FC Online Throw-In Controls: S = Short, W = Leading, A = Long (hold = strength)
        const actions = inputState
          ? (inputState.firedActions && inputState.firedActions.length > 0
              ? inputState.firedActions
              : inputState.firedAction ? [inputState.firedAction] : [])
          : [];
        const throwAct = actions.find((a) =>
          a.type === 'short_pass' ||
          a.type === 'one_two_pass' ||
          a.type === 'through_ball' ||
          a.type === 'lofted_through' ||
          a.type === 'lofted_pass'
        );

        // Reflect active windup power visually while holding key
        if (inputState && inputState.chargePower > 0.05) {
          taker.animState = 'throw_in_windup';
          taker.animPhase = Math.min(1, inputState.chargePower);
        }

        ti.delayCountdown -= FIXED_DT;
        if (Math.abs(ti.delayCountdown - 2.0) < FIXED_DT * 0.6 && this.mode === 'match') {
          this._showBanner('THROW-IN WARNING', 'Take throw-in within 2 seconds!', 1.2);
        }

        if (throwAct || (this.mode === 'match' && ti.delayCountdown <= 0)) {
          if (throwAct) {
            ti.throwType =
              throwAct.type === 'lofted_pass'
                ? 'long'
                : throwAct.type === 'through_ball' || throwAct.type === 'lofted_through'
                ? 'leading'
                : 'short';
            ti.power = Math.max(0.25, Math.min(1.0, throwAct.power ?? 0.52));
          } else {
            ti.throwType = 'short';
            ti.power = 0.48;
          }
          const finalOpt = selectThrowInTarget(this.players, taker, ti.aimX, ti.aimZ, ti.throwType, atkDir);
          ti.targetId = finalOpt ? finalOpt.playerId : null;
          ti.state = 'THROW_IN_PREPARATION';
          this.restartState = 'THROW_IN_PREPARATION';
          ti.releaseElapsed = 0;
          ti.releaseDuration = 0.24;
          taker.setAnim('throw_in_release', 0.38);
        }
      } else {
        // AI Throw-In: brief natural scan, select open teammate, trigger overhead throw animation!
        ti.stateTimer -= FIXED_DT;
        const aiOpt = selectThrowInTarget(this.players, taker, ti.aimX, ti.aimZ, 'short', atkDir);
        if (aiOpt) {
          ti.targetId = aiOpt.playerId;
          const dx = aiOpt.targetX - taker.x;
          const dz = aiOpt.targetZ - taker.z;
          const d = Math.hypot(dx, dz) || 1;
          const clamped = clampThrowInAimIntoField(dx / d, dz / d, ti.side);
          ti.aimX = clamped.x;
          ti.aimZ = clamped.z;
          taker.rotY = this._lerpAngle(taker.rotY, Math.atan2(ti.aimX, ti.aimZ), 0.20);
        }
        if (ti.stateTimer <= 0) {
          ti.throwType = aiOpt && aiOpt.dist > 14 ? 'long' : aiOpt && aiOpt.dist > 10 ? 'leading' : 'short';
          ti.power = aiOpt ? Math.max(0.32, Math.min(0.88, aiOpt.dist / 22)) : 0.50;
          ti.state = 'THROW_IN_PREPARATION';
          this.restartState = 'THROW_IN_PREPARATION';
          ti.releaseElapsed = 0;
          ti.releaseDuration = 0.24;
          taker.setAnim('throw_in_release', 0.38);
        }
      }

      // Keep ball positioned cleanly in taker's two overhead hands
      const holdPos = getOverheadHeldBallPosition(taker.x, taker.z, taker.rotY, 'THROW_IN_READY', 0);
      this.ball.holdAt(holdPos.x, holdPos.y, holdPos.z, 0, 0, 0, false);
      this.ballControl.setRestartHeld(taker.def.id, this.ball);
      return;
    }

    // 4. THROW_IN_PREPARATION: Synchronized two-handed overhead windup -> release event!
    if (ti.state === 'THROW_IN_PREPARATION') {
      taker.vx = 0;
      taker.vz = 0;
      ti.releaseElapsed += FIXED_DT;
      const progress = Math.min(1, ti.releaseElapsed / Math.max(0.08, ti.releaseDuration));

      const holdPos = getOverheadHeldBallPosition(taker.x, taker.z, taker.rotY, 'THROW_IN_PREPARATION', progress);
      this.ball.holdAt(holdPos.x, holdPos.y, holdPos.z, 0, 0, 0, false);
      this.ballControl.setRestartHeld(taker.def.id, this.ball);

      if (ti.releaseElapsed >= ti.releaseDuration) {
        // Compute ballistic target point (teammate / stride lead / manual directional distance)
        let targetX = taker.x + ti.aimX * (ti.throwType === 'long' ? 19 : ti.throwType === 'leading' ? 12.5 : 8.0);
        let targetZ = taker.z + ti.aimZ * (ti.throwType === 'long' ? 19 : ti.throwType === 'leading' ? 12.5 : 8.0);
        const rec = ti.targetId ? this.getPlayerById(ti.targetId) : null;
        if (rec && !rec.redCard) {
          const lead = ti.throwType === 'leading' ? 2.6 : 0.4;
          targetX = Math.max(-HALF_W + 1.5, Math.min(HALF_W - 1.5, rec.x + atkDir * lead));
          targetZ = Math.max(-HALF_H + 1.5, Math.min(HALF_H - 1.5, rec.z));
        } else {
          targetX = Math.max(-HALF_W + 1.5, Math.min(HALF_W - 1.5, targetX));
          targetZ = Math.max(-HALF_H + 1.5, Math.min(HALF_H - 1.5, targetZ));
        }

        const sol = solveOverheadThrowVelocity(
          taker.x,
          taker.z,
          ti.side,
          targetX,
          targetZ,
          ti.throwType,
          ti.power,
          this.ball.surface
        );

        // CRITICAL (open-soccer pattern): Disarm RESTART_HELD BEFORE releasing ball!
        this.ballControl.releasePossession(this.ball, this.simTime, 'throw_in_release', 'KICK_RELEASE', false);
        this.ball.throwInRelease(sol.vx, sol.vy, sol.vz, sol.releaseX, sol.releaseY, sol.releaseZ, taker);
        this.ballControl.lastContactEvent = `throw_in_${ti.throwType}`;
        this.ballControl.lastImpulseMag = this.ball.lastImpulseMag;
        this.ballControl.lastImpulseSource = 'throw_in_release';

        // Arm IFAB Law 15 post-release rules (double-touch lock, no offside, no direct goal)
        ti.state = 'THROW_IN_RELEASED';
        this.restartState = 'THROW_IN_RELEASED';
        ti.activeThrowTakerId = taker.def.id;
        ti.activeThrowTeam = taker.teamIndex;
        ti.isThrowInDelivery = true;
        ti.directDeliveryTimer = 6.5;
        ti.ballEnteredPitch = Math.abs(sol.releaseZ) < HALF_H - 0.02;

        // Wire receiver tracking so intended teammate cushions the aerial throw smoothly
        if (rec) {
          this.passReceiverId = rec.def.id;
          this.pendingPass = {
            type: `throw_in_${ti.throwType}`,
            passerId: taker.def.id,
            receiverId: rec.def.id,
            teamIndex: taker.teamIndex,
            committedAt: this.simTime,
            state: 'TRACKING',
            interception: { x: targetX, y: 0.6, z: targetZ, t: sol.flightTime },
            ballArrivalTime: sol.flightTime,
            receiverArrivalTime: this.estimateArrivalTime(rec, targetX, targetZ, true),
            underpoweredLogged: false,
          };
          if (taker.teamIndex === 0) {
            this.controlMgr.request(rec.def.id, SWITCH_PRIORITY.POSSESSION, 'throw_in_receiver');
          }
        }

        this.phase = 'playing';
        if (this.audio) this.audio.playKick(0.24);
        this._notifyPhase();
      }
      return;
    }
  }

  _callThrowInDoubleTouchFoul(offender) {
    this._clearPendingPass('CANCELLED');
    this.throwIn.isThrowInDelivery = false;
    this.throwIn.activeThrowTakerId = null;
    this.throwIn.state = 'OPEN_PLAY';
    if (this.audio) this.audio.playWhistle(false);
    this._showBanner('INDIRECT FREE KICK', `Throw-In Double Touch · ${offender.def.name} (Law 15)`, 2.2);
    this.phase = 'free_kick';
    this.setPieceTeam = 1 - offender.teamIndex;
    this.setPiecePos = {
      x: Math.max(-HALF_W + 2, Math.min(HALF_W - 2, offender.x)),
      z: Math.max(-HALF_H + 1.5, Math.min(HALF_H - 1.5, offender.z)),
    };
    const taker = this._findNearestPlayer(this.setPieceTeam, this.setPiecePos.x, this.setPiecePos.z, true);
    this.setPieceTakerId = taker ? taker.def.id : null;
    this.phaseTimer = 1.1;
    this._positionForSetPiece();
    this._notifyPhase();
  }

  _enforceSetPieceDistance(taker, minDist = 9.35) {
    for (const p of this.players) {
      if (p === taker || p.redCard || p.isGK || p.teamIndex === taker.teamIndex) continue;
      const dx = p.x - this.setPiecePos.x;
      const dz = p.z - this.setPiecePos.z;
      const d = Math.hypot(dx, dz);
      if (d < minDist) {
        const nx = d > 0.05 ? dx / d : -this.getAttackDir(taker.teamIndex);
        const nz = d > 0.05 ? dz / d : 0;
        p.x = this.setPiecePos.x + nx * (minDist + 0.25);
        p.z = this.setPiecePos.z + nz * (minDist + 0.25);
        p.vx = 0;
        p.vz = 0;
        this._clampToPitch(p);
        this._snapPlayer(p);
      }
    }
  }

  _updateControlledPlayerSelection() {
    this._ensureValidControlledPlayer();
    const owner = this.ballOwner;

    // 1. If a Home player (including Home GK holding the ball) owns the ball, control them
    if (owner && owner.teamIndex === 0) {
      if (this.controlledPlayerId !== owner.def.id) {
        this.controlMgr.request(owner.def.id, SWITCH_PRIORITY.POSSESSION, 'ball_owner');
      }
      return;
    }

    // 2. If a Home pass is in flight, keep control on passReceiverId UNLESS user manually switched away
    if (this.passReceiverId) {
      const rec = this.getPlayerById(this.passReceiverId);
      if (rec && rec.teamIndex === 0 && !rec.redCard) {
        if (this.controlledPlayerId !== rec.def.id) {
          this.controlMgr.request(rec.def.id, SWITCH_PRIORITY.POSSESSION, 'pass_flight_lock');
        }
        return;
      }
    }

    // 3. Loose-ball recovery auto-switch (when a teammate is clearly faster to a free ball & manual lock expired)
    const cur = this.controlledPlayer;
    if (!cur) return;
    if (cur.isGK && this.ballOwnerId !== cur.def.id) {
      const bestDef = this._selectBestDefender(null);
      if (bestDef) this.controlMgr.request(bestDef.def.id, SWITCH_PRIORITY.EMERGENCY, 'gk_post_distribute_switch');
      return;
    }

    if (this.looseBallMgr && this.looseBallMgr.active && this.looseBallMgr.homePrimary) {
      const hp = this.looseBallMgr.homePrimary;
      if (hp.playerId !== cur.def.id) {
        const curEta = this.estimateArrivalTime(cur, hp.interceptX, hp.interceptZ, true);
        if (hp.eta + 0.42 < curEta) {
          this.controlMgr.request(
            hp.playerId,
            SWITCH_PRIORITY.LOOSE_BALL,
            `loose_ball_${this.looseBallMgr.trigger}`,
            'LOOSE_BALL_RECOVERY'
          );
          return;
        }
      }
    }

    // 4. Defending via ControlSelectionManager (respects manualLock & hysteresis)
    const bestDef = this._selectBestDefender(null);
    if (bestDef && bestDef.def.id !== cur.def.id) {
      const curTime = this.estimateArrivalTime(cur, this.ball.pos.x, this.ball.pos.z);
      const bestTime = this.estimateArrivalTime(bestDef, this.ball.pos.x, this.ball.pos.z);
      if (bestTime + 0.65 < curTime) {
        this.controlMgr.request(bestDef.def.id, SWITCH_PRIORITY.AUTO_DEFEND, 'auto_defensive_closer');
      }
    }
  }

  _selectBestDefender(excludePlayer) {
    const cands = this.controlMgr.rankDefenderCandidates(excludePlayer ? excludePlayer.def.id : null);
    return cands.length > 0 ? cands[0].p : null;
  }

  estimateArrivalTime(p, tx, tz, useSprint = true) {
    return estimatePlayerArrivalTime(p, tx, tz, useSprint);
  }

  _updatePendingPassState() {
    const pp = this.pendingPass;
    if (!pp) return;
    const rec = this.getPlayerById(pp.receiverId);
    if (!rec || rec.redCard || this.ballOwnerId !== null) {
      this._clearPendingPass(this.ballOwnerId === pp.receiverId ? 'COMPLETED' : 'CANCELLED');
      return;
    }

    if (this.simTime - pp.committedAt > 5.5) {
      this._clearPendingPass('CANCELLED');
      return;
    }

    const traj = this.ball.predictTrajectory(3.5, 1 / 30);
    let chosen = null;
    let bestRecTime = 999;

    for (let i = 1; i < traj.length; i++) {
      const pt = traj[i];
      if (pt.y > 1.85) continue;
      const tRec = this.estimateArrivalTime(rec, pt.x, pt.z, true);
      if (tRec <= pt.t + 0.14) {
        chosen = pt;
        bestRecTime = tRec;
        break;
      }
    }

    if (!chosen && traj.length > 0) {
      chosen = traj[traj.length - 1];
      bestRecTime = this.estimateArrivalTime(rec, chosen.x, chosen.z, true);
    }

    if (chosen) {
      pp.interception = { x: chosen.x, y: chosen.y, z: chosen.z, t: chosen.t };
      pp.ballArrivalTime = chosen.t;
      pp.receiverArrivalTime = bestRecTime;

      const distToBall = Math.hypot(this.ball.pos.x - rec.x, this.ball.pos.z - rec.z);
      if (distToBall < 1.35) pp.state = 'RECEIVING';
      else if (distToBall < 3.5 || chosen.t < 0.45) pp.state = 'PREPARING_FIRST_TOUCH';
      else if (Math.hypot(chosen.x - rec.x, chosen.z - rec.z) > 1.0) pp.state = 'INTERCEPTING';
      else pp.state = 'TRACKING';

      // Diagnostic audit: log if an unblocked pass unexpectedly stalls far short of receiver
      const bHorizSpd = Math.hypot(this.ball.vel.x, this.ball.vel.z);
      if (
        !pp.underpoweredLogged &&
        this.simTime - pp.committedAt > 0.65 &&
        this.ball.pos.y <= BALL_R + 0.05 &&
        bHorizSpd < 0.35 &&
        distToBall > 3.2
      ) {
        pp.underpoweredLogged = true;
        this.ballControl.logEvent(
          this.simTime,
          'UNDERPOWERED_PASS',
          pp.passerId,
          `${pp.type}_short_${distToBall.toFixed(1)}m`,
          distToBall,
          bHorizSpd
        );
      }
    }
  }

  _updateDribbleBall(o, inputState) {
    const isHuman = o.def.id === this.controlledPlayerId;
    const nearestOpp = this._findNearestPlayer(1 - o.teamIndex, o.x, o.z, false);
    const isPreparingKick = !!(isHuman && inputState && inputState.chargePower > 0.05);

    this.ballControl.stepControlledDribble({
      dt: FIXED_DT,
      simTime: this.simTime,
      carrier: o,
      ball: this.ball,
      desiredDirX: o.dribbleInputX,
      desiredDirZ: o.dribbleInputZ,
      inputMag: o.dribbleInputMag,
      sprinting: o.dribbleSprinting,
      closeControl: o.dribbleCloseControl,
      nearestOpp,
      isPreparingKick,
      onTouchAudio: (strength) => {
        if (this.audio && isHuman) this.audio.playFootstep();
      },
      onGoal: (scoringTeam) => this._onGoalScored(scoringTeam),
      onOutOfBounds: (boundType) => this._onOutOfBounds(boundType),
      players: this.players,
      engine: this,
    });
  }

  _resolveOutfieldBallContact(p) {
    // IFAB Law 8 double-touch rule: kickoff taker cannot touch again before another player touches ball!
    if (this.kickoffSingleTouchLock) {
      if (p.def.id === this.kickoffTakerId) {
        return;
      }
      this.kickoffSingleTouchLock = false;
      this.restartState = 'OPEN_PLAY';
    }

    // IFAB Law 15 throw-in double-touch rule: thrower cannot touch ball a 2nd time before another player touches it!
    if (this.throwIn.isThrowInDelivery) {
      if (p.def.id === this.throwIn.activeThrowTakerId) {
        this._callThrowInDoubleTouchFoul(p);
        return;
      }
      // First touch by any OTHER player clears throw-in delivery special rules cleanly
      this.throwIn.isThrowInDelivery = false;
      this.throwIn.activeThrowTakerId = null;
      this.throwIn.state = 'OPEN_PLAY';
      this.restartState = 'OPEN_PLAY';
    }

    // Anti-ping-pong possession hysteresis: freshly dispossessed player cannot re-magnetize ball immediately
    if (!this.ballControl.canPlayerClaimLooseBall(p.def.id)) {
      return;
    }

    const isIntendedReceiver = this.passReceiverId === p.def.id;
    const wasOpponentKick = this.ball.lastTouchTeam !== p.teamIndex;
    const wasOpponentShot = wasOpponentKick && this.ball.lastKickType && this.ball.lastKickType.endsWith('_shot');
    const incomingHorizSpeed = Math.hypot(this.ball.vel.x, this.ball.vel.z);

    // Execute buffered one-touch attacking action cleanly on contact!
    if (p.def.id === this.controlledPlayerId && this.bufferedAction && this.simTime <= this.bufferedAction.expiresAt) {
      const buf = this.bufferedAction;
      this.bufferedAction = null;
      this._auditCommand('CONTACT', buf.action.type, 'one_touch');
      if (isIntendedReceiver && this.lastPassTelemetry) {
        this.lastPassTelemetry.actualArrivalSpeed = +incomingHorizSpeed.toFixed(1);
      }
      this._clearPendingPass('COMPLETED');
      this._setBallOwner(p, 'one_touch_pickup');
      this._executePlayerAction(p, buf.action, buf.aimDir);
      this._auditCommand('COMPLETED', buf.action.type, 'one_touch_done');
      return;
    }

    const nearestOpp = this._findNearestPlayer(1 - p.teamIndex, p.x, p.z, false);
    const pressure = nearestOpp ? Math.max(0, 1 - Math.hypot(nearestOpp.x - p.x, nearestOpp.z - p.z) / 3.4) : 0;
    const sprinting = Math.hypot(p.vx, p.vz) > 6.6;
    const desiredDir =
      p.dribbleInputMag > 0.1 ? { x: p.dribbleInputX, z: p.dribbleInputZ } : null;

    const outcome = resolveFirstTouch({
      ballPos: this.ball.pos,
      ballVel: this.ball.vel,
      player: p,
      isIntendedReceiver,
      isShotDeflection: wasOpponentShot,
      pressure,
      desiredDir,
      sprinting,
    });

    if (outcome.zone === 'UNREACHABLE') return;

    if (isIntendedReceiver && this.lastPassTelemetry) {
      this.lastPassTelemetry.actualArrivalSpeed = +incomingHorizSpeed.toFixed(1);
    }

    if (outcome.controlled) {
      if (wasOpponentKick && this.pendingPass) {
        this._clearPendingPass('CANCELLED');
      } else if (isIntendedReceiver) {
        this._clearPendingPass('COMPLETED');
        this.stats.passesCompleted[p.teamIndex]++;
      } else {
        this._clearPendingPass('CANCELLED');
      }

      this._setBallOwner(p, 'first_touch');
      this.ball.pos.x = outcome.outPos.x;
      this.ball.pos.y = outcome.outPos.y;
      this.ball.pos.z = outcome.outPos.z;
      this.ball.applyControlledTouch(
        outcome.outVel.x,
        outcome.outVel.y,
        outcome.outVel.z,
        p,
        wasOpponentKick ? 'defender_interception' : outcome.eventLabel
      );
      this.ballControl.lastTouchTime = this.simTime;
      this.ballControl.nextTouchTime = this.simTime + 0.18;
      this.ballControl.lastContactEvent = this.ball.lastCollisionEvent;
      this.ballControl.lastImpulseMag = this.ball.lastImpulseMag;
      this.ballControl.lastImpulseSource = this.ball.lastImpulseSource;
      p.setAnim(outcome.anim, outcome.lockDuration);
      if (p.teamIndex === 0) this.controlMgr.request(p.def.id, SWITCH_PRIORITY.POSSESSION, 'clean_pickup');
      if (this.ai && this.ai.defensiveAI) {
        this.ai.defensiveAI.invalidateTeam(0);
        this.ai.defensiveAI.invalidateTeam(1);
      }
    } else {
      // Cushioned aerial drop, heavy touch, or physical defender shot block with postDeflectLock!
      this.ball.pos.x = outcome.outPos.x;
      this.ball.pos.y = outcome.outPos.y;
      this.ball.pos.z = outcome.outPos.z;
      this.ball.spin.x *= 0.25; this.ball.spin.y *= 0.25; this.ball.spin.z *= 0.25;
      this.ball.applyDeflection(
        outcome.outVel.x,
        outcome.outVel.y,
        outcome.outVel.z,
        p,
        outcome.eventLabel,
        0.10
      );
      this.ballControl.lastContactEvent = outcome.eventLabel;
      this.ballControl.lastImpulseMag = this.ball.lastImpulseMag;
      this.ballControl.lastImpulseSource = this.ball.lastImpulseSource;
      this._clearPendingPass('CANCELLED');
      p.setAnim(outcome.anim, outcome.lockDuration);
      if (this.audio) this.audio.playKick(outcome.eventLabel === 'defender_block' ? 0.55 : 0.28);
    }
  }

  _resolveGKContact(gk, hit) {
    if (this.kickoffSingleTouchLock) {
      this.kickoffSingleTouchLock = false;
      this.restartState = 'OPEN_PLAY';
    }
    if (this.throwIn.isThrowInDelivery) {
      this.throwIn.isThrowInDelivery = false;
      this.throwIn.activeThrowTakerId = null;
      this.throwIn.state = 'OPEN_PLAY';
      this.restartState = 'OPEN_PLAY';
    }
    this._clearPendingPass('CANCELLED');
    const isOpponentShot = this.ball.lastTouchTeam !== gk.teamIndex;
    const attackDir = this.getAttackDir(gk.teamIndex);

    const res = resolveGKSaveOutcome(gk, this.ball, hit, attackDir, this.difficulty);

    if (res.outcome === 'CATCH') {
      this._setBallOwner(gk);
      this.ball.holdAt(res.pos.x, res.pos.y, res.pos.z, 0, 0, 0, false);
      notifyGKContact(gk, 'CATCH', this);
      gk.gkHoldTimer = gk.teamIndex === 0 ? 3.2 : 1.1;
      gk.setAnim('gk_catch', 0.42);
      this.ball.lastCollisionEvent = res.eventLabel;
      this.ball.lastImpulseSource = `gk:${res.eventLabel}`;
      this._pushEvent('GK_SAVE', `${gk.def.name} CATCH`);
      if (isOpponentShot && gk.onSave) gk.onSave();
      if (gk.teamIndex === 0) this.controlMgr.request(gk.def.id, SWITCH_PRIORITY.POSSESSION, 'gk_catch_control', 'GOALKEEPER_POSSESSION');
    } else {
      this._setBallOwner(null, 'gk_parry');
      this.ball.pos.x = res.pos.x;
      this.ball.pos.y = res.pos.y;
      this.ball.pos.z = res.pos.z;
      this.ball.spin.x = 0; this.ball.spin.y = (Math.random() - 0.5) * 5; this.ball.spin.z = 0;
      this.ball.applyDeflection(res.vel.x, res.vel.y, res.vel.z, gk, res.eventLabel, 0.16);
      notifyGKContact(gk, res.outcome, this);
      this._pushEvent('GK_SAVE', `${gk.def.name} ${res.outcome}`);
      if (isOpponentShot && gk.onSave) gk.onSave();
      if (this.audio) this.audio.playKick(0.55);
    }
  }

  _recordReplayFrame() {
    let slot = this.replayPool[this.replayHead];
    if (!slot || slot.players.length !== this.players.length) {
      slot = {
        t: 0,
        ballPos: [0, 0, 0],
        ballSpin: [0, 0, 0],
        players: this.players.map(() => ({ x: 0, y: 0, z: 0, rotY: 0, anim: 'idle', animPhase: 0 })),
      };
      this.replayPool[this.replayHead] = slot;
    }
    slot.t = this.simTime;
    slot.ballPos[0] = this.ball.pos.x;
    slot.ballPos[1] = this.ball.pos.y;
    slot.ballPos[2] = this.ball.pos.z;
    slot.ballSpin[0] = this.ball.spin.x;
    slot.ballSpin[1] = this.ball.spin.y;
    slot.ballSpin[2] = this.ball.spin.z;
    for (let i = 0; i < this.players.length; i++) {
      const p = this.players[i];
      const sp = slot.players[i];
      sp.x = p.x; sp.y = p.y; sp.z = p.z;
      sp.rotY = p.rotY; sp.anim = p.animState; sp.animPhase = p.animPhase;
    }
    this.replayHead = (this.replayHead + 1) % this.replayCap;
    if (this.replayCount < this.replayCap) this.replayCount++;
  }

  _exportReplayFrames(maxFrames = 210) {
    const n = Math.min(this.replayCount, maxFrames);
    const out = [];
    const start = (this.replayHead - n + this.replayCap) % this.replayCap;
    for (let i = 0; i < n; i++) {
      const f = this.replayPool[(start + i) % this.replayCap];
      if (f) out.push(f);
    }
    return out;
  }

  skipReplay() {
    if (this.phase !== 'replay') return;
    const scorer = this.getPlayerById(this.lastScorerId);
    this._setupKickoff(scorer ? 1 - scorer.teamIndex : 1);
    this._notifyPhase();
  }

  startSecondHalf() {
    if (this.phase !== 'halftime') return;
    this.half = 2;
    this._setupKickoff(1);
    if (this.audio) this.audio.playWhistle(true);
    this._notifyPhase();
  }

  _handleHumanAction(action, moveVec) {
    const p = this.controlledPlayer;
    if (!p) {
      this._auditCommand('REJECTED', action.type, 'no_controlled_player');
      return;
    }

    if (action.type === 'switch_player') {
      const switched = this.controlMgr.cycleManualDefender(action.inputTs);
      this._pushEvent('SWITCH', `S/Tab → ${switched || 'none'}`);
      return;
    }

    if (action.type === 'dir_switch') {
      const switched = this.controlMgr.directionalSwitch(action.dir, action.inputTs);
      this._pushEvent('DIR_SWITCH', `Shift+Dir → ${switched || 'none'}`);
      return;
    }

    if (action.type === 'manual_cancel') {
      this.bufferedAction = null;
      this._pushEvent('CANCEL', 'Kick/charge cancelled');
      return;
    }

    if (action.type === 'trigger_run') {
      const dir = this.getAttackDir(0);
      let best = null, bestD = 999;
      for (const t of this.players) {
        if (t.teamIndex === 0 && t !== p && !t.isGK && !t.redCard) {
          const d = Math.hypot(t.x - p.x, t.z - p.z);
          if (d < bestD && d > 3 && (t.x - p.x) * dir > -4) { bestD = d; best = t; }
        }
      }
      if (best) best.runTriggerTimer = 3.5;
      return;
    }

    if ((action.type === 'fake_shot' || action.type === 'fake_cross') && this.ballOwnerId === p.def.id) {
      // FC Online Fake Shot (D→S+dir) / Fake Cross (A→S+dir):
      // Sharp directional cut feint + controlled ball chop + nearby defender bite!
      const curFwdX = Math.sin(p.rotY);
      const curFwdZ = Math.cos(p.rotY);
      let dx = action.dir && action.dir.mag > 0.1 ? action.dir.x : -curFwdZ;
      let dz = action.dir && action.dir.mag > 0.1 ? action.dir.z : curFwdX;
      const len = Math.hypot(dx, dz) || 1;
      dx /= len; dz /= len;
      const cutSpd = Math.min(p.getMaxSpeed(true, true, false) * 1.04, 6.4 + (p.def.attributes.dribbling / 100) * 1.4);
      p.vx = dx * cutSpd;
      p.vz = dz * cutSpd;
      p.rotY = Math.atan2(dx, dz);
      this.ball.applyControlledTouch(dx * (cutSpd + 0.55), 0, dz * (cutSpd + 0.55), p, action.type);
      this.ballControl.touchEventId++;
      this.ballControl.touchesThisTick = 1;
      this.ballControl.lastTouchTime = this.simTime;
      this.ballControl.nextTouchTime = this.simTime + 0.22;
      this.ballControl.firstTouchGraceTimer = 0.28;
      this.ballControl.lastContactEvent = action.type;
      p.setAnim('dribble', 0.24);
      // Nearby challenging opponent momentarily bites on the feint!
      for (const opp of this.players) {
        if (opp.teamIndex !== p.teamIndex && !opp.isGK && !opp.redCard) {
          if (Math.hypot(opp.x - p.x, opp.z - p.z) < 4.2) {
            opp.feintBiteTimer = 0.42;
            opp.vx *= 0.45;
            opp.vz *= 0.45;
          }
        }
      }
      this._pushEvent('FEINT', `${action.type} (${p.def.name})`);
      if (this.audio) this.audio.playFootstep();
      return;
    }

    if (action.type === 'defensive_clearance') {
      const distBall = Math.hypot(this.ball.pos.x - p.x, this.ball.pos.z - p.z);
      if (this.ballOwnerId === p.def.id || (!this.ballOwnerId && distBall < 1.95)) {
        const atkDir = this.getAttackDir(p.teamIndex);
        let cx = atkDir * 0.88 + (moveVec && moveVec.mag > 0.1 ? moveVec.x * 0.35 : 0);
        let cz = (moveVec && moveVec.mag > 0.1 ? moveVec.z * 0.55 : Math.sign(p.z || 1) * 0.35);
        const clen = Math.hypot(cx, cz) || 1;
        cx /= clen; cz /= clen;
        const clearSpd = 21 + (action.power || 0.78) * 9.5;
        const isAerial = this.ball.pos.y > 1.45;
        this._clearPendingPass('CANCELLED');
        this._setBallOwner(null, 'defensive_clearance');
        this.ball.kick(
          cx * clearSpd,
          isAerial ? 6.2 : 9.2,
          cz * clearSpd,
          0,
          0,
          0,
          p,
          0,
          0xf8fafc,
          0.45,
          isAerial ? 'aerial_clearance' : 'defensive_clearance'
        );
        p.rotY = Math.atan2(cx, cz);
        p.setAnim(isAerial ? 'header' : 'pass_long', 0.30);
        this._pushEvent('CLEAR', `${p.def.name} (${clearSpd.toFixed(1)} m/s)`);
        if (this.audio) this.audio.playKick(0.72);
      }
      return;
    }

    if (action.type === 'skill_move' && this.ballOwnerId === p.def.id) {
      const dx = action.dir.mag > 0 ? action.dir.x : Math.sin(p.rotY);
      const dz = action.dir.mag > 0 ? action.dir.z : Math.cos(p.rotY);
      // Bounded dribble burst + synchronized forward ball touch so player NEVER outruns the ball!
      const skillSpd = Math.min(p.getMaxSpeed(true, true, false) * 1.12, 8.2 + (p.def.attributes.dribbling / 100) * 1.4);
      p.vx = dx * skillSpd;
      p.vz = dz * skillSpd;
      p.rotY = Math.atan2(dx, dz);
      this.ball.applyControlledTouch(dx * (skillSpd + 0.9), 0, dz * (skillSpd + 0.9), p, 'skill_move_touch');
      this.ballControl.touchEventId++;
      this.ballControl.touchesThisTick = 1;
      this.ballControl.lastTouchTime = this.simTime;
      this.ballControl.nextTouchTime = this.simTime + 0.24;
      this.ballControl.firstTouchGraceTimer = 0.24;
      this.ballControl.lastContactEvent = 'skill_move_touch';
      p.setAnim('dribble', 0.28);
      if (this.audio) this.audio.playFootstep();
      return;
    }

    if (action.type === 'standing_tackle' || action.type === 'slide_tackle') {
      this._attemptTackle(p, action.type === 'slide_tackle');
      return;
    }

    // Attacking action lifecycle audit (PASS / SHOT)
    this._auditCommand('REQUESTED', action.type, p.def.id);
    const distBall = Math.hypot(this.ball.pos.x - p.x, this.ball.pos.z - p.z);
    const isReceiving = !!(this.pendingPass && this.pendingPass.receiverId === p.def.id);
    const oppOwnsBall = !!(this.ballOwner && this.ballOwner.teamIndex !== 0);

    const canStrikeImmediate =
      this.ballOwnerId === p.def.id ||
      (!this.ballOwnerId && this.ball.postDeflectLock <= 0 && distBall < 1.24 && this.ball.pos.y < 2.05 && this.ballControl.canPlayerClaimLooseBall(p.def.id));
    if (canStrikeImmediate) {
      this._auditCommand('VALIDATED', action.type, 'immediate_contact');
      this._executePlayerAction(p, action, moveVec);
      this._auditCommand('COMPLETED', action.type, 'executed');
    } else if (!oppOwnsBall && (isReceiving || distBall < 3.8)) {
      // Bounded attacking command buffer — fires cleanly on contact instead of dropping!
      this.bufferedAction = {
        action,
        aimDir: { ...moveVec },
        expiresAt: this.simTime + 0.50,
      };
      this._auditCommand('BUFFERED', action.type, isReceiving ? 'receiving' : `d=${distBall.toFixed(1)}m`);
    } else {
      this._auditCommand('REJECTED', action.type, oppOwnsBall ? 'opponent_owns_ball' : `too_far_${distBall.toFixed(1)}m`);
    }
  }

  _updateHumanPlayer(p, input) {
    if (p.stunTimer > 0) {
      p.vx *= 0.88; p.vz *= 0.88;
      p.x += p.vx * FIXED_DT; p.z += p.vz * FIXED_DT;
      return;
    }
    if (p.slideTimer > 0) {
      p.slideTimer -= FIXED_DT;
      p.x += p.slideDir.x * 10.0 * FIXED_DT;
      p.z += p.slideDir.z * 10.0 * FIXED_DT;
      p.vx = p.slideDir.x * 6; p.vz = p.slideDir.z * 6;
      this._clampToPitch(p);
      return;
    }

    const hasBall = this.ballOwnerId === p.def.id;
    const rawMx = input ? input.move.x : 0;
    const rawMz = input ? input.move.z : 0;
    const rawMag = Math.hypot(rawMx, rawMz);
    let mx = rawMx;
    let mz = rawMz;
    let sprinting = !!(input && input.sprint && p.stamina > 6);
    const closeCtrl = !!(input && input.closeControl);

    // Store raw intent for BallControlController timed touches & directional first touch
    p.dribbleInputX = rawMx;
    p.dribbleInputZ = rawMz;
    p.dribbleInputMag = rawMag;
    p.dribbleSprinting = sprinting;
    p.dribbleCloseControl = closeCtrl;

    let carrierMode = 'CONTROLLED_DRIBBLE';
    let guidedSpeedCap = null;
    let containFace = null;
    this.lastContainMode = 'IDLE';

    if (hasBall) {
      const nearestOpp = this._findNearestPlayer(1 - p.teamIndex, p.x, p.z, false);
      const oppDist = nearestOpp ? Math.hypot(nearestOpp.x - p.x, nearestOpp.z - p.z) : 99;
      const guide = this.ballControl.computeCarrierGuidance(
        p,
        this.ball,
        rawMx,
        rawMz,
        sprinting,
        closeCtrl,
        oppDist
      );
      mx = guide.moveX;
      mz = guide.moveZ;
      guidedSpeedCap = guide.speedCap;
      carrierMode = guide.mode;
    }

    const isReceiving = !hasBall && this.pendingPass && this.pendingPass.receiverId === p.def.id && this.pendingPass.interception;
    if (isReceiving) {
      const ip = this.pendingPass.interception;
      const dx = ip.x - p.x, dz = ip.z - p.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.25) {
        const gx = dx / dist, gz = dz / dist;
        const bx = gx * 0.78 + mx * 0.22;
        const bz = gz * 0.78 + mz * 0.22;
        const blen = Math.hypot(bx, bz);
        mx = blen > 0.01 ? bx / blen : gx;
        mz = blen > 0.01 ? bz / blen : gz;
        if (dist > 2.2) sprinting = true;
      } else {
        mx *= 0.25; mz *= 0.25;
        p.rotY = this._lerpAngle(p.rotY, Math.atan2(this.ball.pos.x - p.x, this.ball.pos.z - p.z), 0.28);
      }
    } else if (!hasBall && input && input.assistedContain) {
      // FC Online Assisted Containment & Marking (D / C+D):
      // Smooth goal-side shadow & lane cutting (no auto-tackle in Tactical mode; auto-challenge only in Legacy!)
      const ownGoalX = -this.getAttackDir(p.teamIndex) * HALF_W;
      const contain = computeAssistedContainSteering({
        defender: p,
        ball: this.ball,
        ballOwner: this.ballOwner,
        opponents: this.players,
        ownGoalX,
        manualX: rawMx,
        manualZ: rawMz,
        jockeyHeld: !!input.controlledContain || !!input.jockey,
        sprintHeld: sprinting,
        style: this.defendingStyle || 'tactical',
      });
      mx = contain.moveX;
      mz = contain.moveZ;
      guidedSpeedCap = contain.speedCap;
      containFace = { x: contain.faceX, z: contain.faceZ };
      this.lastContainMode = `${contain.mode}(${this.defendingStyle})`;
      if (contain.shouldAutoChallenge) {
        this._attemptTackle(p, false);
      }
    } else if (!hasBall && !this.ballOwnerId && this.looseBallMgr && this.looseBallMgr.active) {
      // Automatic loose-ball chase when ball is free & reachable (yields 100% if user pulls away!)
      const chase = this.looseBallMgr.computeHumanChaseGuidance(p, rawMx, rawMz, rawMag);
      if (chase.active) {
        mx = chase.moveX;
        mz = chase.moveZ;
        if (chase.sprint && p.stamina > 12) sprinting = true;
        this.lastContainMode = `LOOSE_CHASE(${this.looseBallMgr.trigger})`;
      }
    }

    // Hold Space = contextual shoulder-to-shoulder physical contest alongside opponent carrier
    if (!hasBall && input && input.physicalContest && this.ballOwner && this.ballOwner.teamIndex !== p.teamIndex) {
      const carrier = this.ballOwner;
      const contest = resolvePhysicalContest({
        defender: p,
        carrier,
        dt: FIXED_DT,
        carrierShielding: this.ballControl.state === 'SHIELDING',
      });
      if (contest.engaged) {
        this.lastContainMode = 'PHYSICAL_CONTEST';
        carrier.vx += contest.pushX * 14;
        carrier.vz += contest.pushZ * 14;
        if (contest.dispossessed) {
          this.stats.tackles[p.teamIndex]++;
          carrier.stunTimer = 0.36;
          this._setBallOwner(p, 'physical_contest', true);
          this.ballControl.firstTouchGraceTimer = 0.25;
          this.ball.applyControlledTouch(p.vx * 0.65, 0, p.vz * 0.65, p, 'physical_contest_win');
          this.lastTackleOutcome = 'physical_contest_win';
          this._pushEvent('CONTEST', `${p.def.name} muscled ball off ${carrier.def.name}`);
          if (this.audio) this.audio.playFootstep();
        }
      }
    }

    const baseMaxSpd = p.getMaxSpeed(sprinting, hasBall, input && (input.closeControl || (input.jockey && !input.fastJockey)));
    const maxSpd = guidedSpeedCap !== null ? guidedSpeedCap : baseMaxSpd;
    const baseAccel = 14.5 + (p.def.attributes.acceleration / 100) * 12.5;
    const decel = hasBall && rawMag < 0.05 ? 21 : 19;

    if (Math.hypot(mx, mz) > 0.05) {
      const curSpd = Math.hypot(p.vx, p.vz);
      let inertiaFactor = 1.0;
      if (curSpd > 3.0) {
        const align = (p.vx * mx + p.vz * mz) / curSpd;
        if (align < 0) inertiaFactor = 0.62 + (p.def.attributes.agility / 100) * 0.26;
      }

      const tvx = mx * maxSpd, tvz = mz * maxSpd;
      const stepAccel = baseAccel * inertiaFactor * FIXED_DT;
      p.vx += (tvx - p.vx) * Math.min(1, stepAccel);
      p.vz += (tvz - p.vz) * Math.min(1, stepAccel);

      const targetAngle = containFace
        ? Math.atan2(containFace.x, containFace.z)
        : Math.atan2(mx, mz);
      const turnRate = (6.8 + (p.def.attributes.agility / 100) * 5.6) * FIXED_DT;
      p.rotY = this._lerpAngle(p.rotY, targetAngle, Math.min(1, turnRate));

      if (sprinting) p.stamina = Math.max(0, p.stamina - (7.2 - p.def.attributes.stamina * 0.035) * FIXED_DT);
      else p.stamina = Math.min(100, p.stamina + 3.2 * FIXED_DT);
    } else {
      const spd = Math.hypot(p.vx, p.vz);
      if (spd > 0.05) {
        const drop = Math.max(0, spd - decel * FIXED_DT) / spd;
        p.vx *= drop; p.vz *= drop;
      } else { p.vx = 0; p.vz = 0; }
      p.stamina = Math.min(100, p.stamina + 6.5 * FIXED_DT);

      if (input && input.jockey) {
        p.rotY = this._lerpAngle(p.rotY, Math.atan2(this.ball.pos.x - p.x, this.ball.pos.z - p.z), 0.22);
      }
    }

    p.x += p.vx * FIXED_DT;
    p.z += p.vz * FIXED_DT;
    this._clampToPitch(p);

    const speed = Math.hypot(p.vx, p.vz);
    p.animPhase += FIXED_DT * (2.4 + speed * 1.42);
    if (p.animLock <= 0) {
      if (hasBall && carrierMode === 'SHIELDING') p.animState = 'shield';
      else if (speed < 0.4) p.animState = 'idle';
      else if (hasBall) p.animState = 'dribble';
      else if (speed > 7.1) p.animState = 'sprint';
      else if (speed > 3.6) p.animState = 'jog';
      else p.animState = 'walk';
    }
  }

  selectAssistedReceiver(passer, aimX, aimZ, passType, power) {
    const attackDir = this.getAttackDir(passer.teamIndex);
    const passKind = classifyPassKind(passType, passer.x, passer.z, attackDir, power, this.ball.pos.y);
    const res = selectAssistedPassReceiver({
      passer,
      players: this.players,
      aimX,
      aimZ,
      passKind,
      power,
      attackDir,
      isOffsideFn: (rec, pas) => this._isPlayerOffside(rec, pas),
    });
    if (passer.teamIndex === 0) {
      this.lastPassCandidates = res.candidates.slice(0, 4);
    }
    return res.target;
  }

  _executePlayerAction(p, action, aimInput) {
    const a = p.def.attributes;
    const attackDir = this.getAttackDir(p.teamIndex);

    let dirX = Math.sin(p.rotY), dirZ = Math.cos(p.rotY);
    if (aimInput && aimInput.mag > 0.05) {
      dirX = aimInput.x; dirZ = aimInput.z;
    }
    const dLen = Math.hypot(dirX, dirZ) || 1;
    dirX /= dLen; dirZ /= dLen;

    const power = Math.max(0.10, Math.min(1, action.power || 0.52));
    const isHeader = this.ball.pos.y > 1.50;
    const incomingBallSpeed = Math.hypot(this.ball.vel.x, this.ball.vel.y, this.ball.vel.z);

    if (p.isGK && p.gkState === 'HOLDING_BALL') {
      notifyGKDistribute(p, this);
      this.ball.pos.y = 0.55;
    }

    // ==================== 1. AUTHORITATIVE MULTI-TYPE ASSISTED PASSING ====================
    if (action.type === 'short_pass' || action.type === 'one_two_pass' || action.type === 'through_ball' || action.type === 'lofted_through' || action.type === 'lofted_pass') {
      const passKind = classifyPassKind(action.type, p.x, p.z, attackDir, power, this.ball.pos.y);
      const isThrough = passKind === 'through_ball' || passKind === 'lofted_through';
      const isAerial = passKind === 'lofted_pass' || passKind === 'lofted_through' || passKind === 'cross_standard' || passKind === 'cross_high' || passKind === 'header_pass';

      const target = this.selectAssistedReceiver(p, dirX, dirZ, action.type, power);
      let tx, tz;
      let throughPlan = null;

      if (target) {
        if (this._isPlayerOffside(target, p)) {
          this._callOffside(p.teamIndex, target);
          return;
        }
        if (isThrough) {
          throughPlan = planThroughBallInterception({
            passer: p,
            receiver: target,
            players: this.players,
            attackDir,
            power,
            aimX: dirX,
            aimZ: dirZ,
            isLofted: isAerial,
            surface: this.ball.surface,
          });
          tx = throughPlan.targetX;
          tz = throughPlan.targetZ;
          target.runTriggerTimer = Math.max(2.4, throughPlan.receiverArrivalTime + 0.65);
        } else {
          const distNow = Math.hypot(target.x - p.x, target.z - p.z);
          const estFlight = Math.min(0.85, distNow / (isAerial ? 15 : 17.5));
          tx = Math.max(-HALF_W + 2.0, Math.min(HALF_W - 2.0, target.x + target.vx * estFlight * 0.58));
          tz = Math.max(-HALF_H + 2.0, Math.min(HALF_H - 2.0, target.z + target.vz * estFlight * 0.58));
        }
      } else {
        const dist = isAerial ? (20 + power * 24) : (10 + power * 15);
        tx = Math.max(-HALF_W + 3, Math.min(HALF_W - 3, p.x + dirX * dist));
        tz = Math.max(-HALF_H + 3, Math.min(HALF_H - 3, p.z + dirZ * dist));
      }

      const passSkill = (isAerial ? a.longPassing : a.shortPassing) / 100;
      const curveSkill = (a.curve || 78) / 100;
      const pressureInfo = computeDefensiveShotPressure(p, this.players, attackDir * HALF_W);
      const errAngle = action.deterministic ? 0 : (Math.random() - 0.5) * ((1 - passSkill) * 0.10 + pressureInfo.pressure * 0.05);

      const solvedPass = solvePassTrajectory({
        passKind,
        x0: this.ball.pos.x,
        y0: Math.max(BALL_R, this.ball.pos.y),
        z0: this.ball.pos.z,
        targetX: tx,
        targetZ: tz,
        power,
        passSkill,
        curveSkill,
        errAngle,
        attackDir,
        surface: this.ball.surface,
        receiverArrivalTime: throughPlan ? throughPlan.receiverArrivalTime : undefined,
        desiredArrivalSpeedOverride: throughPlan ? throughPlan.desiredArrivalSpeed : undefined,
        leadDist: throughPlan ? throughPlan.leadDist : 0,
      });

      p.rotY = Math.atan2(solvedPass.vx, solvedPass.vz);
      this._setBallOwner(null, passKind);
      this.ball.kick(
        solvedPass.vx,
        solvedPass.vy,
        solvedPass.vz,
        solvedPass.spinX,
        solvedPass.spinY,
        solvedPass.spinZ,
        p,
        0,
        solvedPass.trailColor,
        solvedPass.trailStrength,
        passKind
      );
      this.lastKickerId = p.def.id;
      this.stats.passesAttempted[p.teamIndex]++;
      const launchSpd = Math.hypot(solvedPass.vx, solvedPass.vy, solvedPass.vz);
      const passDist = Math.hypot(tx - p.x, tz - p.z);
      const recEta = target ? this.estimateArrivalTime(target, tx, tz, true) : 0;
      this.lastPassTelemetry = {
        kind: passKind,
        hudCharge: +((action.hudChargePower ?? power) * 100).toFixed(0),
        committedCharge: +(power * 100).toFixed(0),
        speed: +launchSpd.toFixed(1),
        expectedArrivalSpeed: +solvedPass.arrivalSpeed.toFixed(1),
        actualArrivalSpeed: null,
        peakY: +solvedPass.peakY.toFixed(2),
        flightTime: +solvedPass.flightTime.toFixed(2),
        receiverArrivalTime: +recEta.toFixed(2),
        dist: +passDist.toFixed(1),
        targetName: target ? target.def.name : 'space',
      };
      this.lastChargeAudit = {
        actionType: action.type,
        hudPower: +(action.hudChargePower ?? power),
        committedPower: +power,
        launchSpeed: +launchSpd.toFixed(2),
        expectedArrivalSpeed: +solvedPass.arrivalSpeed.toFixed(2),
        dist: +passDist.toFixed(1),
      };

      if (target) {
        this.passReceiverId = target.def.id;
        this.pendingPass = {
          passerId: p.def.id,
          passerTeam: p.teamIndex,
          receiverId: target.def.id,
          type: passKind,
          state: 'TRACKING',
          passDir: { x: solvedPass.vx, z: solvedPass.vz },
          interception: { x: tx, y: solvedPass.targetY, z: tz, t: solvedPass.flightTime },
          ballArrivalTime: solvedPass.flightTime,
          receiverArrivalTime: recEta,
          committedAt: this.simTime,
          underpoweredLogged: false,
        };
        if (p.teamIndex === 0) {
          this.controlMgr.request(target.def.id, SWITCH_PRIORITY.POSSESSION, 'pass_launch_transfer');
        }
      } else {
        this._clearPendingPass('CANCELLED');
      }

      if (action.type === 'one_two_pass') { p.oneTwoTimer = 3.2; p.runTriggerTimer = 3.2; }
      p.setAnim(isHeader ? 'header' : (isAerial ? 'pass_long' : 'pass_short'), 0.26);
      if (this.audio) this.audio.playKick(0.35 + power * 0.42);
      return;
    }

    // ==================== 2. CONTEXTUAL 9-PROFILE BALLISTIC SHOOTING ENGINE ====================
    this._clearPendingPass('CANCELLED');
    const profile = SHOT_PROFILES[action.type] || SHOT_PROFILES.normal_shot;
    const goalX = attackDir * HALF_W;

    const dxGoal = goalX - p.x;
    const dzGoal = -p.z;
    const dGoalLen = Math.max(1, Math.hypot(dxGoal, dzGoal));
    const facingDot = Math.sin(p.rotY) * (dxGoal / dGoalLen) + Math.cos(p.rotY) * (dzGoal / dGoalLen);
    const pressureInfo = computeDefensiveShotPressure(p, this.players, goalX);
    const sprintSpeed = Math.hypot(p.vx, p.vz);

    // Determine if strike uses weak foot based on preferred foot & shot angle
    const prefFoot = p.def.preferredFoot || 'R';
    const localShotZ = (dirZ * attackDir);
    const usingWeakFoot = (prefFoot === 'R' && localShotZ < -0.45 && p.z < -4) || (prefFoot === 'L' && localShotZ > 0.45 && p.z > 4);

    const disp = computeContextualShotDispersion({
      shooterX: p.x,
      shooterZ: p.z,
      goalX,
      attackDir,
      aimDirZ: dirZ,
      power,
      shotType: action.type,
      finishing: a.finishing,
      shotPower: a.shotPower,
      balance: a.balance || 78,
      bodyAlignment: facingDot,
      usingWeakFoot,
      weakFootRating: p.def.weakFoot || 3,
      sprintSpeed,
      stamina: p.stamina,
      defensivePressure: pressureInfo.pressure,
      ballHeight: this.ball.pos.y,
      incomingBallSpeed,
      prepTime: p.animLock <= 0 ? 0.24 : 0.06,
      isHeader,
    });

    const aimZ = action.deterministic
      ? Math.max(-GOAL_W * 0.47, Math.min(GOAL_W * 0.47, dirZ * GOAL_W * 0.49))
      : disp.aimZ;
    const errAngle = action.deterministic ? 0 : disp.errAngle;
    const errElevY = action.deterministic ? 0 : disp.errElevY;

    let curlSign = 1;
    if (action.curlSign) {
      curlSign = action.curlSign;
    } else if (action.type === 'finesse_shot') {
      curlSign = (p.z >= 0 ? 1 : -1) * attackDir;
    } else if (action.type === 'outside_shot') {
      curlSign = (prefFoot === 'R' ? -1 : 1) * attackDir;
    }

    const knuckleSeed = profile.knuckle
      ? (action.seed || ((Math.abs(p.x * 13.7 + p.z * 7.3 + power * 100) % 6.283) + 0.5))
      : 0;

    const solved = solveBallisticShot({
      x0: this.ball.pos.x,
      y0: this.ball.pos.y,
      z0: this.ball.pos.z,
      goalX,
      aimZ,
      attackDir,
      power,
      shotType: action.type,
      shotPowerAttr: a.shotPower,
      curveAttr: a.curve,
      curlSign,
      errAngle,
      errElevY,
      knuckleSeed,
    });

    const trailStrength =
      action.type === 'power_shot'
        ? 1.0
        : profile.knuckle || profile.dipping || profile.rising || profile.sidespin !== 0
        ? 0.88
        : 0.56;

    p.rotY = Math.atan2(solved.vx, solved.vz);
    this._setBallOwner(null);
    this.ball.kick(
      solved.vx,
      solved.vy,
      solved.vz,
      solved.spinX,
      solved.spinY,
      solved.spinZ,
      p,
      knuckleSeed,
      profile.trailColor,
      trailStrength,
      action.type
    );
    this.lastKickerId = p.def.id;
    this.stats.shots[p.teamIndex]++;
    if (Math.abs(solved.predictedGoalZ) < GOAL_W * 0.50 && solved.predictedGoalY <= GOAL_H + 0.15) {
      this.stats.shotsOnTarget[p.teamIndex]++;
    }

    this.ball.lastShotTelemetry = {
      type: action.type,
      label: profile.label,
      power: +(power * 100).toFixed(0),
      speed: +Math.hypot(solved.vx, solved.vy, solved.vz).toFixed(1),
      elevDeg: solved.launchElevDeg,
      targetY: +solved.targetY.toFixed(2),
      peakY: +solved.peakY.toFixed(2),
      predictedGoalY: +solved.predictedGoalY.toFixed(2),
      lateralBend: +solved.lateralBend.toFixed(2),
      spinY: +solved.spinY.toFixed(1),
      topspin: +Math.hypot(solved.spinX, solved.spinZ).toFixed(1),
      knuckleSeed: +knuckleSeed.toFixed(2),
      pressure: +pressureInfo.pressure.toFixed(2),
      sigmaDeg: disp.sigmaAngleDeg,
      difficulty: disp.difficultyScore,
    };

    if (this.onCameraShake && (action.type === 'power_shot' || power > 0.86)) {
      this.onCameraShake(action.type === 'power_shot' ? 0.65 : 0.28);
    }

    p.setAnim(isHeader ? 'header' : profile.anim, 0.34 + profile.prep);
    if (this.audio) this.audio.playKick(Math.min(1, 0.55 + power * 0.45 + (action.type === 'power_shot' ? 0.2 : 0)));
  }

  _attemptTackle(defender, isSlide) {
    if (defender.tackleCooldown > 0 || defender.stunTimer > 0) return;

    const fx = Math.sin(defender.rotY), fz = Math.cos(defender.rotY);
    if (isSlide) {
      defender.tackleCooldown = 1.05;
      defender.slideTimer = 0.40;
      defender.slideDir = { x: fx, z: fz };
      defender.setAnim('slide', 0.50);
    } else {
      defender.setAnim('tackle', 0.30);
    }

    const owner = this.ballOwner;
    if (owner && owner.teamIndex === defender.teamIndex) {
      defender.tackleCooldown = isSlide ? 1.05 : 0.45;
      return;
    }

    // Explicit FC Online Standing Tackle (Space) via DefensiveAI.resolveStandingTackleAttempt
    if (!isSlide) {
      if (owner && this.ballControl.stealProtectTimer > 0.18) {
        defender.tackleCooldown = 0.35;
        return;
      }
      const outcome = resolveStandingTackleAttempt({
        defender,
        carrier: owner,
        ballPos: this.ball.pos,
        carrierShielding: this.ballControl.state === 'SHIELDING',
      });
      defender.tackleCooldown = outcome.recoveryCooldown;
      this.lastTackleOutcome = outcome.reason;

      if (outcome.foul && owner && this.mode === 'match') {
        this._callFoul(defender, owner, false);
        return;
      }

      if (outcome.wonBall) {
        this.stats.tackles[defender.teamIndex]++;
        this._clearPendingPass('CANCELLED');
        if (owner) {
          owner.stunTimer = 0.42;
          owner.setAnim('fall', 0.42);
        }
        this._setBallOwner(defender, 'standing_tackle', true);
        this.ballControl.firstTouchGraceTimer = 0.28;
        this.ball.applyControlledTouch(fx * 2.4, 0, fz * 2.4, defender, 'standing_tackle');
        this.ball.lastCollisionEvent = 'standing_tackle_win';
        if (defender.teamIndex === 0) this.controlMgr.request(defender.def.id, SWITCH_PRIORITY.POSSESSION, 'tackle_win');
        this._pushEvent('TACKLE', `${defender.def.name} won ball (${outcome.reason})`);
        if (this.audio) this.audio.playKick(0.45);
      } else if (outcome.deflectedLoose) {
        this.stats.tackles[defender.teamIndex]++;
        this._clearPendingPass('CANCELLED');
        if (owner) {
          owner.stunTimer = 0.32;
          this.ballControl.dispossessedId = owner.def.id;
          this.ballControl.dispossessedTimer = 0.65;
        }
        this._setBallOwner(null, 'standing_tackle_deflect');
        this.ball.kick(fx * 6.5 + (Math.random() - 0.5) * 3.0, 0.35, fz * 6.5 + (Math.random() - 0.5) * 3.0, 0, 0, 0, defender);
        this.ball.lastCollisionEvent = 'tackle_deflection_loose';
        this._pushEvent('TACKLE', `${defender.def.name} poked ball loose`);
        if (this.audio) this.audio.playKick(0.42);
      } else {
        // Missed standing tackle lunge deceleration (authentic risk-reward!)
        defender.vx *= 0.55;
        defender.vz *= 0.55;
        this._pushEvent('TACKLE', `${defender.def.name} missed (${outcome.reason})`);
      }
      return;
    }

    // Slide Tackle (A)
    if (!owner) return;
    const distBall = Math.hypot(this.ball.pos.x - defender.x, this.ball.pos.z - defender.z);
    if (distBall > 2.15) return;

    const skill = defender.def.attributes.slidingTackle / 100;
    const ownerBal = (owner.def.attributes.balance + owner.def.attributes.strength) / 200;
    const fromBehind = (fx * Math.sin(owner.rotY) + fz * Math.cos(owner.rotY)) > 0.55;
    const isShielding = this.ballControl.state === 'SHIELDING';
    const shieldResist = isShielding ? (fromBehind ? 0.26 : 0.14) : 0;

    const foulProb = (fromBehind ? 0.40 : 0.15) * (1.2 - skill);
    if (Math.random() < foulProb && this.mode === 'match') {
      this._callFoul(defender, owner, fromBehind);
      return;
    }

    const winChance = Math.max(0.18, Math.min(0.92, 0.64 + (skill - ownerBal) * 0.40 - shieldResist));
    if (Math.random() < winChance) {
      this.stats.tackles[defender.teamIndex]++;
      this._clearPendingPass('CANCELLED');
      owner.stunTimer = 0.45;
      owner.setAnim('fall', 0.45);
      this._setBallOwner(null, 'slide_tackle');
      this.ballControl.dispossessedId = owner.def.id;
      this.ballControl.dispossessedTimer = 0.85;
      this.ball.kick(fx * 9.5, 0.55, fz * 9.5, 0, 0, 0, defender);
      this.ball.lastCollisionEvent = 'slide_tackle_displace';
      this.lastTackleOutcome = 'slide_tackle_displace';
      if (defender.teamIndex === 0) this.controlMgr.request(defender.def.id, SWITCH_PRIORITY.POSSESSION, 'tackle_win');
      this._pushEvent('SLIDE', `${defender.def.name} displaced ball`);
      if (this.audio) this.audio.playKick(0.45);
    }
  }

  _callFoul(fouler, victim, severe) {
    this.stats.fouls[fouler.teamIndex]++;
    this._clearPendingPass('CANCELLED');
    victim.stunTimer = 0.6;
    victim.setAnim('fall', 0.6);
    if (this.audio) this.audio.playWhistle(false);

    let cardTxt = 'FOUL!';
    if (severe || Math.random() < 0.25) {
      fouler.yellowCards++;
      this.stats.yellowCards[fouler.teamIndex]++;
      cardTxt = fouler.yellowCards >= 2 ? 'RED CARD!' : 'YELLOW CARD!';
      if (fouler.yellowCards >= 2) {
        fouler.redCard = true;
        this.stats.redCards[fouler.teamIndex]++;
        fouler.x = 0; fouler.z = HALF_H + 8;
        this._snapPlayer(fouler);
      }
    }

    const ownGoalX = -this.getAttackDir(fouler.teamIndex) * HALF_W;
    const inBox = Math.abs(victim.x - ownGoalX) < 16.5 && Math.abs(victim.z) < 20.16;
    if (inBox) {
      this.phase = 'penalty';
      this.setPieceTeam = victim.teamIndex;
      this.setPiecePos = { x: ownGoalX + this.getAttackDir(fouler.teamIndex) * 11, z: 0 };
      this._showBanner('PENALTY KICK!', `${cardTxt} · ${fouler.def.name}`, 2.4);
    } else {
      this.phase = 'free_kick';
      this.setPieceTeam = victim.teamIndex;
      this.setPiecePos = { x: victim.x, z: victim.z };
      this._showBanner('FREE KICK', `${cardTxt} · ${fouler.def.name}`, 2.0);
    }
    const taker = victim.redCard ? this._findBestStriker(victim.teamIndex) : victim;
    this.setPieceTakerId = taker ? taker.def.id : null;
    this.phaseTimer = 1.2;
    this._positionForSetPiece();
    this._notifyPhase();
  }

  _isPlayerOffside(receiver, passer) {
    if (this.mode === 'training') return false;
    // IFAB Law 11 & Law 15: A player CANNOT be offside directly from a throw-in!
    if (this.throwIn && this.throwIn.isThrowInDelivery) return false;
    const dir = this.getAttackDir(passer.teamIndex);
    if (receiver.x * dir <= 0) return false;
    if ((receiver.x - passer.x) * dir <= 0.8) return false;
    const secondLastDef = this._getSecondLastDefenderX(1 - passer.teamIndex, dir);
    return receiver.x * dir > secondLastDef + 0.65;
  }

  _callOffside(offendingTeam, player) {
    this.stats.offsides[offendingTeam]++;
    this._clearPendingPass('CANCELLED');
    if (this.audio) this.audio.playWhistle(false);
    this._showBanner('OFFSIDE', player.def.name, 2.0);
    this.phase = 'free_kick';
    this.setPieceTeam = 1 - offendingTeam;
    this.setPiecePos = { x: player.x, z: player.z };
    const taker = this._findNearestPlayer(this.setPieceTeam, player.x, player.z, true);
    this.setPieceTakerId = taker ? taker.def.id : null;
    this.phaseTimer = 1.1;
    this._positionForSetPiece();
    this._notifyPhase();
  }

  _onGoalScored(scoringTeam) {
    if (this.phase !== 'playing') return;

    // IFAB Law 15: A goal CANNOT be scored directly from a throw-in without touching another player!
    if (this.throwIn && this.throwIn.isThrowInDelivery) {
      const outcome = resolveDirectThrowInGoal(this.throwIn.activeThrowTeam, scoringTeam);
      const endSign = scoringTeam === 0 ? 1 : -1;
      const defendingTeam = 1 - scoringTeam;
      this.ball.goalAwarded = false;
      this.throwIn.isThrowInDelivery = false;
      this.throwIn.activeThrowTakerId = null;
      this.throwIn.state = 'OPEN_PLAY';
      this._clearPendingPass('CANCELLED');
      if (this.audio) this.audio.playWhistle(false);

      if (outcome === 'goal_kick') {
        this.phase = 'goal_kick';
        this.setPieceTeam = defendingTeam;
        this.setPiecePos = { x: endSign * (HALF_W - 5.5), z: 4.5 };
        const gk = this.players.find(p => p.teamIndex === defendingTeam && p.isGK);
        this.setPieceTakerId = gk ? gk.def.id : null;
        this._showBanner('NO DIRECT GOAL (THROW-IN)', 'Goal Kick Awarded (IFAB Law 15)', 2.4);
      } else {
        this.phase = 'corner';
        this.setPieceTeam = scoringTeam;
        this.stats.corners[this.setPieceTeam]++;
        this.setPiecePos = { x: endSign * (HALF_W - 0.6), z: Math.sign(this.ball.pos.z || 1) * (HALF_H - 0.6) };
        const taker = this._findNearestPlayer(this.setPieceTeam, this.setPiecePos.x, this.setPiecePos.z, true);
        this.setPieceTakerId = taker ? taker.def.id : null;
        this._showBanner('NO DIRECT GOAL (THROW-IN)', 'Corner Kick Awarded (IFAB Law 15)', 2.4);
      }
      this.phaseTimer = 1.0;
      this._positionForSetPiece();
      this._notifyPhase();
      return;
    }

    this._clearPendingPass('CANCELLED');
    this.looseBallMgr.reset();
    this.stats.goals[scoringTeam]++;
    const scorer = this.getPlayerById(this.ball.lastTouchPlayerId) || this._findBestStriker(scoringTeam);
    this.lastScorerId = scorer ? scorer.def.id : null;
    this.phase = 'goal_celebration';
    this.phaseTimer = 2.4;
    // Trigger clean goalkeeper landing/recovery/reposition immediately on goal scored!
    for (const p of this.players) {
      if (p.isGK) resetGoalkeeperForEvent(p, this, 'GOAL_SCORED', false);
    }
    this._pushEvent('GOAL', `${scoringTeam === 0 ? this.homeTeam.shortName : this.awayTeam.shortName} (${scorer ? scorer.def.name : ''})`);
    if (this.audio) { this.audio.playWhistle(false); this.audio.playGoalRoar(); }
    const mins = Math.floor(this.matchClockSec / 60) + 1;
    const team = scoringTeam === 0 ? this.homeTeam : this.awayTeam;
    this._showBanner('GOAL!', `${team.name} · ${scorer ? scorer.def.name : ''} ${mins}'`, 2.6);
    this._notifyPhase();
  }

  _onOutOfBounds(type) {
    if (this.phase !== 'playing') return;
    if (this.throwIn.outDebounceTimer > 0) return;

    this._clearPendingPass('CANCELLED');
    this.looseBallMgr.reset();
    for (const p of this.players) {
      if (p.isGK) resetGoalkeeperForEvent(p, this, 'BALL_OUT_OF_PLAY', false);
    }
    if (this.audio) this.audio.playWhistle(false);
    const awardingTeam = 1 - this.ball.lastTouchTeam;

    if (type === 'sideline') {
      const cross = this.ball.outCrossing;
      const side = cross ? cross.side : (this.ball.pos.z >= 0 ? 1 : -1);
      const crossX = cross ? cross.x : this.ball.pos.x;
      this._beginThrowInSequence(side, crossX, awardingTeam, true);
      return;
    }

    // Clear throw-in delivery state on goal-line restarts
    this.throwIn.isThrowInDelivery = false;
    this.throwIn.activeThrowTakerId = null;
    this.throwIn.state = 'OPEN_PLAY';

    const endSign = type === 'goal_right' ? 1 : -1;
    const defendingTeam = this.getAttackDir(0) === endSign ? 1 : 0;
    if (this.ball.lastTouchTeam === defendingTeam) {
      this.phase = 'corner';
      this.setPieceTeam = 1 - defendingTeam;
      this.stats.corners[this.setPieceTeam]++;
      this.setPiecePos = { x: endSign * (HALF_W - 0.6), z: Math.sign(this.ball.pos.z || 1) * (HALF_H - 0.6) };
      const taker = this._findNearestPlayer(this.setPieceTeam, this.setPiecePos.x, this.setPiecePos.z, true);
      this.setPieceTakerId = taker ? taker.def.id : null;
      this._showBanner('CORNER KICK', (this.setPieceTeam === 0 ? this.homeTeam : this.awayTeam).name, 1.6);
    } else {
      this.phase = 'goal_kick';
      this.setPieceTeam = defendingTeam;
      this.setPiecePos = { x: endSign * (HALF_W - 5.5), z: Math.sign(this.ball.pos.z || 1) * 4.5 };
      const gk = this.players.find(p => p.teamIndex === defendingTeam && p.isGK);
      this.setPieceTakerId = gk ? gk.def.id : null;
      this._showBanner('GOAL KICK', (defendingTeam === 0 ? this.homeTeam : this.awayTeam).name, 1.5);
    }
    this.phaseTimer = 1.0;
    this._positionForSetPiece();
    this._notifyPhase();
  }

  _positionForSetPiece() {
    const t = this.getPlayerById(this.setPieceTakerId);
    if (!t) return;
    // Reset both goalkeepers cleanly for restart setup (snap non-taker GK to goal line!)
    for (const p of this.players) {
      if (p.isGK) {
        resetGoalkeeperForEvent(p, this, 'RESTART_SETUP', p !== t);
      }
    }
    t.x = this.setPiecePos.x; t.z = this.setPiecePos.z;
    t.vx = 0; t.vz = 0;
    t.rotY = Math.atan2(this.getAttackDir(t.teamIndex), -Math.sign(t.z) * 0.25);
    this._snapPlayer(t);

    for (const p of this.players) {
      if (p === t || p.redCard) continue;
      if (p.teamIndex !== t.teamIndex && !p.isGK) {
        const dx = p.x - t.x, dz = p.z - t.z;
        const d = Math.hypot(dx, dz);
        if (d < 9.5) {
          const nx = d > 0.1 ? dx / d : -this.getAttackDir(t.teamIndex);
          const nz = d > 0.1 ? dz / d : 0;
          p.x = t.x + nx * 9.8; p.z = t.z + nz * 9.8;
          p.vx = 0; p.vz = 0;
          this._clampToPitch(p);
          this._snapPlayer(p);
        }
      }
    }
  }

  _findNearestPlayer(teamIndex, x, z, excludeGK = false, excludePlayer = null) {
    let best = null, bestD = 9999;
    for (const p of this.players) {
      if (p.teamIndex !== teamIndex || p.redCard) continue;
      if (excludeGK && p.isGK) continue;
      if (p === excludePlayer) continue;
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < bestD) { bestD = d; best = p; }
    }
    return best;
  }

  /**
   * Bounded, stable cumulative-clamped soft-body player collision solver:
   * - Accumulates overlap pushes across all neighbors and clamps TOTAL per-player
   *   collision displacement per tick to <= 0.14 m (mathematically guarantees ZERO
   *   multi-player pileup teleports even with 6+ players clustered!).
   * - Damps incoming velocity along the collision normal to eliminate oscillatory jitter.
   */
  _resolvePlayerCollisions() {
    const minDist = 0.86;
    const maxTotalDisp = 0.14;
    const n = this.players.length;
    if (!this._collDispX || this._collDispX.length < n) {
      this._collDispX = new Float64Array(Math.max(24, n));
      this._collDispZ = new Float64Array(Math.max(24, n));
    }
    const dxBuf = this._collDispX;
    const dzBuf = this._collDispZ;
    for (let i = 0; i < n; i++) { dxBuf[i] = 0; dzBuf[i] = 0; }

    for (let i = 0; i < n; i++) {
      const a = this.players[i];
      if (a.redCard) continue;
      for (let j = i + 1; j < n; j++) {
        const b = this.players[j];
        if (b.redCard) continue;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const d = Math.hypot(dx, dz);
        if (d < minDist && d > 0.0001) {
          const push = (minDist - d) * 0.45;
          const nx = dx / d;
          const nz = dz / d;
          dxBuf[i] -= nx * push;
          dzBuf[i] -= nz * push;
          dxBuf[j] += nx * push;
          dzBuf[j] += nz * push;

          // Damp relative velocity pushing players into each other (eliminates ping-pong jitter!)
          const relVn = (b.vx - a.vx) * nx + (b.vz - a.vz) * nz;
          if (relVn < 0) {
            const damp = relVn * 0.35;
            a.vx += nx * damp;
            a.vz += nz * damp;
            b.vx -= nx * damp;
            b.vz -= nz * damp;
          }
        }
      }
    }

    for (let i = 0; i < n; i++) {
      const p = this.players[i];
      if (p.redCard) continue;
      const cx = dxBuf[i];
      const cz = dzBuf[i];
      const mag = Math.hypot(cx, cz);
      if (mag > 1e-6) {
        const scale = mag > maxTotalDisp ? maxTotalDisp / mag : 1;
        p.x += cx * scale;
        p.z += cz * scale;
      }
    }
  }

  _clampToPitch(p) {
    p.x = Math.max(-HALF_W - 1.2, Math.min(HALF_W + 1.2, p.x));
    p.z = Math.max(-HALF_H - 1.2, Math.min(HALF_H + 1.2, p.z));
  }

  _lerpAngle(a, b, t) {
    let diff = b - a;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    return a + diff * t;
  }

  loadTrainingScenario(drill) {
    this.phase = 'playing';
    this.restartState = 'OPEN_PLAY';
    this.throwIn = createInitialThrowInContext();
    this._clearPendingPass('CANCELLED');
    this.bufferedAction = null;
    this.controlMgr.reset();
    this.half = 1;

    for (const p of this.players) {
      p.vx = 0; p.vz = 0; p.animLock = 0; p.animState = 'idle'; p.stunTimer = 0;
      if (p.isGK) {
        p.x = -this.getAttackDir(p.teamIndex) * (HALF_W - 2.2); p.z = 0;
        p.gkState = 'POSITIONING'; p.gkDivePlan = null; p.gkRecoveryTimer = 0;
      }
    }

    const passer = this.players[6];
    const nearMate = this.players[7];
    const farMate = this.players[9];
    const wingMate = this.players[8];
    const awayGK = this.players.find(p => p.teamIndex === 1 && p.isGK);

    if (drill === 'ball_roll_lab') {
      const speeds = [6, 12, 18, 24];
      const launchV = speeds[this.rollLabSpeedIdx % speeds.length];
      this.rollLabSpeedIdx = (this.rollLabSpeedIdx + 1) % speeds.length;
      passer.x = -36; passer.z = -10; passer.rotY = Math.PI / 2;
      for (const p of this.players) {
        if (!p.isGK && p !== passer) { p.x = -30 + (p.slotIndex % 5) * 4; p.z = -24; }
      }
      this.controlMgr.request(passer.def.id, SWITCH_PRIORITY.POSSESSION, 'drill_ball_roll_lab');
      this._setBallOwner(null, 'ball_roll_lab');
      this.ball.reset(-34, 0, true);
      this.ball.kick(launchV, 0, 0, 0, 0, -launchV / BALL_R, passer, 0, 0x38bdf8, 0.5, 'roll_lab');
      const estStop = this.ball.getStoppingDistance().toFixed(1);
      this._showBanner(
        `LAB A: BALL ROLL (${launchV} m/s)`,
        `Surface: ${this.ball.surface.label} · Est stop: ${estStop}m (Click again for next speed · F9 for telemetry)`,
        3.2
      );
    } else if (drill === 'dribble_lab') {
      passer.x = -18; passer.z = 0; passer.rotY = Math.PI / 2;
      const opp = this.players.find(p => p.teamIndex === 1 && !p.isGK);
      if (opp) { opp.x = 14; opp.z = 4.0; opp.rotY = -Math.PI / 2; }
      this.ball.reset(-17.45, 0, false);
      this.controlMgr.request(passer.def.id, SWITCH_PRIORITY.POSSESSION, 'drill_dribble_lab');
      this._setBallOwner(passer, 'drill_dribble_lab');
      this._showBanner(
        'LAB B: DRIBBLE & SHIELDING',
        'Arrows: 8-way dribble · E: Sprint · C: Close Control / Shield · F9 for separation & touch telemetry',
        3.0
      );
    } else if (drill === 'first_touch_lab') {
      passer.x = -16; passer.z = 2; passer.rotY = Math.PI / 2;
      nearMate.x = 6; nearMate.z = 2; nearMate.rotY = -Math.PI / 2;
      this.ball.reset(-15.4, 2, false);
      this.controlMgr.request(nearMate.def.id, SWITCH_PRIORITY.POSSESSION, 'drill_first_touch_lab');
      this._setBallOwner(passer, 'drill_first_touch_lab');
      this._executePlayerAction(passer, { type: 'lofted_pass', power: 0.42, deterministic: true }, { x: 1, z: 0, mag: 1 });
      this._showBanner(
        'LAB C: AERIAL / FAST FIRST TOUCH',
        'Hold an Arrow to cushion into stride! Inspect receive_foot / thigh / chest in F9',
        2.8
      );
    } else if (drill === 'short_pass') {
      passer.x = -6; passer.z = 0; passer.rotY = Math.PI / 2;
      nearMate.x = 5; nearMate.z = 0.5;
      farMate.x = 24; farMate.z = 0.5;
      this.ball.reset(-5.4, 0, false);
      this.controlMgr.request(passer.def.id, SWITCH_PRIORITY.POSSESSION, 'drill_short_pass');
      this._setBallOwner(passer, 'drill_short_pass');
      this._showBanner('DRILL 1: SHORT PASS', 'Press S + Right Arrow -> friction-compensated crisp pass (11m)', 2.4);
    } else if (drill === 'through_ball') {
      passer.x = 2; passer.z = 4; passer.rotY = Math.PI / 2;
      farMate.x = 14; farMate.z = 1; farMate.vx = 5.4;
      wingMate.x = 12; wingMate.z = -12;
      this.ball.reset(2.6, 4, false);
      this.controlMgr.request(passer.def.id, SWITCH_PRIORITY.POSSESSION, 'drill_through_ball');
      this._setBallOwner(passer, 'drill_through_ball');
      this._showBanner('DRILL 2: THROUGH BALL', 'Press W + Right Arrow -> predictive runner interception into space', 2.4);
    } else if (drill === 'auto_receive') {
      passer.x = -12; passer.z = 0; passer.rotY = Math.PI / 2;
      nearMate.x = 4; nearMate.z = 5;
      this.ball.reset(-11.4, 0, false);
      this.controlMgr.request(passer.def.id, SWITCH_PRIORITY.POSSESSION, 'drill_auto_receive');
      this._setBallOwner(passer, 'drill_auto_receive');
      this._executePlayerAction(passer, { type: 'short_pass', power: 0.45 }, { x: 0.95, z: 0.3, mag: 1 });
      this._showBanner('DRILL 3: AUTO-RECEIVE', 'Hands off! Receiver automatically intercepts pass', 2.4);
    } else if (drill === 'gk_low' || drill === 'gk_high' || drill === 'gk_chip') {
      farMate.x = drill === 'gk_chip' ? 37 : 31;
      farMate.z = drill === 'gk_high' ? 8 : (drill === 'gk_low' ? -4 : 0);
      farMate.rotY = Math.PI / 2;
      if (awayGK) { awayGK.x = drill === 'gk_chip' ? 45 : 50.5; awayGK.z = 0; }
      this.ball.reset(farMate.x + 0.55, farMate.z, false);
      this.controlMgr.request(farMate.def.id, SWITCH_PRIORITY.POSSESSION, 'drill_gk_lab');
      this._setBallOwner(farMate, 'drill_gk_lab');
      const tip = drill === 'gk_low' ? 'Tap D for low corner shot' : (drill === 'gk_high' ? 'Hold Z+D for curved finesse shot' : 'Hold Q+D for chip over rushing GK');
      this._showBanner('DRILL 4: GK LAB', tip, 2.5);
    } else if (drill === 'shot_lab') {
      farMate.x = 30; farMate.z = 2; farMate.rotY = Math.PI / 2;
      if (awayGK) { awayGK.x = 50.5; awayGK.z = 0; }
      this.ball.reset(30.55, 2, false);
      this.controlMgr.request(farMate.def.id, SWITCH_PRIORITY.POSSESSION, 'drill_shot_lab');
      this._setBallOwner(farMate, 'drill_shot_lab');
      this._showBanner('DRILL 6: SHOT LAB', 'Try D, DD, Z+D, Q+D, C+D, Shift+D/Z+D/Q+D/C+D', 2.8);
    } else if (drill === 'tackle_phys') {
      const opp = this.players.find(p => p.teamIndex === 1 && !p.isGK);
      if (opp) {
        opp.x = 8; opp.z = 0; opp.rotY = -Math.PI / 2;
        this.ball.reset(7.4, 0, false);
        this._setBallOwner(opp, 'drill_tackle');
      }
      passer.x = 3; passer.z = 0; passer.rotY = Math.PI / 2;
      this.controlMgr.request(passer.def.id, SWITCH_PRIORITY.POSSESSION, 'drill_tackle');
      this._showBanner('DRILL 5: PHYSICAL TACKLE', 'Use C Jockey + D Standing Tackle or A Slide Tackle', 2.4);
    } else if (drill === 'throw_in_lab') {
      // Immediate interactive IFAB Law 15 Throw-In setup on the near touchline!
      this.throwIn = createInitialThrowInContext();
      this._beginThrowInSequence(1, 14, 0, false);
      this._stepThrowInStateMachine(null);
      this._showBanner(
        'LAB D: THROW-IN (IFAB LAW 15)',
        'Arrows: Aim/Target · S: Short · W: Leading · A: Long (Hold = Power)',
        3.2
      );
      return;
    }
    // Snap all interpolation snapshots on training scenario reset (zero post-reset warp!)
    this._snapAllPlayers();
  }
}

// ============================================================================
// 4. TACTICAL FOOTBALL AI (SHARED COORDINATED DEFENDING + COMPETENT GK AI)
// ============================================================================
class TacticalAI {
  constructor() {
    this.decisionTimers = new Map();
    this.defensiveAI = new CoordinatedDefensiveAI();
    this.gkTelemetry = { state: 'POSITIONING', contactPt: null, contactTime: 0, startTime: 0, animKey: 'NONE' };
  }

  getDifficultyProfile(diff) {
    if (diff === 'amateur') return { reactionDelay: 0.16, reactionRate: 0.55, pressRadius: 14, passVision: 0.62, shotThreshold: 23, gkReachScale: 0.90 };
    if (diff === 'legend')  return { reactionDelay: 0.055, reactionRate: 1.00, pressRadius: 23, passVision: 0.96, shotThreshold: 29, gkReachScale: 1.04 };
    return { reactionDelay: 0.095, reactionRate: 0.82, pressRadius: 18, passVision: 0.82, shotThreshold: 26, gkReachScale: 0.98 };
  }

  _getTacticParams(teamIndex, engine) {
    const t = teamIndex === 0 ? engine.tactic : 'balanced';
    if (t === 'attacking') return { pressIntensity: 0.85, defLine: 0.72, compactness: 0.45 };
    if (t === 'defensive') return { pressIntensity: 0.38, defLine: 0.28, compactness: 0.85 };
    if (t === 'counter')   return { pressIntensity: 0.52, defLine: 0.36, compactness: 0.72 };
    return { pressIntensity: 0.64, defLine: 0.52, compactness: 0.62 };
  }

  _computeFormationAnchor(p, engine, teamHasBall) {
    const ball = engine.ball;
    const attackDir = engine.getAttackDir(p.teamIndex);
    const ballNormX = (ball.pos.x / HALF_W) * attackDir;
    const ballNormZ = (ball.pos.z / HALF_H);
    let tacticShift = 0;
    if (p.teamIndex === 0) {
      if (engine.tactic === 'attacking') tacticShift = 0.16;
      else if (engine.tactic === 'defensive') tacticShift = -0.16;
      else if (engine.tactic === 'counter') tacticShift = teamHasBall ? 0.18 : -0.12;
    }

    let anchorX = (p.slot.x + tacticShift + ballNormX * 0.34 + (teamHasBall ? 0.10 : -0.09)) * HALF_W * attackDir;
    let anchorZ = (p.slot.z * 0.88 + ballNormZ * 0.24) * HALF_H;

    if (teamHasBall && (p.def.role === 'LB' || p.def.role === 'RB' || p.def.role === 'LWB' || p.def.role === 'RWB') && ballNormX > 0.15) {
      anchorX += attackDir * 14;
    }
    if (p.runTriggerTimer > 0) anchorX += attackDir * 22;

    if (teamHasBall && (p.def.role.includes('ST') || p.def.role === 'LW' || p.def.role === 'RW')) {
      const offsideLine = engine._getSecondLastDefenderX(1 - p.teamIndex, attackDir);
      if (anchorX * attackDir > offsideLine - 1.2) anchorX = (offsideLine - 1.4) * attackDir;
    }

    return {
      x: Math.max(-HALF_W + 4, Math.min(HALF_W - 4, anchorX)),
      z: Math.max(-HALF_H + 3, Math.min(HALF_H - 3, anchorZ)),
    };
  }

  prepareDefensivePlans(engine, secondManPressActive) {
    const owner = engine.ballOwner;
    for (const teamIdx of [0, 1]) {
      const teamHasBall = !!(owner && owner.teamIndex === teamIdx);
      if (!teamHasBall) {
        this.defensiveAI.computeTeamPlan({
          teamIndex: teamIdx,
          simTime: engine.simTime,
          players: engine.players,
          ball: engine.ball,
          ballOwner: owner,
          attackDir: engine.getAttackDir(teamIdx),
          controlledPlayerId: teamIdx === 0 ? engine.controlledPlayerId : null,
          secondManPressActive: teamIdx === 0 ? secondManPressActive : false,
          tactic: this._getTacticParams(teamIdx, engine),
          getAnchorFn: (pl) => this._computeFormationAnchor(pl, engine, false),
        });
      }
    }
  }

  updatePlayer(p, engine, isSecondPress, forceGKRush) {
    if (p.stunTimer > 0) {
      p.vx *= 0.88; p.vz *= 0.88;
      p.x += p.vx * FIXED_DT; p.z += p.vz * FIXED_DT;
      return;
    }
    if (p.slideTimer > 0) {
      p.slideTimer -= FIXED_DT;
      p.x += p.slideDir.x * 9.8 * FIXED_DT;
      p.z += p.slideDir.z * 9.8 * FIXED_DT;
      engine._clampToPitch(p);
      return;
    }

    if (p.isGK) {
      updatePredictiveGoalkeeper(
        p,
        engine,
        !!forceGKRush,
        (pl, tx, tz, spr, eng, hb) => this._steerPlayerToward(pl, tx, tz, spr, eng, hb),
        (gk, eng) => this._recordGKTelemetry(gk, eng)
      );
      return;
    }

    const prof = this.getDifficultyProfile(engine.difficulty);
    const ball = engine.ball;
    const attackDir = engine.getAttackDir(p.teamIndex);
    const owner = engine.ballOwner;
    const teamHasBall = !!(owner && owner.teamIndex === p.teamIndex);
    const isOwner = owner === p;

    if (p.feintBiteTimer > 0) {
      // Fooled by Fake Shot / Fake Cross: brief deceleration/hesitation before recovering
      p.vx *= 0.86;
      p.vz *= 0.86;
      p.x += p.vx * FIXED_DT;
      p.z += p.vz * FIXED_DT;
      engine._clampToPitch(p);
      return;
    }

    if (engine.passReceiverId === p.def.id && engine.pendingPass && engine.pendingPass.interception) {
      const ip = engine.pendingPass.interception;
      this._steerPlayerToward(p, ip.x, ip.z, true, engine, false);
      return;
    }

    if (isOwner) {
      this._updateBallCarrierAI(p, engine, prof, attackDir);
      return;
    }

    // Shared Loose-Ball Interception Recovery (symmetric for Home AI teammates & Away AI!)
    if (!owner && engine.looseBallMgr && engine.looseBallMgr.active) {
      const lbAssign = engine.looseBallMgr.getAssignmentForPlayer(p.teamIndex, p.def.id);
      if (lbAssign) {
        p.defensiveRole = lbAssign.role === 'PRIMARY_CHASER' ? 'PRIMARY_PRESSER' : 'SECONDARY_CONTAIN';
        this._steerPlayerToward(
          p,
          lbAssign.interceptX,
          lbAssign.interceptZ,
          lbAssign.role === 'PRIMARY_CHASER' && p.stamina > 14,
          engine,
          false
        );
        return;
      }
    }

    // Coordinated Defensive AI when defending or contesting loose ball (BOTH teams!)
    if (!teamHasBall) {
      const assign = this.defensiveAI.getAssignment(p.teamIndex, p.def.id);
      if (assign && assign.role !== 'HUMAN_CONTROLLED') {
        p.defensiveRole = assign.role;
        p.markTargetId = assign.markTargetId || null;
        let tx = assign.targetX;
        let tz = assign.targetZ;
        let sprint = assign.sprint;

        if (isSecondPress) {
          tx = ball.pos.x + ball.vel.x * 0.22;
          tz = ball.pos.z + ball.vel.z * 0.22;
          sprint = p.stamina > 20;
        }

        const distBall = Math.hypot(ball.pos.x - p.x, ball.pos.z - p.z);
        if (
          owner &&
          owner.teamIndex !== p.teamIndex &&
          distBall < 1.50 &&
          p.tackleCooldown <= 0 &&
          (isSecondPress || assign.role === 'PRIMARY_PRESSER' || assign.role === 'SECONDARY_CONTAIN')
        ) {
          if (Math.random() < 0.095 * prof.reactionRate) {
            engine._attemptTackle(p, false);
          }
        }

        this._steerPlayerToward(p, tx, tz, sprint && p.stamina > 18, engine, false);
        return;
      }
    }

    // Attacking off-the-ball movement (supporting runs, overlaps, offside-aware strikers)
    p.defensiveRole = 'ATTACK_SUPPORT';
    p.markTargetId = null;
    const anchor = this._computeFormationAnchor(p, engine, true);
    const wantSprint = p.runTriggerTimer > 0;
    this._steerPlayerToward(p, anchor.x, anchor.z, wantSprint, engine, false);
  }

  _updateBallCarrierAI(p, engine, prof, attackDir) {
    const goalX = attackDir * HALF_W;
    const distGoal = Math.hypot(goalX - p.x, -p.z);

    let t = (this.decisionTimers.get(p.def.id) || 0) - FIXED_DT;
    if (t <= 0) {
      t = (0.38 - prof.reactionRate * 0.18) + Math.random() * 0.22;

      if (distGoal < prof.shotThreshold && Math.abs(p.z) < 20) {
        const useFinesse = Math.abs(p.z) > 6 && p.def.attributes.curve > 80 && Math.random() < 0.45;
        engine._executePlayerAction(p, {
          type: useFinesse ? 'finesse_shot' : 'normal_shot',
          power: 0.46 + Math.random() * 0.34,
        }, { x: attackDir, z: (Math.random() - 0.5) * 0.75, mag: 1 });
        this.decisionTimers.set(p.def.id, t);
        return;
      }

      if (distGoal < 24 && Math.abs(p.z) > 18 && Math.random() < 0.65) {
        engine._executePlayerAction(p, { type: 'lofted_pass', power: 0.62 }, { x: attackDir * 0.3, z: -Math.sign(p.z), mag: 1 });
        this.decisionTimers.set(p.def.id, t);
        return;
      }

      const nearestOpp = engine._findNearestPlayer(1 - p.teamIndex, p.x, p.z, false);
      const oppDist = nearestOpp ? Math.hypot(nearestOpp.x - p.x, nearestOpp.z - p.z) : 99;
      if (oppDist < 4.8 || Math.random() < 0.42 * prof.passVision) {
        const openMate = this._findBestAIPassTarget(p, engine, attackDir);
        if (openMate) {
          const dx = openMate.x - p.x, dz = openMate.z - p.z;
          const d = Math.hypot(dx, dz);
          const isThru = (openMate.x - p.x) * attackDir > 8 && d > 12 && Math.random() < 0.45;
          engine._executePlayerAction(p, {
            type: isThru ? 'through_ball' : 'short_pass',
            power: Math.min(0.85, 0.32 + d / 42),
          }, { x: dx / d, z: dz / d, mag: 1 });
          this.decisionTimers.set(p.def.id, t);
          return;
        }
      }
    }
    this.decisionTimers.set(p.def.id, t);

    let targetX = p.x + attackDir * 10;
    let targetZ = p.z * 0.82;
    const nearestOpp = engine._findNearestPlayer(1 - p.teamIndex, p.x, p.z, false);
    if (nearestOpp && Math.hypot(nearestOpp.x - p.x, nearestOpp.z - p.z) < 5.5) {
      targetZ += (p.z >= nearestOpp.z ? 4.5 : -4.5);
    }
    this._steerPlayerToward(p, targetX, targetZ, distGoal > 22 && p.stamina > 30, engine, true);
  }

  _findBestAIPassTarget(passer, engine, attackDir) {
    let best = null, bestScore = -999;
    for (const m of engine.players) {
      if (m.teamIndex !== passer.teamIndex || m === passer || m.isGK || m.redCard) continue;
      const d = Math.hypot(m.x - passer.x, m.z - passer.z);
      if (d < 5 || d > 34) continue;
      if (engine._isPlayerOffside(m, passer)) continue;
      const forwardGain = (m.x - passer.x) * attackDir;
      const marker = engine._findNearestPlayer(1 - passer.teamIndex, m.x, m.z, false);
      const space = marker ? Math.min(10, Math.hypot(marker.x - m.x, marker.z - m.z)) : 10;
      const score = forwardGain * 0.65 + space * 1.3 - d * 0.12;
      if (score > bestScore && score > 3.5) { bestScore = score; best = m; }
    }
    return best;
  }

  checkGKPhysicalContact(gk, ballSt, engine, prevBall) {
    return checkGKPhysicalContact(gk, ballSt, engine, prevBall);
  }

  _recordGKTelemetry(gk, engine) {
    const info = {
      state: gk.gkState,
      prevState: gk.gkPrevState || 'POSITIONING',
      reason: gk.gkLastTransitionReason || '—',
      contactPt: gk.gkDivePlan ? { x: gk.gkDivePlan.targetX, y: gk.gkDivePlan.targetY, z: gk.gkDivePlan.targetZ } : null,
      contactTime: gk.gkDivePlan ? Math.max(0, gk.gkDivePlan.contactTime - engine.simTime) : 0,
      startTime: gk.gkDivePlan ? Math.max(0, gk.gkDivePlan.startTime - engine.simTime) : 0,
      animKey: gk.gkDivePlan ? gk.gkDivePlan.animKey : (gk.gkDiveAnimKey || 'NONE'),
      animState: gk.animState,
      targetX: gk.gkTargetX || gk.x,
      targetZ: gk.gkTargetZ || gk.z,
      recoveryTimer: +(gk.gkRecoveryTimer || 0).toFixed(2),
    };
    if (gk.teamIndex === 1) {
      this.gkTelemetry = info;
    } else {
      this.homeGkTelemetry = info;
    }
  }

  _steerPlayerToward(p, tx, tz, sprint, engine, hasBall) {
    const dx = tx - p.x, dz = tz - p.z;
    const dist = Math.hypot(dx, dz);
    let nx = dist > 0.05 ? dx / dist : Math.sin(p.rotY);
    let nz = dist > 0.05 ? dz / dist : Math.cos(p.rotY);

    if (hasBall) {
      p.dribbleInputX = dist > 0.45 ? nx : 0;
      p.dribbleInputZ = dist > 0.45 ? nz : 0;
      p.dribbleInputMag = dist > 0.45 ? 1 : 0;
      p.dribbleSprinting = sprint;
      const opp = engine._findNearestPlayer(1 - p.teamIndex, p.x, p.z, false);
      const oppDist = opp ? Math.hypot(opp.x - p.x, opp.z - p.z) : 99;
      p.dribbleCloseControl = oppDist < 2.1;
      const guide = engine.ballControl.computeCarrierGuidance(
        p,
        engine.ball,
        p.dribbleInputX,
        p.dribbleInputZ,
        sprint,
        p.dribbleCloseControl,
        oppDist
      );
      nx = guide.moveX;
      nz = guide.moveZ;
      if (Math.hypot(nx, nz) > 0.05) {
        const desiredSpd = Math.min(guide.speedCap, Math.max(2.2, dist * 3.0));
        const accel = 15 + (p.def.attributes.acceleration / 100) * 14;
        p.vx += (nx * desiredSpd - p.vx) * Math.min(1, accel * FIXED_DT);
        p.vz += (nz * desiredSpd - p.vz) * Math.min(1, accel * FIXED_DT);
        p.rotY = engine._lerpAngle(p.rotY, Math.atan2(nx, nz), 0.18);
      } else {
        p.vx *= 0.80; p.vz *= 0.80;
      }
      if (sprint) p.stamina = Math.max(0, p.stamina - 4.8 * FIXED_DT);
      else p.stamina = Math.min(100, p.stamina + 3.0 * FIXED_DT);
    } else if (dist > 0.45) {
      const maxSpd = p.getMaxSpeed(sprint, false, false) * (sprint ? 1.0 : 0.76);
      const desiredSpd = Math.min(maxSpd, dist * 3.4);
      const accel = 15 + (p.def.attributes.acceleration / 100) * 14;
      p.vx += (nx * desiredSpd - p.vx) * Math.min(1, accel * FIXED_DT);
      p.vz += (nz * desiredSpd - p.vz) * Math.min(1, accel * FIXED_DT);
      p.rotY = engine._lerpAngle(p.rotY, Math.atan2(nx, nz), 0.18);
      if (sprint) p.stamina = Math.max(0, p.stamina - 4.8 * FIXED_DT);
      else p.stamina = Math.min(100, p.stamina + 3.0 * FIXED_DT);
    } else {
      p.vx *= 0.80; p.vz *= 0.80;
      p.stamina = Math.min(100, p.stamina + 6.0 * FIXED_DT);
    }

    p.x += p.vx * FIXED_DT;
    p.z += p.vz * FIXED_DT;
    engine._clampToPitch(p);

    const speed = Math.hypot(p.vx, p.vz);
    p.animPhase += FIXED_DT * (2.4 + speed * 1.42);
    if (p.animLock <= 0) {
      if (speed < 0.45) p.animState = 'idle';
      else if (hasBall) p.animState = 'dribble';
      else if (speed > 7.0) p.animState = 'sprint';
      else if (speed > 3.5) p.animState = 'jog';
      else p.animState = 'walk';
    }
  }
}

// ============================================================================
// 5. BROADCAST HUD, MENUS, MINIMAP & MAIN 60HZ GAME APPLICATION
// ============================================================================
const CHARGE_LABELS = {
  normal: 'Kick Power',
  finesse: 'Finesse (Z+D)',
  chip: 'Chip (Q+D)',
  trivela: 'Trivela (C+D)',
  low_driven: 'Low Driven (DD)',
  power: 'Power Shot (Sh+D)',
  knuckleball: 'Knuckleball (Sh+Z+D)',
  dipping: 'Dipping Shot (Sh+Q+D)',
  rising: 'Rising Shot (Sh+C+D)',
};

class HUDController {
  constructor(app) {
    this.app = app;
    this.bannerTimer = 0;
    this.minimapCanvas = document.getElementById('minimap');
    this.minimapCtx = this.minimapCanvas.getContext('2d');

    this._populateSelectors();
    this._renderTeamCards();
    this._renderControlBinds();
    this._wireEvents();
    document.body.dataset.state = 'title';
  }

  _populateSelectors() {
    const sh = document.getElementById('sel-home-team');
    const sa = document.getElementById('sel-away-team');
    sh.innerHTML = ''; sa.innerHTML = '';
    TEAMS.forEach((t, i) => {
      sh.add(new Option(`${t.name} (${t.rating.att}/${t.rating.mid}/${t.rating.def})`, i));
      sa.add(new Option(`${t.name} (${t.rating.att}/${t.rating.mid}/${t.rating.def})`, i));
    });
    sh.value = String(this.app.config.homeIdx);
    sa.value = String(this.app.config.awayIdx);
  }

  _renderTeamCards() {
    const build = (containerId, isHome) => {
      const el = document.getElementById(containerId);
      el.innerHTML = '';
      TEAMS.forEach((t, i) => {
        const selected = isHome ? this.app.config.homeIdx === i : this.app.config.awayIdx === i;
        const card = document.createElement('div');
        card.className = 'team-card' + (selected ? ' selected' : '');
        const hex = '#' + t.primaryColor.toString(16).padStart(6, '0');
        card.innerHTML = `
          <div class="tc-top">
            <div class="tc-crest" style="background:${hex}; border-color:${t.accentHex}"></div>
            <div>
              <div class="tc-name">${t.name}</div>
              <div style="font-size:11px;color:#94a3b8">${t.defaultFormation} · ${t.shortName}</div>
            </div>
          </div>
          <div class="tc-ratings">
            <span>ATT <b>${t.rating.att}</b></span>
            <span>MID <b>${t.rating.mid}</b></span>
            <span>DEF <b>${t.rating.def}</b></span>
          </div>`;
        card.addEventListener('click', () => {
          this.app.audio.unlock();
          this.app.audio.playMenuClick();
          if (isHome) {
            this.app.config.homeIdx = i;
            document.getElementById('sel-home-team').value = String(i);
          } else {
            this.app.config.awayIdx = i;
            document.getElementById('sel-away-team').value = String(i);
          }
          this._renderTeamCards();
        });
        el.appendChild(card);
      });
    };
    build('home-team-cards', true);
    build('away-team-cards', false);
  }

  _renderControlBinds() {
    const list = document.getElementById('controls-bind-list');
    list.innerHTML = '';
    for (const key in BIND_LABELS) {
      const row = document.createElement('div');
      row.className = 'bind-row';
      const label = document.createElement('span');
      label.textContent = BIND_LABELS[key];
      const btn = document.createElement('button');
      btn.className = 'bind-btn';
      btn.textContent = this.app.input.binds[key].replace('Key', '');
      btn.addEventListener('click', () => {
        this.app.audio.unlock();
        btn.classList.add('listening');
        btn.textContent = 'Press key...';
        this.app.input.rebindTarget = key;
        this.app.input.onRebindDone = () => this._renderControlBinds();
      });
      row.appendChild(label);
      row.appendChild(btn);
      list.appendChild(row);
    }
  }

  _wireEvents() {
    document.querySelectorAll('.tab-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        this.app.audio.unlock();
        this.app.audio.playMenuClick();
        document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
        document.querySelectorAll('.tab-pane').forEach(p => p.classList.remove('active'));
        btn.classList.add('active');
        document.getElementById('tab-' + btn.dataset.tab).classList.add('active');
      });
    });

    document.getElementById('sel-home-team').addEventListener('change', (e) => {
      this.app.config.homeIdx = Number(e.target.value);
      this._renderTeamCards();
    });
    document.getElementById('sel-away-team').addEventListener('change', (e) => {
      this.app.config.awayIdx = Number(e.target.value);
      this._renderTeamCards();
    });
    document.getElementById('sel-home-form').addEventListener('change', (e) => {
      this.app.config.homeFormation = e.target.value;
    });
    document.getElementById('sel-difficulty').addEventListener('change', (e) => {
      this.app.config.difficulty = e.target.value;
    });
    document.getElementById('sel-half-mins').addEventListener('change', (e) => {
      this.app.config.halfMins = Number(e.target.value);
    });
    document.getElementById('sel-graphics').addEventListener('change', (e) => {
      this.app.renderer.applyGraphicsPreset(e.target.value);
      const pct = Math.round(this.app.renderer.renderScale * 100);
      document.getElementById('rng-renderscale').value = String(pct);
      document.getElementById('lbl-renderscale').textContent = pct + '%';
      document.getElementById('sel-dynres').value = this.app.renderer.dynamicRes ? 'on' : 'off';
    });
    document.getElementById('rng-renderscale').addEventListener('input', (e) => {
      const v = Number(e.target.value);
      document.getElementById('lbl-renderscale').textContent = v + '%';
      this.app.renderer.setRenderScale(v / 100);
    });
    document.getElementById('sel-dynres').addEventListener('change', (e) => {
      this.app.renderer.dynamicRes = (e.target.value === 'on');
    });
    document.getElementById('sel-fpscap').addEventListener('change', (e) => {
      this.app.fpsCap = Number(e.target.value);
    });
    document.getElementById('sel-camera').addEventListener('change', (e) => {
      this.app.setCameraMode(e.target.value);
    });
    document.getElementById('rng-camzoom').addEventListener('input', (e) => {
      const v = Number(e.target.value);
      document.getElementById('lbl-camzoom').textContent = v + '%';
      this.app.renderer.camZoom = v / 100;
    });
    document.getElementById('rng-camheight').addEventListener('input', (e) => {
      const v = Number(e.target.value);
      document.getElementById('lbl-camheight').textContent = v + '%';
      this.app.renderer.camHeight = v / 100;
    });
    document.getElementById('rng-volume').addEventListener('input', (e) => {
      this.app.audio.setVolume(Number(e.target.value) / 100);
    });
    document.getElementById('sel-touch').addEventListener('change', (e) => {
      document.getElementById('touch-bar').classList.toggle('visible', e.target.value === 'on');
    });
    const selDefStyle = document.getElementById('sel-defending-style');
    if (selDefStyle) {
      selDefStyle.addEventListener('change', (e) => {
        this.app.engine.defendingStyle = e.target.value;
      });
    }
    const selTurf = document.getElementById('sel-turf');
    if (selTurf) {
      selTurf.addEventListener('change', (e) => {
        this.app.engine.ball.setSurfacePreset(e.target.value);
      });
    }
    document.getElementById('sel-debug').addEventListener('change', (e) => {
      this.app.setDebug(e.target.value === 'on');
    });
    document.querySelectorAll('.tb-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        this.app.audio.unlock();
        this.app.audio.playMenuClick();
        btn.blur();
        this.app.engine.loadTrainingScenario(btn.dataset.drill);
      });
    });

    document.getElementById('btn-start-match').addEventListener('click', () => this.app.launch('match'));
    document.getElementById('btn-start-training').addEventListener('click', () => this.app.launch('training'));
    document.getElementById('btn-reset-binds').addEventListener('click', () => {
      this.app.input.resetBinds();
      this._renderControlBinds();
    });

    document.getElementById('hud-tactic-pill').addEventListener('click', (e) => { e.currentTarget.blur(); this.app.cycleTactic(); });
    document.getElementById('hud-cam-btn').addEventListener('click', (e) => { e.currentTarget.blur(); this.app.cycleCamera(); });
    document.getElementById('hud-mute-btn').addEventListener('click', (e) => {
      e.currentTarget.blur();
      this.app.audio.unlock();
      const muted = this.app.audio.toggleMute();
      document.getElementById('hud-mute-btn').textContent = muted ? 'Sound: OFF' : 'Sound: ON';
    });
    document.getElementById('hud-fs-btn').addEventListener('click', (e) => {
      e.currentTarget.blur();
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen && document.documentElement.requestFullscreen().catch(() => {});
      } else {
        document.exitFullscreen && document.exitFullscreen().catch(() => {});
      }
    });
    document.getElementById('hud-pause-btn').addEventListener('click', (e) => { e.currentTarget.blur(); this.app.togglePause(); });
    document.getElementById('replay-skip-btn').addEventListener('click', (e) => { e.currentTarget.blur(); this.app.engine.skipReplay(); });

    document.getElementById('btn-modal-primary').addEventListener('click', () => {
      const ph = this.app.engine.phase;
      if (ph === 'paused') this.app.togglePause();
      else if (ph === 'halftime') {
        document.getElementById('match-modal').classList.remove('active');
        this.app.engine.startSecondHalf();
      } else if (ph === 'fulltime') {
        this.app.launch(this.app.engine.mode);
      }
    });
    document.getElementById('btn-modal-restart').addEventListener('click', () => this.app.launch(this.app.engine.mode));
    document.getElementById('btn-modal-menu').addEventListener('click', () => this.app.returnToMenu());

    document.querySelectorAll('.touch-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const own = this.app.engine.ballOwner;
        const hasPoss = !!(own && own.teamIndex === 0);
        this.app.input.triggerTouchAction(btn.dataset.touch, hasPoss);
      });
    });
  }

  showBanner(title, sub, duration = 2.0) {
    document.getElementById('eb-title').textContent = title;
    document.getElementById('eb-sub').textContent = sub || '';
    document.getElementById('event-banner').classList.add('show');
    this.bannerTimer = duration;
  }

  hideBanner() {
    this.bannerTimer = 0;
    document.getElementById('event-banner').classList.remove('show');
  }

  updatePhaseUI(phase) {
    const hud = document.getElementById('hud');
    const menu = document.getElementById('main-menu');
    const modal = document.getElementById('match-modal');
    const rbar = document.getElementById('replay-bar');

    document.body.dataset.state =
      phase === 'menu'
        ? 'title'
        : phase === 'paused'
        ? 'paused'
        : phase === 'halftime' || phase === 'fulltime'
        ? 'gameover'
        : 'playing';

    menu.classList.toggle('active', phase === 'menu');
    hud.classList.toggle('active', phase !== 'menu');
    rbar.classList.toggle('active', phase === 'replay');
    const tbar = document.getElementById('training-bar');
    if (tbar) tbar.classList.toggle('active', phase !== 'menu' && this.app.engine.mode === 'training');

    if (phase === 'paused' || phase === 'halftime' || phase === 'fulltime') {
      this._openStatsModal(phase);
      modal.classList.add('active');
    } else {
      modal.classList.remove('active');
    }
  }

  _openStatsModal(phase) {
    const e = this.app.engine;
    const s = e.stats;
    const totPoss = Math.max(1, s.possessionTicks[0] + s.possessionTicks[1]);
    const p0 = Math.round((s.possessionTicks[0] / totPoss) * 100);
    const p1 = 100 - p0;

    const titleMap = { paused: 'MATCH PAUSED', halftime: 'HALF TIME', fulltime: 'FULL TIME' };
    const btnMap = { paused: 'Resume Match', halftime: 'Start 2nd Half', fulltime: 'Play Rematch' };
    document.getElementById('modal-title').textContent = titleMap[phase];
    document.getElementById('modal-sub').textContent = `${e.homeTeam.name}  ${s.goals[0]} - ${s.goals[1]}  ${e.awayTeam.name}`;
    document.getElementById('btn-modal-primary').textContent = btnMap[phase];

    const rows = [
      [`${p0}%`, 'Possession', `${p1}%`],
      [s.shots[0], 'Shots', s.shots[1]],
      [s.shotsOnTarget[0], 'Shots on Target', s.shotsOnTarget[1]],
      [`${s.passesCompleted[0]}/${s.passesAttempted[0]}`, 'Passes', `${s.passesCompleted[1]}/${s.passesAttempted[1]}`],
      [s.tackles[0], 'Tackles Won', s.tackles[1]],
      [s.saves[0], 'GK Saves', s.saves[1]],
      [s.corners[0], 'Corners', s.corners[1]],
      [s.offsides[0], 'Offsides', s.offsides[1]],
      [`${s.fouls[0]} (${s.yellowCards[0]}Y/${s.redCards[0]}R)`, 'Fouls & Cards', `${s.fouls[1]} (${s.yellowCards[1]}Y/${s.redCards[1]}R)`],
    ];
    document.getElementById('modal-stats').innerHTML = rows.map(r => `<tr><td>${r[0]}</td><td>${r[1]}</td><td>${r[2]}</td></tr>`).join('');
  }

  _setTxt(id, val) {
    if (!this._hudCache) this._hudCache = {};
    if (this._hudCache[id] === val) return;
    this._hudCache[id] = val;
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  }

  updateHUD(engine, inputOut, fps, dt) {
    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0) document.getElementById('event-banner').classList.remove('show');
    }

    this._setTxt('sb-home-name', engine.homeTeam.shortName);
    this._setTxt('sb-away-name', engine.awayTeam.shortName);
    this._setTxt('sb-home-score', String(engine.stats.goals[0]));
    this._setTxt('sb-away-score', String(engine.stats.goals[1]));
    if (!this._hudCache) this._hudCache = {};
    if (this._hudCache.hc !== engine.homeTeam.accentHex) {
      this._hudCache.hc = engine.homeTeam.accentHex;
      document.getElementById('sb-home-color').style.background = engine.homeTeam.accentHex;
    }
    if (this._hudCache.ac !== engine.awayTeam.accentHex) {
      this._hudCache.ac = engine.awayTeam.accentHex;
      document.getElementById('sb-away-color').style.background = engine.awayTeam.accentHex;
    }

    const mins = Math.floor(engine.matchClockSec / 60);
    const secs = Math.floor(engine.matchClockSec % 60);
    this._setTxt(
      'sb-clock',
      engine.mode === 'training' ? 'TRAIN' : `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
    );
    this._setTxt('sb-half', engine.mode === 'training' ? 'FREE' : (engine.half === 1 ? '1ST' : '2ND'));
    this._setTxt('hud-fps', `${Math.round(fps)} FPS`);

    const cp = engine.controlledPlayer;
    if (cp) {
      this._setTxt('pp-name', cp.def.name);
      this._setTxt('pp-meta', `#${cp.def.number} ${cp.def.role}`);
      const stam = Math.round(cp.stamina);
      this._setTxt('stamina-val', `${stam}%`);
      if (this._hudCache.stam !== stam) {
        this._hudCache.stam = stam;
        const sf = document.getElementById('stamina-fill');
        sf.style.width = `${stam}%`;
        sf.style.background = stam < 25 ? '#ef4444' : (stam < 55 ? '#f59e0b' : 'linear-gradient(90deg,#10b981,#34d399)');
      }
    }

    // Color-coded power gauge across all 9 shot styles (single authoritative ChargeState!)
    const pwr = inputOut ? inputOut.chargePower : 0;
    const pwrPct = Math.round(pwr * 100);
    const style = inputOut ? inputOut.chargeStyle : 'normal';
    const pwrKey = `${pwrPct}_${style}`;
    if (this._hudCache.pwrKey !== pwrKey) {
      this._hudCache.pwrKey = pwrKey;
      const pf = document.getElementById('power-fill');
      pf.style.width = `${pwrPct}%`;
      pf.className = 'bar-fill' + (style && style !== 'normal' ? ` ${style}` : '');
      this._setTxt('power-val', `${pwrPct}%`);
      this._setTxt('power-label', CHARGE_LABELS[style] || 'Kick Power');
    }

    this._drawMinimap(engine);

    if (this.app.debugEnabled) {
      this._updateDebugOverlay(engine, fps);
    }
  }

  _updateDebugOverlay(e, fps) {
    const row = (k, v) => `<div class="dbg-row"><span class="dbg-k">${k}</span><span class="dbg-v">${v}</span></div>`;
    const bc = e.ballControl;
    const cp = e.controlledPlayer;
    const sw = e.controlMgr.getTelemetry();
    document.getElementById('dbg-control').innerHTML =
      row('Ctrl / Next / Reason', `${sw.controlledPlayerId || '—'} / ${sw.nextCandidateId || '—'} (${sw.selectionReason})`) +
      row('Manual Switches', `req=${sw.manualRequests} exec=${sw.manualExecuted} drop=${sw.manualDropped}`) +
      row('Switch Latency (ms)', `commit=${sw.lastInputToCommitMs.toFixed(2)} (avg ${sw.avgInputToCommitMs.toFixed(2)}/max ${sw.maxInputToCommitMs.toFixed(2)}) · ren=${sw.lastInputToRenderMs.toFixed(2)}`) +
      row('Switch Frame (b/d/a)', `${sw.frameBeforeSwitchMs.toFixed(1)} / ${sw.frameDuringSwitchMs.toFixed(1)} / ${sw.frameAfterSwitchMs.toFixed(1)} ms · spikes=${sw.switchSpikeCount}`) +
      row('Defend Style / Mode', `${e.defendingStyle.toUpperCase()} · ${e.lastContainMode} · tackle=${e.lastTackleOutcome}`);

    const pp = e.pendingPass;
    const lpt = e.lastPassTelemetry;
    const lb = e.looseBallMgr.getTelemetry();
    const lastCmd = e.commandAuditLog.length > 0 ? e.commandAuditLog[e.commandAuditLog.length - 1] : null;
    document.getElementById('dbg-pass').innerHTML =
      row('Charge → Launch', lpt ? `${lpt.kind} HUD=${lpt.hudCharge}%/Com=${lpt.committedCharge}% → ${lpt.speed} m/s (${lpt.dist}m)` : '—') +
      row('Pass Arr (exp/act)', lpt ? `${lpt.expectedArrivalSpeed} / ${lpt.actualArrivalSpeed !== null ? lpt.actualArrivalSpeed : '—'} m/s · t=${lpt.flightTime}s` : '—') +
      row('Recv State / Audit', pp ? `${pp.state} (${pp.receiverId})` : (lastCmd ? `${lastCmd.stage}:${lastCmd.actionType}` : 'IDLE')) +
      row('Loose Ball Trigger', `${lb.active ? lb.trigger : 'NONE'} · H:${lb.homePrimaryId || '—'}(${lb.homePrimaryEta.toFixed(2)}s) A:${lb.awayPrimaryId || '—'}(${lb.awayPrimaryEta.toFixed(2)}s)`);

    const b = e.ball;
    const linSpd = b.getLinearSpeed();
    const angSpd = b.getAngularSpeed();
    const lst = b.lastShotTelemetry;
    document.getElementById('dbg-phys').innerHTML =
      row('Dribble / Sep / Spd', `${bc.state} · sep=${bc.currentSeparation.toFixed(2)}m · rel=${bc.currentRelSpeed.toFixed(1)}m/s`) +
      row('Ball Pos / Regime', `(${b.pos.x.toFixed(1)}, ${b.pos.y.toFixed(2)}, ${b.pos.z.toFixed(1)}) · ${b.regime}`) +
      row('Ball Vel / Spin', `${linSpd.toFixed(1)} m/s (${(linSpd * 3.6).toFixed(0)} km/h) · ω=${angSpd.toFixed(1)} · ${b.lastCollisionEvent}`) +
      row('Last Shot Aero', lst ? `${lst.label} ${lst.power}%: ${lst.speed}m/s · ${lst.elevDeg}° · peak=${lst.peakY}m · bend=${lst.lateralBend}m` : '—');

    const gkt = e.ai ? e.ai.gkTelemetry : null;
    const hgkt = e.ai ? e.ai.homeGkTelemetry : null;
    const ti = e.throwIn;
    document.getElementById('dbg-gk').innerHTML =
      row('Away GK State', gkt ? `${gkt.state} (${gkt.reason}) · ${gkt.animState} · rec=${gkt.recoveryTimer}s` : '—') +
      row('Home GK State', hgkt ? `${hgkt.state} (${hgkt.reason}) · ${hgkt.animState}` : '—') +
      row('Restart / Throw-In', `${e.restartState} · TI:${ti.state}${ti.takerId ? ` (${ti.takerId})` : ''}`);

    const gd = this.app.renderer.getRenderDiagnostics();
    const perf = this.app.getPerformanceTelemetry();
    const am = e.anomalyMonitor;
    const fp = am.getFramePacingStats();
    const lastAnom = am.getLastAnomaly();
    document.getElementById('dbg-gfx').innerHTML =
      row('Res / DPR / DC', `${gd.glW}×${gd.glH} (${gd.rendererDPR.toFixed(2)}) · ${gd.drawCalls}dc · ${gd.triangles}tri`) +
      row('CPU (sim/ai/ren)', `${perf.simMs.toFixed(2)} / ${perf.aiMs.toFixed(2)} / ${perf.renderMs.toFixed(2)} ms · α=${e.lastAlpha.toFixed(2)}`) +
      row('Frame ms (c/m/95/99)', `${fp.currentMs.toFixed(1)} / ${perf.medianMs.toFixed(1)} / ${perf.p95Ms.toFixed(1)} / ${perf.p99Ms.toFixed(1)}`) +
      row('FPS / 1%Low / Drops', `${perf.fps.toFixed(1)} / ${perf.onePercentLowFps.toFixed(1)} FPS · drop=${fp.droppedFrames} · >33ms=${fp.spikeCount}`) +
      row('Max Disp / Anom', `${am.maxPlayerDispThisTick.toFixed(3)}m (max ${am.maxPlayerDispSession.toFixed(3)}m) · anom=${am.getTotalGameplayAnomalies()} ${lastAnom ? lastAnom.kind : 'CLEAN'}`);

    const evEl = document.getElementById('dbg-events');
    if (evEl) {
      const recent = e.eventLog.slice(-4).reverse();
      evEl.innerHTML = recent.length > 0
        ? recent.map((line) => `<div class="dbg-row"><span class="dbg-v" style="font-size:10px">${line}</span></div>`).join('')
        : `<div class="dbg-row"><span class="dbg-k">No events yet</span></div>`;
    }
  }

  _drawMinimap(engine) {
    const ctx = this.minimapCtx;
    const w = this.minimapCanvas.width, h = this.minimapCanvas.height;
    ctx.clearRect(0, 0, w, h);

    ctx.fillStyle = '#184d2a';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.lineWidth = 1;
    ctx.strokeRect(4, 4, w - 8, h - 8);
    ctx.beginPath(); ctx.moveTo(w / 2, 4); ctx.lineTo(w / 2, h - 4); ctx.stroke();
    ctx.beginPath(); ctx.arc(w / 2, h / 2, 16, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeRect(4, h * 0.24, 24, h * 0.52);
    ctx.strokeRect(w - 28, h * 0.24, 24, h * 0.52);

    const mx = (x) => 4 + ((x + HALF_W) / PITCH_W) * (w - 8);
    const my = (z) => 4 + ((z + HALF_H) / PITCH_H) * (h - 8);

    for (const p of engine.players) {
      if (p.redCard) continue;
      ctx.beginPath();
      ctx.arc(mx(p.x), my(p.z), p === engine.controlledPlayer ? 4.4 : 3.2, 0, Math.PI * 2);
      ctx.fillStyle = p.teamIndex === 0 ? '#00e5a0' : '#38bdf8';
      ctx.fill();
      if (p === engine.controlledPlayer) {
        ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.5; ctx.stroke();
      }
    }

    ctx.beginPath();
    ctx.arc(mx(engine.ball.pos.x), my(engine.ball.pos.z), 3.0, 0, Math.PI * 2);
    ctx.fillStyle = '#facc15';
    ctx.fill();
  }
}

class GameApp {
  constructor() {
    this.config = { homeIdx: 0, awayIdx: 1, homeFormation: '4-3-3', difficulty: 'professional', halfMins: 3 };
    this.audio = new AudioEngine();
    this.input = new InputManager();
    this.engine = new MatchEngine(this.audio);
    this.ai = new TacticalAI();
    this.engine.ai = this.ai;
    this.renderer = new StadiumRenderer(document.getElementById('game-canvas'));
    this.hud = new HUDController(this);

    this.engine.onBanner = (t, s, d) => this.hud.showBanner(t, s, d);
    this.engine.onPhaseChange = (ph) => this.hud.updatePhaseUI(ph);
    this.engine.onCameraShake = (amt) => this.renderer.triggerCameraShake(amt);

    this.input.onTacticKey = (t) => this.setTactic(t);
    this.input.onPauseKey = () => {
      if (this.engine.phase === 'replay') this.engine.skipReplay();
      else this.togglePause();
    };
    this.input.onCameraKey = () => this.cycleCamera();
    this.input.onDebugKey = () => this.toggleDebug();
    this.input.isGameplayActive = () =>
      this.engine.phase !== 'menu' &&
      this.engine.phase !== 'paused' &&
      this.engine.phase !== 'halftime' &&
      this.engine.phase !== 'fulltime';
    this.debugEnabled = false;
    this.prevWallFrameMs = 16.67;

    this.accumulator = 0;
    this.lastTime = performance.now();
    this.fps = 60;
    this.fpsCap = 0;
    this.frameCount = 0;
    this.fpsTimer = 0;
    this.hudTimer = 0;
    this.lastRenderMs = 0;
    this.lastSimMs = 0;
    this.lastInputOut = null;
    this.rafId = null;

    // Rolling 120-frame high-precision frame-time ring buffer (zero GC!)
    this.frameTimes = new Float32Array(120);
    this.frameTimeHead = 0;
    this.frameTimeCount = 0;
    this.lastPresentTime = performance.now();
    this.tabHidden = false;

    window.addEventListener('resize', () => this.renderer.resize());

    // Prevent stuck keys and multi-second accumulator catch-up jumps on tab blur/focus/visibility changes!
    const handleSuspend = () => {
      this.input.clearAllKeys();
      this.accumulator = 0;
    };
    const handleResume = () => {
      this.input.clearAllKeys();
      const now = performance.now();
      this.lastTime = now;
      this.lastPresentTime = now;
      this.accumulator = 0;
      this.tabHidden = false;
    };
    window.addEventListener('blur', handleSuspend);
    window.addEventListener('focus', handleResume);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.tabHidden = true;
        handleSuspend();
      } else {
        handleResume();
      }
    });

    window.__FOOTBALL_ENGINE__ = this;
  }

  getPerformanceTelemetry() {
    const gd = this.renderer.getRenderDiagnostics();
    const fp = this.engine.anomalyMonitor.getFramePacingStats();
    return {
      fps: fp.sampleCount > 0 ? fp.fps : this.fps,
      currentMs: fp.currentMs,
      medianMs: fp.medianMs,
      p95Ms: fp.p95Ms,
      p99Ms: fp.p99Ms,
      onePercentLowFps: fp.onePercentLowFps,
      droppedFrames: fp.droppedFrames,
      spikeCount: fp.spikeCount,
      simStepsLastFrame: fp.simStepsLastFrame,
      overloadCount: fp.overloadCount,
      simMs: this.lastSimMs,
      aiMs: this.engine.lastAiMs || 0,
      renderMs: this.lastRenderMs,
      drawCalls: gd.drawCalls,
      triangles: gd.triangles,
      isSoftwareGl: gd.isSoftwareGl,
      maxPlayerDispTick: this.engine.anomalyMonitor.maxPlayerDispThisTick,
      maxPlayerDispSession: this.engine.anomalyMonitor.maxPlayerDispSession,
      gameplayAnomalies: this.engine.anomalyMonitor.getTotalGameplayAnomalies(),
    };
  }

  launch(mode) {
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    this.audio.unlock();
    this.audio.playMenuClick();
    this.hud.hideBanner();
    if (this.config.homeIdx === this.config.awayIdx) {
      this.config.awayIdx = (this.config.homeIdx + 1) % TEAMS.length;
    }
    this.engine.startMatch({ ...this.config, mode });
    this.renderer.syncPlayers(this.engine);
    this.hud.updatePhaseUI(this.engine.phase);
  }

  togglePause() {
    if (this.engine.phase === 'playing') {
      this.engine.phase = 'paused';
      this.hud.updatePhaseUI('paused');
    } else if (this.engine.phase === 'paused') {
      this.engine.phase = 'playing';
      this.hud.updatePhaseUI('playing');
    }
  }

  returnToMenu() {
    this.engine.phase = 'menu';
    this.hud.updatePhaseUI('menu');
  }

  setTactic(t) {
    this.engine.tactic = t;
    const labels = { balanced: 'Balanced (F1)', attacking: 'Attacking (F2)', counter: 'Counter (F3)', defensive: 'Defensive (F4)' };
    document.getElementById('hud-tactic-pill').textContent = 'Tactic: ' + labels[t];
    this.hud.showBanner('TACTICS', labels[t], 1.3);
  }

  cycleTactic() {
    const order = ['balanced', 'attacking', 'counter', 'defensive'];
    const next = order[(order.indexOf(this.engine.tactic) + 1) % order.length];
    this.setTactic(next);
  }

  setCameraMode(mode) {
    this.renderer.cameraMode = mode;
    const names = { broadcast: 'Broadcast', dynamic: 'Dynamic', tele: 'Tele', tactical: 'Wide Tactical', player: 'Close Player' };
    document.getElementById('hud-cam-btn').textContent = 'Cam: ' + names[mode];
    document.getElementById('sel-camera').value = mode;
  }

  setDebug(on) {
    this.debugEnabled = !!on;
    this.renderer.debugEnabled = this.debugEnabled;
    const el = document.getElementById('debug-overlay');
    if (el) el.classList.toggle('active', this.debugEnabled);
    const sel = document.getElementById('sel-debug');
    if (sel) sel.value = this.debugEnabled ? 'on' : 'off';
  }

  toggleDebug() {
    this.setDebug(!this.debugEnabled);
  }

  cycleCamera() {
    const order = ['broadcast', 'dynamic', 'tele', 'tactical', 'player'];
    const next = order[(order.indexOf(this.renderer.cameraMode) + 1) % order.length];
    this.setCameraMode(next);
  }

  startLoop() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      clearTimeout(this.rafId);
    }
    const gl = this.renderer.renderer.getContext();

    const afterDraw = (cb) => {
      if (this.renderer.isSoftwareGl && typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext) {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (sync && gl.clientWaitSync(sync, 0, 0) === gl.TIMEOUT_EXPIRED) {
            setTimeout(poll, 16);
          } else {
            if (sync) gl.deleteSync(sync);
            this.rafId = window.setTimeout(() => cb(performance.now()), 80);
          }
        };
        setTimeout(poll, 16);
      } else {
        // Always schedule native requestAnimationFrame (120Hz/144Hz/240Hz ready!)
        // When fpsCap > 0, gate presentation cleanly inside loop() instead of coarse setTimeout.
        this.rafId = requestAnimationFrame(cb);
      }
    };

    const MAX_FRAME_DT = 0.10;
    const MAX_SUBSTEPS = 6;

    const loop = (now) => {
      if (this.tabHidden) {
        this.lastTime = now;
        this.lastPresentTime = now;
        this.rafId = requestAnimationFrame(loop);
        return;
      }

      // Optional user FPS cap gating (preserves native rAF cadence on 120/144Hz monitors!)
      if (!this.renderer.isSoftwareGl && this.fpsCap > 0) {
        const minInterval = 1000 / this.fpsCap;
        if (now - this.lastPresentTime < minInterval - 0.8) {
          this.rafId = requestAnimationFrame(loop);
          return;
        }
      }

      const wallFrameMs = Math.max(0.5, now - this.lastPresentTime);
      this.lastPresentTime = now;
      this.frameTimes[this.frameTimeHead] = wallFrameMs;
      this.frameTimeHead = (this.frameTimeHead + 1) % this.frameTimes.length;
      if (this.frameTimeCount < this.frameTimes.length) this.frameTimeCount++;

      // Glenn Fiedler "Fix Your Timestep": clamp huge frame gaps to prevent spiral-of-death jumps
      const unclampedDt = (now - this.lastTime) / 1000;
      const frameDt = Math.min(MAX_FRAME_DT, Math.max(0.0005, unclampedDt));
      this.lastTime = now;

      this.frameCount++;
      this.fpsTimer += Math.min(0.25, Math.max(0.0005, unclampedDt));
      if (this.fpsTimer >= 0.5) {
        this.fps = this.frameCount / this.fpsTimer;
        this.frameCount = 0;
        this.fpsTimer = 0;
      }

      const tSim0 = performance.now();
      this.accumulator += frameDt;
      let steps = 0;
      while (this.accumulator >= FIXED_DT && steps < MAX_SUBSTEPS) {
        const owner = this.engine.ballOwner;
        const cp = this.engine.controlledPlayer;
        const isHumanKickoff = this.engine.phase === 'kickoff' && this.engine.kickoffTeam === 0;
        const isHumanThrowIn = this.engine.phase === 'throw_in' && this.engine.throwIn.throwTeam === 0;
        const isHumanSetPiece =
          (this.engine.phase === 'corner' || this.engine.phase === 'goal_kick' || this.engine.phase === 'free_kick' || this.engine.phase === 'penalty') &&
          this.engine.setPieceTeam === 0;
        const hasPoss = !!(owner && owner.teamIndex === 0) || isHumanKickoff || isHumanThrowIn || isHumanSetPiece;
        const isReceiving = !hasPoss && !!(this.engine.pendingPass && this.engine.pendingPass.receiverId === this.engine.controlledPlayerId);
        const canAttackLoose = !hasPoss && !owner && !!cp && Math.hypot(this.engine.ball.pos.x - cp.x, this.engine.ball.pos.z - cp.z) < 2.0;
        const ownGoalX = -this.engine.getAttackDir(0) * HALF_W;
        const canDefensiveClear =
          !hasPoss &&
          !owner &&
          !!cp &&
          Math.hypot(this.engine.ball.pos.x - cp.x, this.engine.ball.pos.z - cp.z) < 1.85 &&
          Math.hypot(cp.x - ownGoalX, cp.z) < 20.0;
        this.lastInputOut = this.input.resolveTick(hasPoss, this.engine.simTime, isReceiving, canAttackLoose, canDefensiveClear);
        this.engine.step(this.lastInputOut);
        this.accumulator -= FIXED_DT;
        steps++;
      }

      // Explicit overload policy: drop excess backlog via modulo so alpha stays smooth & never bursts!
      let overloaded = false;
      if (this.accumulator >= FIXED_DT) {
        overloaded = true;
        this.accumulator = this.accumulator % FIXED_DT;
      }
      this.lastSimMs = performance.now() - tSim0;
      this.engine.anomalyMonitor.observeFrameTime(wallFrameMs, steps, overloaded, this.engine.tickCount, this.engine.simTime);

      // Smooth sub-tick alpha interpolation so 30/60/120/144Hz monitors display silky motion over 60Hz physics!
      const alpha = Math.max(0, Math.min(1, this.accumulator / FIXED_DT));
      this.engine.lastAlpha = alpha;
      const tRen0 = performance.now();
      this.renderer.render(this.engine, Math.min(0.05, frameDt), alpha);
      this.lastRenderMs = performance.now() - tRen0;

      // Record exact input -> commit -> rendered-frame latency and switch-frame timing
      this.engine.controlMgr.observeRenderedFrame(wallFrameMs, this.prevWallFrameMs);
      this.prevWallFrameMs = wallFrameMs;

      // Throttle HUD DOM & 2D minimap redraw to 30Hz EXCEPT on a player-switch frame (0-frame HUD feedback!)
      this.hudTimer += frameDt;
      if (this.engine.phase !== 'menu' && (this.engine.selectionDirty || this.hudTimer >= 1 / 30)) {
        this.engine.selectionDirty = false;
        this.hud.updateHUD(this.engine, this.lastInputOut, this.fps, Math.max(frameDt, this.hudTimer));
        this.hudTimer = 0;
      }

      afterDraw(loop);
    };

    this.rafId = requestAnimationFrame(loop);
  }
}

let _booted = false;
function _bootApp() {
  if (_booted) return;
  _booted = true;
  const app = new GameApp();
  app.startLoop();

  const params = new URLSearchParams(window.location.search);
  const drillParam = params.get('drill');
  if (drillParam) {
    app.launch('training');
    app.engine.loadTrainingScenario(drillParam);
  } else if (params.get('autostart') === '1') {
    app.launch('match');
  }
}

if (document.readyState === 'complete' || document.readyState === 'interactive') {
  _bootApp();
} else {
  window.addEventListener('DOMContentLoaded', _bootApp);
  window.onload = _bootApp;
}
