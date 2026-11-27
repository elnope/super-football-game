// ============================================================================
// SI-UNIT BALL PHYSICS ENGINE (60Hz FIXED STEP, 240Hz CCD, MAGNUS, KNUCKLE,
// DIPPING, RISING, CONTEXTUAL SHOT ACCURACY, IFAB LAW 10 & DEFORMABLE NETS)
// ============================================================================
import { GoalNetSystem } from './GoalNetPhysics';

export const PITCH_W = 105;        // X: -52.5 to +52.5
export const PITCH_H = 68;         // Z: -34.0 to +34.0
export const HALF_W = PITCH_W / 2;
export const HALF_H = PITCH_H / 2;
export const GOAL_W = 7.32;
export const GOAL_H = 2.44;
export const GOAL_DEPTH = 2.45;
export const BALL_R = 0.11;        // Official FIFA Size 5 radius (0.11 m)
export const BALL_MASS = 0.43;     // Official FIFA Size 5 mass (0.43 kg)
export const AIR_DENSITY = 1.225;  // kg/m^3
export const BALL_AREA = Math.PI * BALL_R * BALL_R;
export const FIXED_DT = 1 / 60;

export const BALL_CD = 0.22;       // Supercritical match-ball aerodynamic drag coeff (Goff & Asai / MDPI)
export const BALL_CD_SUBCRITICAL = 0.44; // Subcritical low-speed drag coeff before boundary-layer transition
export const BALL_CL = 0.36;       // Reference Magnus lift scale for spin-ratio bounded curve
export const DRAG_FACTOR = (0.5 * AIR_DENSITY * BALL_CD * BALL_AREA) / BALL_MASS;
export const DRAG_PREFACTOR = (0.5 * AIR_DENSITY * BALL_AREA) / BALL_MASS;
export const MAGNUS_FACTOR = (BALL_CL * (8 / 3) * Math.PI * AIR_DENSITY * Math.pow(BALL_R, 3)) / BALL_MASS;

/**
 * Computes FIFA Size 5 drag coefficient Cd(v) across the Reynolds drag-crisis transition
 * (~9-15 m/s, Re ~ 1.3e5-2.2e5 per Goff & Asai / MDPI Applied Sciences 2021).
 */
export function computeAeroCd(speed: number): number {
  const transition = 1 / (1 + Math.exp((speed - 11.5) * 0.48));
  return BALL_CD + (BALL_CD_SUBCRITICAL - BALL_CD) * transition;
}

/**
 * Computes spin-ratio-bounded Magnus lift efficiency factor so high-spin kicks bend
 * crisply while preventing non-physical infinite lift at extreme spin ratios S = omega*R/v.
 */
export function computeMagnusSpinScale(spinMag: number, speed: number): number {
  if (spinMag < 0.05 || speed < 0.5) return 0;
  const spinRatio = (spinMag * BALL_R) / Math.max(2.5, speed);
  // Realistic FIFA Size 5 aerodynamic saturation curve (Goff & Asai: saturates near Cl ~ 0.38 at high spin ratio)
  const effectiveCl = (0.44 * spinRatio) / (0.36 + spinRatio);
  const linearRef = BALL_CL * spinRatio;
  return linearRef > 1e-4 ? Math.max(0.55, Math.min(1.04, effectiveCl / linearRef)) : 1.0;
}

export type BallContactRegime = 'AIRBORNE' | 'SLIDING' | 'ROLLING' | 'BOUNCING' | 'RESTING';
export type TurfPresetId = 'standard_grass' | 'fast_firm' | 'slow_soft';

export interface TurfSurfacePreset {
  id: TurfPresetId;
  label: string;
  rollingDecel: number;            // Natural turf rolling deceleration (m/s^2)
  rollingViscous: number;          // Speed-dependent turf resistance (1/s)
  slidingFriction: number;         // Kinetic turf friction during slip (m/s^2)
  restitution: number;             // Vertical bounce coefficient
  bounceTangentialRetention: number;
  spinDecayAir: number;            // Per-second spin retention in air
  spinDecayGround: number;         // Per-second sidespin retention on turf
}

export const TURF_PRESETS: Record<TurfPresetId, TurfSurfacePreset> = {
  standard_grass: {
    id: 'standard_grass',
    label: 'Standard Natural Grass',
    rollingDecel: 0.78,            // Calibrated to FIFA Quality Pro / ISSS natural stadium turf
    rollingViscous: 0.036,
    slidingFriction: 2.25,
    restitution: 0.54,
    bounceTangentialRetention: 0.85,
    spinDecayAir: 0.86,
    spinDecayGround: 0.58,
  },
  fast_firm: {
    id: 'fast_firm',
    label: 'Fast Firm Pitch',
    rollingDecel: 0.56,
    rollingViscous: 0.024,
    slidingFriction: 1.75,
    restitution: 0.62,
    bounceTangentialRetention: 0.90,
    spinDecayAir: 0.86,
    spinDecayGround: 0.68,
  },
  slow_soft: {
    id: 'slow_soft',
    label: 'Slow Soft Pitch',
    rollingDecel: 1.12,
    rollingViscous: 0.052,
    slidingFriction: 2.95,
    restitution: 0.44,
    bounceTangentialRetention: 0.78,
    spinDecayAir: 0.86,
    spinDecayGround: 0.46,
  },
};

export const ROLLING_DECEL = TURF_PRESETS.standard_grass.rollingDecel;
export const ROLLING_VISCOUS = TURF_PRESETS.standard_grass.rollingViscous;
export const GRASS_RESTITUTION = TURF_PRESETS.standard_grass.restitution;

/**
 * Computes exact stopping distance (m) for a ground-rolling ball on the given turf preset.
 * Solves dv/dt = -(a + b*v) analytically: d = (v0/b) - (a/b^2) * ln(1 + (b/a)*v0).
 */
export function estimateRollingStoppingDistance(
  speed: number,
  surface: TurfSurfacePreset = TURF_PRESETS.standard_grass
): number {
  const v0 = Math.max(0, speed);
  if (v0 <= 0.04) return 0;
  const a = surface.rollingDecel;
  const b = surface.rollingViscous;
  if (b < 1e-5) return (v0 * v0) / (2 * Math.max(0.1, a));
  return v0 / b - (a / (b * b)) * Math.log(1 + (b * v0) / a);
}

/**
 * Estimates initial rolling speed (m/s) required to cover distance `dist` and arrive at `arrivalSpeed`
 * on the given turf preset (exact inverse of dv/dt = -(a + b*v) plus aerodynamic drag buffer).
 */
export function estimateRequiredGroundLaunchSpeed(
  dist: number,
  arrivalSpeed: number,
  surface: TurfSurfacePreset = TURF_PRESETS.standard_grass
): number {
  const d = Math.max(0.5, dist);
  const vArr = Math.max(0.5, arrivalSpeed);
  // Effective constant-decel bracket: v_launch = sqrt(v_arr^2 + 2 * a_eff * d)
  const aEff = surface.rollingDecel + surface.rollingViscous * (vArr + 5.5) + 0.12;
  return Math.sqrt(vArr * vArr + 2 * aEff * d);
}

/**
 * Mulberry32 deterministic PRNG for reproducible physics & shot dispersion tests.
 */
export function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Clamped Box-Muller standard normal sample (~N(0,1), clamped to [-2.6, 2.6]).
 */
