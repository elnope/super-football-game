// @ts-nocheck
import * as THREE from 'three';
import './ui/styles.css';
import { GAME_TEMPLATE } from './ui/template';
const appRoot = document.getElementById('app');
if (appRoot) appRoot.innerHTML = GAME_TEMPLATE;


// ============================================================================
// 1. CONSTANTS, FORMATIONS & TEAMS (18-ATTRIBUTE DATA-DRIVEN ROSTERS)
// ============================================================================
const PITCH_W = 105;       // X: -52.5 to +52.5
const PITCH_H = 68;        // Z: -34.0 to +34.0
const HALF_W = PITCH_W / 2;
const HALF_H = PITCH_H / 2;
const GOAL_W = 7.32;
const GOAL_H = 2.44;
const GOAL_DEPTH = 2.4;
const BALL_R = 0.11;       // Official FIFA Size 5 ball radius (0.11 m, diameter 0.22 m)
const BALL_MASS = 0.43;    // Official FIFA Size 5 ball mass (0.43 kg)
const AIR_DENSITY = 1.225; // kg/m^3 at sea level
const BALL_AREA = Math.PI * BALL_R * BALL_R; // ~0.03801 m^2
const FIXED_DT = 1 / 60;

const FORMATIONS = {
  '4-3-3': [
    { role: 'GK',  x: -0.92, z:  0.00 },
    { role: 'LB',  x: -0.56, z: -0.72 },
    { role: 'LCB', x: -0.63, z: -0.24 },
    { role: 'RCB', x: -0.63, z:  0.24 },
    { role: 'RB',  x: -0.56, z:  0.72 },
    { role: 'CDM', x: -0.30, z:  0.00 },
    { role: 'LCM', x: -0.08, z: -0.34 },
    { role: 'RCM', x: -0.08, z:  0.34 },
    { role: 'LW',  x:  0.30, z: -0.66 },
    { role: 'ST',  x:  0.38, z:  0.00 },
    { role: 'RW',  x:  0.30, z:  0.66 },
  ],
  '4-2-3-1': [
    { role: 'GK',  x: -0.92, z:  0.00 },
    { role: 'LB',  x: -0.56, z: -0.72 },
    { role: 'LCB', x: -0.63, z: -0.24 },
    { role: 'RCB', x: -0.63, z:  0.24 },
    { role: 'RB',  x: -0.56, z:  0.72 },
    { role: 'CDM', x: -0.30, z: -0.22 },
    { role: 'CDM', x: -0.30, z:  0.22 },
    { role: 'LW',  x:  0.16, z: -0.66 },
    { role: 'CAM', x:  0.14, z:  0.00 },
    { role: 'RW',  x:  0.16, z:  0.66 },
    { role: 'ST',  x:  0.40, z:  0.00 },
  ],
  '4-4-2': [
    { role: 'GK',  x: -0.92, z:  0.00 },
    { role: 'LB',  x: -0.56, z: -0.72 },
    { role: 'LCB', x: -0.63, z: -0.24 },
    { role: 'RCB', x: -0.63, z:  0.24 },
    { role: 'RB',  x: -0.56, z:  0.72 },
    { role: 'LM',  x: -0.06, z: -0.72 },
    { role: 'LCM', x: -0.16, z: -0.24 },
    { role: 'RCM', x: -0.16, z:  0.24 },
    { role: 'RM',  x: -0.06, z:  0.72 },
    { role: 'LST', x:  0.36, z: -0.22 },
    { role: 'RST', x:  0.36, z:  0.22 },
  ],
  '3-5-2': [
    { role: 'GK',  x: -0.92, z:  0.00 },
    { role: 'LCB', x: -0.63, z: -0.44 },
    { role: 'CB',  x: -0.67, z:  0.00 },
    { role: 'RCB', x: -0.63, z:  0.44 },
    { role: 'LWB', x: -0.14, z: -0.76 },
    { role: 'CDM', x: -0.32, z:  0.00 },
    { role: 'LCM', x: -0.05, z: -0.30 },
    { role: 'RCM', x: -0.05, z:  0.30 },
    { role: 'RWB', x: -0.14, z:  0.76 },
    { role: 'LST', x:  0.37, z: -0.22 },
    { role: 'RST', x:  0.37, z:  0.22 },
  ],
};

function mkAttrs(b, isGK) {
  const d = isGK ? 62 : 77;
  return {
    acceleration: b.acceleration || d,
    sprintSpeed: b.sprintSpeed || d,
    stamina: b.stamina || (isGK ? 72 : 83),
    strength: b.strength || d,
    agility: b.agility || d,
    balance: b.balance || d,
    ballControl: b.ballControl || (isGK ? 66 : 80),
    dribbling: b.dribbling || (isGK ? 52 : 79),
    shortPassing: b.shortPassing || (isGK ? 74 : 81),
    longPassing: b.longPassing || (isGK ? 80 : 77),
    finishing: b.finishing || (isGK ? 35 : 75),
    shotPower: b.shotPower || (isGK ? 78 : 80),
    curve: b.curve || (isGK ? 55 : 78),
    defensiveAwareness: b.defensiveAwareness || (isGK ? 74 : 73),
    standingTackle: b.standingTackle || (isGK ? 55 : 73),
    slidingTackle: b.slidingTackle || (isGK ? 52 : 71),
    gkReflexes: b.gkReflexes || (isGK ? 87 : 18),
    gkPositioning: b.gkPositioning || (isGK ? 86 : 18),
  };
}

const SKINS = [0xf1c7a6, 0xe2b18c, 0xc98f66, 0x9b6441, 0x6b4129, 0xd8a37c];
const HAIRS = [0x1c1714, 0x3b281c, 0x6c4c2e, 0xb89452, 0x111111, 0x523624];
const BOOTS = [0xf59e0b, 0xef4444, 0x38bdf8, 0xe2e8f0, 0x22c55e, 0xa855f7];

function mkP(pfx, idx, name, number, role, foot, attrs, height) {
  return {
    id: pfx + '_' + idx, name, number, role, preferredFoot: foot,
    attributes: mkAttrs(attrs || {}, role === 'GK'),
    appearance: {
      skinColor: SKINS[(idx * 7 + pfx.charCodeAt(0)) % SKINS.length],
      hairColor: HAIRS[(idx * 5 + pfx.charCodeAt(1)) % HAIRS.length],
      height: height || 1.81,
      bootColor: BOOTS[(idx * 3 + pfx.charCodeAt(0)) % BOOTS.length],
    },
  };
}

const TEAMS = [
  {
    id: 'royal-valoria', name: 'Royal Valoria FC', shortName: 'RVL',
    primaryColor: 0xf4f6f9, secondaryColor: 0xd4af37, shortsColor: 0xe6ebf2, socksColor: 0xf4f6f9,
    gkColor: 0x0f766e, accentHex: '#d4af37', defaultFormation: '4-3-3',
    rating: { att: 90, mid: 88, def: 86 },
    players: [
      mkP('RVL', 0, 'M. Vermeer', 1, 'GK', 'L', { gkReflexes: 90, gkPositioning: 89, longPassing: 82 }, 1.94),
      mkP('RVL', 1, 'D. Alcaraz', 23, 'LB', 'L', { sprintSpeed: 88, acceleration: 87, standingTackle: 83 }, 1.79),
      mkP('RVL', 2, 'R. Militao', 3, 'LCB', 'R', { strength: 88, standingTackle: 87, defensiveAwareness: 86, sprintSpeed: 84 }, 1.87),
      mkP('RVL', 3, 'A. Rudenberg', 22, 'RCB', 'R', { strength: 90, standingTackle: 88, slidingTackle: 85, defensiveAwareness: 87 }, 1.90),
      mkP('RVL', 4, 'C. Carvajal', 2, 'RB', 'R', { stamina: 89, standingTackle: 84, shortPassing: 83, longPassing: 82 }, 1.75),
      mkP('RVL', 5, 'A. Tchouam', 14, 'CDM', 'R', { strength: 86, defensiveAwareness: 86, standingTackle: 85, shortPassing: 85 }, 1.87),
      mkP('RVL', 6, 'J. Bellmont', 5, 'LCM', 'R', { stamina: 92, ballControl: 89, dribbling: 88, shortPassing: 87, finishing: 85 }, 1.86),
      mkP('RVL', 7, 'F. Valdero', 8, 'RCM', 'R', { sprintSpeed: 89, stamina: 93, shotPower: 91, longPassing: 86 }, 1.82),
      mkP('RVL', 8, 'V. Junioris', 7, 'LW', 'R', { acceleration: 95, sprintSpeed: 94, dribbling: 93, agility: 93, curve: 86, finishing: 86 }, 1.76),
      mkP('RVL', 9, 'K. Mbappier', 9, 'ST', 'R', { acceleration: 96, sprintSpeed: 96, finishing: 92, shotPower: 90, dribbling: 92, curve: 88 }, 1.78),
      mkP('RVL', 10, 'R. Goes', 11, 'RW', 'R', { acceleration: 90, dribbling: 89, curve: 87, finishing: 85, shortPassing: 84 }, 1.74),
    ],
  },
  {
    id: 'blue-harbor', name: 'Blue Harbor City', shortName: 'BHC',
    primaryColor: 0x5ab4e6, secondaryColor: 0x0f2544, shortsColor: 0xf8fafc, socksColor: 0x5ab4e6,
    gkColor: 0xea580c, accentHex: '#5ab4e6', defaultFormation: '4-2-3-1',
    rating: { att: 89, mid: 90, def: 86 },
    players: [
      mkP('BHC', 0, 'E. Moraes', 31, 'GK', 'L', { gkReflexes: 88, gkPositioning: 87, longPassing: 91, shortPassing: 86 }, 1.88),
      mkP('BHC', 1, 'J. Gvardi', 24, 'LB', 'L', { strength: 86, standingTackle: 86, shortPassing: 84, sprintSpeed: 84 }, 1.85),
      mkP('BHC', 2, 'R. Diogo', 3, 'LCB', 'R', { defensiveAwareness: 89, standingTackle: 89, strength: 89, slidingTackle: 86 }, 1.87),
      mkP('BHC', 3, 'J. Stoner', 5, 'RCB', 'R', { defensiveAwareness: 86, shortPassing: 86, ballControl: 85, standingTackle: 85 }, 1.88),
      mkP('BHC', 4, 'K. Walkman', 2, 'RB', 'R', { sprintSpeed: 91, acceleration: 89, strength: 85, standingTackle: 83 }, 1.83),
      mkP('BHC', 5, 'R. Hernand', 16, 'CDM', 'R', { defensiveAwareness: 90, shortPassing: 91, longPassing: 90, strength: 88, shotPower: 88 }, 1.91),
      mkP('BHC', 6, 'M. Kovac', 8, 'LCM', 'R', { dribbling: 87, ballControl: 88, shortPassing: 87, agility: 86 }, 1.77),
      mkP('BHC', 7, 'J. Dokuen', 11, 'LW', 'R', { acceleration: 94, sprintSpeed: 92, dribbling: 91, agility: 93, balance: 88 }, 1.73),
      mkP('BHC', 8, 'K. De Bruy', 17, 'CAM', 'R', { shortPassing: 94, longPassing: 94, curve: 93, shotPower: 91, finishing: 86 }, 1.81),
      mkP('BHC', 9, 'P. Fodder', 47, 'RW', 'L', { dribbling: 91, ballControl: 91, curve: 89, finishing: 87, agility: 90 }, 1.71),
      mkP('BHC', 10, 'E. Haalund', 9, 'ST', 'L', { sprintSpeed: 92, strength: 94, finishing: 95, shotPower: 95, acceleration: 87 }, 1.95),
    ],
  },
  {
    id: 'bavaria-crimson', name: 'Bavaria Crimson SC', shortName: 'BVC',
    primaryColor: 0xdc1e34, secondaryColor: 0xffffff, shortsColor: 0xb91428, socksColor: 0xdc1e34,
    gkColor: 0x2563eb, accentHex: '#dc1e34', defaultFormation: '4-2-3-1',
    rating: { att: 88, mid: 87, def: 85 },
    players: [
      mkP('BVC', 0, 'M. Neuman', 1, 'GK', 'R', { gkReflexes: 87, gkPositioning: 89, longPassing: 88 }, 1.93),
      mkP('BVC', 1, 'A. Davids', 19, 'LB', 'L', { sprintSpeed: 95, acceleration: 94, stamina: 88, dribbling: 85 }, 1.83),
      mkP('BVC', 2, 'M. Kim-J', 3, 'LCB', 'R', { strength: 88, standingTackle: 86, sprintSpeed: 84, defensiveAwareness: 85 }, 1.90),
      mkP('BVC', 3, 'D. Upamec', 2, 'RCB', 'R', { strength: 88, sprintSpeed: 86, standingTackle: 85, slidingTackle: 84 }, 1.86),
      mkP('BVC', 4, 'J. Kimmik', 6, 'RB', 'R', { shortPassing: 89, longPassing: 90, stamina: 92, curve: 88, defensiveAwareness: 84 }, 1.77),
      mkP('BVC', 5, 'J. Palhin', 16, 'CDM', 'R', { standingTackle: 89, slidingTackle: 88, strength: 88, defensiveAwareness: 87 }, 1.90),
      mkP('BVC', 6, 'L. Goretz', 8, 'LCM', 'R', { strength: 86, stamina: 88, shotPower: 86, shortPassing: 84 }, 1.89),
      mkP('BVC', 7, 'L. Sanero', 10, 'LW', 'L', { sprintSpeed: 92, acceleration: 91, curve: 88, shotPower: 87, dribbling: 88 }, 1.83),
      mkP('BVC', 8, 'J. Musial', 42, 'CAM', 'R', { dribbling: 94, agility: 94, balance: 92, ballControl: 92, finishing: 85 }, 1.84),
      mkP('BVC', 9, 'M. Oliseh', 17, 'RW', 'L', { curve: 90, dribbling: 89, shortPassing: 86, finishing: 84, longPassing: 85 }, 1.84),
      mkP('BVC', 10, 'H. Kaner', 9, 'ST', 'R', { finishing: 95, shotPower: 93, shortPassing: 87, longPassing: 86, curve: 88, strength: 86 }, 1.88),
    ],
  },
  {
    id: 'milano-nerazzurri', name: 'Milano Nerazzurri', shortName: 'MLN',
    primaryColor: 0x1638a8, secondaryColor: 0x111318, shortsColor: 0x111318, socksColor: 0x1638a8,
    gkColor: 0xeab308, accentHex: '#3b82f6', defaultFormation: '3-5-2',
    rating: { att: 87, mid: 88, def: 88 },
    players: [
      mkP('MLN', 0, 'Y. Sommar', 1, 'GK', 'R', { gkReflexes: 89, gkPositioning: 88, agility: 85 }, 1.83),
      mkP('MLN', 1, 'A. Baston', 95, 'LCB', 'L', { defensiveAwareness: 88, standingTackle: 88, longPassing: 86, shortPassing: 85 }, 1.90),
      mkP('MLN', 2, 'F. Acerbo', 15, 'CB', 'L', { defensiveAwareness: 88, strength: 87, standingTackle: 87 }, 1.92),
      mkP('MLN', 3, 'B. Pavar', 28, 'RCB', 'R', { standingTackle: 86, slidingTackle: 85, defensiveAwareness: 86, shortPassing: 84 }, 1.86),
      mkP('MLN', 4, 'F. Dimarc', 32, 'LWB', 'L', { curve: 91, longPassing: 89, stamina: 88, shotPower: 87 }, 1.75),
      mkP('MLN', 5, 'H. Calhan', 20, 'CDM', 'R', { longPassing: 91, shortPassing: 90, curve: 92, shotPower: 89 }, 1.78),
      mkP('MLN', 6, 'N. Barell', 23, 'LCM', 'R', { stamina: 94, agility: 89, shortPassing: 88, dribbling: 87, standingTackle: 83 }, 1.75),
      mkP('MLN', 7, 'H. Mkhit', 22, 'RCM', 'R', { shortPassing: 86, ballControl: 86, stamina: 87, agility: 85 }, 1.77),
      mkP('MLN', 8, 'D. Dumfri', 2, 'RWB', 'R', { sprintSpeed: 89, strength: 88, stamina: 90, acceleration: 86 }, 1.88),
      mkP('MLN', 9, 'L. Martin', 10, 'LST', 'R', { finishing: 91, strength: 86, balance: 89, agility: 87, shotPower: 88 }, 1.74),
      mkP('MLN', 10, 'M. Thuram', 9, 'RST', 'R', { sprintSpeed: 90, acceleration: 88, strength: 89, finishing: 86, dribbling: 86 }, 1.92),
    ],
  },
];

// ============================================================================
// 2. WEB AUDIO DYNAMIC SPORTS SOUND ENGINE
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

      // Continuous stadium crowd ambience (filtered pink-ish noise)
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
// 3. FC ONLINE CLASSIC KEYBOARD INPUT MANAGER (REBINDABLE + CONTEXTUAL)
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
  shoot: 'Shoot / Standing Tackle (D)',
  finesseMod: 'Finesse Modifier (Z)',
  modifierQ: 'Chip / One-Two / 2nd Press (Q)',
  skillMod: 'Skill / Dir Switch (Shift)',
  pause: 'Pause (Esc)',
  cameraCycle: 'Cycle Camera (V)',
};

class InputManager {
  constructor() {
    this.binds = { ...DEFAULT_BINDS };
    try {
      const saved = localStorage.getItem('ngwf26_binds');
      if (saved) Object.assign(this.binds, JSON.parse(saved));
    } catch (_) {}

    this.held = new Set();
    this.justPressed = new Set();
    this.justReleased = new Set();

    // Charge state for attacking actions (S, W, A, D) + Double-tap DD Low Driven tracker
    this.charging = null;
    this.lastShootTapTime = -10;
    this.doubleTapWindow = 0.26; // 260ms double-tap window for DD Low Driven
    this.pendingActions = []; // Resolved discrete actions for the current fixed tick
    this.rebindTarget = null;
    this.onRebindDone = null;
    this.onTacticKey = null;
    this.onPauseKey = null;
    this.onCameraKey = null;
    this.onDebugKey = null;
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

  _bindEvents() {
    const PREVENT_CODES = new Set([
      'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
      'Space', 'F1', 'F2', 'F3', 'F4', 'F9'
    ]);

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

      if (PREVENT_CODES.has(e.code)) e.preventDefault();
      if (e.repeat) return;

      if (e.code === 'F1' && this.onTacticKey) { this.onTacticKey('balanced'); return; }
      if (e.code === 'F2' && this.onTacticKey) { this.onTacticKey('attacking'); return; }
      if (e.code === 'F3' && this.onTacticKey) { this.onTacticKey('counter'); return; }
      if (e.code === 'F4' && this.onTacticKey) { this.onTacticKey('defensive'); return; }
      if (e.code === 'F9' && this.onDebugKey) { this.onDebugKey(); return; }
      if (this.isCodeBoundTo(e.code, 'pause') && this.onPauseKey) { this.onPauseKey(); return; }
      if (this.isCodeBoundTo(e.code, 'cameraCycle') && this.onCameraKey) { this.onCameraKey(); return; }

      this.held.add(e.code);
      this.justPressed.add(e.code);
    }, { passive: false });

    window.addEventListener('keyup', (e) => {
      if (PREVENT_CODES.has(e.code)) e.preventDefault();
      this.held.delete(e.code);
      this.justReleased.add(e.code);
    }, { passive: false });

    window.addEventListener('blur', () => {
      this.held.clear();
      this.justPressed.clear();
      this.justReleased.clear();
      this.charging = null;
    });
  }

  getMoveVector() {
    // Broadcast camera faces -Z (top of screen = -Z, bottom = +Z, left = -X, right = +X)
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

  /**
   * Contextual FC Online input resolution called once per 60Hz simulation tick.
   * Ensures modifier combos (Z+D finesse, Q+D chip, C+D outside-foot, Q+W lofted through, Q+S one-two)
   * resolve into ONE mutually exclusive action without double-firing.
   */
  resolveTick(hasPossession, nowSec, isReceiving = false) {
    const out = {
      move: this.getMoveVector(),
      sprint: this.isActionHeld('sprint'),
      closeControl: this.isActionHeld('closeControl'),
      jockey: !hasPossession && this.isActionHeld('closeControl'),
      fastJockey: !hasPossession && this.isActionHeld('closeControl') && this.isActionHeld('sprint'),
      sprintPressure: !hasPossession && this.isActionHeld('shoot') && this.isActionHeld('sprint'),
      secondManPress: !hasPossession && this.isActionHeld('modifierQ'),
      gkRush: !hasPossession && !isReceiving && this.isActionHeld('throughBall'),
      cancelReceive: isReceiving && this.isActionHeld('closeControl') && this.isActionHeld('sprint'),
      firedAction: null,
      chargePower: 0,
      chargeStyle: 'normal',
    };

    const pressed = (act) => this.justPressed.has(this.binds[act]);
    const released = (act) => this.justReleased.has(this.binds[act]);

    // Shift + Arrows: Skill move (attacking) or directional switch (defending)
    if (this.isActionHeld('skillMod') && (pressed('moveUp') || pressed('moveDown') || pressed('moveLeft') || pressed('moveRight'))) {
      if (hasPossession || isReceiving) {
        out.firedAction = { type: 'skill_move', dir: out.move };
      } else {
        out.firedAction = { type: 'dir_switch', dir: out.move };
      }
    }

    if (hasPossession) {
      // Trigger teammate forward run on standalone Q tap (when not charging another kick)
      if (pressed('modifierQ') && !this.charging) {
        out.firedAction = { type: 'trigger_run' };
      }

      // Start charging S / W / A / D (with DD Low Driven double-tap detection & Shift+ modifiers)
      const chargeKeys = ['shoot', 'shortPass', 'throughBall', 'loftedPass'];
      if (!this.charging) {
        for (const k of chargeKeys) {
          if (pressed(k)) {
            const isDoubleTapShoot = (k === 'shoot' && (nowSec - this.lastShootTapTime) <= this.doubleTapWindow && !this.isActionHeld('skillMod'));
            if (k === 'shoot') this.lastShootTapTime = nowSec;
            this.charging = {
              key: k,
              startTime: nowSec,
              modZ: this.isActionHeld('finesseMod'),
              modQ: this.isActionHeld('modifierQ'),
              modC: this.isActionHeld('closeControl'),
              modShift: this.isActionHeld('skillMod'),
              isDoubleTap: isDoubleTapShoot,
            };
            break;
          }
        }
      } else if (this.charging.key === 'shoot' && pressed('shoot') && !this.charging.modShift) {
        // Second tap of D while still charging upgrades immediately to Low Driven (never fires 2 shots!)
        this.charging.isDoubleTap = true;
      }

      if (this.charging) {
        if (this.isActionHeld('finesseMod')) this.charging.modZ = true;
        if (this.isActionHeld('modifierQ')) this.charging.modQ = true;
        if (this.isActionHeld('closeControl')) this.charging.modC = true;
        if (this.isActionHeld('skillMod')) this.charging.modShift = true;

        const elapsed = Math.max(0, nowSec - this.charging.startTime);
        const power = Math.min(1, 0.16 + (elapsed / 0.85) * 0.84);
        out.chargePower = power;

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

        // Release or max charge auto-fire (mutually exclusive: NEVER fires 2 shots from 1 sequence!)
        if (released(this.charging.key) || elapsed >= 1.05) {
          const c = this.charging;
          this.charging = null;
          if (c.key === 'shoot') {
            if (c.modShift) {
              if (c.modZ) out.firedAction = { type: 'knuckleball_shot', power };
              else if (c.modQ) out.firedAction = { type: 'dipping_shot', power };
              else if (c.modC) out.firedAction = { type: 'rising_shot', power };
              else out.firedAction = { type: 'power_shot', power };
            } else if (c.isDoubleTap) {
              out.firedAction = { type: 'low_driven_shot', power: Math.max(0.45, power) };
            } else if (c.modZ) out.firedAction = { type: 'finesse_shot', power };
            else if (c.modQ) out.firedAction = { type: 'chip_shot', power };
            else if (c.modC) out.firedAction = { type: 'outside_shot', power };
            else out.firedAction = { type: 'normal_shot', power };
          } else if (c.key === 'shortPass') {
            out.firedAction = { type: c.modQ ? 'one_two_pass' : 'short_pass', power };
          } else if (c.key === 'throughBall') {
            out.firedAction = { type: c.modQ ? 'lofted_through' : 'through_ball', power };
          } else if (c.key === 'loftedPass') {
            out.firedAction = { type: 'lofted_pass', power };
          }
        }
      }
    } else {
      // Defending: cancel any lingering attack charge
      this.charging = null;
      if (pressed('shortPass')) {
        out.firedAction = { type: 'switch_player' };
      } else if (pressed('loftedPass')) {
        out.firedAction = { type: 'slide_tackle' };
      } else if (pressed('shoot')) {
        out.firedAction = { type: 'standing_tackle' };
      }
    }

    // Inject synthetic touch actions if queued
    if (!out.firedAction && this.pendingActions.length > 0) {
      out.firedAction = this.pendingActions.shift();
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
      if (code === 'D') this.pendingActions.push({ type: 'normal_shot', power: 0.72 });
    } else {
      if (code === 'S') this.pendingActions.push({ type: 'switch_player' });
      if (code === 'A') this.pendingActions.push({ type: 'slide_tackle' });
      if (code === 'D') this.pendingActions.push({ type: 'standing_tackle' });
    }
  }
}

