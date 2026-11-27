// ============================================================================
// CONTEXT-SENSITIVE FIRST TOUCH & AERIAL BALL CUSHIONING PHYSICS
// ============================================================================
// Eliminates unrealistic aerial rebounds by classifying body-part height zones
// and absorbing relative velocity smoothly according to ballControl, balance,
// orientation, movement speed, and defensive pressure — processed once per contact.
import { BALL_R } from './BallPhysics';

export type TouchZone =
  | 'FOOT_GROUND'
  | 'FOOT_BOUNCE'
  | 'THIGH_CUSHION'
  | 'CHEST_CUSHION'
  | 'HEADER_CONTROL'
  | 'UNREACHABLE';

export interface FirstTouchInput {
  ballPos: { x: number; y: number; z: number };
  ballVel: { x: number; y: number; z: number };
  player: {
    x: number;
    z: number;
    vx: number;
    vz: number;
    rotY: number;
    animState: string;
    def: {
      attributes: {
        ballControl: number;
        dribbling: number;
        balance: number;
        agility: number;
        heading?: number;
      };
    };
  };
  isIntendedReceiver: boolean;
  isShotDeflection: boolean;
  pressure: number; // 0..1
  desiredDir: { x: number; z: number } | null;
  sprinting: boolean;
  rng?: () => number;
}

export interface FirstTouchOutcome {
  zone: TouchZone;
  controlled: boolean; // true = clean possession; false = cushioned loose touch or block
  anim: string;
  lockDuration: number;
  outPos: { x: number; y: number; z: number };
  outVel: { x: number; y: number; z: number };
  touchQuality: number; // 0..1
  eventLabel: string;
}

export function classifyTouchZone(ballY: number, ballVy: number, isJumping: boolean): TouchZone {
  const maxReach = isJumping ? 2.38 : 2.18;
  if (ballY > maxReach) return 'UNREACHABLE';
  if (ballY >= 1.66) return 'HEADER_CONTROL';
  if (ballY >= 1.18) return 'CHEST_CUSHION';
  if (ballY >= 0.72) return 'THIGH_CUSHION';
  if (ballY >= 0.34 || Math.abs(ballVy) > 1.8) return 'FOOT_BOUNCE';
  return 'FOOT_GROUND';
}

/**
 * Resolves a single physical ball-to-outfield-player contact.
 * - Routine ground/bouncing/thigh/chest passes cushion smoothly to the player's feet.
 * - Fierce defender blocks scatter realistically without trampoline launching.
 * - Difficult pressured/sprinting aerial balls create a realistic 1.4-3.4m controlled touch
 *   rather than launching 10+ meters away.
 */