export function sampleNormal(rng: () => number = Math.random): number {
  const u1 = Math.max(1e-6, rng());
  const u2 = rng();
  const z = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
  return Math.max(-2.6, Math.min(2.6, z));
}

export interface ShotProfile {
  label: string;
  minSpd: number;
  maxSpd: number;
  minY: number;
  maxY: number;
  sidespin: number;
  topspin: number;
  accPen: number;
  anim: string;
  prep: number;
  knuckle?: boolean;
  rising?: boolean;
  dipping?: boolean;
  chip?: boolean;
  lowDriven?: boolean;
  trailColor: number;
}

// 9 Distinct Physical Shot Profiles (FC Online + eFootball 2026 inspired)
export const SHOT_PROFILES: Record<string, ShotProfile> = {
  normal_shot: {
    label: 'Normal Shot',
    minSpd: 20.5, maxSpd: 32.5,
    minY: 0.44, maxY: 3.05,
    sidespin: 0, topspin: 5,
    accPen: 0.12, anim: 'shoot', prep: 0.04,
    trailColor: 0xe2e8f0,
  },
  finesse_shot: {
    label: 'Finesse (Z+D)',
    minSpd: 20.2, maxSpd: 28.0,
    minY: 0.65, maxY: 2.46,
    sidespin: 40, topspin: 18,
    accPen: 0.098, anim: 'finesse', prep: 0.06,
    trailColor: 0x38bdf8,
  },
  chip_shot: {
    label: 'Chip (Q+D)',
    minSpd: 10.5, maxSpd: 16.5,
    minY: 3.15, maxY: 4.45,
    sidespin: 0, topspin: -12,
    accPen: 0.12, anim: 'pass_long', prep: 0.05,
    chip: true,
    trailColor: 0xc084fc,
  },
  outside_shot: {
    label: 'Trivela (C+D)',
    minSpd: 22.2, maxSpd: 31.2,
    minY: 0.62, maxY: 2.42,
    sidespin: -36, topspin: 14,
    accPen: 0.10, anim: 'finesse', prep: 0.06,
    trailColor: 0xf59e0b,
  },
  low_driven_shot: {
    label: 'Low Driven (DD)',
    minSpd: 26.5, maxSpd: 34.8,
    minY: 0.16, maxY: 0.42,
    sidespin: 0, topspin: -6,
    accPen: 0.10, anim: 'shoot', prep: 0.03,
    lowDriven: true,
    trailColor: 0x34d399,
  },
  power_shot: {
    label: 'Power (Sh+D)',
    minSpd: 31.5, maxSpd: 38.2,
    minY: 0.85, maxY: 3.25,
    sidespin: 0, topspin: 8,
    accPen: 0.18, anim: 'shoot', prep: 0.12,
    trailColor: 0xf97316,
  },
  knuckleball_shot: {
    label: 'Knuckle (Sh+Z+D)',
    minSpd: 27.5, maxSpd: 35.0,
    minY: 1.05, maxY: 2.52,
    sidespin: 0, topspin: 0,
    accPen: 0.17, anim: 'shoot', prep: 0.10,
    knuckle: true,
    trailColor: 0xe879f9,
  },
  dipping_shot: {
    label: 'Dipping (Sh+Q+D)',
    minSpd: 24.5, maxSpd: 31.8,
    minY: 0.90, maxY: 2.24,
    sidespin: 0, topspin: 78,
    accPen: 0.14, anim: 'shoot', prep: 0.09,
    dipping: true,
    trailColor: 0x22d3ee,
  },
  rising_shot: {
    label: 'Rising (Sh+C+D)',
    minSpd: 27.8, maxSpd: 35.2,
    minY: 1.55, maxY: 2.34,
    sidespin: 0, topspin: -40,
    accPen: 0.14, anim: 'shoot', prep: 0.09,
    rising: true,
    trailColor: 0xfacc15,
  },
};

export interface ShotContextParams {
  shooterX: number;
  shooterZ: number;
  goalX: number;
  attackDir: number;
  aimDirZ: number;         // user/AI lateral aim intent [-1..+1]
  power: number;           // 0..1
  shotType: string;
  finishing: number;       // 40..99
  shotPower: number;       // 40..99
  balance: number;         // 40..99
  bodyAlignment: number;   // dot(facing, toGoal) in [-1..+1]
  usingWeakFoot: boolean;
  weakFootRating?: number; // 1..5 (default 3)
  sprintSpeed: number;     // current horizontal speed m/s
  stamina: number;         // 0..100
  defensivePressure: number; // 0..1
  ballHeight: number;      // meters
  incomingBallSpeed: number; // m/s (first-time strike difficulty)
  prepTime: number;        // seconds of composure before strike (0..0.5)
  isHeader?: boolean;
  rng?: () => number;
}

export interface ContextualShotDispersion {
  aimZ: number;            // realistic blended target Z (no automatic corner lock!)
  errAngle: number;        // radians horizontal launch dispersion
  errElevY: number;        // meters vertical goal-line dispersion
  sigmaAngleDeg: number;
  sigmaElevM: number;
  difficultyScore: number; // 0 (tap-in) .. 1 (extreme)
}

/**
 * Contextual football shooting accuracy & aim model.
 * Combines google-research/football AI_GetShotDirection's blended aim approach (no automatic
 * inside-post locking!) with 15 physical biomechanical/situational dispersion factors.
 * Zero hardcoded goal-percentage quotas: every miss, save, or corner finish emerges from physics!
 */