// ============================================================================
// 4. SI-UNIT BALL PHYSICS ENGINE (60Hz FIXED STEP, 240Hz CCD, MAGNUS, PREDICTOR)
// ============================================================================
const BALL_CD = 0.25;           // NASA Glenn standard soccer ball drag coefficient
const BALL_CL = 0.25;           // NASA Glenn standard Magnus lift coefficient
const DRAG_FACTOR = (0.5 * AIR_DENSITY * BALL_CD * BALL_AREA) / BALL_MASS; // ~0.01354 m^-1
const MAGNUS_FACTOR = (BALL_CL * (8 / 3) * Math.PI * AIR_DENSITY * Math.pow(BALL_R, 3)) / BALL_MASS; // ~0.00794
const ROLLING_DECEL = 1.85;     // Calibrated turf rolling friction deceleration (m/s^2)
const ROLLING_VISCOUS = 0.11;   // Velocity-proportional turf resistance (1/s)
const GRASS_RESTITUTION = 0.56; // Bounce coefficient on stadium turf

class BallPhysics {
  constructor() {
    this.pos = { x: 0, y: BALL_R, z: 0 };
    this.vel = { x: 0, y: 0, z: 0 };
    this.spin = { x: 0, y: 0, z: 0 }; // rad/s (spin.y = vertical axis sidespin -> horizontal Magnus bend)
    this.prevPos = { x: 0, y: BALL_R, z: 0 };
    this.ownerId = null;        // Stable player ID of current ball owner (null when in flight)
    this.lastTouchTeam = 0;
    this.lastTouchPlayerId = null;
    this.lastKickerId = null;
    this.kickCooldown = 0;
    this.netHitPulse = { side: 0, power: 0, z: 0, y: 1 };
    this.lastCollisionEvent = 'none';
    this.knuckleSeed = 0;
    this.flightTime = 0;
    this.lastShotTelemetry = null;
    this._trajCache = [];
    this._trajDirty = true;
  }

  reset(x = 0, z = 0) {
    this.pos.x = x; this.pos.y = BALL_R; this.pos.z = z;
    this.prevPos.x = x; this.prevPos.y = BALL_R; this.prevPos.z = z;
    this.vel.x = 0; this.vel.y = 0; this.vel.z = 0;
    this.spin.x = 0; this.spin.y = 0; this.spin.z = 0;
    this.ownerId = null;
    this.kickCooldown = 0;
    this.knuckleSeed = 0;
    this.flightTime = 0;
    this.lastCollisionEvent = 'none';
    this._trajDirty = true;
  }

  kick(vx, vy, vz, spinX, spinY, spinZ, kicker, knuckleSeed = 0) {
    this.ownerId = null;
    this.vel.x = vx; this.vel.y = vy; this.vel.z = vz;
    this.spin.x = spinX; this.spin.y = spinY; this.spin.z = spinZ;
    this.knuckleSeed = knuckleSeed;
    this.flightTime = 0;
    this.kickCooldown = 0.16;
    if (kicker) {
      this.lastTouchTeam = kicker.teamIndex;
      this.lastTouchPlayerId = kicker.def.id;
      this.lastKickerId = kicker.def.id;
    }
    this._trajDirty = true;
  }

  /**
   * Pure single-substep SI kinematic integrator shared by live physics AND
   * authoritative trajectory prediction (guarantees GK & Auto-Receive match reality).
   */
  static integrateSubstep(st, subDt) {
    // 1. Gravity (F_gravity = m * g -> a_y = -9.81 m/s^2)
    if (st.y > BALL_R + 0.002 || st.vy > 0) {
      st.vy -= 9.81 * subDt;
    }

    // 2. Aerodynamic drag (F_drag = -0.5 * rho * Cd * A * |v| * v)
    const speed = Math.hypot(st.vx, st.vy, st.vz);
    if (speed > 0.01) {
      const dragDecel = Math.min(0.45, DRAG_FACTOR * speed * subDt);
      const scale = 1 - dragDecel;
      st.vx *= scale;
      st.vy *= scale;
      st.vz *= scale;
    }

    // 3. Magnus force (a_magnus = MAGNUS_FACTOR * (omega x v))
    // Bounded to prevent numerical instability at extreme spin
    const mx = st.sy * st.vz - st.sz * st.vy;
    const my = st.sz * st.vx - st.sx * st.vz;
    const mz = st.sx * st.vy - st.sy * st.vx;
    st.vx += Math.max(-28, Math.min(28, mx * MAGNUS_FACTOR)) * subDt;
    st.vy += Math.max(-18, Math.min(18, my * MAGNUS_FACTOR)) * subDt;
    st.vz += Math.max(-28, Math.min(28, mz * MAGNUS_FACTOR)) * subDt;

    // 3b. Deterministic low-spin Knuckleball unsteady aerodynamic vortex-shedding force
    // Continuous, time-correlated lateral + vertical sway (zero random per-frame jitter!)
    if (st.knuckleSeed && speed > 11 && st.y > BALL_R + 0.05) {
      const spinMag = Math.hypot(st.sx, st.sy, st.sz);
      const lowSpinGain = Math.max(0, 1 - spinMag / 6.0);
      if (lowSpinGain > 0.1) {
        const hSpd = Math.max(1, Math.hypot(st.vx, st.vz));
        const perpX = -st.vz / hSpd, perpZ = st.vx / hSpd;
        const t = st.ft || 0;
        const sd = st.knuckleSeed;
        const speedScale = Math.min(1.4, (speed / 24) * (speed / 24));
        const swayLat = 7.8 * lowSpinGain * speedScale * (Math.sin(t * 11.5 + sd) + 0.55 * Math.sin(t * 19.3 + sd * 2.1));
        const swayVert = 3.4 * lowSpinGain * speedScale * Math.sin(t * 14.2 + sd * 1.6);
        st.vx += perpX * swayLat * subDt;
        st.vz += perpZ * swayLat * subDt;
        st.vy += swayVert * subDt;
      }
    }
    st.ft = (st.ft || 0) + subDt;

    // 4. Spin decay
    const sDecay = Math.pow(0.80, subDt);
    st.sx *= sDecay;
    st.sy *= sDecay;
    st.sz *= sDecay;

    // 5. Integrate position
    st.x += st.vx * subDt;
    st.y += st.vy * subDt;
    st.z += st.vz * subDt;

    // 6. Ground collision, bounce restitution & turf rolling resistance
    if (st.y < BALL_R) {
      st.y = BALL_R;
      if (st.vy < -0.85) {
        st.vy = -st.vy * GRASS_RESTITUTION;
        st.vx *= 0.89;
        st.vz *= 0.89;
        st.sy *= 0.82;
      } else {
        st.vy = 0;
        const hSpd = Math.hypot(st.vx, st.vz);
        if (hSpd > 0.02) {
          const decel = Math.min(hSpd, (ROLLING_DECEL + hSpd * ROLLING_VISCOUS) * subDt);
          const f = (hSpd - decel) / hSpd;
          st.vx *= f;
          st.vz *= f;
        } else {
          st.vx = 0; st.vz = 0;
        }
      }
    }
  }

  /**
   * Authoritative trajectory predictor (inspired by GameplayFootball / Google Research Football).
   * Simulates 3.5 seconds ahead using exact SI drag, Magnus, gravity, bounces & post rebounds.
   */
  predictTrajectory(horizonSec = 3.5, sampleDt = 1 / 30) {
    if (!this._trajDirty && this._trajCache.length > 0) return this._trajCache;
    const pts = [];
    const st = {
      x: this.pos.x, y: this.pos.y, z: this.pos.z,
      vx: this.vel.x, vy: this.vel.y, vz: this.vel.z,
      sx: this.spin.x, sy: this.spin.y, sz: this.spin.z,
      knuckleSeed: this.knuckleSeed, ft: this.flightTime,
    };
    const steps = Math.ceil(horizonSec / sampleDt);
    const subPerSample = 2;
    const subDt = sampleDt / subPerSample;
    pts.push({ t: 0, x: st.x, y: st.y, z: st.z, vx: st.vx, vy: st.vy, vz: st.vz });

    for (let i = 1; i <= steps; i++) {
      for (let s = 0; s < subPerSample; s++) {
        BallPhysics.integrateSubstep(st, subDt);
      }
      pts.push({ t: i * sampleDt, x: st.x, y: st.y, z: st.z, vx: st.vx, vy: st.vy, vz: st.vz });
      if (Math.abs(st.x) > HALF_W + 4 || Math.abs(st.z) > HALF_H + 4) break;
      if (st.y <= BALL_R + 0.005 && Math.hypot(st.vx, st.vz) < 0.08 && Math.abs(st.vy) < 0.05) {
        // Ball has come to rest on the grass
        break;
      }
    }
    this._trajCache = pts;
    this._trajDirty = false;
    return pts;
  }

  step(dt, players, audio, engine, onGoal, onOutOfBounds) {
    this.prevPos.x = this.pos.x;
    this.prevPos.y = this.pos.y;
    this.prevPos.z = this.pos.z;

    if (this.kickCooldown > 0) this.kickCooldown = Math.max(0, this.kickCooldown - dt);
    if (this.netHitPulse.power > 0) this.netHitPulse.power = Math.max(0, this.netHitPulse.power - dt * 2.2);

    // 4 substeps per 60Hz tick = 240Hz swept CCD (prevents fast shots tunneling through posts/players)
    const SUBSTEPS = 4;
    const subDt = dt / SUBSTEPS;
    const st = {
      x: this.pos.x, y: this.pos.y, z: this.pos.z,
      vx: this.vel.x, vy: this.vel.y, vz: this.vel.z,
      sx: this.spin.x, sy: this.spin.y, sz: this.spin.z,
      knuckleSeed: this.knuckleSeed, ft: this.flightTime,
    };

    for (let s = 0; s < SUBSTEPS; s++) {
      const oldX = st.x;
      BallPhysics.integrateSubstep(st, subDt);

      // Goalposts & Crossbar CCD (both ends)
      for (const side of [-1, 1]) {
        const gx = side * HALF_W;
        const postR = 0.065 + BALL_R;
        // Vertical goalposts
        for (const pz of [-GOAL_W / 2, GOAL_W / 2]) {
          if (st.y <= GOAL_H + BALL_R) {
            const dx = st.x - gx, dz = st.z - pz;
            const d = Math.hypot(dx, dz);
            if (d < postR && d > 0.0001) {
              const nx = dx / d, nz = dz / d;
              st.x = gx + nx * postR;
              st.z = pz + nz * postR;
              const vn = st.vx * nx + st.vz * nz;
              if (vn < 0) {
                st.vx -= 1.72 * vn * nx;
                st.vz -= 1.72 * vn * nz;
                this.lastCollisionEvent = 'goalpost_rebound';
                this._trajDirty = true;
                if (audio) audio.playPostHit();
              }
            }
          }
        }
        // Horizontal crossbar
        if (Math.abs(st.z) <= GOAL_W / 2 + BALL_R) {
          const dx = st.x - gx, dy = st.y - GOAL_H;
          const d = Math.hypot(dx, dy);
          if (d < postR && d > 0.0001) {
            const nx = dx / d, ny = dy / d;
            st.x = gx + nx * postR;
            st.y = GOAL_H + ny * postR;
            const vn = st.vx * nx + st.vy * ny;
            if (vn < 0) {
              st.vx -= 1.72 * vn * nx;
              st.vy -= 1.72 * vn * ny;
              this.lastCollisionEvent = 'crossbar_rebound';
              this._trajDirty = true;
              if (audio) audio.playPostHit();
            }
          }
        }

        // Swept goal-line crossing (NO invisible wall across goalmouth!)
        const crossedRight = side === 1 && oldX <= HALF_W && st.x > HALF_W;
        const crossedLeft  = side === -1 && oldX >= -HALF_W && st.x < -HALF_W;
        if ((crossedRight || crossedLeft) && Math.abs(st.z) < GOAL_W / 2 - BALL_R * 0.45 && st.y < GOAL_H - BALL_R * 0.35) {
          this.pos.x = st.x; this.pos.y = st.y; this.pos.z = st.z;
          this.vel.x = st.vx; this.vel.y = st.vy; this.vel.z = st.vz;
          this.netHitPulse = { side, power: Math.min(1, Math.hypot(st.vx, st.vz) / 22), z: st.z, y: st.y };
          this.lastCollisionEvent = 'goal_net';
          this._trajDirty = true;
          if (onGoal) { onGoal(side === 1 ? 0 : 1); return; }
        }

        // Back net damping after crossing line
        if (Math.abs(st.x) > HALF_W && Math.abs(st.z) < GOAL_W / 2) {
          if (Math.abs(st.x) > HALF_W + GOAL_DEPTH - BALL_R) {
            st.x = Math.sign(st.x) * (HALF_W + GOAL_DEPTH - BALL_R);
            st.vx *= -0.16; st.vz *= 0.38;
          }
        }
      }

      // Out-of-bounds checks
      if (Math.abs(st.z) > HALF_H + BALL_R) {
        this.pos.x = st.x; this.pos.y = st.y; this.pos.z = st.z;
        this.vel.x = st.vx; this.vel.y = st.vy; this.vel.z = st.vz;
        this._trajDirty = true;
        if (onOutOfBounds) { onOutOfBounds('sideline'); return; }
      }
      if (Math.abs(st.x) > HALF_W + BALL_R) {
        const inMouth = Math.abs(st.z) < GOAL_W / 2 && st.y < GOAL_H;
        if (!inMouth && onOutOfBounds) {
          this.pos.x = st.x; this.pos.y = st.y; this.pos.z = st.z;
          this.vel.x = st.vx; this.vel.y = st.vy; this.vel.z = st.vz;
          this._trajDirty = true;
          onOutOfBounds(st.x > 0 ? 'goal_right' : 'goal_left');
          return;
        }
      }

      // Physical Player & Goalkeeper Contact Volumes
      if (!this.ownerId) {
        for (let i = 0; i < players.length; i++) {
          const p = players[i];
          if (p.redCard || p.stunTimer > 0) continue;
          // Ignore kicker during kickCooldown so ball leaves boot cleanly
          if (this.kickCooldown > 0 && p.def.id === this.lastKickerId) continue;

          // Goalkeeper physical hand/body save contact volume
          if (p.isGK) {
            const hit = engine.ai ? engine.ai.checkGKPhysicalContact(p, st, engine) : null;
            if (hit) {
              this.pos.x = st.x; this.pos.y = st.y; this.pos.z = st.z;
              this.vel.x = st.vx; this.vel.y = st.vy; this.vel.z = st.vz;
              this.spin.x = st.sx; this.spin.y = st.sy; this.spin.z = st.sz;
              this._trajDirty = true;
              engine._resolveGKContact(p, hit);
              return;
            }
            continue;
          }

          // Outfield physical touch / first-touch / interception check
          const dx = st.x - p.x, dz = st.z - p.z;
          const dist = Math.hypot(dx, dz);
          const controlRadius = p.def.id === engine.passReceiverId ? 0.78 : 0.62;
          const maxHeight = (p.animState === 'jump' || p.animState === 'header') ? 2.30 : 1.78;
          if (dist < controlRadius && st.y <= maxHeight) {
            this.pos.x = st.x; this.pos.y = st.y; this.pos.z = st.z;
            this.vel.x = st.vx; this.vel.y = st.vy; this.vel.z = st.vz;
            this.spin.x = st.sx; this.spin.y = st.sy; this.spin.z = st.sz;
            this._trajDirty = true;
            engine._resolveOutfieldBallContact(p);
            return;
          }
        }
      }
    }

    this.pos.x = st.x; this.pos.y = st.y; this.pos.z = st.z;
    this.vel.x = st.vx; this.vel.y = st.vy; this.vel.z = st.vz;
    this.spin.x = st.sx; this.spin.y = st.sy; this.spin.z = st.sz;
    this.flightTime = st.ft;
    this._trajDirty = true;
  }
}