export function resolveFirstTouch(input: FirstTouchInput): FirstTouchOutcome {
  const { ballPos, ballVel, player, isIntendedReceiver, isShotDeflection, pressure, desiredDir, sprinting } = input;
  const rand = input.rng || Math.random;
  const isJumping = player.animState === 'jump' || player.animState === 'header';
  const zone = classifyTouchZone(ballPos.y, ballVel.y, isJumping);

  if (zone === 'UNREACHABLE') {
    return {
      zone,
      controlled: false,
      anim: player.animState,
      lockDuration: 0,
      outPos: { ...ballPos },
      outVel: { ...ballVel },
      touchQuality: 0,
      eventLabel: 'unreachable',
    };
  }

  const a = player.def.attributes;
  const ctrl = (a.ballControl || 78) / 100;
  const bal = (a.balance || 76) / 100;
  const relVx = ballVel.x - player.vx;
  const relVy = ballVel.y;
  const relVz = ballVel.z - player.vz;
  const relSpeed = Math.hypot(relVx, relVy, relVz);
  const ballSpeed = Math.hypot(ballVel.x, ballVel.y, ballVel.z);
  const playerSpeed = Math.hypot(player.vx, player.vz);

  // Facing alignment toward incoming ball (1 = facing ball squarely, -1 = hit from behind)
  const fx = Math.sin(player.rotY);
  const fz = Math.cos(player.rotY);
  const bLen = Math.hypot(ballVel.x, ballVel.z) || 1;
  const facingBall = -(fx * (ballVel.x / bLen) + fz * (ballVel.z / bLen));
  const orientationFactor = Math.max(0.25, 0.65 + facingBall * 0.35);

  // Preferred exit direction for directional first touch
  let exitX = fx;
  let exitZ = fz;
  if (desiredDir && Math.hypot(desiredDir.x, desiredDir.z) > 0.1) {
    const dl = Math.hypot(desiredDir.x, desiredDir.z);
    exitX = desiredDir.x / dl;
    exitZ = desiredDir.z / dl;
  }

  // Case 1: Defender blocking a fierce opponent shot (ported from open-soccer outfieldBlock)
  if (isShotDeflection && ballSpeed > 18.5 && !isIntendedReceiver) {
    const baseAng = Math.atan2(-ballVel.z, -ballVel.x);
    const scatter = (rand() - rand()) * 1.15;
    const ang = baseAng + scatter;
    const reboundSpd = Math.max(4.5, Math.min(13.5, ballSpeed * 0.36));
    const nx = Math.cos(ang);
    const nz = Math.sin(ang);
    return {
      zone,
      controlled: false,
      anim: 'tackle',
      lockDuration: 0.24,
      outPos: {
        x: player.x + nx * 0.68,
        y: Math.max(BALL_R + 0.12, Math.min(1.5, ballPos.y)),
        z: player.z + nz * 0.68,
      },
      outVel: {
        x: nx * reboundSpd,
        y: Math.min(4.2, Math.max(1.0, Math.abs(ballVel.y) * 0.35 + 1.4)),
        z: nz * reboundSpd,
      },
      touchQuality: 0.25,
      eventLabel: 'defender_block',
    };
  }

  // Compute physical first-touch quality (0..1)
  const zoneDifficulty =
    zone === 'FOOT_GROUND'
      ? 0.0
      : zone === 'FOOT_BOUNCE'
      ? 0.08
      : zone === 'THIGH_CUSHION'
      ? 0.12
      : zone === 'CHEST_CUSHION'
      ? 0.14
      : 0.22; // HEADER_CONTROL

  const speedPenalty = Math.max(0, (relSpeed - 11.5) / 26);
  const sprintPenalty = sprinting ? 0.12 : Math.max(0, (playerSpeed - 5.5) * 0.025);
  const pressurePenalty = pressure * 0.22;
  const receiverBonus = isIntendedReceiver ? 0.16 : 0.0;

  const rawQuality =
    ctrl * 0.56 +
    bal * 0.22 +
    orientationFactor * 0.22 +
    receiverBonus -
    zoneDifficulty -
    speedPenalty -
    sprintPenalty -
    pressurePenalty;
  const touchQuality = Math.max(0.05, Math.min(1.0, rawQuality));

  // Case 2: Ground / low bouncing foot control
  if (zone === 'FOOT_GROUND' || zone === 'FOOT_BOUNCE') {
    const cleanThreshold = isIntendedReceiver ? 0.26 : 0.40;
    if (touchQuality >= cleanThreshold && relSpeed < 29) {
      const pushDist = 0.44 + (1 - touchQuality) * 0.42 + (sprinting ? 0.34 : 0);
      const exitKick = sprinting ? 1.4 : 0.45;
      return {
        zone,
        controlled: true,
        anim: 'receive_foot',
        lockDuration: 0.16,
        outPos: {
          x: player.x + exitX * pushDist,
          y: BALL_R,
          z: player.z + exitZ * pushDist,
        },
        outVel: {
          x: player.vx * 0.85 + exitX * exitKick,
          y: 0,
          z: player.vz * 0.85 + exitZ * exitKick,
        },
        touchQuality,
        eventLabel: isIntendedReceiver ? 'clean_foot_reception' : 'foot_control',
      };
    }

    // Heavy touch on fierce/pressured ground ball (rolls 1.8 - 3.6m, NOT a wild rebound!)
    const cushionSpd = Math.min(5.8, Math.max(2.2, relSpeed * (0.18 + (1 - touchQuality) * 0.12)));
    let hvx = exitX * cushionSpd + player.vx * 0.30;
    let hvz = exitZ * cushionSpd + player.vz * 0.30;
    const hMag = Math.hypot(hvx, hvz);
    if (hMag > 6.6) {
      hvx = (hvx / hMag) * 6.6;
      hvz = (hvz / hMag) * 6.6;
    }
    return {
      zone,
      controlled: false,
      anim: 'receive_foot',
      lockDuration: 0.20,
      outPos: {
        x: player.x + exitX * 0.66,
        y: BALL_R + 0.03,
        z: player.z + exitZ * 0.66,
      },
      outVel: {
        x: hvx,
        y: zone === 'FOOT_BOUNCE' ? Math.min(1.1, Math.abs(ballVel.y) * 0.18) : 0,
        z: hvz,
      },
      touchQuality,
      eventLabel: 'heavy_foot_touch',
    };
  }

  // Case 3: Aerial Thigh or Chest Cushioning (drops softly toward feet!)
  if (zone === 'THIGH_CUSHION' || zone === 'CHEST_CUSHION') {
    const cleanAerial = touchQuality >= (isIntendedReceiver ? 0.32 : 0.46) && relSpeed < 27;
    const zoneAnim = zone === 'CHEST_CUSHION' ? 'receive_chest' : 'receive_thigh';
    if (cleanAerial) {
      // Cushioning absorbs 85-94% of incoming horizontal & vertical velocity -> drops right into stride!
      const absorb = 0.06 + (1 - touchQuality) * 0.10;
      const pushDist = 0.48 + (1 - touchQuality) * 0.36 + (sprinting ? 0.28 : 0);
      return {
        zone,
        controlled: true,
        anim: zoneAnim,
        lockDuration: 0.22,
        outPos: {
          x: player.x + exitX * pushDist,
          y: BALL_R,
          z: player.z + exitZ * pushDist,
        },
        outVel: {
          x: player.vx * 0.80 + ballVel.x * absorb + exitX * (sprinting ? 1.4 : 0.5),
          y: 0,
          z: player.vz * 0.80 + ballVel.z * absorb + exitZ * (sprinting ? 1.4 : 0.5),
        },
        touchQuality,
        eventLabel: zone === 'CHEST_CUSHION' ? 'chest_control' : 'thigh_control',
      };
    }

    // Pressured/difficult aerial cushion -> controlled knock-down 1.3-2.9m ahead (NEVER 10m bounce!)
    const cushionSpd = Math.min(4.8, Math.max(1.6, relSpeed * (0.14 + (1 - touchQuality) * 0.11)));
    const dropVy = Math.min(1.35, Math.max(0.35, Math.abs(ballVel.y) * 0.16 + 0.45));
    return {
      zone,
      controlled: false,
      anim: zoneAnim,
      lockDuration: 0.24,
      outPos: {
        x: player.x + exitX * 0.65,
        y: Math.max(0.42, ballPos.y * 0.68),
        z: player.z + exitZ * 0.65,
      },
      outVel: {
        x: exitX * cushionSpd + player.vx * 0.30,
        y: dropVy,
        z: exitZ * cushionSpd + player.vz * 0.30,
      },
      touchQuality,
      eventLabel: zone === 'CHEST_CUSHION' ? 'chest_cushion_drop' : 'thigh_cushion_drop',
    };
  }

  // Case 4: Head-height ball -> controlled header knock-down into stride
  const headSpd = Math.min(5.6, Math.max(2.0, relSpeed * 0.20 + (sprinting ? 1.2 : 0.5)));
  const cleanHeader = touchQuality >= 0.40 && isIntendedReceiver && pressure < 0.48;
  return {
    zone: 'HEADER_CONTROL',
    controlled: cleanHeader,
    anim: 'header',
    lockDuration: 0.26,
    outPos: {
      x: player.x + exitX * 0.58,
      y: cleanHeader ? BALL_R : Math.min(1.68, ballPos.y),
      z: player.z + exitZ * 0.58,
    },
    outVel: {
      x: exitX * headSpd + player.vx * 0.35,
      y: cleanHeader ? 0 : Math.min(1.85, Math.max(0.25, -Math.abs(ballVel.y) * 0.14 + 0.95)),
      z: exitZ * headSpd + player.vz * 0.35,
    },
    touchQuality,
    eventLabel: cleanHeader ? 'header_control' : 'header_knockdown',
  };
}