export function computeContextualShotDispersion(ctx: ShotContextParams): ContextualShotDispersion {
  const rng = ctx.rng || Math.random;
  const profile = SHOT_PROFILES[ctx.shotType] || SHOT_PROFILES.normal_shot;

  const dx = Math.abs(ctx.goalX - ctx.shooterX);
  const dist = Math.max(2.0, Math.hypot(dx, ctx.shooterZ));
  const halfGoal = GOAL_W * 0.5;

  // Visible angular opening of goalmouth from shooter's vantage point
  const angTop = Math.atan2(halfGoal - ctx.shooterZ, Math.max(0.5, dx));
  const angBot = Math.atan2(-halfGoal - ctx.shooterZ, Math.max(0.5, dx));
  const visibleAngleRad = Math.max(0.06, Math.abs(angTop - angBot));
  const tightAngleFactor = Math.max(0, Math.min(1, (0.48 - visibleAngleRad) / 0.34));

  // Blended aim Z (inspired by gfootball AI_GetShotDirection):
  // User lateral stick/arrows steer across the goal face (max ~2.75m, NOT auto-locked to ±3.44m post!)
  // Neutral aim aims modestly off-center based on angle rather than auto-pinning top bins.
  const lateralIntent = Math.max(-1, Math.min(1, ctx.aimDirZ));
  const aimReach = ctx.shotType === 'finesse_shot' ? 3.08 : 2.96;
  const baseAimZ =
    Math.abs(lateralIntent) > 0.08
      ? lateralIntent * aimReach
      : -Math.sign(ctx.shooterZ || 1) * Math.min(1.65, Math.abs(ctx.shooterZ) * 0.14);

  // Attribute quality factors (normalized 0..1)
  const finNorm = Math.max(0.35, Math.min(1.0, ctx.finishing / 99));
  const balNorm = Math.max(0.35, Math.min(1.0, ctx.balance / 99));
  const skillErrorScale = 1.48 - finNorm * 0.72; // 99 finishing -> 0.76x, 70 finishing -> 0.97x

  // Physical error components
  const distFactor = Math.max(0, (dist - 7.5) / 28.0);                       // 0 inside 6yd, ~0.8 at 30m
  const overPower = Math.max(0, ctx.power - 0.68) * 1.9;                     // overpowering sacrifices control
  const bodyError = Math.max(0, 1 - Math.max(-0.2, ctx.bodyAlignment)) * 0.85; // turning / off-axis body
  const wfRating = ctx.weakFootRating ?? 3;
  const weakFootPen = ctx.usingWeakFoot ? (6 - wfRating) * 0.13 : 0;         // 3* WF -> +0.39
  const sprintPen = Math.max(0, (ctx.sprintSpeed - 4.2) / 5.2) * (1.15 - balNorm * 0.35);
  const staminaPen = Math.max(0, (55 - ctx.stamina) / 55) * 0.42;
  const pressurePen = Math.max(0, Math.min(1, ctx.defensivePressure)) * 0.88;
  const aerialPen = ctx.isHeader
    ? 0.62
    : ctx.ballHeight > 0.35
    ? Math.min(0.85, (ctx.ballHeight - 0.30) * 0.62)
    : 0;
  const firstTimePen = ctx.incomingBallSpeed > 5.0 ? Math.min(0.55, (ctx.incomingBallSpeed - 5.0) / 24) : 0;
  const rushPen = Math.max(0, 0.22 - ctx.prepTime) * 0.95;

  // Shot-type inherent precision modifier
  const typeMod = profile.accPen / 0.12; // finesse ~0.63, normal 1.0, power 1.5, knuckle 1.42

  // Angular standard deviation in radians:
  // Clean unpressured 10m shot by 90 finisher -> ~0.044 rad (~2.5° -> ~0.44m std at 10m -> sharp & fair!)
  // Pressured sprinting 22m weak-foot power shot -> ~0.16 rad (~9.2° -> realistic misses wide/over!)
  const baseSigmaRad =
    (0.036 +
      distFactor * 0.034 +
      tightAngleFactor * 0.045 +
      overPower * 0.048 +
      bodyError * 0.056 +
      weakFootPen * 0.046 +
      sprintPen * 0.034 +
      staminaPen * 0.025 +
      pressurePen * 0.064 +
      aerialPen * 0.048 +
      firstTimePen * 0.032 +
      rushPen * 0.024) *
    skillErrorScale *
    typeMod;

  // Vertical goal-line standard deviation in meters:
  // Over-powered, off-balance, pressured, or volley shots skew upward (over the bar!)
  const baseSigmaElevM =
    (0.24 +
      distFactor * 0.32 +
      overPower * 0.68 +
      bodyError * 0.42 +
      weakFootPen * 0.30 +
      sprintPen * 0.26 +
      pressurePen * 0.48 +
      aerialPen * 0.56 +
      firstTimePen * 0.28) *
    skillErrorScale *
    (profile.lowDriven ? 0.32 : typeMod);

  const errAngle = sampleNormal(rng) * baseSigmaRad;
  // Positive upward bias when leaning back (overpowered / pressured / volley)
  const leanBackBias =
    profile.lowDriven
      ? 0
      : (overPower * 0.32 + pressurePen * 0.16 + aerialPen * 0.22 + bodyError * 0.14);
  const errElevY = sampleNormal(rng) * baseSigmaElevM + leanBackBias;

  const difficultyScore = Math.max(
    0,
    Math.min(
      1,
      distFactor * 0.26 +
        tightAngleFactor * 0.18 +
        pressurePen * 0.24 +
        bodyError * 0.14 +
        weakFootPen * 0.12 +
        aerialPen * 0.12 +
        overPower * 0.10
    )
  );

  return {
    aimZ: baseAimZ,
    errAngle,
    errElevY,
    sigmaAngleDeg: +(baseSigmaRad * (180 / Math.PI)).toFixed(2),
    sigmaElevM: +baseSigmaElevM.toFixed(2),
    difficultyScore: +difficultyScore.toFixed(2),
  };
}

export interface BallSimState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  sx: number;
  sy: number;
  sz: number;
  knuckleSeed: number;
  ft: number;
  regime?: BallContactRegime;
}

export interface TrajectoryPoint {
  t: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
}

export interface SolvedShotSolution {
  vx: number;
  vy: number;
  vz: number;
  spinX: number;
  spinY: number;
  spinZ: number;
  targetY: number;
  peakY: number;
  predictedGoalY: number;
  predictedGoalZ: number;
  lateralBend: number;
  launchElevDeg: number;
}

/**
 * Pure single-substep SI kinematic integrator shared by live physics,
 * authoritative trajectory prediction, passing solver, AND ballistic shot solving.
 * Separates AIRBORNE, BOUNCING, SLIDING, ROLLING, and RESTING physical contact regimes.
 */