// ============================================================================
// 5. PLAYER ENTITY & OVERHAULED 11v11 MATCH SIMULATION ENGINE
// ============================================================================
class SimPlayer {
  constructor(def, teamIndex, slotIndex, formationSlot) {
    this.def = def;
    this.teamIndex = teamIndex;
    this.slotIndex = slotIndex;
    this.isGK = def.role === 'GK';
    this.slot = formationSlot;

    this.x = 0; this.y = 0; this.z = 0;
    this.vx = 0; this.vz = 0;
    this.rotY = teamIndex === 0 ? Math.PI / 2 : -Math.PI / 2;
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

    // Predictive Goalkeeper state machine fields
    this.gkState = 'POSITIONING';
    this.gkStateTimer = 0;
    this.gkDivePlan = null; // { targetX, targetY, targetZ, contactTime, startTime, animKey, localSide, diveVx, diveVz }
    this.gkHoldTimer = 0;
    this.gkRecoveryTimer = 0;

    this.runTriggerTimer = 0;
    this.oneTwoTimer = 0;
    this.dribbleTouchTimer = 0;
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


// Data-driven Shot Profiles (P1 & P2 — 9 distinct physical shot types)
const SHOT_PROFILES = {
  normal_shot:      { label: 'Normal Shot',    minSpd: 18.0, maxSpd: 31.5, minY: 0.38, maxY: 2.85, sidespin: 0,   topspin: 4,   accPen: 0.14, anim: 'shoot',   prep: 0.04 },
  finesse_shot:     { label: 'Finesse (Z+D)',  minSpd: 17.5, maxSpd: 26.0, minY: 0.55, maxY: 2.30, sidespin: 34,  topspin: 12,  accPen: 0.08, anim: 'finesse', prep: 0.06 },
  chip_shot:        { label: 'Chip (Q+D)',     minSpd: 12.5, maxSpd: 19.5, minY: 2.65, maxY: 3.55, sidespin: 0,   topspin: -18, accPen: 0.12, anim: 'pass_long', prep: 0.05 },
  outside_shot:     { label: 'Trivela (C+D)',  minSpd: 20.0, maxSpd: 29.5, minY: 0.50, maxY: 2.25, sidespin: -30, topspin: 8,   accPen: 0.11, anim: 'finesse', prep: 0.06 },
  low_driven_shot:  { label: 'Low Driven (DD)',minSpd: 24.5, maxSpd: 33.0, minY: 0.16, maxY: 0.42, sidespin: 0,   topspin: 14,  accPen: 0.12, anim: 'shoot',   prep: 0.03 },
  power_shot:       { label: 'Power (Sh+D)',   minSpd: 29.5, maxSpd: 36.0, minY: 0.75, maxY: 3.15, sidespin: 0,   topspin: 6,   accPen: 0.22, anim: 'shoot',   prep: 0.14 },
  knuckleball_shot: { label: 'Knuckle (Sh+Z+D)',minSpd:26.0, maxSpd: 33.5, minY: 0.90, maxY: 2.55, sidespin: 0,   topspin: 0,   accPen: 0.18, anim: 'shoot',   prep: 0.12, knuckle: true },
  dipping_shot:     { label: 'Dipping (Sh+Q+D)',minSpd:23.0, maxSpd: 30.5, minY: 0.85, maxY: 2.15, sidespin: 0,   topspin: 78,  accPen: 0.15, anim: 'shoot',   prep: 0.10 },
  rising_shot:      { label: 'Rising (Sh+C+D)',minSpd: 26.5, maxSpd: 33.5, minY: 1.45, maxY: 2.38, sidespin: 0,   topspin: -60, accPen: 0.15, anim: 'shoot',   prep: 0.10 },
};

/**
 * P4: Centralized ControlSelectionManager — single authoritative owner of controlledPlayerId.
 * Enforces explicit 5-level priority & logs every switching decision for debug/regression audits.
 */
class ControlSelectionManager {
  constructor(engine) {
    this.engine = engine;
    this.controlledPlayerId = null;
    this.manualLock = 0;
    this.hysteresis = 0;
    this.lastManualTick = -999;
    this.cycleIndex = 0;
    this.switchLog = [];
  }

  request(playerId, priority, reason) {
    const p = this.engine.getPlayerById(playerId);
    const tick = Math.round(this.engine.simTime * 60);
    if (!p || p.teamIndex !== 0 || p.redCard) {
      this._log(tick, this.controlledPlayerId, playerId, reason, false, 'invalid_target');
      return false;
    }
    // Priority 1 (Manual User Switch) is NEVER overwritten in the same tick by lower priorities!
    if (priority > 1 && tick === this.lastManualTick) {
      this._log(tick, this.controlledPlayerId, playerId, reason, false, 'blocked_by_same_tick_manual');
      return false;
    }
    if (priority === 4 && (this.manualLock > 0 || this.hysteresis > 0)) {
      return false;
    }
    const prev = this.controlledPlayerId;
    this.controlledPlayerId = p.def.id;
    if (priority === 1) {
      this.lastManualTick = tick;
      this.manualLock = 2.4;
      this.hysteresis = 0.45;
      // Clear stale receiving state on explicit manual defensive switch
      if (this.engine.pendingPass && this.engine.pendingPass.receiverId !== p.def.id) {
        this.engine._clearPendingPass('CANCELLED');
      }
    } else if (priority === 4) {
      this.hysteresis = 0.75;
    }
    if (prev !== p.def.id) {
      this._log(tick, prev, p.def.id, reason, true, 'ok');
    }
    return true;
  }

  cycleManualDefender() {
    const e = this.engine;
    const ownGoalX = -e.getAttackDir(0) * HALF_W;
    const bx = e.ball.pos.x + e.ball.vel.x * 0.25;
    const bz = e.ball.pos.z + e.ball.vel.z * 0.25;

    const cands = [];
    for (const p of e.players) {
      if (p.teamIndex !== 0 || p.isGK || p.redCard) continue;
      const tBall = e.estimateArrivalTime(p, bx, bz);
      const goalSidePen = Math.abs(p.x - ownGoalX) > Math.abs(bx - ownGoalX) + 2.0 ? 0.55 : 0;
      cands.push({ p, score: tBall + goalSidePen });
    }
    cands.sort((a, b) => a.score - b.score);
    if (cands.length === 0) return false;

    // Pick highest-ranked candidate that is NOT the current controlled player (enables rapid cycling!)
    let chosen = cands.find(c => c.p.def.id !== this.controlledPlayerId);
    if (!chosen) chosen = cands[0];
    return this.request(chosen.p.def.id, 1, 'manual_switch_S');
  }

  tickTimers(dt) {
    if (this.manualLock > 0) this.manualLock = Math.max(0, this.manualLock - dt);
    if (this.hysteresis > 0) this.hysteresis = Math.max(0, this.hysteresis - dt);
  }

  _log(tick, prevId, nextId, reason, accepted, note) {
    this.switchLog.push({ tick, prevId, nextId, reason, accepted, note });
    if (this.switchLog.length > 40) this.switchLog.shift();
  }
}

class MatchEngine {
  constructor(audio) {
    this.audio = audio;
    this.ball = new BallPhysics();
    this.players = [];
    this.playersById = new Map();
    this.homeTeam = TEAMS[0];
    this.awayTeam = TEAMS[1];
    this.homeFormation = '4-3-3';
    this.awayFormation = '4-2-3-1';
    this.difficulty = 'professional';
    this.tactic = 'balanced';
    this.mode = 'match';
    this.halfLengthRealSec = 180;

    this.phase = 'menu';
    this.half = 1;
    this.matchClockSec = 0;
    this.simTime = 0;
    this.phaseTimer = 0;

    // P0 & P4: Centralized ControlSelectionManager (single source of truth for controlledPlayerId)
    this.controlMgr = new ControlSelectionManager(this);
    this.passReceiverId = null;
    this.lastKickerId = null;
    this.lastTouchPlayerId = null;
    this.possessionTeam = null;
    this.secondPressPlayerId = null;
    this.manualSwitchLock = 0;
    this.switchHysteresisTimer = 0;

    // P1: Persistent Auto-Receiving ("Ball Gravity") & One-Touch Input Buffer
    this.pendingPass = null;
    // { passerId, receiverId, type, state, passDir:{x,z}, interception:{x,y,z,t}, receiverArrivalTime, ballArrivalTime, committedAt }
    this.bufferedAction = null; // { action, aimDir, expiresAt }
    this.lastPassCandidates = []; // Telemetry for F9 Developer Debug Overlay

    this.setPieceTeam = 0;
    this.setPiecePos = { x: 0, z: 0 };
    this.setPieceTakerId = null;
    this.kickoffTeam = 0;
    this.lastScorerId = null;

    this.stats = this._emptyStats();
    this.replayBuffer = [];
    this.replayFrames = [];
    this.replayIndex = 0;
    this.replaySpeed = 0.42;

    this.onBanner = null;
    this.onPhaseChange = null;
    this.ai = null;
  }

  // Safe ID-based accessors (never stale object references!)
  getPlayerById(id) { return id ? (this.playersById.get(id) || null) : null; }
  get controlledPlayerId() { return this.controlMgr.controlledPlayerId; }
  set controlledPlayerId(id) { this.controlMgr.request(id, 2, 'direct_assign'); }
  get controlledPlayer() { return this.getPlayerById(this.controlMgr.controlledPlayerId); }
  set controlledPlayer(p) { if (p && !p.redCard) this.controlMgr.request(p.def.id, 2, 'direct_player_assign'); }
  get ballOwnerId() { return this.ball.ownerId; }
  set ballOwnerId(id) { this.ball.ownerId = id; }
  get ballOwner() { return this.getPlayerById(this.ball.ownerId); }
  get passReceiver() { return this.getPlayerById(this.passReceiverId); }
  get secondPressPlayer() { return this.getPlayerById(this.secondPressPlayerId); }

  _setBallOwner(p) {
    this.ballOwnerId = p ? p.def.id : null;
    this.ball.ownerId = this.ballOwnerId;
    if (p) {
      this.possessionTeam = p.teamIndex;
      this.lastTouchPlayerId = p.def.id;
      this.ball.lastTouchPlayerId = p.def.id;
      this.ball.lastTouchTeam = p.teamIndex;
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
    this.stats = this._emptyStats();
    this.replayBuffer = [];
    this.kickoffTeam = 0;
    this._clearPendingPass('CANCELLED');
    this.bufferedAction = null;

    this._spawnTeams();
    this._setupKickoff(0);
    if (this.audio) this.audio.playWhistle(true);
    this._notifyPhase();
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

  _setupKickoff(teamIndex) {
    this.phase = 'kickoff';
    this.phaseTimer = 0.75;
    this.kickoffTeam = teamIndex;
    this.ball.reset(0, 0);
    this._setBallOwner(null);
    this._clearPendingPass('CANCELLED');
    this.bufferedAction = null;

    for (const p of this.players) {
      if (p.redCard) continue;
      const dir = this.getAttackDir(p.teamIndex);
      let kx = p.slot.x * HALF_W * 0.78;
      if (kx > -2.5) kx = -2.5 - (p.slotIndex % 3) * 2.2;
      let kz = p.slot.z * HALF_H * 0.86;
      if (p.isGK) { kx = -HALF_W + 2.8; kz = 0; p.gkState = 'POSITIONING'; p.gkDivePlan = null; p.gkRecoveryTimer = 0; }
      p.x = kx * dir;
      p.z = kz * dir;
      p.vx = 0; p.vz = 0;
      p.rotY = dir > 0 ? Math.PI / 2 : -Math.PI / 2;
      p.animLock = 0; p.animState = 'idle'; p.stunTimer = 0; p.slideTimer = 0;
    }

    const striker = this._findBestStriker(teamIndex);
    if (striker) {
      striker.x = -this.getAttackDir(teamIndex) * 0.50;
      striker.z = 0;
      this._setBallOwner(striker);
      if (teamIndex === 0) this.controlledPlayerId = striker.def.id;
    }
    this._ensureValidControlledPlayer();
  }

  _ensureValidControlledPlayer() {
    const cur = this.getPlayerById(this.controlledPlayerId);
    if (cur && cur.teamIndex === 0 && !cur.redCard) return;
    const fallback = this._findNearestPlayer(0, this.ball.pos.x, this.ball.pos.z, true) || this.players.find(p => p.teamIndex === 0 && !p.redCard);
    if (fallback) this.controlledPlayerId = fallback.def.id;
  }

  _findBestStriker(teamIndex) {
    const team = this.players.filter(p => p.teamIndex === teamIndex && !p.isGK && !p.redCard);
    return team[team.length - 1] || team[0];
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
    this.simTime += FIXED_DT;

    if (this.phase === 'replay') {
      this.replayIndex += this.replaySpeed;
      if (this.replayIndex >= this.replayFrames.length - 1) this.skipReplay();
      return;
    }

    if (this.phase === 'goal_celebration') {
      this.phaseTimer -= FIXED_DT;
      const scorer = this.getPlayerById(this.lastScorerId);
      if (scorer) { scorer.setAnim('celebrate', 0.2); scorer.animPhase += FIXED_DT * 8; }
      if (this.phaseTimer <= 0) {
        if (this.replayBuffer.length > 35 && this.mode === 'match') {
          this.replayFrames = this.replayBuffer.slice(-210);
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

    if (this.phase === 'kickoff') {
      this.phaseTimer -= FIXED_DT;
      if (this.phaseTimer <= 0) {
        this.phase = 'playing';
        this._notifyPhase();
      }
      return;
    }

    if (this.phase === 'throw_in' || this.phase === 'corner' || this.phase === 'goal_kick' || this.phase === 'free_kick' || this.phase === 'penalty') {
      this.phaseTimer -= FIXED_DT;
      const taker = this.getPlayerById(this.setPieceTakerId);
      if (taker) {
        this.ball.pos.x = this.setPiecePos.x;
        this.ball.pos.z = this.setPiecePos.z;
        this.ball.pos.y = BALL_R;
        this.ball.vel.x = 0; this.ball.vel.y = 0; this.ball.vel.z = 0;
        this._setBallOwner(taker);
        const isHuman = taker.teamIndex === 0;
        if (isHuman) this.controlledPlayerId = taker.def.id;

        if ((isHuman && inputState && inputState.firedAction) || (!isHuman && this.phaseTimer <= 0) || (isHuman && this.phaseTimer <= -3.5)) {
          const act = (isHuman && inputState && inputState.firedAction)
            ? inputState.firedAction
            : { type: this.phase === 'penalty' ? 'normal_shot' : (this.phase === 'corner' ? 'lofted_pass' : 'short_pass'), power: 0.60 };
          this._executePlayerAction(taker, act, inputState ? inputState.move : { x: this.getAttackDir(taker.teamIndex), z: 0, mag: 1 });
          this.phase = 'playing';
          this._notifyPhase();
        }
      } else {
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

    const owner = this.ballOwner;
    if (owner) this.stats.possessionTicks[owner.teamIndex]++;

    this.controlMgr.tickTimers(FIXED_DT);

    // P0: Maintain stable controlledPlayerId (NEVER null, NEVER flickers during flight!)
    this._updateControlledPlayerSelection();

    // Update pending pass interception plan ("Ball Gravity" auto-receive state)
    if (this.pendingPass) {
      if (inputState && inputState.cancelReceive && this.controlledPlayerId === this.pendingPass.receiverId) {
        this._clearPendingPass('CANCELLED');
      } else {
        this._updatePendingPassState();
      }
    }

    // Expire stale one-touch buffer
    if (this.bufferedAction && this.simTime > this.bufferedAction.expiresAt) {
      this.bufferedAction = null;
    }

    // Handle discrete human actions (including one-touch buffering when receiving!)
    if (inputState && inputState.firedAction) {
      this._handleHumanAction(inputState.firedAction, inputState.move);
    }

    // Second-man press (Q while defending)
    this.secondPressPlayerId = null;
    if (inputState && inputState.secondManPress) {
      const sp = this._findNearestPlayer(0, this.ball.pos.x, this.ball.pos.z, true, this.controlledPlayer);
      if (sp) this.secondPressPlayerId = sp.def.id;
    }

    // Update all players
    for (const p of this.players) {
      if (p.redCard) continue;
      if (p.animLock > 0) p.animLock = Math.max(0, p.animLock - FIXED_DT);
      if (p.stunTimer > 0) p.stunTimer = Math.max(0, p.stunTimer - FIXED_DT);
      if (p.tackleCooldown > 0) p.tackleCooldown = Math.max(0, p.tackleCooldown - FIXED_DT);
      if (p.runTriggerTimer > 0) p.runTriggerTimer = Math.max(0, p.runTriggerTimer - FIXED_DT);
      if (p.oneTwoTimer > 0) p.oneTwoTimer = Math.max(0, p.oneTwoTimer - FIXED_DT);
      if (p.gkRecoveryTimer > 0) p.gkRecoveryTimer = Math.max(0, p.gkRecoveryTimer - FIXED_DT);

      if (p.def.id === this.controlledPlayerId) {
        this._updateHumanPlayer(p, inputState);
      } else if (this.ai) {
        const isSecondPress = p.def.id === this.secondPressPlayerId;
        const forceGKRush = p.isGK && p.teamIndex === 0 && inputState && inputState.gkRush;
        this.ai.updatePlayer(p, this, isSecondPress, forceGKRush);
      }

      // GK auto-distribution after holding ball timeout
      if (p.isGK && this.ballOwnerId === p.def.id) {
        p.gkHoldTimer -= FIXED_DT;
        if (p.gkHoldTimer <= 0) {
          p.gkState = 'DISTRIBUTING';
          this._executePlayerAction(p, { type: 'lofted_pass', power: 0.60 }, { x: this.getAttackDir(p.teamIndex), z: 0, mag: 1 });
          p.setAnim('gk_throw', 0.42);
        }
      }
    }

    // Solid player-to-player collision separation
    this._resolvePlayerCollisions();

    // Update ball (physical dribble touches vs free SI flight)
    const curOwner = this.ballOwner;
    if (curOwner) {
      this._updateDribbleBall(curOwner);
    } else {
      this.ball.step(
        FIXED_DT,
        this.players,
        this.audio,
        this,
        (scoringTeam) => this._onGoalScored(scoringTeam),
        (boundType) => this._onOutOfBounds(boundType)
      );
    }

    if (this.audio) {
      const boxDist = HALF_W - Math.abs(this.ball.pos.x);
      this.audio.setCrowdExcitement(Math.max(0, Math.min(0.85, (24 - boxDist) / 22)));
    }

    this._recordReplayFrame();
  }

  /**
   * P0: Stable Control Switching (separated from ballOwnerId, zero flicker, hysteresis).
   */
  _updateControlledPlayerSelection() {
    this._ensureValidControlledPlayer();
    const owner = this.ballOwner;

    // 1. If a Home player (including Home GK holding the ball!) owns the ball, control them
    if (owner && owner.teamIndex === 0) {
      if (this.controlledPlayerId !== owner.def.id) {
        this.controlledPlayerId = owner.def.id;
        this.manualSwitchLock = 0;
      }
      return;
    }

    // 2. If a Home pass is in flight, keep control locked on the frozen passReceiverId
    if (this.passReceiverId) {
      const rec = this.getPlayerById(this.passReceiverId);
      if (rec && rec.teamIndex === 0 && !rec.redCard) {
        this.controlledPlayerId = rec.def.id;
        return;
      }
    }

    // 3. Defending / loose ball via ControlSelectionManager (Priority 4, respects manualLock/hysteresis)
    const cur = this.controlledPlayer;
    if (!cur) return;
    if (cur.isGK && this.ballOwnerId !== cur.def.id) {
      const bestDef = this._selectBestDefender(null);
      if (bestDef) this.controlMgr.request(bestDef.def.id, 3, 'gk_post_distribute_switch');
      return;
    }
    const bestDef = this._selectBestDefender(null);
    if (bestDef && bestDef.def.id !== cur.def.id) {
      const curTime = this.estimateArrivalTime(cur, this.ball.pos.x, this.ball.pos.z);
      const bestTime = this.estimateArrivalTime(bestDef, this.ball.pos.x, this.ball.pos.z);
      if (bestTime + 0.65 < curTime) {
        this.controlMgr.request(bestDef.def.id, 4, 'auto_defensive_closer');
      }
    }
  }

  /**
   * Selects best defender using predicted time-to-ball + goal-side defensive positioning
   * rather than naive raw Euclidean distance alone.
   */
  _selectBestDefender(excludePlayer) {
    const ownGoalX = -this.getAttackDir(0) * HALF_W;
    const bx = this.ball.pos.x + this.ball.vel.x * 0.25;
    const bz = this.ball.pos.z + this.ball.vel.z * 0.25;
    let best = null, bestScore = 9999;

    for (const p of this.players) {
      if (p.teamIndex !== 0 || p.isGK || p.redCard || p === excludePlayer) continue;
      const tBall = this.estimateArrivalTime(p, bx, bz);
      // Goal-side bonus: prefer defender between ball and own goal
      const ballGoalDist = Math.abs(bx - ownGoalX);
      const pGoalDist = Math.abs(p.x - ownGoalX);
      const goalSidePenalty = pGoalDist > ballGoalDist + 2.0 ? 0.55 : 0;
      const score = tBall + goalSidePenalty;
      if (score < bestScore) { bestScore = score; best = p; }
    }
    return best;
  }

  /**
   * Two-phase momentum + turning + sprint arrival time estimator
   * (adapted from GameplayFootball / Google Research Football concepts).
   */
  estimateArrivalTime(p, tx, tz, useSprint = true) {
    const dx = tx - p.x, dz = tz - p.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.45) return 0;

    const dirX = dx / dist, dirZ = dz / dist;
    const curSpd = Math.hypot(p.vx, p.vz);
    const vAlong = p.vx * dirX + p.vz * dirZ;
    const maxSpd = p.getMaxSpeed(useSprint, false, false);

    // Turning penalty when player is facing or moving opposite to target
    const facingDot = Math.sin(p.rotY) * dirX + Math.cos(p.rotY) * dirZ;
    const turnPenalty = (1 - Math.max(-1, Math.min(1, facingDot))) * (0.14 - (p.def.attributes.agility / 100) * 0.05);

    // Momentum braking penalty if moving away from target
    const brakePenalty = vAlong < 0 ? (-vAlong / 12) : 0;
    const effSpeed = Math.max(3.5, Math.min(maxSpd, (Math.max(0, vAlong) + maxSpd * 2.2) / 3.2));
    return turnPenalty + brakePenalty + (dist - 0.35) / effSpeed;
  }

  /**
   * P1: Persistent Auto-Receiving ("Ball Gravity") state machine.
   * Predicts authoritative ball trajectory (3.5s) and computes earliest reachable interception
   * point (or projected resting point if pass is underhit). Never magnetizes the ball!
   */
  _updatePendingPassState() {
    const pp = this.pendingPass;
    if (!pp) return;
    const rec = this.getPlayerById(pp.receiverId);
    if (!rec || rec.redCard || this.ballOwnerId !== null) {
      this._clearPendingPass(this.ballOwnerId === pp.receiverId ? 'COMPLETED' : 'CANCELLED');
      return;
    }

    // Timeout safety (5.5s max)
    if (this.simTime - pp.committedAt > 5.5) {
      this._clearPendingPass('CANCELLED');
      return;
    }

    const traj = this.ball.predictTrajectory(3.5, 1 / 30);
    let chosen = null;
    let bestRecTime = 999;

    // Sample earliest feasible interception point where player arrives <= ball arrival + margin
    for (let i = 1; i < traj.length; i++) {
      const pt = traj[i];
      if (pt.y > 1.85) continue; // Wait until lofted ball descends to controllable height
      const tRec = this.estimateArrivalTime(rec, pt.x, pt.z, true);
      if (tRec <= pt.t + 0.14) {
        chosen = pt;
        bestRecTime = tRec;
        break;
      }
    }

    // Fallback: if no early point found (e.g. fast or underhit ball), run to projected resting/end point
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
    }
  }

  /**
   * P3: Physical dribble ball updates (controlled touches ahead of player, NOT glued to feet).
   * Sprinting creates longer touches, increasing tackle vulnerability.
   */
  _updateDribbleBall(o) {
    if (o.isGK && o.gkState === 'HOLDING_BALL') {
      // Attach to goalkeeper hands in front of chest while holding
      const fx = Math.sin(o.rotY), fz = Math.cos(o.rotY);
      this.ball.pos.x = o.x + fx * 0.42;
      this.ball.pos.y = 1.15;
      this.ball.pos.z = o.z + fz * 0.42;
      this.ball.vel.x = o.vx; this.ball.vel.y = 0; this.ball.vel.z = o.vz;
      return;
    }

    const fx = Math.sin(o.rotY), fz = Math.cos(o.rotY);
    const speed = Math.hypot(o.vx, o.vz);
    // Longer touch ahead when sprinting, tighter touch during close control
    const sprintStretch = speed > 6.8 ? 0.34 : 0;
    const ctrlTightness = (1 - o.def.attributes.dribbling / 100) * 0.22;
    const touchDist = 0.48 + Math.min(0.48, speed * 0.042) + sprintStretch + ctrlTightness;
    const targetX = o.x + fx * touchDist;
    const targetZ = o.z + fz * touchDist;

    // Elastic touch impulse (not hard-glued!)
    const stiffness = speed > 6.8 ? 0.30 : 0.44;
    this.ball.pos.x += (targetX - this.ball.pos.x) * stiffness;
    this.ball.pos.z += (targetZ - this.ball.pos.z) * stiffness;
    this.ball.pos.y = BALL_R;
    this.ball.vel.x = o.vx;
    this.ball.vel.y = 0;
    this.ball.vel.z = o.vz;
    this.ball.spin.x = o.vz / BALL_R;
    this.ball.spin.z = -o.vx / BALL_R;

    if (speed > 2.0) {
      o.dribbleTouchTimer += FIXED_DT * speed;
      if (o.dribbleTouchTimer > 2.4) {
        o.dribbleTouchTimer = 0;
        if (this.audio && o.def.id === this.controlledPlayerId) this.audio.playFootstep();
      }
    }
  }

  /**
   * P1: Realistic First Touch & One-Touch Execution upon physical outfield contact.
   */
  _resolveOutfieldBallContact(p) {
    const ballSpeed = Math.hypot(this.ball.vel.x, this.ball.vel.y, this.ball.vel.z);
    const isIntendedReceiver = this.passReceiverId === p.def.id;
    const wasOpponentPass = this.ball.lastTouchTeam !== p.teamIndex;

    // 1. Check buffered one-touch pass/shot for human receiver!
    if (p.def.id === this.controlledPlayerId && this.bufferedAction && this.simTime <= this.bufferedAction.expiresAt) {
      const buf = this.bufferedAction;
      this.bufferedAction = null;
      this._clearPendingPass('COMPLETED');
      this._setBallOwner(p);
      this._executePlayerAction(p, buf.action, buf.aimDir);
      return;
    }

    // 2. Evaluate first-touch control quality (attributes, ball speed, height, pressure)
    const ctrl = p.def.attributes.ballControl / 100;
    const nearestOpp = this._findNearestPlayer(1 - p.teamIndex, p.x, p.z, false);
    const pressure = nearestOpp ? Math.max(0, 1 - Math.hypot(nearestOpp.x - p.x, nearestOpp.z - p.z) / 3.0) : 0;
    const maxCleanSpeed = (isIntendedReceiver ? 23 : 16) + ctrl * 11 - pressure * 4;

    if (ballSpeed <= maxCleanSpeed && this.ball.pos.y < 1.55) {
      // Clean reception! Cushion ball & restore full manual control
      if (wasOpponentPass && this.pendingPass) {
        // Opponent intercepted the pass!
        this._clearPendingPass('CANCELLED');
        this.ball.lastCollisionEvent = 'defender_interception';
      } else if (isIntendedReceiver) {
        this._clearPendingPass('COMPLETED');
        this.stats.passesCompleted[p.teamIndex]++;
        this.ball.lastCollisionEvent = 'clean_reception';
      } else {
        this._clearPendingPass('CANCELLED');
        this.ball.lastCollisionEvent = 'ball_control';
      }

      this._setBallOwner(p);
      // Cushion velocity smoothly (redirect slightly toward player facing)
      const fx = Math.sin(p.rotY), fz = Math.cos(p.rotY);
      const playerSpd = Math.hypot(p.vx, p.vz);
      if (playerSpd > 6.5 && ballSpeed > 14 && ctrl < 0.85) {
        // Heavy touch when sprinting into a hard pass with lower control
        this.ball.pos.x = p.x + fx * 1.15;
        this.ball.pos.z = p.z + fz * 1.15;
      }
      this.ball.vel.x *= 0.20; this.ball.vel.y = 0; this.ball.vel.z *= 0.20;
      this.ball.spin.x = 0; this.ball.spin.y = 0; this.ball.spin.z = 0;
      p.setAnim(this.ball.pos.y > 0.9 ? 'header' : 'receive', 0.20);
      if (p.teamIndex === 0) this.controlledPlayerId = p.def.id;
    } else {
      // Hard deflection / rebound off body
      const dx = this.ball.pos.x - p.x, dz = this.ball.pos.z - p.z;
      const d = Math.max(0.01, Math.hypot(dx, dz));
      this.ball.vel.x = this.ball.vel.x * -0.32 + (dx / d) * (5 + ballSpeed * 0.18);
      this.ball.vel.z = this.ball.vel.z * -0.32 + (dz / d) * (5 + ballSpeed * 0.18);
      this.ball.vel.y = Math.max(1.8, this.ball.vel.y * 0.45);
      this.ball.kickCooldown = 0.18;
      this.ball.lastTouchTeam = p.teamIndex;
      this.ball.lastTouchPlayerId = p.def.id;
      this.ball.lastCollisionEvent = 'body_deflection';
      this._clearPendingPass('CANCELLED');
      if (this.audio) this.audio.playKick(0.45);
    }
  }

  /**
   * P2: Resolve physical Goalkeeper save contact (Catch vs Parry).
   */
  _resolveGKContact(gk, hit) {
    this._clearPendingPass('CANCELLED');
    const ballSpeed = Math.hypot(this.ball.vel.x, this.ball.vel.y, this.ball.vel.z);
    const isOpponentShot = this.ball.lastTouchTeam !== gk.teamIndex;
    const gkSkill = (gk.def.attributes.gkReflexes + gk.def.attributes.gkPositioning) / 200;

    // Catch vs Parry based on shot speed, height, and GK attributes
    const lateralAlign = Math.abs(this.ball.pos.z - gk.z);
    const canCatch = ballSpeed < (12.0 + gkSkill * 6.5) && lateralAlign < 0.72 && this.ball.pos.y < 1.90;

    if (canCatch) {
      this._setBallOwner(gk);
      this.ball.vel.x = 0; this.ball.vel.y = 0; this.ball.vel.z = 0;
      this.ball.spin.x = 0; this.ball.spin.y = 0; this.ball.spin.z = 0;
      gk.gkState = 'HOLDING_BALL';
      gk.gkHoldTimer = gk.teamIndex === 0 ? 3.2 : 1.1; // Human gets time to distribute manually
      gk.gkDivePlan = null;
      gk.setAnim('gk_catch', 0.42);
      this.ball.lastCollisionEvent = 'gk_catch';
      if (isOpponentShot && gk.onSave) gk.onSave();
      // P0/Regression: Home GK becomes controllable when securely holding the ball
      if (gk.teamIndex === 0) this.controlledPlayerId = gk.def.id;
    } else {
      // Physical parry rebound away from goal mouth (remains live and playable!)
      const pushDir = this.getAttackDir(gk.teamIndex);
      const sidePush = (this.ball.pos.z >= gk.z ? 1 : -1) * (4.5 + Math.random() * 4.0);
      this.ball.ownerId = null;
      this.ballOwnerId = null;
      this.ball.vel.x = pushDir * (6.5 + Math.min(8, ballSpeed * 0.30));
      this.ball.vel.y = 2.6 + Math.random() * 2.2;
      this.ball.vel.z = sidePush;
      this.ball.spin.x = 0; this.ball.spin.y = (Math.random() - 0.5) * 6; this.ball.spin.z = 0;
      this.ball.kickCooldown = 0.24;
      this.ball.lastTouchTeam = gk.teamIndex;
      this.ball.lastTouchPlayerId = gk.def.id;
      this.ball.lastKickerId = gk.def.id;
      gk.gkState = 'RECOVERING';
      gk.gkRecoveryTimer = 0.65;
      gk.gkDivePlan = null;
      this.ball.lastCollisionEvent = 'gk_parry';
      if (isOpponentShot && gk.onSave) gk.onSave();
      if (this.audio) this.audio.playKick(0.55);
    }
  }

  _recordReplayFrame() {
    this.replayBuffer.push({
      t: this.simTime,
      ballPos: [this.ball.pos.x, this.ball.pos.y, this.ball.pos.z],
      ballSpin: [this.ball.spin.x, this.ball.spin.y, this.ball.spin.z],
      players: this.players.map(p => ({
        x: p.x, y: p.y, z: p.z, rotY: p.rotY, anim: p.animState, animPhase: p.animPhase
      })),
    });
    if (this.replayBuffer.length > 260) this.replayBuffer.shift();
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
    if (!p) return;

    if (action.type === 'switch_player') {
      this.controlMgr.cycleManualDefender();
      return;
    }

    if (action.type === 'dir_switch') {
      const best = this._findDirectionalTeammate(p, action.dir);
      if (best) this.controlMgr.request(best.def.id, 1, 'manual_dir_switch');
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

    if (action.type === 'skill_move' && this.ballOwnerId === p.def.id) {
      const dx = action.dir.mag > 0 ? action.dir.x : Math.sin(p.rotY);
      const dz = action.dir.mag > 0 ? action.dir.z : Math.cos(p.rotY);
      const burst = 1.12 + (p.def.attributes.dribbling / 100) * 0.42;
      p.vx = dx * 8.8 * burst;
      p.vz = dz * 8.8 * burst;
      p.rotY = Math.atan2(dx, dz);
      p.setAnim('dribble', 0.28);
      if (this.audio) this.audio.playFootstep();
      return;
    }

    if (action.type === 'standing_tackle' || action.type === 'slide_tackle') {
      this._attemptTackle(p, action.type === 'slide_tackle');
      return;
    }

    // Attacking action: execute now if we own ball (or ball is within 1.4m), else buffer for one-touch!
    const distBall = Math.hypot(this.ball.pos.x - p.x, this.ball.pos.z - p.z);
    if (this.ballOwnerId === p.def.id || (!this.ballOwnerId && distBall < 1.45 && this.ball.pos.y < 2.1)) {
      this._executePlayerAction(p, action, moveVec);
    } else if (this.pendingPass && this.pendingPass.receiverId === p.def.id) {
      // One-touch input buffering (valid up to 0.45s before reception)
      this.bufferedAction = { action, aimDir: { ...moveVec }, expiresAt: this.simTime + 0.45 };
    }
  }

  /**
   * P1 & P3: Human Player Movement with Auto-Receive Blending (78% interception / 22% manual)
   * and realistic acceleration, deceleration, momentum & turning inertia.
   */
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
    let mx = input ? input.move.x : 0;
    let mz = input ? input.move.z : 0;
    let sprinting = !!(input && input.sprint && p.stamina > 6);

    // P1: AUTO-RECEIVING ("Ball Gravity" — assisted player movement toward predicted interception)
    const isReceiving = !hasBall && this.pendingPass && this.pendingPass.receiverId === p.def.id && this.pendingPass.interception;
    if (isReceiving) {
      const ip = this.pendingPass.interception;
      const dx = ip.x - p.x, dz = ip.z - p.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.25) {
        const gx = dx / dist, gz = dz / dist;
        // Blend ~78% predicted interception guidance + ~22% player directional input
        const bx = gx * 0.78 + mx * 0.22;
        const bz = gz * 0.78 + mz * 0.22;
        const blen = Math.hypot(bx, bz);
        mx = blen > 0.01 ? bx / blen : gx;
        mz = blen > 0.01 ? bz / blen : gz;
        if (dist > 2.2) sprinting = true;
      } else {
        // Arrived at interception spot: decelerate & face incoming ball
        mx *= 0.25; mz *= 0.25;
        p.rotY = this._lerpAngle(p.rotY, Math.atan2(this.ball.pos.x - p.x, this.ball.pos.z - p.z), 0.28);
      }
    } else if (!hasBall && input && input.sprintPressure) {
      // Sprint pressure (D + E while defending)
      const dx = this.ball.pos.x - p.x, dz = this.ball.pos.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d > 0.3) { mx = dx / d; mz = dz / d; sprinting = true; }
      if (d < 1.25 && p.tackleCooldown <= 0) this._attemptTackle(p, false);
    }

    const maxSpd = p.getMaxSpeed(sprinting, hasBall, input && (input.closeControl || (input.jockey && !input.fastJockey)));
    const baseAccel = 14 + (p.def.attributes.acceleration / 100) * 12;
    const decel = 19;

    if (Math.hypot(mx, mz) > 0.05) {
      // Physical momentum inertia: reversing direction at high speed brakes before accelerating
      const curSpd = Math.hypot(p.vx, p.vz);
      let inertiaFactor = 1.0;
      if (curSpd > 3.0) {
        const align = (p.vx * mx + p.vz * mz) / curSpd;
        if (align < 0) inertiaFactor = 0.55 + (p.def.attributes.agility / 100) * 0.25;
      }

      const tvx = mx * maxSpd, tvz = mz * maxSpd;
      const stepAccel = baseAccel * inertiaFactor * FIXED_DT;
      p.vx += (tvx - p.vx) * Math.min(1, stepAccel);
      p.vz += (tvz - p.vz) * Math.min(1, stepAccel);

      const targetAngle = Math.atan2(mx, mz);
      const turnRate = (6.0 + (p.def.attributes.agility / 100) * 5.2) * FIXED_DT;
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
      if (speed < 0.4) p.animState = 'idle';
      else if (hasBall) p.animState = 'dribble';
      else if (speed > 7.1) p.animState = 'sprint';
      else if (speed > 3.6) p.animState = 'jog';
      else p.animState = 'walk';
    }
  }

  /**
   * P1: FC Online / Open Soccer Assisted Pass Target Selection Pipeline.
   * Separate short-pass, through-ball, and long-pass targeting.
   * Strongly prioritizes nearest aligned viable teammate in a narrow cone before expanding.
   */
  selectAssistedReceiver(passer, aimX, aimZ, passType, power) {
    const isThrough = passType === 'through_ball' || passType === 'lofted_through';
    const isLong = passType === 'lofted_pass' || passType === 'lofted_through';
    const attackDir = this.getAttackDir(passer.teamIndex);
    const maxDist = isLong ? 62 : (isThrough ? 44 : 34);
    const idealDist = isLong ? (22 + power * 30) : (isThrough ? (12 + power * 24) : (8 + power * 18));

    const evaluateCone = (minDot) => {
      const scored = [];
      for (const t of this.players) {
        if (t.teamIndex !== passer.teamIndex || t === passer || t.redCard) continue;
        // Never pick GK for an ordinary attacking through ball
        if (isThrough && t.isGK && (t.x - passer.x) * attackDir <= 0) continue;

        const dx = t.x - passer.x, dz = t.z - passer.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 2.2 || dist > maxDist) continue;

        const dot = (dx / dist) * aimX + (dz / dist) * aimZ;
        if (dot < minDot) continue;

        // Evaluate defender interception risk along passing lane
        let laneRisk = 0;
        for (const opp of this.players) {
          if (opp.teamIndex === passer.teamIndex || opp.redCard) continue;
          const ox = opp.x - passer.x, oz = opp.z - passer.z;
          const proj = (ox * dx + oz * dz) / (dist * dist);
          if (proj > 0.08 && proj < 0.92) {
            const perp = Math.abs(ox * (-dz / dist) + oz * (dx / dist));
            if (perp < 2.8) laneRisk += (2.8 - perp) / 2.8;
          }
        }

        // Strongly prioritize NEAREST strongly aligned teammate (prevents skipping nearby teammate for distant striker!)
        const angleScore = Math.pow(Math.max(0, dot), 2.2) * 5.2;
        const nearPriority = isLong
          ? -Math.abs(dist - idealDist) * 0.055
          : -(dist * 0.145) - Math.abs(dist - Math.min(dist, idealDist)) * 0.03;
        const forwardBonus = isThrough ? Math.max(0, (t.x - passer.x) * attackDir) * 0.04 : 0;
        const score = angleScore + nearPriority + forwardBonus - laneRisk * 1.45;

        scored.push({ player: t, dist: +dist.toFixed(1), dot: +dot.toFixed(2), laneRisk: +laneRisk.toFixed(2), score: +score.toFixed(2) });
      }
      scored.sort((a, b) => b.score - a.score);
      return scored;
    };

    // Stage 1: Narrow cone (±34°, cos = 0.83) — picks nearest strongly aligned teammate!
    let candidates = evaluateCone(0.83);
    // Stage 2: Medium cone (±55°, cos = 0.57) if no narrow-cone candidate
    if (candidates.length === 0) candidates = evaluateCone(0.57);
    // Stage 3: Wide fallback cone (±78°, cos = 0.20)
    if (candidates.length === 0) candidates = evaluateCone(0.20);

    if (passer.teamIndex === 0) {
      this.lastPassCandidates = candidates.slice(0, 4);
    }
    return candidates.length > 0 ? candidates[0].player : null;
  }

  _executePlayerAction(p, action, aimInput) {
    const a = p.def.attributes;
    const attackDir = this.getAttackDir(p.teamIndex);

    // Camera-relative world-space aim direction (fallback to facing or last meaningful movement)
    let dirX = Math.sin(p.rotY), dirZ = Math.cos(p.rotY);
    if (aimInput && aimInput.mag > 0.05) {
      dirX = aimInput.x; dirZ = aimInput.z;
    } else if (p.teamIndex === 0 && aimInput && (Math.abs(aimInput.lastX) > 0.05 || Math.abs(aimInput.lastZ) > 0.05) && Math.hypot(p.vx, p.vz) < 0.5) {
      // Keep facing direction primarily; use lastMoveDir if facing is neutral
    }
    const dLen = Math.hypot(dirX, dirZ) || 1;
    dirX /= dLen; dirZ /= dLen;

    const power = Math.max(0.18, Math.min(1, action.power || 0.52));
    const isHeader = this.ball.pos.y > 1.35;
    if (p.isGK && p.gkState === 'HOLDING_BALL') {
      p.gkState = 'DISTRIBUTING';
      this.ball.pos.y = 0.55;
    }

    // ==================== 1. ASSISTED PASSING (S, W, A, Q+S, Q+W) ====================
    if (action.type === 'short_pass' || action.type === 'one_two_pass' || action.type === 'through_ball' || action.type === 'lofted_through' || action.type === 'lofted_pass') {
      const isThrough = action.type === 'through_ball' || action.type === 'lofted_through';
      const isLofted = action.type === 'lofted_pass' || action.type === 'lofted_through';

      const target = this.selectAssistedReceiver(p, dirX, dirZ, action.type, power);
      let tx, tz;

      if (target) {
        if (this._isPlayerOffside(target, p)) {
          this._callOffside(p.teamIndex, target);
          return;
        }
        if (isThrough) {
          // Lead into reachable attacking space ahead of runner!
          const runDirX = Math.hypot(target.vx, target.vz) > 1.2 ? target.vx / Math.hypot(target.vx, target.vz) : attackDir;
          const runDirZ = Math.hypot(target.vx, target.vz) > 1.2 ? target.vz / Math.hypot(target.vx, target.vz) : 0;
          const leadDist = Math.min(14, 4.2 + power * 8.5);
          // Blend runner's direction with attacking goal direction
          const lx = runDirX * 0.55 + attackDir * 0.45;
          const lz = runDirZ * 0.55;
          const lLen = Math.hypot(lx, lz) || 1;
          tx = target.x + (lx / lLen) * leadDist;
          tz = target.z + (lz / lLen) * leadDist;
          // Keep strictly inside pitch bounds!
          tx = Math.max(-HALF_W + 4.5, Math.min(HALF_W - 4.5, tx));
          tz = Math.max(-HALF_H + 3.5, Math.min(HALF_H - 3.5, tz));
          target.runTriggerTimer = 2.6;
        } else {
          // Short/lofted pass: aim at reachable receiving spot accounting for receiver velocity
          const distNow = Math.hypot(target.x - p.x, target.z - p.z);
          const estFlight = Math.min(0.65, distNow / 18);
          tx = target.x + target.vx * estFlight * 0.65;
          tz = target.z + target.vz * estFlight * 0.65;
          tx = Math.max(-HALF_W + 2.0, Math.min(HALF_W - 2.0, tx));
          tz = Math.max(-HALF_H + 2.0, Math.min(HALF_H - 2.0, tz));
        }
      } else {
        // Deliberate directional fallback (never aimless)
        const dist = isLofted ? (18 + power * 24) : (10 + power * 14);
        tx = Math.max(-HALF_W + 3, Math.min(HALF_W - 3, p.x + dirX * dist));
        tz = Math.max(-HALF_H + 3, Math.min(HALF_H - 3, p.z + dirZ * dist));
      }

      const dx = tx - p.x, dz = tz - p.z;
      const dist = Math.max(1.5, Math.hypot(dx, dz));
      const nx = dx / dist, nz = dz / dist;

      // Physics-calibrated launch speed from distance + ground friction (prevents underhit passes!)
      let speed, vy, spinY = 0;
      if (isLofted) {
        const flightTime = Math.max(0.85, Math.min(2.1, 0.75 + dist / 26));
        vy = 0.5 * 9.81 * flightTime;
        speed = Math.min(27, (dist / flightTime) * 1.14);
        spinY = (a.curve / 100) * 14 * (dz >= 0 ? -1 : 1);
      } else {
        // Ground kinematics: v0 = sqrt(2 * a_eff * dist + v_arrive^2)
        const arriveSpd = isThrough ? 4.2 : 3.2 + power * 3.5;
        const effDecel = ROLLING_DECEL + 0.85;
        speed = Math.sqrt(2 * effDecel * dist + arriveSpd * arriveSpd);
        // Scale gently by charge power without breaking short passes
        speed = Math.max(9.5, Math.min(25.5, speed * (0.86 + power * 0.28)));
        vy = 0.22;
      }

      // Attribute-driven accuracy
      const passSkill = (isLofted ? a.longPassing : a.shortPassing) / 100;
      const errAngle = (Math.random() - 0.5) * (1 - passSkill) * 0.12;
      const fx = nx * Math.cos(errAngle) - nz * Math.sin(errAngle);
      const fz = nx * Math.sin(errAngle) + nz * Math.cos(errAngle);

      p.rotY = Math.atan2(fx, fz);
      this._setBallOwner(null);
      this.ball.kick(fx * speed, vy, fz * speed, 0, spinY, 0, p);
      this.lastKickerId = p.def.id;
      this.stats.passesAttempted[p.teamIndex]++;

      // Freeze receiver ID & transfer human control IN THE SAME SIMULATION TICK (P0!)
      if (target) {
        this.passReceiverId = target.def.id;
        this.pendingPass = {
          passerId: p.def.id,
          receiverId: target.def.id,
          type: action.type,
          state: 'TRACKING',
          passDir: { x: fx, z: fz },
          interception: { x: tx, y: BALL_R, z: tz, t: dist / Math.max(6, speed) },
          ballArrivalTime: dist / Math.max(6, speed),
          receiverArrivalTime: this.estimateArrivalTime(target, tx, tz, true),
          committedAt: this.simTime,
        };
        if (p.teamIndex === 0) {
          this.controlledPlayerId = target.def.id; // Immediate transfer, zero cursor disappearance!
          this.manualSwitchLock = 0;
        }
      } else {
        this._clearPendingPass('CANCELLED');
      }

      if (action.type === 'one_two_pass') { p.oneTwoTimer = 3.2; p.runTriggerTimer = 3.2; }
      p.setAnim(isHeader ? 'header' : (isLofted ? 'pass_long' : 'pass_short'), 0.26);
      if (this.audio) this.audio.playKick(0.35 + power * 0.42);
      return;
    }

    // ==================== 2. REBUILT SHOOTING ENGINE (P1 & P2 — 9 SHOT PROFILES + BALLISTIC SOLVER) ====================
    this._clearPendingPass('CANCELLED');
    const profile = SHOT_PROFILES[action.type] || SHOT_PROFILES.normal_shot;
    const goalX = attackDir * HALF_W;

    // Horizontal aim toward goal mouth blended with user directional input
    const aimZ = Math.max(-GOAL_W * 0.48, Math.min(GOAL_W * 0.48, dirZ * GOAL_W * 0.50));
    const dx = goalX - p.x, dz = aimZ - p.z;
    const distToGoal = Math.max(2.0, Math.hypot(dx, dz));
    const nx = dx / distToGoal, nz = dz / distToGoal;

    // Attribute, pressure, body orientation & speed accuracy spread
    const nearestDef = this._findNearestPlayer(1 - p.teamIndex, p.x, p.z, false);
    const pressure = nearestDef ? Math.max(0, 1 - Math.hypot(nearestDef.x - p.x, nearestDef.z - p.z) / 3.5) : 0;
    const facingDot = Math.sin(p.rotY) * nx + Math.cos(p.rotY) * nz;
    const bodyPenalty = Math.max(0, 1 - facingDot) * 0.10;
    const spread = ((1 - a.finishing / 100) * profile.accPen + pressure * 0.08 + bodyPenalty + Math.max(0, power - 0.88) * 0.16);
    const err = action.deterministic ? 0 : (Math.random() - 0.5) * spread;
    let sx = nx * Math.cos(err) - nz * Math.sin(err);
    let sz = nx * Math.sin(err) + nz * Math.cos(err);

    // Launch speed from profile + power + shotPower attribute
    const powerAttr = 0.85 + (a.shotPower / 100) * 0.25;
    const horizSpd = (profile.minSpd + power * (profile.maxSpd - profile.minSpd)) * powerAttr;

    // Target height at goal line driven meaningfully by power gauge & shot profile!
    // 25% -> low (~0.55m), 50% -> mid (~1.30m), 75% -> upper (~2.00m), 95% -> top corner / over bar (~2.55-2.85m)
    const targetY = profile.minY + Math.pow(power, 1.15) * (profile.maxY - profile.minY);

    // Compute 3D spin vector (sidespin around Y; topspin/backspin around transverse horizontal axis!)
    // Transverse axis perpendicular to horizontal velocity (sx, 0, sz): tx = -sz, tz = sx
    // Check cross product: spin_transverse x v = (tx, 0, tz) x (sx, 0, sz) = (0, tz*sx - tx*sz, 0) = (0, +1, 0) UPWARD!
    // So NEGATIVE transverse spin produces UPWARD Magnus lift (backspin / rising shot),
    // and POSITIVE transverse spin produces DOWNWARD Magnus force (topspin / dipping shot)!
    const curveAttr = 0.72 + (a.curve / 100) * 0.36;
    let spinY = 0;
    if (profile.sidespin !== 0) {
      // Allow both left-curving and right-curving based on foot, aim, and attackDir!
      let curlSign;
      if (action.curlSign) {
        curlSign = action.curlSign;
      } else if (action.type === 'finesse_shot') {
        curlSign = (p.z >= 0 ? 1 : -1) * attackDir;
      } else {
        // Trivela: opposite outside-foot spin
        curlSign = (p.def.preferredFoot === 'R' ? -1 : 1) * attackDir;
      }
      spinY = curlSign * Math.abs(profile.sidespin) * curveAttr;
      // Offset initial horizontal aim slightly outside so Magnus genuinely curves the ball back toward target!
      const bendLead = -curlSign * Math.min(0.22, (distToGoal / 26) * 0.17);
      const cx = sx * Math.cos(bendLead) - sz * Math.sin(bendLead);
      const cz = sx * Math.sin(bendLead) + sz * Math.cos(bendLead);
      sx = cx; sz = cz;
    }

    const topspinMag = profile.topspin * curveAttr;
    // Note: cross((-sz, 0, sx), (sx, 0, sz)) = (0, sx^2 + sz^2, 0) = +Y (UP).
    // So for downward topspin (profile.topspin > 0), multiply transverse axis by -1!
    const spinX = sz * topspinMag;
    const spinZ = -sx * topspinMag;

    // Deterministic seeded knuckleball (ultra-low spin + smooth time-correlated vortex shedding)
    const knuckleSeed = profile.knuckle
      ? (action.seed || ((Math.abs(p.x * 13.7 + p.z * 7.3 + power * 100) % 6.283) + 0.5))
      : 0;

    // Physics-consistent ballistic solver: iteratively solves launch vy using BallPhysics.integrateSubstep
    // so the ball actually reaches targetY at goalX under exact SI gravity + drag + Magnus!
    const solvedVy = this._solveBallisticVy(
      this.ball.pos.x, this.ball.pos.y, this.ball.pos.z,
      sx * horizSpd, sz * horizSpd,
      spinX, spinY, spinZ, knuckleSeed,
      goalX, attackDir, targetY, action.type === 'chip_shot'
    );

    p.rotY = Math.atan2(sx, sz);
    this._setBallOwner(null);
    this.ball.kick(sx * horizSpd, solvedVy, sz * horizSpd, spinX, spinY, spinZ, p, knuckleSeed);
    this.lastKickerId = p.def.id;
    this.stats.shots[p.teamIndex]++;
    if (Math.abs(aimZ) < GOAL_W * 0.48 && targetY <= GOAL_H + 0.15) this.stats.shotsOnTarget[p.teamIndex]++;

    const launchElevDeg = +(Math.atan2(solvedVy, horizSpd) * 180 / Math.PI).toFixed(1);
    this.ball.lastShotTelemetry = {
      type: action.type, label: profile.label, power: +(power * 100).toFixed(0),
      speed: +Math.hypot(sx * horizSpd, solvedVy, sz * horizSpd).toFixed(1),
      elevDeg: launchElevDeg, targetY: +targetY.toFixed(2),
      spinY: +spinY.toFixed(1), topspin: +topspinMag.toFixed(1), knuckleSeed: +knuckleSeed.toFixed(2),
    };

    p.setAnim(isHeader ? 'header' : profile.anim, 0.34 + profile.prep);
    if (this.audio) this.audio.playKick(Math.min(1, 0.55 + power * 0.45 + (action.type === 'power_shot' ? 0.2 : 0)));
  }

  /**
   * Physics-consistent bisection solver using BallPhysics.integrateSubstep directly.
   * Guarantees shot elevation matches live flight physics (gravity + drag + topspin/backspin Magnus).
   */
  _solveBallisticVy(x0, y0, z0, vx, vz, sx, sy, sz, knuckleSeed, goalX, attackDir, targetY, isChip) {
    let lo = isChip ? 7.5 : 0.4;
    let hi = isChip ? 16.5 : 15.5;
    let bestVy = (lo + hi) * 0.5;

    for (let iter = 0; iter < 8; iter++) {
      const mid = (lo + hi) * 0.5;
      const st = { x: x0, y: y0, z: z0, vx, vy: mid, vz, sx, sy, sz, knuckleSeed, ft: 0 };
      let yAtGoal = 0.11;
      let peakY = y0;
      for (let step = 0; step < 110; step++) {
        BallPhysics.integrateSubstep(st, 1 / 60);
        if (st.y > peakY) peakY = st.y;
        if ((attackDir > 0 && st.x >= goalX) || (attackDir < 0 && st.x <= goalX)) {
          yAtGoal = st.y;
          break;
        }
      }
      bestVy = mid;
      // For chip shots, ensure high clearing apex (~targetY + 1.2m) and descent into goal
      const metric = isChip ? peakY : yAtGoal;
      const desired = isChip ? (targetY + 1.2) : targetY;
      if (metric < desired) lo = mid;
      else hi = mid;
    }
    return bestVy;
  }

  _attemptTackle(defender, isSlide) {
    if (defender.tackleCooldown > 0 || defender.stunTimer > 0) return;
    defender.tackleCooldown = isSlide ? 1.05 : 0.52;

    const fx = Math.sin(defender.rotY), fz = Math.cos(defender.rotY);
    if (isSlide) {
      defender.slideTimer = 0.40;
      defender.slideDir = { x: fx, z: fz };
      defender.setAnim('slide', 0.50);
    } else {
      defender.setAnim('tackle', 0.30);
    }

    const owner = this.ballOwner;
    if (!owner || owner.teamIndex === defender.teamIndex) return;

    // Require legitimate physical contact distance to ball/carrier!
    const distBall = Math.hypot(this.ball.pos.x - defender.x, this.ball.pos.z - defender.z);
    const reach = isSlide ? 2.15 : 1.45;
    if (distBall > reach) return;

    const skill = (isSlide ? defender.def.attributes.slidingTackle : defender.def.attributes.standingTackle) / 100;
    const ownerBal = (owner.def.attributes.balance + owner.def.attributes.strength) / 200;
    const fromBehind = (fx * Math.sin(owner.rotY) + fz * Math.cos(owner.rotY)) > 0.55;

    const foulProb = isSlide ? (fromBehind ? 0.40 : 0.15) * (1.2 - skill) : 0.04 * (1.2 - skill);
    if (Math.random() < foulProb && this.mode === 'match') {
      this._callFoul(defender, owner, isSlide && fromBehind);
      return;
    }

    if (Math.random() < 0.62 + (skill - ownerBal) * 0.40) {
      this.stats.tackles[defender.teamIndex]++;
      this._clearPendingPass('CANCELLED');
      owner.stunTimer = 0.45;
      owner.setAnim('fall', 0.45);
      // Physical displacement: slide tackle knocks ball loose forward; standing tackle wins clean control
      if (isSlide) {
        this._setBallOwner(null);
        this.ball.kick(fx * 9.5, 0.8, fz * 9.5, 0, 0, 0, defender);
        this.ball.lastCollisionEvent = 'slide_tackle_displace';
      } else {
        this._setBallOwner(defender);
        this.ball.lastCollisionEvent = 'standing_tackle_win';
      }
      if (defender.teamIndex === 0) this.controlledPlayerId = defender.def.id;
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
    const dir = this.getAttackDir(passer.teamIndex);
    if (receiver.x * dir <= 0) return false;
    if ((receiver.x - passer.x) * dir <= 0.8) return false;
    const oppXs = this.players
      .filter(o => o.teamIndex !== passer.teamIndex && !o.redCard)
      .map(o => o.x * dir)
      .sort((a, b) => b - a);
    const secondLastDef = oppXs.length >= 2 ? oppXs[1] : HALF_W;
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
    this._clearPendingPass('CANCELLED');
    this.stats.goals[scoringTeam]++;
    const scorer = this.getPlayerById(this.ball.lastTouchPlayerId) || this._findBestStriker(scoringTeam);
    this.lastScorerId = scorer ? scorer.def.id : null;
    this.phase = 'goal_celebration';
    this.phaseTimer = 2.4;
    if (this.audio) { this.audio.playWhistle(false); this.audio.playGoalRoar(); }
    const mins = Math.floor(this.matchClockSec / 60) + 1;
    const team = scoringTeam === 0 ? this.homeTeam : this.awayTeam;
    this._showBanner('GOAL!', `${team.name} · ${scorer ? scorer.def.name : ''} ${mins}'`, 2.6);
    this._notifyPhase();
  }

  _onOutOfBounds(type) {
    if (this.phase !== 'playing') return;
    this._clearPendingPass('CANCELLED');
    if (this.audio) this.audio.playWhistle(false);
    const awardingTeam = 1 - this.ball.lastTouchTeam;

    if (type === 'sideline') {
      this.phase = 'throw_in';
      this.setPieceTeam = awardingTeam;
      this.setPiecePos = {
        x: Math.max(-HALF_W + 1, Math.min(HALF_W - 1, this.ball.pos.x)),
        z: Math.sign(this.ball.pos.z) * (HALF_H - 0.3),
      };
      const taker = this._findNearestPlayer(awardingTeam, this.setPiecePos.x, this.setPiecePos.z, true);
      this.setPieceTakerId = taker ? taker.def.id : null;
      this._showBanner('THROW-IN', (awardingTeam === 0 ? this.homeTeam : this.awayTeam).name, 1.5);
    } else {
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
    }
    this.phaseTimer = 1.0;
    this._positionForSetPiece();
    this._notifyPhase();
  }

  _positionForSetPiece() {
    const t = this.getPlayerById(this.setPieceTakerId);
    if (!t) return;
    t.x = this.setPiecePos.x; t.z = this.setPiecePos.z;
    t.vx = 0; t.vz = 0;
    t.rotY = Math.atan2(this.getAttackDir(t.teamIndex), -Math.sign(t.z) * 0.25);

    for (const p of this.players) {
      if (p === t || p.redCard) continue;
      if (p.teamIndex !== t.teamIndex && !p.isGK) {
        const dx = p.x - t.x, dz = p.z - t.z;
        const d = Math.hypot(dx, dz);
        if (d < 9.5) {
          const nx = d > 0.1 ? dx / d : -this.getAttackDir(t.teamIndex);
          const nz = d > 0.1 ? dz / d : 0;
          p.x = t.x + nx * 9.8; p.z = t.z + nz * 9.8;
          this._clampToPitch(p);
        }
      }
    }
  }

  _findDirectionalTeammate(current, dir) {
    let best = null, bestScore = -999;
    for (const p of this.players) {
      if (p.teamIndex !== current.teamIndex || p === current || p.isGK || p.redCard) continue;
      const dx = p.x - current.x, dz = p.z - current.z;
      const d = Math.hypot(dx, dz);
      if (d < 1) continue;
      const dot = (dx / d) * dir.x + (dz / d) * dir.z;
      if (dot > 0.3) {
        const sc = dot * 2.4 - d * 0.035;
        if (sc > bestScore) { bestScore = sc; best = p; }
      }
    }
    return best || this._selectBestDefender(current);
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

  _resolvePlayerCollisions() {
    const minDist = 0.86;
    for (let i = 0; i < this.players.length; i++) {
      const a = this.players[i];
      if (a.redCard) continue;
      for (let j = i + 1; j < this.players.length; j++) {
        const b = this.players[j];
        if (b.redCard) continue;
        const dx = b.x - a.x, dz = b.z - a.z;
        const d = Math.hypot(dx, dz);
        if (d < minDist && d > 0.0001) {
          const push = (minDist - d) * 0.5;
          const nx = dx / d, nz = dz / d;
          a.x -= nx * push; a.z -= nz * push;
          b.x += nx * push; b.z += nz * push;
        }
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

  // Repeatable Training Drills (Section 15)
  loadTrainingScenario(drill) {
    this.phase = 'playing';
    this._clearPendingPass('CANCELLED');
    this.bufferedAction = null;
    this.half = 1;

    // Reset all players out of the way cleanly first
    for (const p of this.players) {
      p.vx = 0; p.vz = 0; p.animLock = 0; p.animState = 'idle'; p.stunTimer = 0;
      if (p.isGK) {
        p.x = -this.getAttackDir(p.teamIndex) * (HALF_W - 2.2); p.z = 0;
        p.gkState = 'POSITIONING'; p.gkDivePlan = null; p.gkRecoveryTimer = 0;
      }
    }

    const passer = this.players[6];   // LCM
    const nearMate = this.players[7]; // RCM
    const farMate = this.players[9];  // ST
    const wingMate = this.players[8]; // LW
    const awayGK = this.players.find(p => p.teamIndex === 1 && p.isGK);

    if (drill === 'short_pass') {
      passer.x = -6; passer.z = 0; passer.rotY = Math.PI / 2;
      nearMate.x = 5; nearMate.z = 0.5;
      farMate.x = 24; farMate.z = 0.5;
      this.controlledPlayerId = passer.def.id;
      this._setBallOwner(passer);
      this.ball.pos.x = -5.4; this.ball.pos.y = BALL_R; this.ball.pos.z = 0;
      this._showBanner('DRILL 1: SHORT PASS', 'Press S + Right Arrow -> selects nearby teammate (11m)', 2.4);
    } else if (drill === 'through_ball') {
      passer.x = 2; passer.z = 4; passer.rotY = Math.PI / 2;
      farMate.x = 14; farMate.z = 1; farMate.vx = 4.5;
      wingMate.x = 12; wingMate.z = -12;
      this.controlledPlayerId = passer.def.id;
      this._setBallOwner(passer);
      this.ball.pos.x = 2.6; this.ball.pos.y = BALL_R; this.ball.pos.z = 4;
      this._showBanner('DRILL 2: THROUGH BALL', 'Press W + Right Arrow -> leads runner into space', 2.4);
    } else if (drill === 'auto_receive') {
      passer.x = -12; passer.z = 0; passer.rotY = Math.PI / 2;
      nearMate.x = 4; nearMate.z = 5;
      this.controlledPlayerId = passer.def.id;
      this._setBallOwner(passer);
      this.ball.pos.x = -11.4; this.ball.pos.y = BALL_R; this.ball.pos.z = 0;
      this._executePlayerAction(passer, { type: 'short_pass', power: 0.45 }, { x: 0.95, z: 0.3 });
      this._showBanner('DRILL 3: AUTO-RECEIVE', 'Hands off! Receiver automatically intercepts pass', 2.4);
    } else if (drill === 'gk_low' || drill === 'gk_high' || drill === 'gk_chip') {
      farMate.x = drill === 'gk_chip' ? 37 : 31;
      farMate.z = drill === 'gk_high' ? 8 : (drill === 'gk_low' ? -4 : 0);
      farMate.rotY = Math.PI / 2;
      if (awayGK) { awayGK.x = drill === 'gk_chip' ? 45 : 50.5; awayGK.z = 0; }
      this.controlledPlayerId = farMate.def.id;
      this._setBallOwner(farMate);
      this.ball.pos.x = farMate.x + 0.55; this.ball.pos.y = BALL_R; this.ball.pos.z = farMate.z;
      const tip = drill === 'gk_low' ? 'Tap D for low corner shot' : (drill === 'gk_high' ? 'Hold Z+D for curved finesse shot' : 'Hold Q+D for chip over rushing GK');
      this._showBanner('DRILL 4: GK LAB', tip, 2.5);
    } else if (drill === 'shot_lab') {
      farMate.x = 30; farMate.z = 2; farMate.rotY = Math.PI / 2;
      if (awayGK) { awayGK.x = 50.5; awayGK.z = 0; }
      this.controlMgr.request(farMate.def.id, 1, 'training_shot_lab');
      this._setBallOwner(farMate);
      this.ball.pos.x = 30.55; this.ball.pos.y = BALL_R; this.ball.pos.z = 2;
      this._showBanner('DRILL 5: SHOT LAB', 'Try D, DD, Z+D, Q+D, C+D, Shift+D/Z+D/Q+D/C+D', 2.8);
    } else if (drill === 'tackle_phys') {
      const opp = this.players.find(p => p.teamIndex === 1 && !p.isGK);
      if (opp) {
        opp.x = 8; opp.z = 0; opp.rotY = -Math.PI / 2;
        this._setBallOwner(opp);
        this.ball.pos.x = 7.4; this.ball.pos.y = BALL_R; this.ball.pos.z = 0;
      }
      passer.x = 3; passer.z = 0; passer.rotY = Math.PI / 2;
      this.controlledPlayerId = passer.def.id;
      this._showBanner('DRILL 5: PHYSICAL TACKLE', 'Use C Jockey + D Standing Tackle or A Slide Tackle', 2.4);
    }
  }
}

// ============================================================================
// 6. TACTICAL FOOTBALL AI & PREDICTIVE 14-STATE GOALKEEPER AI
// ============================================================================

// Per-animation timing & physical reach metadata for synchronized GK diving (Section 9)
const GK_ANIMS = {
  CATCHING:     { anim: 'gk_catch',      duration: 0.48, prepTime: 0.06, timeToContact: 0.16, maxReachDist: 1.25, minH: 0.0, maxH: 2.15, recoveryTime: 0.25 },
  LOW_SAVE:     { anim: 'gk_dive_low',   duration: 0.72, prepTime: 0.08, timeToContact: 0.28, maxReachDist: 3.15, minH: 0.0, maxH: 1.15, recoveryTime: 0.65 },
  DIVING_LEFT:  { anim: 'gk_dive_left',  duration: 0.80, prepTime: 0.09, timeToContact: 0.32, maxReachDist: 3.55, minH: 0.35, maxH: 2.05, recoveryTime: 0.72 },
  DIVING_RIGHT: { anim: 'gk_dive_right', duration: 0.80, prepTime: 0.09, timeToContact: 0.32, maxReachDist: 3.55, minH: 0.35, maxH: 2.05, recoveryTime: 0.72 },
  HIGH_SAVE:    { anim: 'gk_dive_high',  duration: 0.86, prepTime: 0.10, timeToContact: 0.36, maxReachDist: 3.65, minH: 1.35, maxH: 2.52, recoveryTime: 0.78 },
};

class TacticalAI {
  constructor() {
    this.decisionTimers = new Map();
    this.gkTelemetry = { state: 'POSITIONING', contactPt: null, contactTime: 0, startTime: 0, animKey: 'NONE' };
  }

  getDifficultyProfile(diff) {
    if (diff === 'amateur')      return { reactionDelay: 0.18, reactionRate: 0.55, pressRadius: 12, passVision: 0.60, shotThreshold: 22, gkReachScale: 0.88 };
    if (diff === 'legend')       return { reactionDelay: 0.06, reactionRate: 1.00, pressRadius: 21, passVision: 0.96, shotThreshold: 28, gkReachScale: 1.05 };
    return /* professional */           { reactionDelay: 0.11, reactionRate: 0.80, pressRadius: 16, passVision: 0.80, shotThreshold: 25, gkReachScale: 0.97 };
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
      this._updatePredictiveGoalkeeper(p, engine, forceGKRush);
      return;
    }

    const prof = this.getDifficultyProfile(engine.difficulty);
    const ball = engine.ball;
    const attackDir = engine.getAttackDir(p.teamIndex);
    const owner = engine.ballOwner;
    const teamHasBall = owner && owner.teamIndex === p.teamIndex;
    const isOwner = owner === p;

    // Auto-receive for AI teammates when they are the intended pass receiver!
    if (engine.passReceiverId === p.def.id && engine.pendingPass && engine.pendingPass.interception) {
      const ip = engine.pendingPass.interception;
      this._steerPlayerToward(p, ip.x, ip.z, true, engine, false);
      return;
    }

    if (isOwner) {
      this._updateBallCarrierAI(p, engine, prof, attackDir);
      return;
    }

    // Formation-disciplined anchor positioning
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

    // Offside-line discipline for AI forwards
    if (teamHasBall && (p.def.role.includes('ST') || p.def.role === 'LW' || p.def.role === 'RW')) {
      const oppXs = engine.players
        .filter(o => o.teamIndex !== p.teamIndex && !o.redCard)
        .map(o => o.x * attackDir)
        .sort((a, b) => b - a);
      const offsideLine = oppXs.length >= 2 ? oppXs[1] : HALF_W;
      if (anchorX * attackDir > offsideLine - 1.2) anchorX = (offsideLine - 1.4) * attackDir;
    }

    anchorX = Math.max(-HALF_W + 4, Math.min(HALF_W - 4, anchorX));
    anchorZ = Math.max(-HALF_H + 3, Math.min(HALF_H - 3, anchorZ));

    const distBall = Math.hypot(ball.pos.x - p.x, ball.pos.z - p.z);
    const nearestMate = engine._findNearestPlayer(p.teamIndex, ball.pos.x, ball.pos.z, true);
    let targetX = anchorX, targetZ = anchorZ;
    let wantSprint = false;

    if (isSecondPress || (!teamHasBall && p === nearestMate && distBall < prof.pressRadius)) {
      targetX = ball.pos.x + ball.vel.x * 0.25;
      targetZ = ball.pos.z + ball.vel.z * 0.25;
      wantSprint = distBall > 4.5 && p.stamina > 25;
      if (owner && owner.teamIndex !== p.teamIndex && distBall < 1.45 && p.tackleCooldown <= 0) {
        if (Math.random() < 0.08 * prof.reactionRate) engine._attemptTackle(p, false);
      }
    } else if (!owner && p === nearestMate && distBall < 24) {
      targetX = ball.pos.x + ball.vel.x * 0.30;
      targetZ = ball.pos.z + ball.vel.z * 0.30;
      wantSprint = true;
    } else if (p.runTriggerTimer > 0) {
      wantSprint = true;
    }

    this._steerPlayerToward(p, targetX, targetZ, wantSprint, engine, false);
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
          power: 0.55 + Math.random() * 0.30,
        }, { x: attackDir, z: (Math.random() - 0.5) * 0.7, mag: 1 });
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

  // ==========================================================================
  // P2: PREDICTIVE 14-STATE GOALKEEPER AI (AUTHORITATIVE TRAJECTORY + LOCAL DIVE)
  // ==========================================================================
  _updatePredictiveGoalkeeper(gk, engine, forceRush) {
    const ball = engine.ball;
    const prof = this.getDifficultyProfile(engine.difficulty);
    const attackDir = engine.getAttackDir(gk.teamIndex); // +1 if GK defends -X goal, -1 if GK defends +X goal
    const ownGoalX = -attackDir * HALF_W;

    // 1. HOLDING_BALL state
    if (engine.ballOwnerId === gk.def.id) {
      gk.gkState = 'HOLDING_BALL';
      gk.vx *= 0.85; gk.vz *= 0.85;
      gk.rotY = Math.atan2(attackDir, 0);
      this._recordGKTelemetry(gk, engine);
      return;
    }

    // 2. RECOVERING state (realistic get-up delay after diving — no instant snapping!)
    if (gk.gkRecoveryTimer > 0) {
      gk.gkState = 'RECOVERING';
      gk.vx *= 0.85; gk.vz *= 0.85;
      gk.x += gk.vx * FIXED_DT; gk.z += gk.vz * FIXED_DT;
      if (gk.animLock <= 0) gk.animState = 'getup';
      this._recordGKTelemetry(gk, engine);
      return;
    }

    // 3. Active dive execution (synchronized root movement toward predicted contact point)
    if (gk.gkDivePlan && gk.gkStateTimer > 0) {
      gk.gkStateTimer -= FIXED_DT;
      const plan = gk.gkDivePlan;
      if (engine.simTime >= plan.startTime) {
        // Actively diving: translate along planned dive velocity with realistic deceleration
        const decay = gk.gkStateTimer > 0.18 ? 0.985 : 0.86;
        gk.vx *= decay; gk.vz *= decay;
        gk.x += gk.vx * FIXED_DT;
        gk.z += gk.vz * FIXED_DT;
        gk.z = Math.max(-GOAL_W * 0.65, Math.min(GOAL_W * 0.65, gk.z));
      } else {
        // SET_STEP preparatory shuffle before takeoff!
        gk.gkState = 'SET_STEP';
        this._steerPlayerToward(gk, plan.prepX, plan.prepZ, true, engine, false);
        gk.rotY = Math.atan2(ball.pos.x - gk.x, ball.pos.z - gk.z);
      }

      if (gk.gkStateTimer <= 0) {
        gk.gkRecoveryTimer = GK_ANIMS[plan.animKey].recoveryTime;
        gk.gkDivePlan = null;
        gk.gkState = 'RECOVERING';
      }
      this._recordGKTelemetry(gk, engine);
      return;
    }

    // 4. PREDICTIVE SHOT DETECTION using authoritative SI trajectory (handles curve, chips, deflections!)
    const incomingToGoal = !engine.ballOwnerId && ball.vel.x * (-attackDir) > 5.5 && Math.abs(ball.pos.x - ownGoalX) < 38;
    if (incomingToGoal) {
      const traj = ball.predictTrajectory(2.4, 1 / 60);
      let threatPt = null;

      // Find the earliest trajectory sample crossing near the GK's defensive plane or goal line
      for (let i = 1; i < traj.length; i++) {
        const pt = traj[i];
        const distFromLine = (pt.x - ownGoalX) * attackDir;
        if (distFromLine <= Math.max(0.25, Math.abs(gk.x - ownGoalX) + 0.35) && distFromLine >= -0.35) {
          if (Math.abs(pt.z) <= GOAL_W * 0.58 && pt.y <= GOAL_H + 0.45) {
            threatPt = pt;
            break;
          }
        }
      }

      if (threatPt) {
        gk.gkState = 'TRACKING_SHOT';
        // Realistic reaction delay + perception uncertainty on deceptive knuckleballs / heavy dip
        const isDeceptive = !!ball.knuckleSeed || Math.hypot(ball.spin.x, ball.spin.z) > 45;
        const reaction = prof.reactionDelay + (1 - gk.def.attributes.gkReflexes / 100) * 0.08 + (isDeceptive ? 0.09 : 0);
        const contactTime = threatPt.t;

        // Compute GK-LOCAL lateral offset (eliminates world-axis left/right bug on side switch!)
        // Facing vector is (attackDir, 0). In XZ (Y-up), GK's local RIGHT vector is (0, +attackDir)
        // Wait: cross(up=(0,1,0), forward=(attackDir,0,0)) = (0, 0, -attackDir) -> local LEFT is -attackDir in Z, local RIGHT is +attackDir in Z!
        // Let's verify: facing +X (rotY = +PI/2), looking along +X, right hand points to +Z, left hand points to -Z.
        // Facing -X (rotY = -PI/2), looking along -X, right hand points to -Z, left hand points to +Z.
        // Therefore localRightZ = attackDir! So localOffset > 0 is ALWAYS GK's RIGHT, < 0 is ALWAYS GK's LEFT!
        const localOffset = (threatPt.z - gk.z) * attackDir;
        const absLateral = Math.abs(localOffset);
        const h = threatPt.y;

        // Choose appropriate save animation key based on height & GK-local direction
        let animKey;
        if (absLateral < 0.85 && h < 2.05) animKey = 'CATCHING';
        else if (h < 0.72) animKey = 'LOW_SAVE';
        else if (h > 1.52) animKey = 'HIGH_SAVE';
        else animKey = localOffset >= 0 ? 'DIVING_RIGHT' : 'DIVING_LEFT';

        const meta = GK_ANIMS[animKey];
        const diveStartTime = engine.simTime + Math.max(reaction, contactTime - meta.timeToContact);

        // Compute physically bounded dive impulse (NEVER teleports; unreachable corner rockets will score!)
        const maxReach = meta.maxReachDist * prof.gkReachScale * (0.86 + (gk.def.attributes.gkReflexes / 100) * 0.18);
        const desiredDz = threatPt.z - gk.z;
        const clampedDz = Math.sign(desiredDz) * Math.min(Math.abs(desiredDz), maxReach);
        const diveDuration = Math.max(0.22, meta.timeToContact);
        const diveVz = clampedDz / diveDuration;
        const diveVx = Math.max(-3.5, Math.min(3.5, (threatPt.x - gk.x) * 0.6));

        gk.gkDivePlan = {
          targetX: threatPt.x,
          targetY: threatPt.y,
          targetZ: threatPt.z,
          contactTime: engine.simTime + contactTime,
          startTime: diveStartTime,
          animKey,
          localSide: localOffset >= 0 ? 1 : -1,
          prepX: gk.x,
          prepZ: gk.z + Math.sign(desiredDz) * Math.min(0.65, absLateral * 0.35),
        };
        gk.vx = diveVx;
        gk.vz = diveVz;
        gk.gkStateTimer = Math.max(0.15, (diveStartTime - engine.simTime)) + meta.duration;
        gk.gkState = animKey === 'LOW_SAVE' ? 'LOW_SAVE' : (animKey === 'HIGH_SAVE' ? 'HIGH_SAVE' : (animKey === 'CATCHING' ? 'CATCHING' : (localOffset >= 0 ? 'DIVING_RIGHT' : 'DIVING_LEFT')));

        // Trigger GK-local animation (left vs right uses localSide, never world Z!)
        const animName = animKey === 'CATCHING' ? 'gk_catch' : (localOffset >= 0 ? 'gk_dive_right' : 'gk_dive_left');
        gk.setAnim(animName, meta.duration);
        gk.rotY = Math.atan2(attackDir, 0);
        this._recordGKTelemetry(gk, engine);
        return;
      }
    }

    // 5. PRE-SHOT POSITIONING, ANGLE NARROWING & 1v1 RUSHING
    const distBallToGoal = Math.hypot(ball.pos.x - ownGoalX, ball.pos.z);
    const wideAttacker = Math.abs(ball.pos.z) > 16;

    // Never rush out blindly against wide wing attackers (prevents leaving an empty goal!)
    const centralOneOnOne = !wideAttacker && distBallToGoal < 14.5 && (!engine.ballOwner || engine.ballOwner.teamIndex !== gk.teamIndex) && Math.abs(ball.pos.z) < 10.5;
    const rush = forceRush || centralOneOnOne;

    let targetX, targetZ;
    if (rush) {
      gk.gkState = 'RUSHING';
      targetX = ball.pos.x;
      targetZ = ball.pos.z;
    } else {
      gk.gkState = distBallToGoal < 28 ? 'READY' : 'POSITIONING';
      // Bisect angle between ball and goalposts, protecting the near post appropriately
      const advance = wideAttacker ? 1.8 : Math.min(5.2, Math.max(1.5, distBallToGoal * 0.14));
      targetX = ownGoalX + attackDir * advance;
      const nearPostBias = Math.max(-GOAL_W * 0.42, Math.min(GOAL_W * 0.42, ball.pos.z * (wideAttacker ? 0.16 : 0.34)));
      targetZ = nearPostBias;
    }

    this._steerPlayerToward(gk, targetX, targetZ, rush, engine, false);
    gk.rotY = engine._lerpAngle(gk.rotY, Math.atan2(ball.pos.x - gk.x, ball.pos.z - gk.z), 0.25);
    this._recordGKTelemetry(gk, engine);
  }

  /**
   * Physical hand/body contact volume check for GK saves.
   * Only awards a save if the ball physically intersects the GK's reachable hand/body envelope!
   */
  checkGKPhysicalContact(gk, ballSt, engine) {
    if (gk.gkRecoveryTimer > 0.35) return null; // Still down on grass recovering
    const dx = ballSt.x - gk.x;
    const dz = ballSt.z - gk.z;
    const horizDist = Math.hypot(dx, dz);

    const isDiving = gk.gkDivePlan && engine.simTime >= gk.gkDivePlan.startTime;
    const animMeta = isDiving ? GK_ANIMS[gk.gkDivePlan.animKey] : GK_ANIMS.CATCHING;
    const prof = this.getDifficultyProfile(engine.difficulty);

    // Physical reach radius (hands extended during dive vs standing body)
    const reachRadius = isDiving ? (1.35 * prof.gkReachScale) : 0.85;
    const minH = isDiving ? Math.max(0, animMeta.minH - 0.25) : 0.0;
    const maxH = isDiving ? (animMeta.maxH + 0.12) : 2.15;

    if (horizDist <= reachRadius && ballSt.y >= minH && ballSt.y <= maxH) {
      return { distFromCore: horizDist, isDiving };
    }
    return null;
  }

  _recordGKTelemetry(gk, engine) {
    // Record Away GK telemetry (the keeper the human shoots at) for the F9 Debug Overlay
    if (gk.teamIndex === 1) {
      this.gkTelemetry = {
        state: gk.gkState,
        contactPt: gk.gkDivePlan ? { x: gk.gkDivePlan.targetX, y: gk.gkDivePlan.targetY, z: gk.gkDivePlan.targetZ } : null,
        contactTime: gk.gkDivePlan ? Math.max(0, gk.gkDivePlan.contactTime - engine.simTime) : 0,
        startTime: gk.gkDivePlan ? Math.max(0, gk.gkDivePlan.startTime - engine.simTime) : 0,
        animKey: gk.gkDivePlan ? gk.gkDivePlan.animKey : 'NONE',
      };
    }
  }

  _steerPlayerToward(p, tx, tz, sprint, engine, hasBall) {
    const dx = tx - p.x, dz = tz - p.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 0.45) {
      const nx = dx / dist, nz = dz / dist;
      const maxSpd = p.getMaxSpeed(sprint, hasBall, false) * (sprint ? 1.0 : 0.76);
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
// 7. SCULPTED ARTICULATED HUMANOID 3D FOOTBALLER RIG & ANIMATION BLENDING (P5)
// ============================================================================
function createJerseyTexture(primaryHex, secondaryHex, number, isGK, shortName) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 256;
  const ctx = c.getContext('2d');
  const pCol = '#' + primaryHex.toString(16).padStart(6, '0');
  const sCol = '#' + secondaryHex.toString(16).padStart(6, '0');

  ctx.fillStyle = pCol;
  ctx.fillRect(0, 0, 256, 256);

  // Subtle athletic fabric weave & side mesh panels
  ctx.fillStyle = 'rgba(0,0,0,0.06)';
  for (let y = 0; y < 256; y += 4) ctx.fillRect(0, y, 256, 1);

  if (!isGK) {
    // Collar & shoulder accent stripes
    ctx.fillStyle = sCol;
    ctx.fillRect(0, 0, 256, 24);
    ctx.globalAlpha = 0.22;
    for (let x = 18; x < 256; x += 48) ctx.fillRect(x, 24, 16, 232);
    ctx.globalAlpha = 1;
  } else {
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fillRect(0, 0, 256, 24);
  }

  // Crisp back shirt number + subtle club code bar
  const lum = ((primaryHex >> 16) & 255) * 0.299 + ((primaryHex >> 8) & 255) * 0.587 + (primaryHex & 255) * 0.114;
  ctx.fillStyle = lum > 155 ? '#0f172a' : '#f8fafc';
  ctx.font = '900 104px Inter, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(number), 128, 148);

  if (shortName) {
    ctx.font = '800 22px Inter, Arial, sans-serif';
    ctx.fillText(shortName, 128, 66);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.encoding = THREE.sRGBEncoding;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

class HumanoidRig {
  constructor(simPlayer, teamDef, sharedGeos) {
    this.sim = simPlayer;
    const app = simPlayer.appearance || simPlayer.def.appearance;
    const isGK = simPlayer.isGK;
    const scaleY = (app.height || 1.81) / 1.81;

    this.root = new THREE.Group();
    this.root.scale.set(1, scaleY, 1);

    const jerseyCol = isGK ? teamDef.gkColor : teamDef.primaryColor;
    const jerseyTex = createJerseyTexture(jerseyCol, teamDef.secondaryColor, simPlayer.def.number, isGK, teamDef.shortName);

    const matJersey = new THREE.MeshStandardMaterial({ map: jerseyTex, roughness: 0.65, metalness: 0.04 });
    const matShorts = new THREE.MeshStandardMaterial({ color: isGK ? 0x111827 : teamDef.shortsColor, roughness: 0.72 });
    const matSocks  = new THREE.MeshStandardMaterial({ color: isGK ? 0x111827 : teamDef.socksColor, roughness: 0.76 });
    const matSkin   = new THREE.MeshStandardMaterial({ color: app.skinColor, roughness: 0.54 });
    const matHair   = new THREE.MeshStandardMaterial({ color: app.hairColor, roughness: 0.88 });
    const matBoot   = new THREE.MeshStandardMaterial({ color: app.bootColor, roughness: 0.30, metalness: 0.18 });
    const matSole   = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.6 });
    const matGlove  = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.45 });

    // Soft contact shadow disc
    const shadowMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.34, depthWrite: false });
    this.shadowDisc = new THREE.Mesh(sharedGeos.shadowDisc, shadowMat);
    this.shadowDisc.rotation.x = -Math.PI / 2;
    this.shadowDisc.position.y = 0.018;
    this.root.add(this.shadowDisc);

    // Pelvis / Hips root pivot (y = 0.94m)
    this.hips = new THREE.Group();
    this.hips.position.y = 0.94;
    this.root.add(this.hips);

    const pelvisMesh = new THREE.Mesh(sharedGeos.pelvis, matShorts);
    pelvisMesh.scale.set(1.0, 0.72, 0.74);
    pelvisMesh.castShadow = true;
    this.hips.add(pelvisMesh);

    // Sculpted V-tapered Athletic Torso + Rounded Shoulders
    this.torso = new THREE.Group();
    this.torso.position.y = 0.09;
    this.hips.add(this.torso);

    const chestMesh = new THREE.Mesh(sharedGeos.torso, matJersey);
    chestMesh.position.y = 0.25;
    chestMesh.scale.set(1.05, 1.0, 0.66);
    chestMesh.castShadow = true;
    this.torso.add(chestMesh);

    const shoulderBar = new THREE.Mesh(sharedGeos.shoulderBar, matJersey);
    shoulderBar.rotation.z = Math.PI / 2;
    shoulderBar.position.y = 0.45;
    shoulderBar.castShadow = true;
    this.torso.add(shoulderBar);

    // Neck + Head + Hair (distinguishable hairstyles)
    this.headGroup = new THREE.Group();
    this.headGroup.position.y = 0.50;
    this.torso.add(this.headGroup);

    const neck = new THREE.Mesh(sharedGeos.neck, matSkin);
    neck.position.y = 0.05;
    this.headGroup.add(neck);

    const head = new THREE.Mesh(sharedGeos.head, matSkin);
    head.position.y = 0.175;
    head.scale.set(0.92, 1.08, 0.96);
    head.castShadow = true;
    this.headGroup.add(head);

    const hair = new THREE.Mesh(sharedGeos.hair, matHair);
    hair.position.set(0, 0.225, -0.015);
    hair.scale.set(0.96, app.hairStyle === 'curly' ? 1.18 : 0.92, 1.02);
    this.headGroup.add(hair);

    // Sculpted Arms (Left & Right)
    this.leftArm = this._buildArm(-0.24, matJersey, matSkin, isGK ? matGlove : matSkin, sharedGeos);
    this.rightArm = this._buildArm(0.24, matJersey, matSkin, isGK ? matGlove : matSkin, sharedGeos);
    this.torso.add(this.leftArm.shoulder);
    this.torso.add(this.rightArm.shoulder);

    // Sculpted Legs (Left & Right with tapered thighs, calves, socks & shaped boots)
    this.leftLeg = this._buildLeg(-0.11, matShorts, matSkin, matSocks, matBoot, matSole, sharedGeos);
    this.rightLeg = this._buildLeg(0.11, matShorts, matSkin, matSocks, matBoot, matSole, sharedGeos);
    this.hips.add(this.leftLeg.hip);
    this.hips.add(this.rightLeg.hip);

    this.pose = {
      hipsY: 0.94, hipsPitch: 0, hipsRoll: 0, torsoPitch: 0, torsoYaw: 0,
      lHipX: 0, lKneeX: 0, rHipX: 0, rKneeX: 0,
      lArmX: 0, lArmZ: 0.14, lElbowX: -0.25,
      rArmX: 0, rArmZ: -0.14, rElbowX: -0.25,
    };
  }

  _buildArm(xOff, matSleeve, matSkin, matHand, g) {
    const shoulder = new THREE.Group();
    shoulder.position.set(xOff, 0.44, 0);

    const deltoid = new THREE.Mesh(g.jointSphere, matSleeve);
    shoulder.add(deltoid);

    const sleeve = new THREE.Mesh(g.sleeve, matSleeve);
    sleeve.position.y = -0.09;
    sleeve.castShadow = true;
    shoulder.add(sleeve);

    const upper = new THREE.Mesh(g.upperArm, matSkin);
    upper.position.y = -0.21;
    shoulder.add(upper);

    const elbow = new THREE.Group();
    elbow.position.y = -0.28;
    shoulder.add(elbow);

    const fore = new THREE.Mesh(g.forearm, matSkin);
    fore.position.y = -0.12;
    elbow.add(fore);

    const hand = new THREE.Mesh(g.hand, matHand);
    hand.position.y = -0.25;
    elbow.add(hand);

    return { shoulder, elbow };
  }

  _buildLeg(xOff, matShorts, matSkin, matSocks, matBoot, matSole, g) {
    const hip = new THREE.Group();
    hip.position.set(xOff, -0.02, 0);

    const shortLeg = new THREE.Mesh(g.shortLeg, matShorts);
    shortLeg.position.y = -0.13;
    shortLeg.castShadow = true;
    hip.add(shortLeg);

    const thigh = new THREE.Mesh(g.thigh, matSkin);
    thigh.position.y = -0.30;
    hip.add(thigh);

    const knee = new THREE.Group();
    knee.position.y = -0.44;
    hip.add(knee);

    const kneeCap = new THREE.Mesh(g.kneeSphere, matSkin);
    knee.add(kneeCap);

    const calf = new THREE.Mesh(g.calf, matSocks);
    calf.position.y = -0.20;
    calf.castShadow = true;
    knee.add(calf);

    const boot = new THREE.Mesh(g.boot, matBoot);
    boot.position.set(0, -0.415, 0.055);
    boot.scale.set(0.88, 0.65, 1.45);
    boot.castShadow = true;
    knee.add(boot);

    const sole = new THREE.Mesh(g.sole, matSole);
    sole.position.set(0, -0.45, 0.055);
    knee.add(sole);

    return { hip, knee };
  }

  updateVisual(x, y, z, rotY, animState, animPhase, dt) {
    this.root.position.set(x, y, z);
    this.root.rotation.y = rotY;
    this.root.visible = !this.sim.redCard;

    const t = {
      hipsY: 0.94, hipsPitch: 0, hipsRoll: 0, torsoPitch: 0, torsoYaw: 0,
      lHipX: 0, lKneeX: 0, rHipX: 0, rKneeX: 0,
      lArmX: 0, lArmZ: 0.14, lElbowX: -0.25,
      rArmX: 0, rArmZ: -0.14, rElbowX: -0.25,
    };

    const s = Math.sin(animPhase);
    const c = Math.cos(animPhase);

    if (animState === 'idle') {
      t.hipsY = 0.94 + Math.sin(animPhase * 0.5) * 0.012;
      t.torsoPitch = 0.05;
      t.lArmZ = 0.16; t.rArmZ = -0.16;
    } else if (animState === 'walk') {
      t.hipsY = 0.93 + Math.abs(s) * 0.03;
      t.torsoPitch = 0.08;
      t.lHipX = s * 0.42; t.rHipX = -s * 0.42;
      t.lKneeX = Math.max(0, -c) * 0.45; t.rKneeX = Math.max(0, c) * 0.45;
      t.lArmX = -s * 0.35; t.rArmX = s * 0.35;
    } else if (animState === 'jog' || animState === 'dribble') {
      const amp = animState === 'dribble' ? 0.68 : 0.75;
      t.hipsY = 0.91 + Math.abs(s) * 0.06;
      t.torsoPitch = animState === 'dribble' ? 0.22 : 0.15;
      t.lHipX = s * amp; t.rHipX = -s * amp;
      t.lKneeX = Math.max(0, -c) * 0.95; t.rKneeX = Math.max(0, c) * 0.95;
      t.lArmX = -s * 0.68; t.rArmX = s * 0.68;
      t.lElbowX = -0.85; t.rElbowX = -0.85;
    } else if (animState === 'sprint') {
      t.hipsY = 0.88 + Math.abs(s) * 0.09;
      t.torsoPitch = 0.28;
      t.lHipX = s * 1.05; t.rHipX = -s * 1.05;
      t.lKneeX = Math.max(0, -c) * 1.35; t.rKneeX = Math.max(0, c) * 1.35;
      t.lArmX = -s * 1.05; t.rArmX = s * 1.05;
      t.lElbowX = -1.25; t.rElbowX = -1.25;
    } else if (animState === 'shoot' || animState === 'finesse' || animState === 'pass_long' || animState === 'cross') {
      t.torsoPitch = -0.10;
      t.torsoYaw = animState === 'finesse' ? 0.48 : 0.25;
      t.rHipX = -1.22; t.rKneeX = 0.42;
      t.lHipX = 0.30; t.lKneeX = 0.22;
      t.lArmZ = 0.72; t.rArmZ = -0.45; t.lArmX = -0.45;
    } else if (animState === 'pass_short' || animState === 'receive' || animState === 'tackle') {
      t.torsoPitch = 0.18;
      t.rHipX = -0.78; t.rKneeX = 0.25;
      t.lHipX = 0.22; t.lKneeX = 0.28;
      t.lArmZ = 0.42; t.rArmZ = -0.42;
    } else if (animState === 'slide') {
      t.hipsY = 0.26; t.hipsPitch = -1.15;
      t.rHipX = -0.45; t.lHipX = 0.35; t.lKneeX = 1.15;
      t.lArmZ = 0.75; t.rArmZ = -0.65;
    } else if (animState === 'jump' || animState === 'header') {
      t.hipsY = 1.48;
      t.torsoPitch = animState === 'header' ? 0.32 : -0.05;
      t.lKneeX = 0.65; t.rKneeX = 0.65;
      t.lArmZ = 0.8; t.rArmZ = -0.8;
    } else if (animState === 'fall' || animState === 'getup') {
      t.hipsY = 0.28; t.hipsPitch = 1.25;
      t.lArmX = -0.9; t.rArmX = -0.9;
    } else if (animState === 'celebrate') {
      t.hipsY = 0.96 + Math.abs(s) * 0.16;
      t.lArmX = -2.45; t.rArmX = -2.45;
      t.lArmZ = 0.45; t.rArmZ = -0.45;
    } else if (animState === 'gk_dive_left' || animState === 'gk_dive_right') {
      const sign = animState === 'gk_dive_right' ? 1 : -1;
      t.hipsY = 0.56;
      t.hipsRoll = sign * 1.38;
      t.lArmX = -2.6; t.rArmX = -2.6;
      t.lKneeX = 0.35; t.rKneeX = 0.35;
    } else if (animState === 'gk_catch' || animState === 'gk_throw') {
      t.lArmX = -1.25; t.rArmX = -1.25;
      t.lArmZ = -0.12; t.rArmZ = 0.12;
      t.lElbowX = -0.6; t.rElbowX = -0.6;
    }

    const blend = Math.min(1, dt * 16);
    for (const k in this.pose) this.pose[k] += (t[k] - this.pose[k]) * blend;

    this.hips.position.y = this.pose.hipsY;
    this.hips.rotation.x = this.pose.hipsPitch;
    this.hips.rotation.z = this.pose.hipsRoll;
    this.torso.rotation.x = this.pose.torsoPitch;
    this.torso.rotation.y = this.pose.torsoYaw;
    this.leftLeg.hip.rotation.x = this.pose.lHipX;
    this.leftLeg.knee.rotation.x = this.pose.lKneeX;
    this.rightLeg.hip.rotation.x = this.pose.rHipX;
    this.rightLeg.knee.rotation.x = this.pose.rKneeX;
    this.leftArm.shoulder.rotation.x = this.pose.lArmX;
    this.leftArm.shoulder.rotation.z = this.pose.lArmZ;
    this.leftArm.elbow.rotation.x = this.pose.lElbowX;
    this.rightArm.shoulder.rotation.x = this.pose.rArmX;
    this.rightArm.shoulder.rotation.z = this.pose.rArmZ;
    this.rightArm.elbow.rotation.x = this.pose.rElbowX;
  }
}

// ============================================================================
// 8. RESPONSIVE NATIVE-RES 3D STADIUM, PBR PITCH, WOVEN NETS & 5 CAMERAS (P0, P6, P7)
// ============================================================================
class StadiumRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.cameraMode = 'broadcast';
    this.preset = 'high';
    this.renderScale = 1.0;
    this.dynamicRes = false;
    this.camZoom = 1.0;
    this.camHeight = 1.0;
    this.camPos = { x: 0, y: 17, z: 28 };
    this.camLook = { x: 0, y: 0.6, z: 0 };
    this.playerRigs = [];
    this.netMeshes = [];
    this.crowdInstanced = null;
    this.crowdMaxCount = 0;
    this.crowdBaseY = null;
    this.debugEnabled = false;
    this.ready = false;

    if (typeof THREE === 'undefined') return;

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    // P7: Proper sRGB + ACESFilmic color pipeline (eliminates washed-out pale mint grass!)
    this.renderer.outputEncoding = THREE.sRGBEncoding;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    this.maxAniso = Math.min(16, this.renderer.capabilities.getMaxAnisotropy ? this.renderer.capabilities.getMaxAnisotropy() : 8);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x091324);
    this.scene.fog = new THREE.FogExp2(0x091324, 0.0014);

    this.camera = new THREE.PerspectiveCamera(40, Math.max(1, window.innerWidth) / Math.max(1, window.innerHeight), 0.5, 440);
    this.camera.position.set(0, 17, 28);

    this._initSharedGeos();
    this._buildLighting();
    this._buildPBRPitch();
    this._buildWovenGoals();
    this._buildStadiumAndCrowd();
    this._buildBall();
    this._buildSelectionRing();
    this._buildDebugVisuals();

    // P0 CRITICAL FIX: Set ready = true BEFORE applyGraphicsPreset & resize so the WebGL backing buffer
    // is IMMEDIATELY sized to native CSS * DPR * renderScale (never stuck at 300x150!)
    this.ready = true;
    this.applyGraphicsPreset('high');
    this.resize();

    // Responsive ResizeObserver for split-pane / Canvas iframe resizing
    if (typeof ResizeObserver !== 'undefined' && this.canvas.parentElement) {
      this._ro = new ResizeObserver(() => this.resize());
      this._ro.observe(this.canvas.parentElement);
    }
  }

  _initSharedGeos() {
    this.sharedGeos = {
      shadowDisc: new THREE.CircleGeometry(0.46, 16),
      pelvis: new THREE.SphereGeometry(0.175, 12, 10),
      torso: new THREE.CylinderGeometry(0.20, 0.155, 0.46, 14),
      shoulderBar: new THREE.CylinderGeometry(0.068, 0.068, 0.44, 10),
      jointSphere: new THREE.SphereGeometry(0.068, 10, 8),
      kneeSphere: new THREE.SphereGeometry(0.056, 8, 8),
      neck: new THREE.CylinderGeometry(0.055, 0.065, 0.10, 10),
      head: new THREE.SphereGeometry(0.115, 14, 12),
      hair: new THREE.SphereGeometry(0.122, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.58),
      sleeve: new THREE.CylinderGeometry(0.066, 0.054, 0.18, 10),
      upperArm: new THREE.CylinderGeometry(0.052, 0.044, 0.16, 10),
      forearm: new THREE.CylinderGeometry(0.044, 0.034, 0.24, 10),
      hand: new THREE.SphereGeometry(0.042, 8, 8),
      shortLeg: new THREE.CylinderGeometry(0.095, 0.078, 0.25, 12),
      thigh: new THREE.CylinderGeometry(0.076, 0.060, 0.24, 10),
      calf: new THREE.CylinderGeometry(0.060, 0.044, 0.40, 10),
      boot: new THREE.SphereGeometry(0.075, 10, 8),
      sole: new THREE.BoxGeometry(0.10, 0.02, 0.22),
    };
  }

  _buildLighting() {
    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x0f3b1e, 0.55);
    this.scene.add(hemi);

    this.sunLight = new THREE.DirectionalLight(0xfff7e8, 1.35);
    this.sunLight.position.set(38, 66, 36);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.camera.near = 15;
    this.sunLight.shadow.camera.far = 190;
    const d = 62;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0004;
    this.scene.add(this.sunLight);

    const rim = new THREE.DirectionalLight(0x93c5fd, 0.48);
    rim.position.set(-46, 40, -40);
    this.scene.add(rim);
  }

