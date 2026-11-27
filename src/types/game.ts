export type Difficulty = 'amateur' | 'professional' | 'legend';
export type FormationId = '4-3-3' | '4-2-3-1' | '4-4-2' | '3-5-2';
export type CameraMode = 'broadcast' | 'tactical' | 'stadium' | 'player';
export type GraphicsPreset = 'low' | 'medium' | 'high' | 'ultra';
export type TacticalPreset = 'balanced' | 'attacking' | 'counter' | 'defensive';
export type GameMode = 'match' | 'training';

export type PlayerRole =
  | 'GK'
  | 'LB'
  | 'LCB'
  | 'CB'
  | 'RCB'
  | 'RB'
  | 'LWB'
  | 'RWB'
  | 'CDM'
  | 'LCM'
  | 'CM'
  | 'RCM'
  | 'CAM'
  | 'LW'
  | 'RW'
  | 'LM'
  | 'RM'
  | 'ST'
  | 'LST'
  | 'RST';

export type AnimState =
  | 'idle'
  | 'walk'
  | 'jog'
  | 'sprint'
  | 'turn'
  | 'dribble'
  | 'receive'
  | 'pass_short'
  | 'pass_long'
  | 'cross'
  | 'shoot'
  | 'finesse'
  | 'tackle'
  | 'slide'
  | 'jump'
  | 'header'
  | 'fall'
  | 'getup'
  | 'celebrate'
  | 'gk_dive_left'
  | 'gk_dive_right'
  | 'gk_catch'
  | 'gk_throw';

export type MatchPhase =
  | 'menu'
  | 'kickoff'
  | 'playing'
  | 'throw_in'
  | 'corner'
  | 'goal_kick'
  | 'free_kick'
  | 'penalty'
  | 'goal_celebration'
  | 'replay'
  | 'halftime'
  | 'fulltime'
  | 'paused';

export interface PlayerAttributes {
  acceleration: number;
  sprintSpeed: number;
  stamina: number;
  strength: number;
  agility: number;
  balance: number;
  ballControl: number;
  dribbling: number;
  shortPassing: number;
  longPassing: number;
  finishing: number;
  shotPower: number;
  curve: number;
  defensiveAwareness: number;
  standingTackle: number;
  slidingTackle: number;
  gkReflexes: number;
  gkPositioning: number;
}

export interface PlayerAppearance {
  skinColor: number;
  hairColor: number;
  hairStyle: 'short' | 'fade' | 'curly' | 'buzz';
  height: number; // meters, e.g. 1.74 - 1.95
  bootColor: number;
}

export interface PlayerDefinition {
  id: string;
  name: string;
  number: number;
  role: PlayerRole;
  preferredFoot: 'R' | 'L';
  attributes: PlayerAttributes;
  appearance: PlayerAppearance;
}

export interface TeamDefinition {
  id: string;
  name: string;
  shortName: string; // 3-letter broadcast code
  primaryColor: number;
  secondaryColor: number;
  shortsColor: number;
  socksColor: number;
  gkColor: number;
  accentHex: string;
  defaultFormation: FormationId;
  rating: { att: number; mid: number; def: number };
  players: PlayerDefinition[];
}

export interface FormationSlot {
  role: PlayerRole;
  x: number; // -1 (own goal) to +1 (opponent goal), normalized pitch half-length
  z: number; // -1 (left touchline) to +1 (right touchline), normalized pitch half-width
}

export interface KeyBindings {
  moveUp: string;
  moveDown: string;
  moveLeft: string;
  moveRight: string;
  sprint: string;
  closeControl: string;
  shortPass: string;
  throughBall: string;
  loftedPass: string;
  shoot: string;
  finesseMod: string;
  modifierQ: string;
  skillMod: string;
  pause: string;
  cameraCycle: string;
}

export interface MatchStats {
  goals: [number, number];
  shots: [number, number];
  shotsOnTarget: [number, number];
  possessionTicks: [number, number];
  passesAttempted: [number, number];
  passesCompleted: [number, number];
  tackles: [number, number];
  fouls: [number, number];
  yellowCards: [number, number];
  redCards: [number, number];
  corners: [number, number];
  offsides: [number, number];
  saves: [number, number];
}

export interface ReplayFrame {
  t: number;
  ballPos: [number, number, number];
  ballSpin: [number, number, number];
  players: Array<{
    x: number;
    y: number;
    z: number;
    rotY: number;
    anim: AnimState;
    animTime: number;
  }>;
}