export function integrateBallSubstep(
  st: BallSimState,
  subDt: number,
  surface: TurfSurfacePreset = TURF_PRESETS.standard_grass
): boolean {
  const GROUND_EPS = 0.0025;
  let bounced = false;
  const isGroundContact = st.y <= BALL_R + GROUND_EPS && st.vy <= 0.05;

  if (!isGroundContact) {
    // ===================== REGIME 1: AIRBORNE =====================
    st.regime = 'AIRBORNE';

    // 1. Gravity (9.81 m/s^2)
    st.vy -= 9.81 * subDt;

    // 2. Reynolds-dependent aerodynamic drag (Goff & Asai / MDPI drag crisis transition)
    const speed = Math.hypot(st.vx, st.vy, st.vz);
    if (speed > 0.01) {
      const cd = computeAeroCd(speed);
      const dragDecel = Math.min(0.45, DRAG_PREFACTOR * cd * speed * subDt);
      const scale = 1 - dragDecel;
      st.vx *= scale;
      st.vy *= scale;
      st.vz *= scale;
    }

    // 3. Spin-ratio-bounded Magnus force: a = MAGNUS_FACTOR * scale(S) * (omega x v)
    const spinMagAir = Math.hypot(st.sx, st.sy, st.sz);
    if (spinMagAir > 0.05 && speed > 0.5) {
      const mScale = MAGNUS_FACTOR * computeMagnusSpinScale(spinMagAir, speed);
      const mx = st.sy * st.vz - st.sz * st.vy;
      const my = st.sz * st.vx - st.sx * st.vz;
      const mz = st.sx * st.vy - st.sy * st.vx;
      st.vx += Math.max(-32, Math.min(32, mx * mScale)) * subDt;
      st.vy += Math.max(-24, Math.min(24, my * mScale)) * subDt;
      st.vz += Math.max(-32, Math.min(32, mz * mScale)) * subDt;
    }

    // 3b. Smooth deterministic low-spin Knuckleball unsteady vortex-shedding force
    // Uses smooth onset/decay envelope (zero abrupt zigzag discontinuities)
    if (st.knuckleSeed && speed > 10.5 && st.y > BALL_R + 0.05) {
      const lowSpinGain = Math.max(0, 1 - spinMagAir / 6.0);
      if (lowSpinGain > 0.1) {
        const hSpd = Math.max(1, Math.hypot(st.vx, st.vz));
        const perpX = -st.vz / hSpd;
        const perpZ = st.vx / hSpd;
        const t = st.ft || 0;
        const sd = st.knuckleSeed;
        // Smooth launch ramp over first 0.14s so initial exit off the boot is crisp and natural
        const onset = Math.min(1, t / 0.14);
        const smoothOnset = onset * onset * (3 - 2 * onset);
        const speedScale = Math.min(1.45, (speed / 24.5) * (speed / 24.5));
        const swayLat =
          17.2 *
          smoothOnset *
          lowSpinGain *
          speedScale *
          (Math.sin(t * 8.6 + sd) + 0.48 * Math.cos(t * 14.2 + sd * 1.7));
        const lateDrop = t > 0.34 ? -6.2 * lowSpinGain * speedScale * Math.min(1, (t - 0.34) * 2.6) : 0;
        const swayVert = 4.6 * smoothOnset * lowSpinGain * speedScale * Math.sin(t * 11.4 + sd * 1.3) + lateDrop;
        st.vx += perpX * swayLat * subDt;
        st.vz += perpZ * swayLat * subDt;
        st.vy += swayVert * subDt;
      }
    }

    // 4. Aerodynamic spin decay
    const sDecay = Math.pow(surface.spinDecayAir, subDt);
    st.sx *= sDecay;
    st.sy *= sDecay;
    st.sz *= sDecay;

    // 5. Integrate position
    st.x += st.vx * subDt;
    st.y += st.vy * subDt;
    st.z += st.vz * subDt;

    // 6. Ground impact -> BOUNCING or settle into ground contact
    if (st.y <= BALL_R) {
      st.y = BALL_R;
      if (st.vy < -0.78) {
        st.regime = 'BOUNCING';
        st.vy = -st.vy * surface.restitution;
        // Tangential turf impact couples linear speed & spin realistically
        const ret = surface.bounceTangentialRetention;
        st.vx *= ret;
        st.vz *= ret;
        // Blend horizontal rolling spin partway toward pure rolling on bounce
        const targetSx = st.vz / BALL_R;
        const targetSz = -st.vx / BALL_R;
        st.sx = st.sx * 0.55 + targetSx * 0.45;
        st.sz = st.sz * 0.55 + targetSz * 0.45;
        st.sy *= 0.78;
        bounced = true;
      } else {
        st.vy = 0;
      }
    }
  } else {
    // ===================== GROUND REGIMES: SLIDING / ROLLING / RESTING =====================
    st.y = BALL_R;
    st.vy = 0;

    // Subtle aerodynamic drag still acts on fast ground balls
    const hSpd0 = Math.hypot(st.vx, st.vz);
    if (hSpd0 > 0.04) {
      const airDecel = Math.min(0.2, DRAG_FACTOR * hSpd0 * subDt);
      st.vx *= 1 - airDecel;
      st.vz *= 1 - airDecel;
    }

    // Ground sidespin gentle curve + turf spin decay
    if (Math.abs(st.sy) > 0.25 && hSpd0 > 1.0) {
      const mx = st.sy * st.vz * MAGNUS_FACTOR * 0.35;
      const mz = -st.sy * st.vx * MAGNUS_FACTOR * 0.35;
      st.vx += Math.max(-6, Math.min(6, mx)) * subDt;
      st.vz += Math.max(-6, Math.min(6, mz)) * subDt;
    }
    st.sy *= Math.pow(surface.spinDecayGround, subDt);

    // Compute contact-patch slip velocity: v_slip = v_horiz - (omega_horiz x r_bottom)
    // With r_bottom = (0, -R, 0): (sx, sy, sz) x (0, -R, 0) = (sz*R, 0, -sx*R)
    // Pure rolling satisfies: vx = -sz * R, vz = sx * R  =>  sx = vz / R, sz = -vx / R.
    const slipX = st.vx + st.sz * BALL_R;
    const slipZ = st.vz - st.sx * BALL_R;
    const slipSpd = Math.hypot(slipX, slipZ);
    const hSpd = Math.hypot(st.vx, st.vz);

    if (hSpd <= 0.045 && slipSpd <= 0.12) {
      // REGIME: RESTING
      st.regime = 'RESTING';
      st.vx = 0;
      st.vz = 0;
      st.sx = 0;
      st.sz = 0;
      st.sy *= 0.85;
    } else if (slipSpd > 0.42) {
      // REGIME: SLIDING (turf kinetic friction reduces slip and spins ball up to rolling)
      st.regime = 'SLIDING';
      // Hollow spherical shell I = (2/3) m R^2 => dv_slip/dt = -(1 + 3/2) * a_slide = -2.5 * a_slide
      const maxSlideDelta = surface.slidingFriction * subDt;
      const neededLinearDelta = slipSpd / 2.5;
      const applied = Math.min(maxSlideDelta, neededLinearDelta);
      const snx = slipX / slipSpd;
      const snz = slipZ / slipSpd;

      st.vx -= snx * applied;
      st.vz -= snz * applied;
      // Torque spins ball toward pure rolling: d(sx) = +1.5*(applied/R)*snz, d(sz) = -1.5*(applied/R)*snx
      const dOmega = (1.5 * applied) / BALL_R;
      st.sx += snz * dOmega;
      st.sz -= snx * dOmega;
    } else {
      // REGIME: ROLLING (natural grass rolling resistance + pure rolling angular sync)
      st.regime = 'ROLLING';
      const rollDecel = (surface.rollingDecel + hSpd * surface.rollingViscous) * subDt;
      const nextSpd = Math.max(0, hSpd - rollDecel);
      if (nextSpd <= 0.04) {
        st.regime = 'RESTING';
        st.vx = 0;
        st.vz = 0;
        st.sx = 0;
        st.sz = 0;
      } else {
        const scale = nextSpd / hSpd;
        st.vx *= scale;
        st.vz *= scale;
        // Maintain physical pure rolling omega = v / R
        st.sx = st.vz / BALL_R;
        st.sz = -st.vx / BALL_R;
      }
    }

    // Integrate ground position cleanly
    st.x += st.vx * subDt;
    st.z += st.vz * subDt;
  }

  st.ft = (st.ft || 0) + subDt;
  return bounced;
}

/**
 * Simulates a single candidate launch to the goal line at exact 240Hz substep resolution.
 */
function simulateShotToGoal(
  x0: number,
  y0: number,
  z0: number,
  vx: number,
  vy: number,
  vz: number,
  sx: number,
  sy: number,
  sz: number,
  knuckleSeed: number,
  goalX: number,
  attackDir: number
) {
  const st: BallSimState = { x: x0, y: y0, z: z0, vx, vy, vz, sx, sy, sz, knuckleSeed, ft: 0 };
  let peakY = y0;
  let yAtGoal = BALL_R;
  let zAtGoal = z0;
  let vyAtGoal = 0;
  let reached = false;
  let bouncedBeforeGoal = false;
  const subDt = FIXED_DT / 4; // Exact 240Hz parity with live BallPhysics.step!

  for (let tick = 0; tick < 150; tick++) {
    for (let s = 0; s < 4; s++) {
      const prevX = st.x;
      const prevY = st.y;
      const prevZ = st.z;
      const prevVy = st.vy;
      const b = integrateBallSubstep(st, subDt);
      if (b) bouncedBeforeGoal = true;
      if (st.y > peakY) peakY = st.y;
      const crossed =
        (attackDir > 0 && prevX < goalX && st.x >= goalX) ||
        (attackDir < 0 && prevX > goalX && st.x <= goalX);
      if (crossed) {
        const frac = Math.abs(st.x - prevX) > 1e-6 ? (goalX - prevX) / (st.x - prevX) : 1;
        yAtGoal = prevY + (st.y - prevY) * frac;
        zAtGoal = prevZ + (st.z - prevZ) * frac;
        vyAtGoal = prevVy + (st.vy - prevVy) * frac;
        reached = true;
        break;
      }
    }
    if (reached) break;
    if (st.y <= BALL_R + 0.002 && Math.hypot(st.vx, st.vz) < 0.2) break;
  }

  return { yAtGoal, zAtGoal, vyAtGoal, peakY, reached, bouncedBeforeGoal, flightTime: st.ft };
}