  _buildPBRPitch() {
    // High-res 2048x1320 PBR Grass Albedo (with sRGBEncoding!) + Micro-Turf Normal + Roughness
    const c = document.createElement('canvas');
    c.width = 2048; c.height = 1320;
    const ctx = c.getContext('2d');

    // Deep broadcast stadium apron green (NO mint plastic!)
    ctx.fillStyle = '#174922';
    ctx.fillRect(0, 0, c.width, c.height);

    const padX = 110, padY = 85;
    const pw = c.width - padX * 2;
    const ph = c.height - padY * 2;
    const stripes = 18;
    const sw = pw / stripes;

    // Alternating mowed grass bands with subtle organic gradient
    for (let i = 0; i < stripes; i++) {
      ctx.fillStyle = i % 2 === 0 ? '#1f612c' : '#195325';
      ctx.fillRect(padX + i * sw, padY, sw + 1, ph);
    }

    // Fine multi-scale grass blade texture & natural tonal patches
    for (let i = 0; i < 4500; i++) {
      const gx = Math.random() * c.width;
      const gy = Math.random() * c.height;
      ctx.fillStyle = (i % 3 === 0) ? 'rgba(14, 42, 18, 0.22)' : 'rgba(92, 168, 86, 0.14)';
      ctx.fillRect(gx, gy, 2, 3);
    }

    // Subtle worn goalmouth turf patches
    for (const gx of [padX + 26, c.width - padX - 26]) {
      const wg = ctx.createRadialGradient(gx, c.height / 2, 8, gx, c.height / 2, 88);
      wg.addColorStop(0, 'rgba(96, 84, 52, 0.22)');
      wg.addColorStop(1, 'rgba(96, 84, 52, 0)');
      ctx.fillStyle = wg;
      ctx.fillRect(gx - 90, c.height / 2 - 90, 180, 180);
    }

    // Crisp non-glowing FIFA pitch markings
    const sx = pw / PITCH_W, sy = ph / PITCH_H;
    const lx = (x) => padX + (x + HALF_W) * sx;
    const ly = (z) => padY + (z + HALF_H) * sy;

    ctx.strokeStyle = 'rgba(236, 242, 246, 0.88)';
    ctx.lineWidth = 3.8;
    ctx.strokeRect(lx(-HALF_W), ly(-HALF_H), pw, ph);
    ctx.beginPath(); ctx.moveTo(lx(0), ly(-HALF_H)); ctx.lineTo(lx(0), ly(HALF_H)); ctx.stroke();
    ctx.beginPath(); ctx.arc(lx(0), ly(0), 9.15 * sx, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = '#ecf2f6';
    ctx.beginPath(); ctx.arc(lx(0), ly(0), 4.5, 0, Math.PI * 2); ctx.fill();

    for (const sgn of [-1, 1]) {
      const gx = sgn * HALF_W;
      const boxX = sgn === -1 ? lx(-HALF_W) : lx(HALF_W - 16.5);
      ctx.strokeRect(boxX, ly(-20.16), 16.5 * sx, 40.32 * sy);
      const sixX = sgn === -1 ? lx(-HALF_W) : lx(HALF_W - 5.5);
      ctx.strokeRect(sixX, ly(-9.16), 5.5 * sx, 18.32 * sy);
      const spotX = lx(gx - sgn * 11);
      ctx.beginPath(); ctx.arc(spotX, ly(0), 4.2, 0, Math.PI * 2); ctx.fill();

      ctx.beginPath();
      if (sgn === -1) ctx.arc(spotX, ly(0), 9.15 * sx, -0.92, 0.92);
      else ctx.arc(spotX, ly(0), 9.15 * sx, Math.PI - 0.92, Math.PI + 0.92);
      ctx.stroke();

      ctx.beginPath();
      if (sgn === -1) {
        ctx.arc(lx(-HALF_W), ly(-HALF_H), 1.3 * sx, 0, Math.PI / 2); ctx.stroke();
        ctx.beginPath(); ctx.arc(lx(-HALF_W), ly(HALF_H), 1.3 * sx, -Math.PI / 2, 0);
      } else {
        ctx.arc(lx(HALF_W), ly(-HALF_H), 1.3 * sx, Math.PI / 2, Math.PI); ctx.stroke();
        ctx.beginPath(); ctx.arc(lx(HALF_W), ly(HALF_H), 1.3 * sx, Math.PI, Math.PI * 1.5);
      }
      ctx.stroke();
    }

    // Technical area markings on far touchline
    ctx.lineWidth = 2.2;
    ctx.strokeRect(lx(-20), ly(-HALF_H - 2.6), 11 * sx, 2.0 * sy);
    ctx.strokeRect(lx(9), ly(-HALF_H - 2.6), 11 * sx, 2.0 * sy);

    const pitchTex = new THREE.CanvasTexture(c);
    pitchTex.encoding = THREE.sRGBEncoding; // CRITICAL P7 FIX!
    pitchTex.anisotropy = this.maxAniso;
    pitchTex.generateMipmaps = true;
    pitchTex.minFilter = THREE.LinearMipmapLinearFilter;

    // Procedural Turf Roughness & Micro-Bump map (linear)
    const rc = document.createElement('canvas');
    rc.width = 512; rc.height = 512;
    const rctx = rc.getContext('2d');
    rctx.fillStyle = '#d4d4d4'; rctx.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 2500; i++) {
      const v = 185 + Math.floor(Math.random() * 55);
      rctx.fillStyle = `rgb(${v},${v},${v})`;
      rctx.fillRect(Math.random() * 512, Math.random() * 512, 2, 2);
    }
    const roughTex = new THREE.CanvasTexture(rc);
    roughTex.wrapS = THREE.RepeatWrapping; roughTex.wrapT = THREE.RepeatWrapping;
    roughTex.repeat.set(16, 10);
    roughTex.anisotropy = this.maxAniso;

    const totalW = PITCH_W * (c.width / pw);
    const totalH = PITCH_H * (c.height / ph);
    const pitchMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(totalW, totalH),
      new THREE.MeshStandardMaterial({
        map: pitchTex,
        roughnessMap: roughTex,
        bumpMap: roughTex,
        bumpScale: 0.04,
        roughness: 0.90,
        metalness: 0.0,
      })
    );
    pitchMesh.rotation.x = -Math.PI / 2;
    pitchMesh.receiveShadow = true;
    this.scene.add(pitchMesh);
  }

  _buildWovenGoals() {
    // Alpha-tested woven diamond goal-net texture (realistic mesh, never solid white rectangles!)
    const nc = document.createElement('canvas');
    nc.width = 128; nc.height = 128;
    const nctx = nc.getContext('2d');
    nctx.clearRect(0, 0, 128, 128);
    nctx.strokeStyle = 'rgba(240, 245, 250, 0.92)';
    nctx.lineWidth = 4;
    for (let i = -128; i <= 256; i += 24) {
      nctx.beginPath(); nctx.moveTo(i, 0); nctx.lineTo(i + 128, 128); nctx.stroke();
      nctx.beginPath(); nctx.moveTo(i + 128, 0); nctx.lineTo(i, 128); nctx.stroke();
    }
    const netTex = new THREE.CanvasTexture(nc);
    netTex.encoding = THREE.sRGBEncoding;
    netTex.wrapS = THREE.RepeatWrapping; netTex.wrapT = THREE.RepeatWrapping;
    netTex.repeat.set(12, 5);

    const postMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.22, metalness: 0.42 });
    const netMat = new THREE.MeshStandardMaterial({ map: netTex, transparent: true, alphaTest: 0.15, side: THREE.DoubleSide, roughness: 0.85 });

    for (const side of [-1, 1]) {
      const g = new THREE.Group();
      const gx = side * HALF_W;

      const postGeo = new THREE.CylinderGeometry(0.065, 0.065, GOAL_H, 12);
      const p1 = new THREE.Mesh(postGeo, postMat); p1.position.set(gx, GOAL_H / 2, -GOAL_W / 2); p1.castShadow = true; g.add(p1);
      const p2 = new THREE.Mesh(postGeo, postMat); p2.position.set(gx, GOAL_H / 2, GOAL_W / 2); p2.castShadow = true; g.add(p2);

      const barGeo = new THREE.CylinderGeometry(0.065, 0.065, GOAL_W + 0.13, 12);
      const bar = new THREE.Mesh(barGeo, postMat); bar.rotation.x = Math.PI / 2; bar.position.set(gx, GOAL_H, 0); bar.castShadow = true; g.add(bar);

      // Rear stanchion support bars
      const stanchGeo = new THREE.CylinderGeometry(0.04, 0.04, GOAL_H, 8);
      for (const sz of [-1, 1]) {
        const st = new THREE.Mesh(stanchGeo, postMat);
        st.position.set(gx + side * GOAL_DEPTH, GOAL_H / 2, sz * (GOAL_W / 2));
        g.add(st);
      }

      const backNetGeo = new THREE.PlaneGeometry(GOAL_W, GOAL_H, 16, 8);
      const backNet = new THREE.Mesh(backNetGeo, netMat);
      backNet.position.set(gx + side * GOAL_DEPTH, GOAL_H / 2, 0);
      backNet.rotation.y = side > 0 ? -Math.PI / 2 : Math.PI / 2;
      g.add(backNet);

      const topNet = new THREE.Mesh(new THREE.PlaneGeometry(GOAL_DEPTH, GOAL_W, 4, 12), netMat);
      topNet.rotation.x = Math.PI / 2;
      topNet.position.set(gx + side * (GOAL_DEPTH / 2), GOAL_H, 0);
      g.add(topNet);

      for (const sz of [-1, 1]) {
        const sideNet = new THREE.Mesh(new THREE.PlaneGeometry(GOAL_DEPTH, GOAL_H, 4, 8), netMat);
        sideNet.position.set(gx + side * (GOAL_DEPTH / 2), GOAL_H / 2, sz * (GOAL_W / 2));
        g.add(sideNet);
      }

      this.netMeshes.push({ side, mesh: backNet, baseX: backNet.position.x });
      this.scene.add(g);
    }

    // 4 Corner Flags
    const poleMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 });
    const flagMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, side: THREE.DoubleSide, roughness: 0.6 });
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.5, 6), poleMat);
        pole.position.set(sx * HALF_W, 0.75, sz * HALF_H);
        this.scene.add(pole);
        const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.45, 0.30), flagMat);
        flag.position.set(sx * HALF_W + 0.22, 1.32, sz * HALF_H);
        this.scene.add(flag);
      }
    }
  }

  _buildStadiumAndCrowd() {
    const apron = new THREE.Mesh(
      new THREE.PlaneGeometry(250, 190),
      new THREE.MeshStandardMaterial({ color: 0x162133, roughness: 0.94 })
    );
    apron.rotation.x = -Math.PI / 2;
    apron.position.y = -0.05;
    this.scene.add(apron);

    // Team Dugouts / Benches & Center Stadium Tunnel on North Touchline
    const benchMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.5, metalness: 0.35 });
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, transparent: true, opacity: 0.35, roughness: 0.2 });
    for (const bx of [-14.5, 14.5]) {
      const roof = new THREE.Mesh(new THREE.BoxGeometry(8.5, 0.14, 2.2), glassMat);
      roof.position.set(bx, 2.15, -HALF_H - 3.6);
      this.scene.add(roof);
      const seat = new THREE.Mesh(new THREE.BoxGeometry(8.2, 0.65, 1.2), benchMat);
      seat.position.set(bx, 0.45, -HALF_H - 4.0);
      this.scene.add(seat);
    }
    const tunnel = new THREE.Mesh(new THREE.BoxGeometry(5.5, 3.2, 4.5), new THREE.MeshStandardMaterial({ color: 0x090f1d, roughness: 0.9 }));
    tunnel.position.set(0, 1.6, -HALF_H - 7.5);
    this.scene.add(tunnel);

    // Crisp LED pitchside advertising boards (sRGBEncoding!)
    const adCanvas = document.createElement('canvas');
    adCanvas.width = 1024; adCanvas.height = 96;
    const actx = adCanvas.getContext('2d');
    const grad = actx.createLinearGradient(0, 0, 1024, 0);
    grad.addColorStop(0, '#0a162b'); grad.addColorStop(0.5, '#009f6e'); grad.addColorStop(1, '#1d4ed8');
    actx.fillStyle = grad; actx.fillRect(0, 0, 1024, 96);
    actx.fillStyle = '#ffffff'; actx.font = '900 40px Inter, Arial, sans-serif';
    actx.textAlign = 'center'; actx.textBaseline = 'middle';
    actx.fillText('NEXT GEN WEB FOOTBALL 26   ·   E-STADIUM   ·   60HZ PRO', 512, 49);
    const adTex = new THREE.CanvasTexture(adCanvas);
    adTex.encoding = THREE.sRGBEncoding;
    adTex.wrapS = THREE.RepeatWrapping; adTex.repeat.set(5, 1);
    adTex.anisotropy = this.maxAniso;
    const adMat = new THREE.MeshBasicMaterial({ map: adTex });

    const northAd = new THREE.Mesh(new THREE.BoxGeometry(116, 1.1, 0.28), adMat);
    northAd.position.set(0, 0.55, -HALF_H - 5.2);
    this.scene.add(northAd);

    for (const sx of [-1, 1]) {
      const endAd = new THREE.Mesh(new THREE.BoxGeometry(0.28, 1.1, 72), adMat);
      endAd.position.set(sx * (HALF_W + 5.6), 0.55, 0);
      this.scene.add(endAd);
    }

    // 4-sided tiered modern concrete stands + safety railings + cantilevered roof
    const standMat = new THREE.MeshStandardMaterial({ color: 0x1e2b42, roughness: 0.86 });
    const railMat  = new THREE.MeshStandardMaterial({ color: 0x64748b, metalness: 0.55, roughness: 0.35 });
    const roofMat  = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.60, metalness: 0.38 });

    for (let tier = 0; tier < 3; tier++) {
      const s = new THREE.Mesh(new THREE.BoxGeometry(126, 3.2, 6.5), standMat);
      s.position.set(0, 2.2 + tier * 3.6, -HALF_H - 11 - tier * 5.2);
      this.scene.add(s);
      const rail = new THREE.Mesh(new THREE.BoxGeometry(126, 0.16, 0.14), railMat);
      rail.position.set(0, 3.9 + tier * 3.6, -HALF_H - 7.8 - tier * 5.2);
      this.scene.add(rail);
    }
    const northRoof = new THREE.Mesh(new THREE.BoxGeometry(132, 0.9, 18), roofMat);
    northRoof.position.set(0, 17.5, -HALF_H - 17);
    this.scene.add(northRoof);

    const southStand = new THREE.Mesh(new THREE.BoxGeometry(126, 2.6, 8), standMat);
    southStand.position.set(0, 1.3, HALF_H + 12);
    this.scene.add(southStand);

    for (const sx of [-1, 1]) {
      for (let tier = 0; tier < 3; tier++) {
        const es = new THREE.Mesh(new THREE.BoxGeometry(6.5, 3.2, 84), standMat);
        es.position.set(sx * (HALF_W + 11 + tier * 5.2), 2.2 + tier * 3.6, 0);
        this.scene.add(es);
      }
      const endRoof = new THREE.Mesh(new THREE.BoxGeometry(18, 0.9, 92), roofMat);
      endRoof.position.set(sx * (HALF_W + 17), 17.5, 0);
      this.scene.add(endRoof);
    }

    // 4 Stadium Floodlight Towers
    const towerMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.6, roughness: 0.4 });
    const bulbMat  = new THREE.MeshBasicMaterial({ color: 0xfefce8 });
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const px = sx * (HALF_W + 18), pz = sz * (HALF_H + 16);
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.85, 34, 8), towerMat);
        pole.position.set(px, 17, pz);
        this.scene.add(pole);
        const bank = new THREE.Mesh(new THREE.BoxGeometry(5.5, 2.6, 0.6), bulbMat);
        bank.position.set(px, 34, pz);
        bank.lookAt(0, 0, 0);
        this.scene.add(bank);
      }
    }

    // Single-draw-call InstancedMesh Stadium Crowd
    const MAX_CROWD = 3600;
    const specGeo = new THREE.BoxGeometry(0.42, 0.72, 0.34);
    const specMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    this.crowdInstanced = new THREE.InstancedMesh(specGeo, specMat, MAX_CROWD);
    this.crowdBaseY = new Float32Array(MAX_CROWD);
    this.crowdPositions = new Float32Array(MAX_CROWD * 3);

    const dummy = new THREE.Object3D();
    const palette = [0xf8fafc, 0x38bdf8, 0xd4af37, 0xef4444, 0x22c55e, 0x1e293b, 0x94a3b8];
    const col = new THREE.Color();
    let idx = 0;

    for (let tier = 0; tier < 3 && idx < MAX_CROWD; tier++) {
      for (let row = 0; row < 3 && idx < MAX_CROWD; row++) {
        for (let x = -58; x <= 58 && idx < MAX_CROWD; x += 1.45) {
          const y = 3.9 + tier * 3.6 + row * 0.55;
          const z = -HALF_H - 9.2 - tier * 5.2 - row * 1.3;
          dummy.position.set(x + (Math.random() - 0.5) * 0.3, y, z);
          dummy.scale.set(1, 0.88 + Math.random() * 0.25, 1);
          dummy.updateMatrix();
          this.crowdInstanced.setMatrixAt(idx, dummy.matrix);
          col.setHex(palette[idx % palette.length]);
          this.crowdInstanced.setColorAt(idx, col);
          this.crowdBaseY[idx] = y;
          this.crowdPositions[idx * 3] = dummy.position.x;
          this.crowdPositions[idx * 3 + 1] = y;
          this.crowdPositions[idx * 3 + 2] = z;
          idx++;
        }
      }
    }
    for (const sx of [-1, 1]) {
      for (let tier = 0; tier < 3 && idx < MAX_CROWD; tier++) {
        for (let z = -38; z <= 38 && idx < MAX_CROWD; z += 1.5) {
          const y = 3.9 + tier * 3.6;
          const x = sx * (HALF_W + 9.4 + tier * 5.2);
          dummy.position.set(x, y, z + (Math.random() - 0.5) * 0.3);
          dummy.scale.set(1, 0.9 + Math.random() * 0.2, 1);
          dummy.updateMatrix();
          this.crowdInstanced.setMatrixAt(idx, dummy.matrix);
          col.setHex(palette[(idx * 3) % palette.length]);
          this.crowdInstanced.setColorAt(idx, col);
          this.crowdBaseY[idx] = y;
          this.crowdPositions[idx * 3] = x;
          this.crowdPositions[idx * 3 + 1] = y;
          this.crowdPositions[idx * 3 + 2] = dummy.position.z;
          idx++;
        }
      }
    }
    this.crowdMaxCount = idx;
    this.crowdInstanced.count = idx;
    this.crowdInstanced.instanceMatrix.needsUpdate = true;
    if (this.crowdInstanced.instanceColor) this.crowdInstanced.instanceColor.needsUpdate = true;
    this.scene.add(this.crowdInstanced);
  }

  _buildBall() {
    const c = document.createElement('canvas');
    c.width = 512; c.height = 256;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#f8fafc'; ctx.fillRect(0, 0, 512, 256);
    ctx.fillStyle = '#0f172a';
    for (let x = 44; x < 512; x += 104) {
      for (let y = 52; y < 256; y += 104) {
        ctx.beginPath(); ctx.arc(x + ((y % 208) ? 48 : 0), y, 26, 0, Math.PI * 2); ctx.fill();
      }
    }
    ctx.strokeStyle = '#00e5a0'; ctx.lineWidth = 5;
    ctx.strokeRect(0, 124, 512, 8);

    const ballTex = new THREE.CanvasTexture(c);
    ballTex.encoding = THREE.sRGBEncoding;
    this.ballMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.145, 22, 16),
      new THREE.MeshStandardMaterial({ map: ballTex, roughness: 0.28, metalness: 0.06 })
    );
    this.ballMesh.castShadow = true;
    this.scene.add(this.ballMesh);

    this.ballShadow = new THREE.Mesh(
      new THREE.CircleGeometry(0.20, 16),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.44, depthWrite: false })
    );
    this.ballShadow.rotation.x = -Math.PI / 2;
    this.ballShadow.position.y = 0.022;
    this.scene.add(this.ballShadow);
  }

  _buildSelectionRing() {
    this.selRing = new THREE.Mesh(
      new THREE.RingGeometry(0.56, 0.72, 28),
      new THREE.MeshBasicMaterial({ color: 0x00e5a0, side: THREE.DoubleSide, transparent: true, opacity: 0.90 })
    );
    this.selRing.rotation.x = -Math.PI / 2;
    this.selRing.position.y = 0.032;
    this.scene.add(this.selRing);

    this.selChevron = new THREE.Mesh(
      new THREE.ConeGeometry(0.22, 0.38, 4),
      new THREE.MeshBasicMaterial({ color: 0x00e5a0 })
    );
    this.selChevron.rotation.x = Math.PI;
    this.scene.add(this.selChevron);

    this.pressRing = new THREE.Mesh(
      new THREE.RingGeometry(0.50, 0.64, 24),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide, transparent: true, opacity: 0.80 })
    );
    this.pressRing.rotation.x = -Math.PI / 2;
    this.pressRing.position.y = 0.030;
    this.pressRing.visible = false;
    this.scene.add(this.pressRing);
  }

  _buildDebugVisuals() {
    this.debugGroup = new THREE.Group();
    this.debugGroup.visible = false;

    const maxPts = 120;
    const trajGeo = new THREE.BufferGeometry();
    trajGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(maxPts * 3), 3));
    this.dbgTrajLine = new THREE.Line(trajGeo, new THREE.LineBasicMaterial({ color: 0x38bdf8 }));
    this.debugGroup.add(this.dbgTrajLine);

    this.dbgInterceptMarker = new THREE.Mesh(
      new THREE.RingGeometry(0.35, 0.55, 20),
      new THREE.MeshBasicMaterial({ color: 0x00e5a0, side: THREE.DoubleSide })
    );
    this.dbgInterceptMarker.rotation.x = -Math.PI / 2;
    this.dbgInterceptMarker.visible = false;
    this.debugGroup.add(this.dbgInterceptMarker);

    this.dbgGKMarker = new THREE.Mesh(
      new THREE.SphereGeometry(0.24, 12, 10),
      new THREE.MeshBasicMaterial({ color: 0xef4444, wireframe: true })
    );
    this.dbgGKMarker.visible = false;
    this.debugGroup.add(this.dbgGKMarker);

    this.scene.add(this.debugGroup);
  }

  syncPlayers(engine) {
    if (!this.ready) return;
    for (const r of this.playerRigs) this.scene.remove(r.root);
    this.playerRigs = [];
    for (const p of engine.players) {
      const team = p.teamIndex === 0 ? engine.homeTeam : engine.awayTeam;
      const rig = new HumanoidRig(p, team, this.sharedGeos);
      this.scene.add(rig.root);
      this.playerRigs.push(rig);
    }
  }

  setRenderScale(scale) {
    this.renderScale = Math.max(0.60, Math.min(1.50, scale));
    this.resize();
  }

  applyGraphicsPreset(preset) {
    this.preset = preset;
    if (!this.ready) return;
    if (preset === 'low') {
      this.renderScale = 0.75;
      this.renderer.shadowMap.enabled = false;
      this.sunLight.castShadow = false;
      if (this.crowdInstanced) this.crowdInstanced.count = Math.floor(this.crowdMaxCount * 0.30);
    } else if (preset === 'medium') {
      this.renderScale = 1.00;
      this.renderer.shadowMap.enabled = true;
      this.sunLight.castShadow = true;
      if (this.crowdInstanced) this.crowdInstanced.count = Math.floor(this.crowdMaxCount * 0.60);
    } else if (preset === 'high') {
      this.renderScale = 1.00;
      this.dynamicRes = false;
      this.renderer.shadowMap.enabled = true;
      this.sunLight.castShadow = true;
      if (this.crowdInstanced) this.crowdInstanced.count = Math.floor(this.crowdMaxCount * 0.90);
    } else {
      this.renderScale = 1.25;
      this.dynamicRes = false;
      this.renderer.shadowMap.enabled = true;
      this.sunLight.castShadow = true;
      if (this.crowdInstanced) this.crowdInstanced.count = this.crowdMaxCount;
    }
    this.resize();
  }

  /**
   * P0: Proper responsive Three.js sizing — sets exact CSS display dimensions + capped DPR * renderScale.
   * At 1920x1080, DPR 1, High (renderScale 1.0) -> drawing buffer is exactly 1920x1080!
   */
  resize() {
    if (!this.ready) return;
    const parent = this.canvas.parentElement;
    const cssW = Math.max(1, (parent ? parent.clientWidth : 0) || window.innerWidth);
    const cssH = Math.max(1, (parent ? parent.clientHeight : 0) || window.innerHeight);
    const browserDPR = window.devicePixelRatio || 1;
    const effPixelRatio = Math.min(2.5, browserDPR * this.renderScale);

    this.renderer.setPixelRatio(effPixelRatio);
    this.renderer.setSize(cssW, cssH, false);
    this.camera.aspect = cssW / cssH;
    this.camera.updateProjectionMatrix();
  }

  getRenderDiagnostics() {
    const gl = this.ready ? this.renderer.getContext() : null;
    const info = this.ready ? this.renderer.info : null;
    return {
      cssW: this.canvas.clientWidth || window.innerWidth,
      cssH: this.canvas.clientHeight || window.innerHeight,
      backingW: this.canvas.width,
      backingH: this.canvas.height,
      glW: gl ? gl.drawingBufferWidth : 0,
      glH: gl ? gl.drawingBufferHeight : 0,
      browserDPR: window.devicePixelRatio || 1,
      rendererDPR: this.ready ? this.renderer.getPixelRatio() : 0,
      renderScale: this.renderScale,
      drawCalls: info ? info.render.calls : 0,
      triangles: info ? info.render.triangles : 0,
      textures: info ? info.memory.textures : 0,
    };
  }

  render(engine, dt) {
    if (!this.ready) return;

    let bx = engine.ball.pos.x, by = engine.ball.pos.y, bz = engine.ball.pos.z;
    if (engine.phase === 'replay' && engine.replayFrames.length > 0) {
      const f = engine.replayFrames[Math.min(engine.replayFrames.length - 1, Math.floor(engine.replayIndex))];
      bx = f.ballPos[0]; by = f.ballPos[1]; bz = f.ballPos[2];
      for (let i = 0; i < this.playerRigs.length && i < f.players.length; i++) {
        const fp = f.players[i];
        this.playerRigs[i].updateVisual(fp.x, fp.y, fp.z, fp.rotY, fp.anim, fp.animPhase, dt);
      }
    } else {
      for (let i = 0; i < this.playerRigs.length; i++) {
        const p = engine.players[i];
        if (!p) continue;
        this.playerRigs[i].updateVisual(p.x, p.y, p.z, p.rotY, p.animState, p.animPhase, dt);
      }
    }

    this.ballMesh.position.set(bx, Math.max(0.145, by), bz);
    this.ballMesh.rotation.x += engine.ball.spin.x * dt;
    this.ballMesh.rotation.y += engine.ball.spin.y * dt;
    this.ballMesh.rotation.z += engine.ball.spin.z * dt;
    this.ballShadow.position.set(bx, 0.022, bz);
    const shadowScale = Math.max(0.42, 1.15 - by * 0.07);
    this.ballShadow.scale.set(shadowScale, shadowScale, 1);

    const pulse = engine.ball.netHitPulse;
    for (const nm of this.netMeshes) {
      if (pulse.power > 0.01 && pulse.side === nm.side) {
        nm.mesh.position.x = nm.baseX + nm.side * Math.sin(engine.simTime * 28) * 0.30 * pulse.power;
      } else {
        nm.mesh.position.x += (nm.baseX - nm.mesh.position.x) * 0.2;
      }
    }

    // Persistent Selection Cursor (ALWAYS visible on controlledPlayerId during active play!)
    const cp = engine.controlledPlayer;
    const showCursor = !!(cp && engine.phase !== 'menu' && engine.phase !== 'replay');
    this.selRing.visible = showCursor;
    this.selChevron.visible = showCursor;
    if (showCursor) {
      this.selRing.position.set(cp.x, 0.032, cp.z);
      this.selChevron.position.set(cp.x, 2.36 + Math.sin(engine.simTime * 7) * 0.08, cp.z);
    }

    if (engine.secondPressPlayer && engine.phase === 'playing') {
      this.pressRing.visible = true;
      this.pressRing.position.set(engine.secondPressPlayer.x, 0.030, engine.secondPressPlayer.z);
    } else {
      this.pressRing.visible = false;
    }

    // Developer 3D Debug Visuals (OFF during normal gameplay)
    if (this.debugGroup) {
      this.debugGroup.visible = this.debugEnabled && engine.phase !== 'menu';
      if (this.debugGroup.visible) {
        const traj = engine.ball.predictTrajectory(3.0, 1 / 30);
        const posAttr = this.dbgTrajLine.geometry.attributes.position;
        const count = Math.min(120, traj.length);
        for (let i = 0; i < count; i++) posAttr.setXYZ(i, traj[i].x, Math.max(0.08, traj[i].y), traj[i].z);
        posAttr.needsUpdate = true;
        this.dbgTrajLine.geometry.setDrawRange(0, count);

        if (engine.pendingPass && engine.pendingPass.interception) {
          this.dbgInterceptMarker.visible = true;
          this.dbgInterceptMarker.position.set(engine.pendingPass.interception.x, 0.06, engine.pendingPass.interception.z);
        } else {
          this.dbgInterceptMarker.visible = false;
        }

        const gkt = engine.ai ? engine.ai.gkTelemetry : null;
        if (gkt && gkt.contactPt) {
          this.dbgGKMarker.visible = true;
          this.dbgGKMarker.position.set(gkt.contactPt.x, gkt.contactPt.y, gkt.contactPt.z);
        } else {
          this.dbgGKMarker.visible = false;
        }
      }
    }

    if (engine.phase === 'goal_celebration' && this.crowdInstanced) {
      const dummy = new THREE.Object3D();
      const count = Math.min(this.crowdInstanced.count, 400);
      for (let i = 0; i < count; i++) {
        const jump = Math.abs(Math.sin(engine.simTime * 9 + i * 0.4)) * 0.35;
        dummy.position.set(this.crowdPositions[i * 3], this.crowdBaseY[i] + jump, this.crowdPositions[i * 3 + 2]);
        dummy.updateMatrix();
        this.crowdInstanced.setMatrixAt(i, dummy.matrix);
      }
      this.crowdInstanced.instanceMatrix.needsUpdate = true;
    }

    this._updateCamera(engine, bx, by, bz, dt);
    this.renderer.render(this.scene, this.camera);
  }

  _updateCamera(engine, bx, by, bz, dt) {
    let tx, ty, tz, lx, ly, lz;
    const zScale = 1 / this.camZoom;
    const hScale = this.camHeight;

    if (engine.phase === 'menu') {
      const a = performance.now() * 0.00018;
      tx = Math.sin(a) * 52; ty = 24; tz = Math.cos(a) * 44;
      lx = 0; ly = 1.5; lz = 0;
    } else if (engine.phase === 'replay') {
      const a = engine.replayIndex * 0.015;
      tx = bx - Math.sign(bx || 1) * 12 + Math.cos(a) * 5;
      ty = 4.8 + by * 0.4;
      tz = bz + 10 + Math.sin(a) * 4;
      lx = bx; ly = Math.max(0.8, by); lz = bz;
    } else {
      const cp = engine.controlledPlayer;
      const leadX = Math.max(-7, Math.min(7, engine.ball.vel.x * 0.28));
      const focusX = cp ? bx * 0.72 + cp.x * 0.28 + leadX : bx;
      const focusZ = cp ? bz * 0.72 + cp.z * 0.28 : bz;

      if (this.cameraMode === 'tactical') {
        tx = focusX * 0.78; ty = 34 * hScale; tz = focusZ * 0.45 + 44 * zScale;
        lx = focusX * 0.85; ly = 0; lz = focusZ * 0.58;
      } else if (this.cameraMode === 'tele') {
        tx = focusX * 0.85; ty = 22 * hScale; tz = focusZ * 0.55 + 32 * zScale;
        lx = focusX * 0.94; ly = 0.6; lz = focusZ * 0.74;
      } else if (this.cameraMode === 'dynamic') {
        const boxZoom = Math.max(0.82, Math.min(1.08, (HALF_W - Math.abs(focusX)) / 36));
        tx = Math.max(-40, Math.min(40, focusX * 0.86));
        ty = 15.0 * boxZoom * hScale;
        tz = Math.max(18, Math.min(42, focusZ * 0.58 + 25 * boxZoom * zScale));
        lx = Math.max(-46, Math.min(46, focusX * 0.96)); ly = 0.8; lz = focusZ * 0.78;
      } else if (this.cameraMode === 'player' && cp) {
        const atk = engine.getAttackDir(0);
        tx = cp.x - atk * 10.5 * zScale; ty = 6.2 * hScale; tz = cp.z * 0.85 + 9.5 * zScale;
        lx = bx * 0.65 + cp.x * 0.35; ly = 1.1; lz = bz * 0.65 + cp.z * 0.35;
      } else {
        // Default Standard Broadcast: closer & sharper so footballers are clearly readable!
        const wingZoom = Math.abs(focusZ) * 0.12;
        tx = Math.max(-38, Math.min(38, focusX * 0.85));
        ty = (16.5 + wingZoom) * hScale;
        tz = Math.max(20, Math.min(44, focusZ * 0.55 + (27.5 + wingZoom) * zScale));
        lx = Math.max(-45, Math.min(45, focusX * 0.95));
        ly = 0.7;
        lz = focusZ * 0.76;
      }
    }

    const smooth = Math.min(1, dt * 5.6);
    this.camPos.x += (tx - this.camPos.x) * smooth;
    this.camPos.y += (ty - this.camPos.y) * smooth;
    this.camPos.z += (tz - this.camPos.z) * smooth;
    this.camLook.x += (lx - this.camLook.x) * smooth;
    this.camLook.y += (ly - this.camLook.y) * smooth;
    this.camLook.z += (lz - this.camLook.z) * smooth;

    this.camera.position.set(this.camPos.x, this.camPos.y, this.camPos.z);
    this.camera.lookAt(this.camLook.x, this.camLook.y, this.camLook.z);
  }
}

