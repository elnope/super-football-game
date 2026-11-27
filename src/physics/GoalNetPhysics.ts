// ============================================================================
// REAL-TIME VERLET / MASS-SPRING DEFORMABLE GOAL NET PHYSICS (BOTH GOALS)
// ============================================================================
// Models localized impact deformation across back, top, and side net panels
// with pinned post/crossbar/base-rail anchors, structural spring constraints,
// viscous damping, rest-shape recovery, and physical ball containment.
import { BALL_R, GOAL_DEPTH, GOAL_H, GOAL_W, HALF_W } from './BallPhysics';

export type NetPanelKind = 'back' | 'top' | 'side_neg' | 'side_pos';

export interface NetImpactRecord {
  side: 1 | -1;
  panel: NetPanelKind;
  x: number;
  y: number;
  z: number;
  impactSpeed: number;
  maxDisplacement: number;
  time: number;
}

export class DeformableNetPanel {
  readonly side: 1 | -1;
  readonly kind: NetPanelKind;
  readonly cols: number;
  readonly rows: number;
  readonly count: number;

  // World-space rest positions, current positions, previous positions (Verlet), pin mask
  readonly restPos: Float32Array;
  readonly pos: Float32Array;
  readonly prevPos: Float32Array;
  readonly pinned: Uint8Array;

  // Structural spring index pairs & rest lengths
  readonly springA: Uint16Array;
  readonly springB: Uint16Array;
  readonly springRest: Float32Array;
  readonly springCount: number;

  // Track active energy to sleep cleanly at rest (saves CPU at 120 FPS!)
  activeTimer = 0;
  peakDisplacement = 0;

  constructor(side: 1 | -1, kind: NetPanelKind, cols: number, rows: number) {
    this.side = side;
    this.kind = kind;
    this.cols = cols;
    this.rows = rows;
    const vx = cols + 1;
    const vy = rows + 1;
    this.count = vx * vy;

    this.restPos = new Float32Array(this.count * 3);
    this.pos = new Float32Array(this.count * 3);
    this.prevPos = new Float32Array(this.count * 3);
    this.pinned = new Uint8Array(this.count);

    const gx = side * HALF_W;
    const halfGW = GOAL_W * 0.5;

    // Match Three.js PlaneGeometry vertex ordering: row j from 0..rows (top->bottom), col i from 0..cols (left->right)
    let ptr = 0;
    for (let j = 0; j < vy; j++) {
      const v = j / rows; // 0 = top edge, 1 = bottom edge
      for (let i = 0; i < vx; i++) {
        const u = i / cols; // 0 = left edge, 1 = right edge
        let wx = 0;
        let wy = 0;
        let wz = 0;
        let isPinned = 0;

        if (kind === 'back') {
          // Back panel at x = gx + side * GOAL_DEPTH
          // Local PlaneGeometry rotated by side>0 ? -PI/2 : +PI/2 around Y
          wx = gx + side * GOAL_DEPTH;
          wy = GOAL_H * (1 - v);
          wz = side > 0 ? halfGW * (1 - 2 * u) : halfGW * (2 * u - 1);
          // Pin top stanchion bar, ground rear rail, and side stanchion uprights
          if (j === 0 || j === rows || i === 0 || i === cols) isPinned = 1;
        } else if (kind === 'top') {
          // Roof panel at y = GOAL_H, spanning x from gx to gx + side*GOAL_DEPTH, z from -halfGW to +halfGW
          const depthFrac = side > 0 ? u : 1 - u;
          wx = gx + side * (depthFrac * GOAL_DEPTH);
          wy = GOAL_H;
          wz = halfGW * (2 * v - 1);
          // Pin crossbar, rear top bar, and side top stanchions
          if (i === 0 || i === cols || j === 0 || j === rows) isPinned = 1;
        } else {
          // Side panels at z = ±halfGW
          const sz = kind === 'side_pos' ? 1 : -1;
          const depthFrac = side > 0 ? u : 1 - u;
          wx = gx + side * (depthFrac * GOAL_DEPTH);
          wy = GOAL_H * (1 - v);
          wz = sz * halfGW;
          // Pin front goalpost, top stanchion, rear stanchion, bottom ground rail
          if (i === 0 || i === cols || j === 0 || j === rows) isPinned = 1;
        }

        this.restPos[ptr] = wx;
        this.restPos[ptr + 1] = wy;
        this.restPos[ptr + 2] = wz;
        this.pos[ptr] = wx;
        this.pos[ptr + 1] = wy;
        this.pos[ptr + 2] = wz;
        this.prevPos[ptr] = wx;
        this.prevPos[ptr + 1] = wy;
        this.prevPos[ptr + 2] = wz;
        this.pinned[j * vx + i] = isPinned;
        ptr += 3;
      }
    }

    // Build structural (horizontal + vertical) springs
    const aList: number[] = [];
    const bList: number[] = [];
    const rList: number[] = [];
    const addSpring = (idxA: number, idxB: number) => {
      const pA = idxA * 3;
      const pB = idxB * 3;
      const dx = this.restPos[pB] - this.restPos[pA];
      const dy = this.restPos[pB + 1] - this.restPos[pA + 1];
      const dz = this.restPos[pB + 2] - this.restPos[pA + 2];
      aList.push(idxA);
      bList.push(idxB);
      rList.push(Math.hypot(dx, dy, dz));
    };

    for (let j = 0; j < vy; j++) {
      for (let i = 0; i < vx; i++) {
        const idx = j * vx + i;
        if (i + 1 < vx) addSpring(idx, idx + 1);
        if (j + 1 < vy) addSpring(idx, idx + vx);
      }
    }

    this.springCount = aList.length;
    this.springA = new Uint16Array(aList);
    this.springB = new Uint16Array(bList);
    this.springRest = new Float32Array(rList);
  }