/**
 * Authoritative ballistic shot solver that maps shot profile + power gauge + contextual
 * launch error (`errAngle`, `errElevY`) to an exact 3D launch velocity & spin vector
 * under live 240Hz SI physics (zero post-release homing or artificial outcome forcing!).
 */
export function solveBallisticShot(params: {
  x0: number;
  y0: number;
  z0: number;
  goalX: number;
  aimZ: number;
  attackDir: number;
  power: number;
  shotType: string;
  shotPowerAttr: number;
  curveAttr: number;
  curlSign: number;
  errAngle: number;
  errElevY?: number;
  knuckleSeed: number;
}): SolvedShotSolution {
  const profile = SHOT_PROFILES[params.shotType] || SHOT_PROFILES.normal_shot;
  const power = Math.max(0.16, Math.min(1, params.power));
  const powerAttr = 0.86 + (params.shotPowerAttr / 100) * 0.24;
  const curveScale = 0.78 + (params.curveAttr / 100) * 0.34;
  const horizSpd = (profile.minSpd + power * (profile.maxSpd - profile.minSpd)) * powerAttr;

  // Power-driven target height + contextual vertical dispersion at launch
  const heightNorm = Math.pow(power, 0.95);
  const rawTargetY = profile.minY + heightNorm * (profile.maxY - profile.minY) + (params.errElevY || 0);
  const targetY = Math.max(profile.lowDriven ? 0.14 : 0.20, Math.min(5.2, rawTargetY));

  const rawDx = params.goalX - params.x0;
  const rawDz = params.aimZ - params.z0;
  const distToGoal = Math.max(2.0, Math.hypot(rawDx, rawDz));
  const baseNx = rawDx / distToGoal;
  const baseNz = rawDz / distToGoal;

  // Apply contextual horizontal accuracy dispersion at strike
  let sxDir = baseNx * Math.cos(params.errAngle) - baseNz * Math.sin(params.errAngle);
  let szDir = baseNx * Math.sin(params.errAngle) + baseNz * Math.cos(params.errAngle);

  const spinY = profile.sidespin !== 0 ? params.curlSign * Math.abs(profile.sidespin) * curveScale : 0;
  const topspinMag = profile.topspin * curveScale;

  // Solve horizontal lead angle so Magnus curl bends toward the dispersed aim target
  let yawOffset = 0;
  if (Math.abs(spinY) > 1) {
    // Desired Z after applying launch errAngle (so errAngle is NOT cancelled out by yaw compensation!)
    const intendedGoalZ = params.z0 + (szDir / (Math.abs(sxDir) > 1e-4 ? Math.abs(sxDir) : 1)) * Math.abs(rawDx);
    const roughSpinX = szDir * topspinMag;
    const roughSpinZ = -sxDir * topspinMag;
    for (let pass = 0; pass < 4; pass++) {
      const c = Math.cos(yawOffset);
      const s = Math.sin(yawOffset);
      const lx = sxDir * c - szDir * s;
      const lz = sxDir * s + szDir * c;
      const probe = simulateShotToGoal(
        params.x0, params.y0, params.z0,
        lx * horizSpd, 4.5, lz * horizSpd,
        roughSpinX, spinY, roughSpinZ, 0,
        params.goalX, params.attackDir
      );
      const zErr = probe.zAtGoal - intendedGoalZ;
      const corr = Math.atan2(-zErr, distToGoal) * params.attackDir;
      yawOffset = Math.max(-0.38, Math.min(0.38, yawOffset + corr * 0.88));
    }
    const c = Math.cos(yawOffset);
    const s = Math.sin(yawOffset);
    const lx = sxDir * c - szDir * s;
    const lz = sxDir * s + szDir * c;
    sxDir = lx;
    szDir = lz;
  }

  const vx = sxDir * horizSpd;
  const vz = szDir * horizSpd;
  let effTopspin = topspinMag;
  let spinX = (szDir * effTopspin) || 0;
  let spinZ = (-sxDir * effTopspin) || 0;

  if (profile.rising) {
    for (let k = 0; k < 4; k++) {
      const probe = simulateShotToGoal(
        params.x0, params.y0, params.z0,
        vx, 0.35, vz,
        spinX, spinY, spinZ, 0,
        params.goalX, params.attackDir
      );
      if (probe.yAtGoal <= targetY) break;
      effTopspin *= 0.80;
      spinX = (szDir * effTopspin) || 0;
      spinZ = (-sxDir * effTopspin) || 0;
    }
  }

  let effVx = vx;
  let effVz = vz;
  let effHorizSpd = horizSpd;
  if (profile.chip) {
    const desiredFlight = Math.max(1.25, Math.min(2.15, 0.95 + distToGoal * 0.042));
    const idealHoriz = Math.max(9.0, Math.min(18.5, (distToGoal / desiredFlight) * 1.16 * (0.90 + power * 0.22)));
    effHorizSpd = idealHoriz;
    effVx = sxDir * effHorizSpd;
    effVz = szDir * effHorizSpd;
  }

  // Solve launch vy via monotonic bisection against 240Hz physics
  let lo = profile.chip ? 6.5 : profile.rising ? 0.35 : profile.lowDriven ? 0.15 : 0.6;
  let hi = profile.chip ? 16.5 : profile.dipping ? 22.0 : profile.lowDriven ? 3.2 : 21.0;
  let bestVy = (lo + hi) * 0.5;
  let lastSim = simulateShotToGoal(
    params.x0, params.y0, params.z0,
    effVx, bestVy, effVz,
    spinX, spinY, spinZ, params.knuckleSeed,
    params.goalX, params.attackDir
  );

  for (let iter = 0; iter < 11; iter++) {
    const mid = (lo + hi) * 0.5;
    const sim = simulateShotToGoal(
      params.x0, params.y0, params.z0,
      effVx, mid, effVz,
      spinX, spinY, spinZ, params.knuckleSeed,
      params.goalX, params.attackDir
    );
    bestVy = mid;
    lastSim = sim;

    if (profile.chip) {
      const chipGoalY = Math.max(0.6, 1.25 + power * 1.35 + (params.errElevY || 0) * 0.7);
      const effectiveY = sim.bouncedBeforeGoal ? -1.0 : sim.yAtGoal;
      if (effectiveY < chipGoalY || sim.peakY < 3.05) lo = mid;
      else hi = mid;
    } else if (profile.lowDriven) {
      if (sim.yAtGoal < targetY) lo = mid;
      else hi = mid;
    } else {
      const effectiveY = sim.bouncedBeforeGoal ? -1.0 : sim.yAtGoal;
      if (effectiveY < targetY) lo = mid;
      else hi = mid;
    }
  }

  const straightZ = params.z0 + (szDir / (Math.abs(sxDir) > 1e-4 ? Math.abs(sxDir) : 1)) * Math.abs(params.goalX - params.x0);
  const lateralBend = lastSim.zAtGoal - straightZ;
  const launchElevDeg = +(Math.atan2(bestVy, effHorizSpd) * (180 / Math.PI)).toFixed(1);

  return {
    vx: effVx,
    vy: bestVy,
    vz: effVz,
    spinX,
    spinY,
    spinZ,
    targetY,
    peakY: lastSim.peakY,
    predictedGoalY: lastSim.yAtGoal,
    predictedGoalZ: lastSim.zAtGoal,
    lateralBend,
    launchElevDeg,
  };
}