// ============================================================================
// 9. BROADCAST HUD, MENUS, MINIMAP & MAIN 60HZ GAME APPLICATION
// ============================================================================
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
      btn.textContent = this.app.input.binds[key].replace('Key', '').replace('Arrow', '↑↓←→ '.includes(this.app.input.binds[key]) ? '' : '');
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
    // Menu tabs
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
    document.getElementById('sel-debug').addEventListener('change', (e) => {
      this.app.setDebug(e.target.value === 'on');
    });
    document.querySelectorAll('.tb-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        this.app.audio.unlock();
        this.app.audio.playMenuClick();
        this.app.engine.loadTrainingScenario(btn.dataset.drill);
      });
    });

    document.getElementById('btn-start-match').addEventListener('click', () => this.app.launch('match'));
    document.getElementById('btn-start-training').addEventListener('click', () => this.app.launch('training'));
    document.getElementById('btn-reset-binds').addEventListener('click', () => {
      this.app.input.resetBinds();
      this._renderControlBinds();
    });

    // HUD buttons
    document.getElementById('hud-tactic-pill').addEventListener('click', () => this.app.cycleTactic());
    document.getElementById('hud-cam-btn').addEventListener('click', () => this.app.cycleCamera());
    document.getElementById('hud-mute-btn').addEventListener('click', () => {
      this.app.audio.unlock();
      const muted = this.app.audio.toggleMute();
      document.getElementById('hud-mute-btn').textContent = muted ? 'Sound: OFF' : 'Sound: ON';
    });
    document.getElementById('hud-fs-btn').addEventListener('click', () => {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen && document.documentElement.requestFullscreen().catch(() => {});
      } else {
        document.exitFullscreen && document.exitFullscreen().catch(() => {});
      }
    });
    document.getElementById('hud-pause-btn').addEventListener('click', () => this.app.togglePause());
    document.getElementById('replay-skip-btn').addEventListener('click', () => this.app.engine.skipReplay());

    // Match modal buttons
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

    // On-screen touch buttons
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

  updatePhaseUI(phase) {
    const hud = document.getElementById('hud');
    const menu = document.getElementById('main-menu');
    const modal = document.getElementById('match-modal');
    const rbar = document.getElementById('replay-bar');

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

  updateHUD(engine, inputOut, fps, dt) {
    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0) document.getElementById('event-banner').classList.remove('show');
    }

    // Scoreboard
    document.getElementById('sb-home-name').textContent = engine.homeTeam.shortName;
    document.getElementById('sb-away-name').textContent = engine.awayTeam.shortName;
    document.getElementById('sb-home-color').style.background = engine.homeTeam.accentHex;
    document.getElementById('sb-away-color').style.background = engine.awayTeam.accentHex;
    document.getElementById('sb-home-score').textContent = String(engine.stats.goals[0]);
    document.getElementById('sb-away-score').textContent = String(engine.stats.goals[1]);

    const mins = Math.floor(engine.matchClockSec / 60);
    const secs = Math.floor(engine.matchClockSec % 60);
    document.getElementById('sb-clock').textContent = engine.mode === 'training'
      ? 'TRAIN'
      : `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    document.getElementById('sb-half').textContent = engine.mode === 'training' ? 'FREE' : (engine.half === 1 ? '1ST' : '2ND');
    document.getElementById('hud-fps').textContent = `${Math.round(fps)} FPS`;

    // Controlled player plate
    const cp = engine.controlledPlayer;
    if (cp) {
      document.getElementById('pp-name').textContent = cp.def.name;
      document.getElementById('pp-meta').textContent = `#${cp.def.number} ${cp.def.role}`;
      const stam = Math.round(cp.stamina);
      document.getElementById('stamina-val').textContent = `${stam}%`;
      const sf = document.getElementById('stamina-fill');
      sf.style.width = `${stam}%`;
      sf.style.background = stam < 25 ? '#ef4444' : (stam < 55 ? '#f59e0b' : 'linear-gradient(90deg,#10b981,#34d399)');
    }

    // Power gauge (eFootball color-coded for finesse/chip)
    const pwr = inputOut ? inputOut.chargePower : 0;
    const pf = document.getElementById('power-fill');
    pf.style.width = `${Math.round(pwr * 100)}%`;
    pf.className = 'bar-fill' + (inputOut && inputOut.chargeStyle === 'finesse' ? ' finesse' : (inputOut && inputOut.chargeStyle === 'chip' ? ' chip' : ''));
    document.getElementById('power-val').textContent = `${Math.round(pwr * 100)}%`;
    const pLabel = inputOut && inputOut.chargeStyle === 'finesse' ? 'Finesse Power' : (inputOut && inputOut.chargeStyle === 'chip' ? 'Chip Power' : 'Kick Power');
    document.getElementById('power-label').textContent = pLabel;

    // Tactical minimap (all 22 players + ball)
    this._drawMinimap(engine);

    // Developer Gameplay Debug Overlay (only updated when enabled via F9)
    if (this.app.debugEnabled) {
      this._updateDebugOverlay(engine, fps);
    }
  }


  _updateDebugOverlay(e, fps) {
    const row = (k, v) => `<div class="dbg-row"><span class="dbg-k">${k}</span><span class="dbg-v">${v}</span></div>`;
    document.getElementById('dbg-control').innerHTML =
      row('Controlled ID', e.controlledPlayerId || 'NONE') +
      row('Ball Owner ID', e.ballOwnerId || 'IN_FLIGHT') +
      row('Pass Receiver ID', e.passReceiverId || 'NONE') +
      row('Last Kicker ID', e.lastKickerId || 'NONE');

    const pp = e.pendingPass;
    const candTxt = (e.lastPassCandidates || []).slice(0, 3)
      .map(c => `${c.player.def.name.split(' ').pop()}(${c.dist}m:${c.score})`).join(', ') || '—';
    document.getElementById('dbg-pass').innerHTML =
      row('Receiving State', pp ? pp.state : 'IDLE') +
      row('Candidates', candTxt) +
      row('Pass Dir', pp ? `${pp.passDir.x.toFixed(2)}, ${pp.passDir.z.toFixed(2)}` : '—') +
      row('Intercept Pt', pp && pp.interception ? `${pp.interception.x.toFixed(1)}, ${pp.interception.z.toFixed(1)}` : '—') +
      row('Rec / Ball ETA', pp ? `${pp.receiverArrivalTime.toFixed(2)}s / ${pp.ballArrivalTime.toFixed(2)}s` : '—');

    const gkt = e.ai ? e.ai.gkTelemetry : null;
    document.getElementById('dbg-gk').innerHTML =
      row('Away GK State', gkt ? gkt.state : '—') +
      row('Save Anim', gkt ? gkt.animKey : 'NONE') +
      row('Save Contact Pt', gkt && gkt.contactPt ? `${gkt.contactPt.x.toFixed(1)}, y=${gkt.contactPt.y.toFixed(1)}, z=${gkt.contactPt.z.toFixed(1)}` : '—') +
      row('Contact / Start', gkt ? `${gkt.contactTime.toFixed(2)}s / ${gkt.startTime.toFixed(2)}s` : '—');

    const b = e.ball;
    const bSpd = Math.hypot(b.vel.x, b.vel.y, b.vel.z).toFixed(1);
    const st = b.lastShotTelemetry;
    document.getElementById('dbg-phys').innerHTML =
      row('Ball Vel / Spd', `${bSpd} m/s (${b.vel.x.toFixed(1)}, ${b.vel.y.toFixed(1)}, ${b.vel.z.toFixed(1)})`) +
      row('Ball Spin Y / Knuckle', `${b.spin.y.toFixed(1)} rad/s · seed=${b.knuckleSeed.toFixed(1)}`) +
      row('Last Shot', st ? `${st.label} (${st.power}% · ${st.elevDeg}° · y=${st.targetY}m)` : '—') +
      row('Last Collision', b.lastCollisionEvent);

    const gd = this.app.renderer.getRenderDiagnostics();
    const lastSw = e.controlMgr.switchLog.length > 0 ? e.controlMgr.switchLog[e.controlMgr.switchLog.length - 1] : null;
    document.getElementById('dbg-gfx').innerHTML =
      row('CSS / Buffer', `${gd.cssW}×${gd.cssH} → ${gd.glW}×${gd.glH}`) +
      row('DPR / Scale', `${gd.browserDPR.toFixed(2)} × ${Math.round(gd.renderScale*100)}%`) +
      row('Draw / Tris', `${gd.drawCalls} calls · ${gd.triangles} tris · ${Math.round(fps)} FPS`) +
      row('Last Switch', lastSw ? `${lastSw.reason} (${lastSw.prevId || '-'}→${lastSw.nextId})` : '—');
  }

  _drawMinimap(engine) {
    const ctx = this.minimapCtx;
    const w = this.minimapCanvas.width, h = this.minimapCanvas.height;
    ctx.clearRect(0, 0, w, h);

    // Pitch surface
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

    // Ball dot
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

    this.input.onTacticKey = (t) => this.setTactic(t);
    this.input.onPauseKey = () => {
      if (this.engine.phase === 'replay') this.engine.skipReplay();
      else this.togglePause();
    };
    this.input.onCameraKey = () => this.cycleCamera();
    this.input.onDebugKey = () => this.toggleDebug();
    this.debugEnabled = false;

    this.accumulator = 0;
    this.lastTime = performance.now();
    this.fps = 60;
    this.fpsCap = 0;
    this.frameCount = 0;
    this.fpsTimer = 0;
    this.lastRenderMs = 0;
    this.lastSimMs = 0;
    this.lastInputOut = null;
    this.rafId = null;

    window.addEventListener('resize', () => this.renderer.resize());
    window.__FOOTBALL_ENGINE__ = this;
  }

  launch(mode) {
    this.audio.unlock();
    this.audio.playMenuClick();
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
    if (this.rafId) cancelAnimationFrame(this.rafId);
    const loop = (now) => {
      this.rafId = requestAnimationFrame(loop);
      const rawDt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
      this.lastTime = now;

      // FPS measurement
      this.frameCount++;
      this.fpsTimer += rawDt;
      if (this.fpsTimer >= 0.5) {
        this.fps = this.frameCount / this.fpsTimer;
        this.frameCount = 0;
        this.fpsTimer = 0;
      }

      // Fixed 60Hz simulation step with accumulator
      this.accumulator += rawDt;
      let steps = 0;
      while (this.accumulator >= FIXED_DT && steps < 4) {
        const owner = this.engine.ballOwner;
        const hasPoss = !!(owner && owner.teamIndex === 0);
        const isReceiving = !hasPoss && !!(this.engine.pendingPass && this.engine.pendingPass.receiverId === this.engine.controlledPlayerId);
        this.lastInputOut = this.input.resolveTick(hasPoss, this.engine.simTime, isReceiving);
        this.engine.step(this.lastInputOut);
        this.accumulator -= FIXED_DT;
        steps++;
      }

      // Render 3D scene & HUD (with render submission CPU timing)
      const tRen0 = performance.now();
      this.renderer.render(this.engine, rawDt);
      this.lastRenderMs = performance.now() - tRen0;
      if (this.engine.phase !== 'menu') {
        this.hud.updateHUD(this.engine, this.lastInputOut, this.fps, rawDt);
      }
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
}
window.addEventListener('DOMContentLoaded', _bootApp);
window.onload = _bootApp;