  /**
   * Applies a localized physical impact impulse at world contact point (cx, cy, cz).
   */
  applyImpact(cx: number, cy: number, cz: number, vx: number, vy: number, vz: number) {
    const speed = Math.hypot(vx, vy, vz);
    if (speed < 0.25) return;

    const radius = Math.min(2.1, 0.95 + speed * 0.032);
    const radiusSq = radius * radius;
    const impulseGain = Math.min(0.46, 0.055 + speed * 0.013);
    const dirX = vx / speed;
    const dirY = vy / speed;
    const dirZ = vz / speed;

    let hitAny = false;
    for (let i = 0; i < this.count; i++) {
      if (this.pinned[i]) continue;
      const p = i * 3;
      const dx = this.pos[p] - cx;
      const dy = this.pos[p + 1] - cy;
      const dz = this.pos[p + 2] - cz;
      const dSq = dx * dx + dy * dy + dz * dz;
      if (dSq < radiusSq) {
        const falloff = Math.pow(1 - Math.sqrt(dSq) / radius, 1.55);
        const shift = impulseGain * falloff;
        // Inject Verlet velocity by shifting pos forward relative to prevPos
        this.pos[p] += dirX * shift;
        this.pos[p + 1] += dirY * shift * 0.85;
        this.pos[p + 2] += dirZ * shift;
        hitAny = true;
      }
    }

    if (hitAny) {
      this.activeTimer = Math.max(this.activeTimer, Math.min(3.4, 1.4 + speed * 0.06));
    }
  }