export interface BallStepOptions {
  allowGoalCheck?: boolean;
  allowOutOfBounds?: boolean;
  allowPlayerContact?: boolean;
  simTime?: number;
}

export interface OutCrossingInfo {
  type: 'sideline' | 'goal_left' | 'goal_right';
  side: -1 | 1;
  x: number;
  y: number;
  z: number;
}

export class BallPhysics {
  pos = { x: 0, y: BALL_R, z: 0 };
  vel = { x: 0, y: 0, z: 0 };
  spin = { x: 0, y: 0, z: 0 };
  prevPos = { x: 0, y: BALL_R, z: 0 };
  ownerId: string | null = null;
  lastTouchTeam = 0;
  lastTouchPlayerId: string | null = null;
  lastKickerId: string | null = null;
  lastKickType: string = 'none';
  kickCooldown = 0;
  postDeflectLock = 0;
  goalAwarded = false;
  netHitPulse = { side: 0, power: 0, z: 0, y: 1 };
  lastCollisionEvent = 'none';
  lastImpulseMag = 0;
  lastImpulseSource = 'none';
  lastImpulseTick = -1;
  outCrossing: OutCrossingInfo | null = null;
  knuckleSeed = 0;
  flightTime = 0;
  lastShotTelemetry: any = null;
  trailColor = 0xe2e8f0;
  trailStrength = 0;
  goalNet = new GoalNetSystem();
  surface: TurfSurfacePreset = TURF_PRESETS.standard_grass;
  regime: BallContactRegime = 'RESTING';
  _trajCache: TrajectoryPoint[] = [];
  _trajDirty = true;
  _trajHorizon = 0;
  _trajSampleDt = 1 / 30;
  _trajVersion = 0;

  constructor(presetId: TurfPresetId = 'standard_grass') {
    this.setSurfacePreset(presetId);
  }

  setSurfacePreset(id: TurfPresetId) {
    this.surface = TURF_PRESETS[id] || TURF_PRESETS.standard_grass;
    this._trajDirty = true;
  }

  getStoppingDistance(): number {
    if (this.pos.y > BALL_R + 0.05) return 0;
    return estimateRollingStoppingDistance(Math.hypot(this.vel.x, this.vel.z), this.surface);
  }

  getLinearSpeed(): number {
    return Math.hypot(this.vel.x, this.vel.y, this.vel.z);
  }

  getAngularSpeed(): number {
    return Math.hypot(this.spin.x, this.spin.y, this.spin.z);
  }

  reset(x = 0, z = 0, resetNets = false) {
    this.pos.x = x; this.pos.y = BALL_R; this.pos.z = z;
    this.prevPos.x = x; this.prevPos.y = BALL_R; this.prevPos.z = z;
    this.vel.x = 0; this.vel.y = 0; this.vel.z = 0;
    this.spin.x = 0; this.spin.y = 0; this.spin.z = 0;
    this.ownerId = null;
    this.kickCooldown = 0;
    this.postDeflectLock = 0;
    this.goalAwarded = false;
    this.knuckleSeed = 0;
    this.flightTime = 0;
    this.trailStrength = 0;
    this.lastCollisionEvent = 'none';
    this.lastKickType = 'none';
    this.lastImpulseMag = 0;
    this.lastImpulseSource = 'reset';
    this.outCrossing = null;
    this.regime = 'RESTING';
    this._trajDirty = true;
    if (resetNets) this.goalNet.reset();
  }

  /**
   * Authoritative hand-held ball placement (used ONLY for RESTART_HELD throw-ins & GK holds).
   * Keeps interpolation snapshots clean when `snapPrev` is true.
   */
  holdAt(x: number, y: number, z: number, vx = 0, vy = 0, vz = 0, snapPrev = false) {
    if (snapPrev) {
      this.prevPos.x = x; this.prevPos.y = y; this.prevPos.z = z;
    } else {
      this.prevPos.x = this.pos.x; this.prevPos.y = this.pos.y; this.prevPos.z = this.pos.z;
    }
    this.pos.x = x; this.pos.y = y; this.pos.z = z;
    this.vel.x = vx; this.vel.y = vy; this.vel.z = vz;
    this.spin.x = 0; this.spin.y = 0; this.spin.z = 0;
    this.trailStrength = 0;
    this.regime = 'RESTING';
    this._trajDirty = true;
  }

  /**
   * Authoritative two-handed overhead throw-in release (IFAB Law 15).
   * Releases cleanly from overhead height with mild natural backspin and no ground clip.
   */
  throwInRelease(
    vx: number,
    vy: number,
    vz: number,
    releaseX: number,
    releaseY: number,
    releaseZ: number,
    taker: any
  ) {
    const dv = Math.hypot(vx - this.vel.x, vy - this.vel.y, vz - this.vel.z);
    this.ownerId = null;
    this.pos.x = releaseX; this.pos.y = releaseY; this.pos.z = releaseZ;
    this.prevPos.x = releaseX; this.prevPos.y = releaseY; this.prevPos.z = releaseZ;
    this.vel.x = vx; this.vel.y = vy; this.vel.z = vz;
    const hSpd = Math.hypot(vx, vz) || 1;
    // Gentle forward roll / neutral overhead throw spin
    this.spin.x = (vz / hSpd) * 3.5;
    this.spin.y = 0;
    this.spin.z = (-vx / hSpd) * 3.5;
    this.knuckleSeed = 0;
    this.flightTime = 0;
    this.kickCooldown = 0.24;
    this.postDeflectLock = 0.08;
    this.trailColor = 0x38bdf8;
    this.trailStrength = 0.24;
    this.lastKickType = 'throw_in';
    this.lastCollisionEvent = 'throw_in_release';
    this.lastImpulseMag = dv;
    this.lastImpulseSource = 'throw_in_release';
    this.outCrossing = null;
    this.regime = 'AIRBORNE';
    if (taker) {
      this.lastTouchTeam = taker.teamIndex;
      this.lastTouchPlayerId = taker.def.id;
      this.lastKickerId = taker.def.id;
    }
    this._trajDirty = true;
  }

  kick(
    vx: number,
    vy: number,
    vz: number,
    spinX: number,
    spinY: number,
    spinZ: number,
    kicker: any,
    knuckleSeed = 0,
    trailColor = 0xe2e8f0,
    trailStrength = 0.45,
    kickType = 'kick'
  ) {
    const dv = Math.hypot(vx - this.vel.x, vy - this.vel.y, vz - this.vel.z);
    this.ownerId = null;
    this.vel.x = vx; this.vel.y = vy; this.vel.z = vz;
    this.spin.x = spinX; this.spin.y = spinY; this.spin.z = spinZ;
    this.knuckleSeed = knuckleSeed;
    this.flightTime = 0;
    this.kickCooldown = 0.16;
    this.postDeflectLock = 0.05;
    this.trailColor = trailColor;
    this.trailStrength = trailStrength;
    this.lastKickType = kickType;
    this.lastCollisionEvent = `kick_${kickType}`;
    this.lastImpulseMag = dv;
    this.lastImpulseSource = `kick:${kickType}`;
    this.outCrossing = null;
    this.regime = vy > 0.12 || this.pos.y > BALL_R + 0.02 ? 'AIRBORNE' : 'SLIDING';
    if (kicker) {
      this.lastTouchTeam = kicker.teamIndex;
      this.lastTouchPlayerId = kicker.def.id;
      this.lastKickerId = kicker.def.id;
    }
    this._trajDirty = true;
  }

  /**
   * Authoritative gentle physical dribble touch (used ONLY by BallControlController).
   * Applies velocity + rolling spin directly without locking out the carrier or clearing ownership.
   */
  applyControlledTouch(
    vx: number,
    vy: number,
    vz: number,
    carrier: any,
    touchType = 'dribble_touch'
  ) {
    const dv = Math.hypot(vx - this.vel.x, vy - this.vel.y, vz - this.vel.z);
    this.vel.x = vx;
    this.vel.y = vy;
    this.vel.z = vz;
    // Slight initial slip that transitions naturally into rolling on turf
    this.spin.x = (vz / BALL_R) * 0.72;
    this.spin.y *= 0.5;
    this.spin.z = (-vx / BALL_R) * 0.72;
    this.knuckleSeed = 0;
    this.flightTime = 0;
    this.trailStrength = Math.min(this.trailStrength, 0.08);
    this.lastKickType = touchType;
    this.lastCollisionEvent = touchType;
    this.lastImpulseMag = dv;
    this.lastImpulseSource = `control:${touchType}`;
    this.regime = vy > 0.1 ? 'AIRBORNE' : Math.hypot(vx, vz) > 0.1 ? 'ROLLING' : 'RESTING';
    if (carrier) {
      this.lastTouchTeam = carrier.teamIndex;
      this.lastTouchPlayerId = carrier.def.id;
    }
    this._trajDirty = true;
  }

  /**
   * Authoritative deflection / first-touch recoil / GK parry velocity change with provenance logging.
   */
  applyDeflection(
    vx: number,
    vy: number,
    vz: number,
    actor: any,
    source: string,
    lockSec = 0.09
  ) {
    const dv = Math.hypot(vx - this.vel.x, vy - this.vel.y, vz - this.vel.z);
    this.vel.x = vx;
    this.vel.y = vy;
    this.vel.z = vz;
    this.postDeflectLock = Math.max(this.postDeflectLock, lockSec);
    this.kickCooldown = Math.max(this.kickCooldown, lockSec + 0.06);
    this.lastCollisionEvent = source;
    this.lastImpulseMag = dv;
    this.lastImpulseSource = `deflect:${source}`;
    this.regime = vy > 0.12 || this.pos.y > BALL_R + 0.03 ? 'AIRBORNE' : 'SLIDING';
    if (actor) {
      this.lastTouchTeam = actor.teamIndex;
      this.lastTouchPlayerId = actor.def.id;
      this.lastKickerId = actor.def.id;
    }
    this._trajDirty = true;
  }

  static integrateSubstep(st: BallSimState, subDt: number, surface: TurfSurfacePreset = TURF_PRESETS.standard_grass) {
    return integrateBallSubstep(st, subDt, surface);
  }

  predictTrajectory(horizonSec = 3.5, sampleDt = 1 / 30): TrajectoryPoint[] {
    if (
      !this._trajDirty &&
      this._trajCache.length > 0 &&
      this._trajHorizon >= horizonSec - 0.05 &&
      this._trajSampleDt <= sampleDt + 1e-4
    ) {
      return this._trajCache;
    }
    const effectiveSampleDt = Math.min(sampleDt, 1 / 30);
    const effectiveHorizon = Math.max(horizonSec, 3.0);
    const steps = Math.ceil(effectiveHorizon / effectiveSampleDt);
    const st: BallSimState = {
      x: this.pos.x, y: this.pos.y, z: this.pos.z,
      vx: this.vel.x, vy: this.vel.y, vz: this.vel.z,
      sx: this.spin.x, sy: this.spin.y, sz: this.spin.z,
      knuckleSeed: this.knuckleSeed, ft: this.flightTime,
      regime: this.regime,
    };
    // Reuse pre-allocated TrajectoryPoint pool to minimize GC pressure in 120Hz loops!
    const pts = this._trajCache;
    const subPerSample = effectiveSampleDt <= 1 / 55 ? 4 : 4;
    const subDt = effectiveSampleDt / subPerSample;
    let count = 0;
    const writePt = (t: number, x: number, y: number, z: number, vx: number, vy: number, vz: number) => {
      if (count < pts.length) {
        const p = pts[count];
        p.t = t; p.x = x; p.y = y; p.z = z; p.vx = vx; p.vy = vy; p.vz = vz;
      } else {
        pts.push({ t, x, y, z, vx, vy, vz });
      }
      count++;
    };
    writePt(0, st.x, st.y, st.z, st.vx, st.vy, st.vz);

    for (let i = 1; i <= steps; i++) {
      for (let s = 0; s < subPerSample; s++) {
        integrateBallSubstep(st, subDt, this.surface);
      }
      writePt(i * effectiveSampleDt, st.x, st.y, st.z, st.vx, st.vy, st.vz);
      if (Math.abs(st.x) > HALF_W + 4 || Math.abs(st.z) > HALF_H + 4) break;
      if (st.y <= BALL_R + 0.005 && Math.hypot(st.vx, st.vz) < 0.05 && Math.abs(st.vy) < 0.05) {
        break;
      }
    }
    pts.length = count;
    this._trajHorizon = effectiveHorizon;
    this._trajSampleDt = effectiveSampleDt;
    this._trajDirty = false;
    this._trajVersion++;
    return pts;
  }