  /**
   * Advances Verlet integration + structural distance constraints + rest-shape spring recovery.
   */
  step(dt: number) {
    if (this.activeTimer <= 0) return;
    this.activeTimer = Math.max(0, this.activeTimer - dt);

    const damping = 0.915;
    const restPull = Math.min(0.24, 10.5 * dt * dt * 60); // gentle elastic return to net tension
    const dtSq = dt * dt;

    let maxDisp = 0;
    for (let i = 0; i < this.count; i++) {
      if (this.pinned[i]) continue;
      const p = i * 3;
      const x = this.pos[p];
      const y = this.pos[p + 1];
      const z = this.pos[p + 2];

      const vx = (x - this.prevPos[p]) * damping;
      const vy = (y - this.prevPos[p + 1]) * damping;
      const vz = (z - this.prevPos[p + 2]) * damping;

      this.prevPos[p] = x;
      this.prevPos[p + 1] = y;
      this.prevPos[p + 2] = z;

      // Subtle gravity sag + elastic return to rest position
      const rx = this.restPos[p] - x;
      const ry = this.restPos[p + 1] - y;
      const rz = this.restPos[p + 2] - z;

      let nx = x + vx + rx * restPull;
      let ny = y + vy + ry * restPull - 1.2 * dtSq;
      let nz = z + vz + rz * restPull;

      // Bound extreme stretch to realistic nylon chord limit (max ~0.82m billow)
      const ox = nx - this.restPos[p];
      const oy = ny - this.restPos[p + 1];
      const oz = nz - this.restPos[p + 2];
      const oLen = Math.hypot(ox, oy, oz);
      if (oLen > 0.82) {
        const sc = 0.82 / oLen;
        nx = this.restPos[p] + ox * sc;
        ny = this.restPos[p + 1] + oy * sc;
        nz = this.restPos[p + 2] + oz * sc;
      }
      if (ny < 0.03) ny = 0.03;

      this.pos[p] = nx;
      this.pos[p + 1] = ny;
      this.pos[p + 2] = nz;
      if (oLen > maxDisp) maxDisp = oLen;
    }

    // 3 iterations of Position-Based Distance Constraints so billow waves propagate across neighbors!
    const stiffness = 0.42;
    for (let iter = 0; iter < 3; iter++) {
      for (let s = 0; s < this.springCount; s++) {
        const ia = this.springA[s];
        const ib = this.springB[s];
        const pinA = this.pinned[ia];
        const pinB = this.pinned[ib];
        if (pinA && pinB) continue;

        const pa = ia * 3;
        const pb = ib * 3;
        const dx = this.pos[pb] - this.pos[pa];
        const dy = this.pos[pb + 1] - this.pos[pa + 1];
        const dz = this.pos[pb + 2] - this.pos[pa + 2];
        const d = Math.hypot(dx, dy, dz);
        if (d < 1e-5) continue;

        const diff = ((d - this.springRest[s]) / d) * stiffness;
        if (!pinA && !pinB) {
          const half = diff * 0.5;
          this.pos[pa] += dx * half;
          this.pos[pa + 1] += dy * half;
          this.pos[pa + 2] += dz * half;
          this.pos[pb] -= dx * half;
          this.pos[pb + 1] -= dy * half;
          this.pos[pb + 2] -= dz * half;
        } else if (!pinA) {
          this.pos[pa] += dx * diff;
          this.pos[pa + 1] += dy * diff;
          this.pos[pa + 2] += dz * diff;
        } else {
          this.pos[pb] -= dx * diff;
          this.pos[pb + 1] -= dy * diff;
          this.pos[pb + 2] -= dz * diff;
        }
      }
    }

    this.peakDisplacement = maxDisp;

    // Snap cleanly to rest once energy has dissipated
    if (this.activeTimer <= 0 && maxDisp < 0.006) {
      this.reset();
    }
  }

  reset() {
    this.pos.set(this.restPos);
    this.prevPos.set(this.restPos);
    this.activeTimer = 0;
    this.peakDisplacement = 0;
  }
}

export class GoalNetSystem {
  readonly panels: DeformableNetPanel[] = [];
  lastImpact: NetImpactRecord | null = null;

  constructor() {
    for (const side of [-1, 1] as const) {
      this.panels.push(new DeformableNetPanel(side, 'back', 18, 9));
      this.panels.push(new DeformableNetPanel(side, 'top', 7, 14));
      this.panels.push(new DeformableNetPanel(side, 'side_neg', 7, 9));
      this.panels.push(new DeformableNetPanel(side, 'side_pos', 7, 9));
    }
  }

  getPanel(side: 1 | -1, kind: NetPanelKind): DeformableNetPanel | undefined {
    return this.panels.find((p) => p.side === side && p.kind === kind);
  }

  reset() {
    for (const p of this.panels) p.reset();
    this.lastImpact = null;
  }