  step(
    dt: number,
    players: any[],
    audio: any,
    engine: any,
    onGoal?: (scoringTeam: number) => void,
    onOutOfBounds?: (boundType: string) => void,
    options?: BallStepOptions
  ) {
    const allowGoalCheck = options?.allowGoalCheck !== false;
    const allowOutOfBounds = options?.allowOutOfBounds !== false;
    const allowPlayerContact = options?.allowPlayerContact !== false;
    const simTime = options?.simTime ?? engine?.simTime ?? 0;

    this.prevPos.x = this.pos.x;
    this.prevPos.y = this.pos.y;
    this.prevPos.z = this.pos.z;

    if (this.kickCooldown > 0) this.kickCooldown = Math.max(0, this.kickCooldown - dt);
    if (this.postDeflectLock > 0) this.postDeflectLock = Math.max(0, this.postDeflectLock - dt);
    if (this.netHitPulse.power > 0) this.netHitPulse.power = Math.max(0, this.netHitPulse.power - dt * 1.45);
    if (this.trailStrength > 0) this.trailStrength = Math.max(0, this.trailStrength - dt * 0.65);

    const SUBSTEPS = 4;
    const subDt = dt / SUBSTEPS;
    const st: BallSimState = {
      x: this.pos.x, y: this.pos.y, z: this.pos.z,
      vx: this.vel.x, vy: this.vel.y, vz: this.vel.z,
      sx: this.spin.x, sy: this.spin.y, sz: this.spin.z,
      knuckleSeed: this.knuckleSeed, ft: this.flightTime,
      regime: this.regime,
    };

    for (let s = 0; s < SUBSTEPS; s++) {
      const oldX = st.x;
      const oldY = st.y;
      const oldZ = st.z;
      integrateBallSubstep(st, subDt, this.surface);

      // 1. Goalposts & Crossbar CCD
      for (const side of [-1, 1] as const) {
        const gx = side * HALF_W;
        const postR = 0.065 + BALL_R;
        for (const pz of [-GOAL_W / 2, GOAL_W / 2]) {
          if (st.y <= GOAL_H + BALL_R) {
            const dx = st.x - gx;
            const dz = st.z - pz;
            const d = Math.hypot(dx, dz);
            if (d < postR && d > 0.0001) {
              const nx = dx / d;
              const nz = dz / d;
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
        if (Math.abs(st.z) <= GOAL_W / 2 + BALL_R) {
          const dx = st.x - gx;
          const dy = st.y - GOAL_H;
          const d = Math.hypot(dx, dy);
          if (d < postR && d > 0.0001) {
            const nx = dx / d;
            const ny = dy / d;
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

        // 2. IFAB Law 10 Whole-Ball Goal-Line Detection (strictly decoupled from net deformation!)
        if (allowGoalCheck && !this.goalAwarded) {
          const lineRight = HALF_W + BALL_R;
          const lineLeft = -HALF_W - BALL_R;
          const crossedRight = side === 1 && oldX <= lineRight && st.x > lineRight;
          const crossedLeft = side === -1 && oldX >= lineLeft && st.x < lineLeft;
          if (crossedRight || crossedLeft) {
            const targetLine = side === 1 ? lineRight : lineLeft;
            const frac = Math.abs(st.x - oldX) > 1e-6 ? (targetLine - oldX) / (st.x - oldX) : 1;
            const crossY = oldY + (st.y - oldY) * frac;
            const crossZ = oldZ + (st.z - oldZ) * frac;
            if (Math.abs(crossZ) < GOAL_W / 2 - BALL_R * 0.45 && crossY < GOAL_H - BALL_R * 0.35) {
              this.goalAwarded = true;
              this.lastCollisionEvent = 'goal_line_crossed';
              this._trajDirty = true;
              if (onGoal) onGoal(side === 1 ? 0 : 1);
            }
          }
        }
      }

      // 3. Real-Time Deformable Goal Net Physics (back, top, left/right inside & outside side netting)
      const netHit = this.goalNet.resolveBallCollision(st, simTime);
      if (netHit) {
        this.netHitPulse = {
          side: netHit.side,
          power: Math.min(1, netHit.impactSpeed / 18),
          z: st.z,
          y: st.y,
        };
        this.lastCollisionEvent = `goal_net_${netHit.panel}`;
        this._trajDirty = true;
      }

      // 4. Out-of-bounds checks with swept line-crossing interpolation (disabled after goal awarded!)
      if (allowOutOfBounds && !this.goalAwarded) {
        if (Math.abs(st.z) > HALF_H + BALL_R) {
          const side: -1 | 1 = st.z >= 0 ? 1 : -1;
          const lineZ = side * (HALF_H + BALL_R);
          const denom = st.z - oldZ;
          const frac = Math.abs(denom) > 1e-6 ? Math.max(0, Math.min(1, (lineZ - oldZ) / denom)) : 1;
          const crossX = oldX + (st.x - oldX) * frac;
          const crossY = oldY + (st.y - oldY) * frac;
          this.outCrossing = { type: 'sideline', side, x: crossX, y: crossY, z: side * HALF_H };
          this.pos.x = st.x; this.pos.y = st.y; this.pos.z = st.z;
          this.vel.x = st.vx; this.vel.y = st.vy; this.vel.z = st.vz;
          this.spin.x = st.sx; this.spin.y = st.sy; this.spin.z = st.sz;
          this.regime = st.regime || this.regime;
          this._trajDirty = true;
          this.goalNet.step(dt);
          if (onOutOfBounds) { onOutOfBounds('sideline'); return; }
        }
        if (Math.abs(st.x) > HALF_W + BALL_R) {
          const inMouth = Math.abs(st.z) < GOAL_W / 2 && st.y < GOAL_H;
          if (!inMouth && onOutOfBounds) {
            const side: -1 | 1 = st.x >= 0 ? 1 : -1;
            const lineX = side * (HALF_W + BALL_R);
            const denom = st.x - oldX;
            const frac = Math.abs(denom) > 1e-6 ? Math.max(0, Math.min(1, (lineX - oldX) / denom)) : 1;
            const crossZ = oldZ + (st.z - oldZ) * frac;
            const crossY = oldY + (st.y - oldY) * frac;
            const boundType = side > 0 ? 'goal_right' : 'goal_left';
            this.outCrossing = { type: boundType, side, x: side * HALF_W, y: crossY, z: crossZ };
            this.pos.x = st.x; this.pos.y = st.y; this.pos.z = st.z;
            this.vel.x = st.vx; this.vel.y = st.vy; this.vel.z = st.vz;
            this.spin.x = st.sx; this.spin.y = st.sy; this.spin.z = st.sz;
            this.regime = st.regime || this.regime;
            this._trajDirty = true;
            this.goalNet.step(dt);
            onOutOfBounds(boundType);
            return;
          }
        }
      }

      // 5. Physical Player & Goalkeeper Swept Contact Volumes (guarded by postDeflectLock to prevent double impulses!)
      if (allowPlayerContact && !this.ownerId && !this.goalAwarded && this.postDeflectLock <= 0) {
        for (let i = 0; i < players.length; i++) {
          const p = players[i];
          if (p.redCard || p.stunTimer > 0) continue;
          if (this.kickCooldown > 0 && p.def.id === this.lastKickerId) continue;

          if (p.isGK) {
            const hit = engine.ai
              ? engine.ai.checkGKPhysicalContact(p, st, engine, { x: oldX, y: oldY, z: oldZ })
              : null;
            if (hit) {
              this.pos.x = st.x; this.pos.y = st.y; this.pos.z = st.z;
              this.vel.x = st.vx; this.vel.y = st.vy; this.vel.z = st.vz;
              this.spin.x = st.sx; this.spin.y = st.sy; this.spin.z = st.sz;
              this.regime = st.regime || this.regime;
              this._trajDirty = true;
              this.goalNet.step(dt);
              engine._resolveGKContact(p, hit);
              return;
            }
            continue;
          }

          const dx = st.x - p.x;
          const dz = st.z - p.z;
          const dist = Math.hypot(dx, dz);
          const controlRadius = p.def.id === engine.passReceiverId ? 0.86 : 0.68;
          const maxHeight = (p.animState === 'jump' || p.animState === 'header') ? 2.38 : 2.18;
          if (dist < controlRadius && st.y <= maxHeight) {
            this.pos.x = st.x; this.pos.y = st.y; this.pos.z = st.z;
            this.vel.x = st.vx; this.vel.y = st.vy; this.vel.z = st.vz;
            this.spin.x = st.sx; this.spin.y = st.sy; this.spin.z = st.sz;
            this.regime = st.regime || this.regime;
            this._trajDirty = true;
            this.goalNet.step(dt);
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
    this.regime = st.regime || this.regime;
    this._trajDirty = true;

    // Step deformable goal net springs once per fixed tick
    this.goalNet.step(dt);
  }
}