  /**
   * Resolves physical ball collision against goal nets (both inside the goal and outside
   * back/side exterior) WITHOUT triggering goal scoring (goal detection stays separate!).
   * Returns true if a net impact occurred.
   */
  resolveBallCollision(
    st: { x: number; y: number; z: number; vx: number; vy: number; vz: number },
    simTime: number
  ): { hit: boolean; impactSpeed: number; side: 1 | -1; panel: NetPanelKind } | null {
    const halfGW = GOAL_W * 0.5;

    for (const side of [-1, 1] as const) {
      const gx = side * HALF_W;
      const depth = (st.x - gx) * side; // > 0 means behind the goal line

      if (depth < -BALL_R || depth > GOAL_DEPTH + 0.85) continue;

      const insideWidth = Math.abs(st.z) <= halfGW + BALL_R * 0.5;
      const insideHeight = st.y <= GOAL_H + BALL_R * 0.5;

      // 1. Inside the goal box -> collide with back, top, and side nets & contain ball cleanly!
      if (depth > 0.02 && insideWidth && insideHeight) {
        let hitPanel: NetPanelKind | null = null;
        const speed = Math.hypot(st.vx, st.vy, st.vz);

        // Back net
        if (depth >= GOAL_DEPTH - BALL_R) {
          const panel = this.getPanel(side, 'back')!;
          panel.applyImpact(st.x, st.y, st.z, st.vx, st.vy, st.vz);
          st.x = gx + side * (GOAL_DEPTH - BALL_R);
          st.vx = -st.vx * 0.14;
          st.vy = st.vy * 0.42;
          st.vz = st.vz * 0.40;
          hitPanel = 'back';
        }

        // Side nets (left/right inside goal)
        if (Math.abs(st.z) >= halfGW - BALL_R && depth > 0.10) {
          const kind: NetPanelKind = st.z >= 0 ? 'side_pos' : 'side_neg';
          const panel = this.getPanel(side, kind)!;
          panel.applyImpact(st.x, st.y, st.z, st.vx, st.vy, st.vz);
          st.z = Math.sign(st.z) * (halfGW - BALL_R);
          st.vz = -st.vz * 0.16;
          st.vx *= 0.45;
          st.vy *= 0.65;
          hitPanel = hitPanel || kind;
        }

        // Top roof net
        if (st.y >= GOAL_H - BALL_R && depth > 0.10) {
          const panel = this.getPanel(side, 'top')!;
          panel.applyImpact(st.x, st.y, st.z, st.vx, st.vy, st.vz);
          st.y = GOAL_H - BALL_R;
          st.vy = -Math.abs(st.vy) * 0.15;
          st.vx *= 0.52;
          st.vz *= 0.52;
          hitPanel = hitPanel || 'top';
        }

        if (hitPanel) {
          const pRef = this.getPanel(side, hitPanel)!;
          this.lastImpact = {
            side,
            panel: hitPanel,
            x: st.x,
            y: st.y,
            z: st.z,
            impactSpeed: speed,
            maxDisplacement: pRef.peakDisplacement,
            time: simTime,
          };
          return { hit: true, impactSpeed: speed, side, panel: hitPanel };
        }
      }

      // 2. Exterior side-net hit (shot misses wide and clips outside of side netting)
      if (depth > 0.15 && depth < GOAL_DEPTH && st.y <= GOAL_H && Math.abs(st.z) > halfGW && Math.abs(st.z) < halfGW + BALL_R * 1.4) {
        const movingIntoSide = st.z * st.vz < 0;
        if (movingIntoSide) {
          const kind: NetPanelKind = st.z >= 0 ? 'side_pos' : 'side_neg';
          const panel = this.getPanel(side, kind)!;
          const speed = Math.hypot(st.vx, st.vy, st.vz);
          panel.applyImpact(st.x, st.y, st.z, st.vx, st.vy, st.vz);
          st.z = Math.sign(st.z) * (halfGW + BALL_R * 1.15);
          st.vz = -st.vz * 0.18;
          st.vx *= 0.50;
          this.lastImpact = {
            side,
            panel: kind,
            x: st.x,
            y: st.y,
            z: st.z,
            impactSpeed: speed,
            maxDisplacement: panel.peakDisplacement,
            time: simTime,
          };
          return { hit: true, impactSpeed: speed, side, panel: kind };
        }
      }
    }

    return null;
  }

  step(dt: number) {
    for (const p of this.panels) {
      p.step(dt);
    }
    if (this.lastImpact) {
      const pRef = this.getPanel(this.lastImpact.side, this.lastImpact.panel);
      if (pRef && pRef.peakDisplacement > this.lastImpact.maxDisplacement) {
        this.lastImpact.maxDisplacement = pRef.peakDisplacement;
      }
    }
  }
}
