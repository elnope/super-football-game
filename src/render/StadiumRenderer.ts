// ============================================================================
// BROADCAST 3D STADIUM RENDERER (SRGB PIPELINE, ROOM ENVIRONMENT IBL, 4K TURF,
// RIPPLING WOVEN NETS, TIERED BOWL, SCULPTED CROWD, JUMBOTRONS & SHOT TRAIL)
// ============================================================================
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GOAL_DEPTH, GOAL_H, GOAL_W, HALF_H, HALF_W, PITCH_H, PITCH_W } from '../physics/BallPhysics';
import { DeformableNetPanel, NetPanelKind } from '../physics/GoalNetPhysics';
import { createSharedPlayerGeos, HumanoidRig, SharedPlayerGeos } from './HumanoidRig';

function detectSoftwareGl(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

interface NetPanelRecord {
  side: 1 | -1;
  mesh: THREE.Mesh;
  kind: NetPanelKind;
  wasActive: boolean;
}

export class StadiumRenderer {
  canvas: HTMLCanvasElement;
  isSoftwareGl: boolean;
  cameraMode = 'broadcast';
  preset = 'high';
  renderScale = 1.0;
  dynamicRes = false;
  camZoom = 1.0;
  camHeight = 1.0;
  camPos = { x: 0, y: 16.5, z: 27.5 };
  camLook = { x: 0, y: 0.7, z: 0 };
  camShake = 0;

  renderer!: THREE.WebGLRenderer;
  scene!: THREE.Scene;
  camera!: THREE.PerspectiveCamera;
  sunLight!: THREE.DirectionalLight;
  sharedGeos!: SharedPlayerGeos;
  maxAniso = 8;

  playerRigs: HumanoidRig[] = [];
  netPanels: NetPanelRecord[] = [];
  cornerFlags: THREE.Mesh[] = [];
  crowdInstanced: THREE.InstancedMesh | null = null;
  crowdMaxCount = 0;
  crowdBaseY: Float32Array | null = null;
  crowdPositions: Float32Array | null = null;
  crowdDummy = new THREE.Object3D();

  ballMesh!: THREE.Mesh;
  ballShadow!: THREE.Mesh;
  trailMesh!: THREE.Mesh;
  trailMaxPts = 22;
  trailX = new Float32Array(22);
  trailY = new Float32Array(22);
  trailZ = new Float32Array(22);
  trailHead = 0;
  trailCount = 0;

  selRing!: THREE.Mesh;
  selChevron!: THREE.Mesh;
  nextSwitchRing!: THREE.Mesh;
  pressRing!: THREE.Mesh;

  debugGroup!: THREE.Group;
  dbgTrajLine!: THREE.Line;
  dbgPlayerInterceptLine!: THREE.Line;
  dbgInterceptMarker!: THREE.Mesh;
  dbgNextTouchMarker!: THREE.Mesh;
  dbgGKMarker!: THREE.Mesh;
  debugEnabled = false;

  jumbotronCanvas!: HTMLCanvasElement;
  jumbotronCtx!: CanvasRenderingContext2D;
  jumbotronTex!: THREE.CanvasTexture;
  lastJumbotronKey = '';

  adTex: THREE.CanvasTexture | null = null;
  ready = false;
  _ro?: ResizeObserver;

  // Throw-in visual target indicator & aim line
  throwTargetRing!: THREE.Mesh;
  throwAimLine!: THREE.Line;

  // Zero-GC pre-allocated interpolation scratch objects
  private _upAxis = new THREE.Vector3(0, 1, 0);
  private _vPrev = new THREE.Vector3();
  private _vCurr = new THREE.Vector3();
  private _vInterp = new THREE.Vector3();
  private _qPrev = new THREE.Quaternion();
  private _qCurr = new THREE.Quaternion();
  private _qInterp = new THREE.Quaternion();
  private _lastSunFocusX = 999;
  private _lastSunFocusZ = 999;
  private _lastSunUpdateMs = 0;
  private _smoothCpX = 0;
  private _smoothCpZ = 0;
  private _smoothCpInit = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.isSoftwareGl = detectSoftwareGl();

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });

    // CRITICAL Three.js r170 sRGB + ACESFilmic Color Pipeline (fixes washed-out / blurry look!)
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.maxAniso = Math.min(16, this.renderer.capabilities.getMaxAnisotropy?.() || 8);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0b162a);
    this.scene.fog = new THREE.FogExp2(0x0e1d36, 0.00075);

    // Procedural Studio/Stadium Environment Map (RoomEnvironment IBL)
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    (this.scene as any).environmentIntensity = 0.52;
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(
      39,
      Math.max(1, window.innerWidth) / Math.max(1, window.innerHeight),
      0.5,
      460
    );
    this.camera.position.set(0, 16.5, 27.5);

    this.sharedGeos = createSharedPlayerGeos();
    this._buildSkyDome();
    this._buildLighting();
    this._buildPBRPitch();
    this._buildWovenGoals();
    this._buildStadiumAndCrowd();
    this._buildBallAndTrail();
    this._buildSelectionRings();
    this._buildDebugVisuals();

    this.ready = true;
    this.applyGraphicsPreset('high');
    this.resize();

    if (typeof ResizeObserver !== 'undefined' && this.canvas.parentElement) {
      this._ro = new ResizeObserver(() => this.resize());
      this._ro.observe(this.canvas.parentElement);
    }
  }

  private _buildSkyDome() {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    const g = ctx.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0.0, '#050c1a');
    g.addColorStop(0.45, '#0d1f3d');
    g.addColorStop(0.72, '#1b355c');
    g.addColorStop(0.88, '#28456c');
    g.addColorStop(1.0, '#122238');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 256);

    // Subtle twilight stadium glow bands above horizon
    const glow = ctx.createRadialGradient(256, 198, 20, 256, 198, 230);
    glow.addColorStop(0, 'rgba(130, 185, 255, 0.22)');
    glow.addColorStop(1, 'rgba(130, 185, 255, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 512, 256);

    const skyTex = new THREE.CanvasTexture(c);
    skyTex.colorSpace = THREE.SRGBColorSpace;
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(280, 24, 16),
      new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, fog: false })
    );
    this.scene.add(sky);
  }

  private _buildLighting() {
    // Cool twilight sky / lush turf bounce HemisphereLight
    const hemi = new THREE.HemisphereLight(0xc7e0ff, 0x1b5228, 0.85);
    this.scene.add(hemi);

    // Warm primary stadium floodlight key (shadow caster on GPUs)
    this.sunLight = new THREE.DirectionalLight(0xfff5e4, 1.85);
    this.sunLight.position.set(36, 68, 38);
    this.sunLight.castShadow = !this.isSoftwareGl;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 15;
    this.sunLight.shadow.camera.far = 175;
    const d = 48;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0004;
    this.sunLight.shadow.normalBias = 0.02;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Opposite stadium floodlight rim/fill (illuminates stands & player backs!)
    const rim = new THREE.DirectionalLight(0xaad4ff, 0.72);
    rim.position.set(-44, 46, -42);
    this.scene.add(rim);

    // Stadium bowl stand uplight so grandstands & crowd are richly legible from Broadcast cam
    const standFill = new THREE.DirectionalLight(0xdbeafe, 0.45);
    standFill.position.set(0, 28, 60);
    this.scene.add(standFill);
  }

  private _buildPBRPitch() {
    // 4096x2640 Ultra-Crisp Broadcast Stadium Turf Albedo (proper SRGBColorSpace!)
    const c = document.createElement('canvas');
    c.width = 4096;
    c.height = 2640;
    const ctx = c.getContext('2d')!;

    // Deep broadcast stadium perimeter apron turf
    ctx.fillStyle = '#174e24';
    ctx.fillRect(0, 0, c.width, c.height);

    const padX = 220;
    const padY = 170;
    const pw = c.width - padX * 2;
    const ph = c.height - padY * 2;

    // 18 alternating mowed vertical grass bands (natural European stadium emerald tone)
    const stripes = 18;
    const sw = pw / stripes;
    for (let i = 0; i < stripes; i++) {
      ctx.fillStyle = i % 2 === 0 ? '#236e33' : '#1d5e2b';
      ctx.fillRect(padX + i * sw, padY, sw + 1, ph);
    }

    // Subtle cross-mow horizontal lawn sheen (gentle natural contrast, never cartoonish checkerboard)
    const hBands = 10;
    const sh = ph / hBands;
    for (let j = 0; j < hBands; j++) {
      ctx.fillStyle = j % 2 === 0 ? 'rgba(255,255,255,0.022)' : 'rgba(0,0,0,0.026)';
      ctx.fillRect(padX, padY + j * sh, pw, sh);
    }

    // Dense organic grass blade micro-variation across entire pitch
    for (let i = 0; i < 22000; i++) {
      const gx = Math.random() * c.width;
      const gy = Math.random() * c.height;
      ctx.fillStyle =
        i % 4 === 0
          ? 'rgba(12, 42, 18, 0.22)'
          : i % 4 === 1
          ? 'rgba(110, 182, 86, 0.14)'
          : 'rgba(58, 128, 52, 0.16)';
      ctx.fillRect(gx, gy, 2.5, 4.5);
    }

    // Realistic subtly worn turf in 6-yard goalmouths & penalty spots
    for (const gx of [padX + 54, c.width - padX - 54]) {
      const wg = ctx.createRadialGradient(gx, c.height / 2, 16, gx, c.height / 2, 175);
      wg.addColorStop(0, 'rgba(116, 98, 58, 0.22)');
      wg.addColorStop(1, 'rgba(116, 98, 58, 0)');
      ctx.fillStyle = wg;
      ctx.fillRect(gx - 180, c.height / 2 - 180, 360, 360);
    }

    // Razor-sharp FIFA pitch markings
    const sx = pw / PITCH_W;
    const sy = ph / PITCH_H;
    const lx = (x: number) => padX + (x + HALF_W) * sx;
    const ly = (z: number) => padY + (z + HALF_H) * sy;

    ctx.strokeStyle = 'rgba(244, 248, 252, 0.94)';
    ctx.lineWidth = 6.5;
    ctx.strokeRect(lx(-HALF_W), ly(-HALF_H), pw, ph);
    ctx.beginPath();
    ctx.moveTo(lx(0), ly(-HALF_H));
    ctx.lineTo(lx(0), ly(HALF_H));
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(lx(0), ly(0), 9.15 * sx, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#f4f8fc';
    ctx.beginPath();
    ctx.arc(lx(0), ly(0), 8.5, 0, Math.PI * 2);
    ctx.fill();

    for (const sgn of [-1, 1]) {
      const gx = sgn * HALF_W;
      const boxX = sgn === -1 ? lx(-HALF_W) : lx(HALF_W - 16.5);
      ctx.strokeRect(boxX, ly(-20.16), 16.5 * sx, 40.32 * sy);
      const sixX = sgn === -1 ? lx(-HALF_W) : lx(HALF_W - 5.5);
      ctx.strokeRect(sixX, ly(-9.16), 5.5 * sx, 18.32 * sy);
      const spotX = lx(gx - sgn * 11);
      ctx.beginPath();
      ctx.arc(spotX, ly(0), 7.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.beginPath();
      if (sgn === -1) ctx.arc(spotX, ly(0), 9.15 * sx, -0.92, 0.92);
      else ctx.arc(spotX, ly(0), 9.15 * sx, Math.PI - 0.92, Math.PI + 0.92);
      ctx.stroke();

      ctx.beginPath();
      if (sgn === -1) {
        ctx.arc(lx(-HALF_W), ly(-HALF_H), 1.3 * sx, 0, Math.PI / 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(lx(-HALF_W), ly(HALF_H), 1.3 * sx, -Math.PI / 2, 0);
      } else {
        ctx.arc(lx(HALF_W), ly(-HALF_H), 1.3 * sx, Math.PI / 2, Math.PI);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(lx(HALF_W), ly(HALF_H), 1.3 * sx, Math.PI, Math.PI * 1.5);
      }
      ctx.stroke();
    }

    // Technical area boxes
    ctx.lineWidth = 4.0;
    ctx.strokeRect(lx(-20), ly(-HALF_H - 2.6), 11 * sx, 2.0 * sy);
    ctx.strokeRect(lx(9), ly(-HALF_H - 2.6), 11 * sx, 2.0 * sy);

    const pitchTex = new THREE.CanvasTexture(c);
    pitchTex.colorSpace = THREE.SRGBColorSpace;
    pitchTex.anisotropy = this.maxAniso;
    pitchTex.generateMipmaps = true;
    pitchTex.minFilter = THREE.LinearMipmapLinearFilter;

    // High-frequency tiled grass-blade micro-bump & roughness map (linear space!)
    const rc = document.createElement('canvas');
    rc.width = 512;
    rc.height = 512;
    const rctx = rc.getContext('2d')!;
    rctx.fillStyle = '#c8c8c8';
    rctx.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 6500; i++) {
      const v = 140 + Math.floor(Math.random() * 105);
      rctx.fillStyle = `rgb(${v},${v},${v})`;
      rctx.fillRect(Math.random() * 512, Math.random() * 512, 2, 5);
    }
    const roughTex = new THREE.CanvasTexture(rc);
    roughTex.wrapS = THREE.RepeatWrapping;
    roughTex.wrapT = THREE.RepeatWrapping;
    roughTex.repeat.set(44, 28);
    roughTex.anisotropy = this.maxAniso;

    const totalW = PITCH_W * (c.width / pw);
    const totalH = PITCH_H * (c.height / ph);
    const pitchMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(totalW, totalH),
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: pitchTex,
        roughnessMap: roughTex,
        bumpMap: roughTex,
        bumpScale: 0.095,
        roughness: 0.89,
        metalness: 0.0,
      })
    );
    pitchMesh.rotation.x = -Math.PI / 2;
    pitchMesh.receiveShadow = true;
    this.scene.add(pitchMesh);
  }

  private _buildWovenGoals() {
    // High-res woven hexagonal/diamond nylon goal-net texture
    const nc = document.createElement('canvas');
    nc.width = 256;
    nc.height = 256;
    const nctx = nc.getContext('2d')!;
    nctx.clearRect(0, 0, 256, 256);
    nctx.strokeStyle = 'rgba(244, 248, 252, 0.94)';
    nctx.lineWidth = 6.5;
    for (let i = -256; i <= 512; i += 32) {
      nctx.beginPath();
      nctx.moveTo(i, 0);
      nctx.lineTo(i + 256, 256);
      nctx.stroke();
      nctx.beginPath();
      nctx.moveTo(i + 256, 0);
      nctx.lineTo(i, 256);
      nctx.stroke();
    }
    const netTex = new THREE.CanvasTexture(nc);
    netTex.colorSpace = THREE.SRGBColorSpace;
    netTex.wrapS = THREE.RepeatWrapping;
    netTex.wrapT = THREE.RepeatWrapping;
    netTex.repeat.set(14, 6);
    netTex.anisotropy = this.maxAniso;

    const postMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.20, metalness: 0.45 });
    const stanchMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.40, metalness: 0.55 });
    const netMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: netTex,
      transparent: true,
      alphaTest: 0.18,
      side: THREE.DoubleSide,
      roughness: 0.82,
    });

    for (const side of [-1, 1]) {
      const g = new THREE.Group();
      const gx = side * HALF_W;

      // Vertical goalposts + crossbar
      const postGeo = new THREE.CylinderGeometry(0.065, 0.065, GOAL_H, 16);
      const p1 = new THREE.Mesh(postGeo, postMat);
      p1.position.set(gx, GOAL_H / 2, -GOAL_W / 2);
      p1.castShadow = true;
      g.add(p1);
      const p2 = new THREE.Mesh(postGeo, postMat);
      p2.position.set(gx, GOAL_H / 2, GOAL_W / 2);
      p2.castShadow = true;
      g.add(p2);

      const barGeo = new THREE.CylinderGeometry(0.065, 0.065, GOAL_W + 0.13, 16);
      const bar = new THREE.Mesh(barGeo, postMat);
      bar.rotation.x = Math.PI / 2;
      bar.position.set(gx, GOAL_H, 0);
      bar.castShadow = true;
      g.add(bar);

      // Modern tensioned box-goal rear stanchion frame flush with pinned Verlet net edges
      for (const sz of [-1, 1]) {
        const z = sz * (GOAL_W / 2);
        const topSideBar = new THREE.Mesh(
          new THREE.CylinderGeometry(0.032, 0.032, GOAL_DEPTH, 8),
          stanchMat
        );
        topSideBar.rotation.z = Math.PI / 2;
        topSideBar.position.set(gx + side * (GOAL_DEPTH / 2), GOAL_H, z);
        g.add(topSideBar);

        const rearPost = new THREE.Mesh(
          new THREE.CylinderGeometry(0.034, 0.034, GOAL_H, 8),
          stanchMat
        );
        rearPost.position.set(gx + side * GOAL_DEPTH, GOAL_H / 2, z);
        g.add(rearPost);

        const bottomRail = new THREE.Mesh(
          new THREE.CylinderGeometry(0.032, 0.032, GOAL_DEPTH, 8),
          stanchMat
        );
        bottomRail.rotation.z = Math.PI / 2;
        bottomRail.position.set(gx + side * (GOAL_DEPTH / 2), 0.035, z);
        g.add(bottomRail);
      }

      const rearTopRail = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, GOAL_W, 8), stanchMat);
      rearTopRail.rotation.x = Math.PI / 2;
      rearTopRail.position.set(gx + side * GOAL_DEPTH, GOAL_H, 0);
      g.add(rearTopRail);

      const rearBaseRail = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, GOAL_W, 8), stanchMat);
      rearBaseRail.rotation.x = Math.PI / 2;
      rearBaseRail.position.set(gx + side * GOAL_DEPTH, 0.035, 0);
      g.add(rearBaseRail);

      // Subdivided world-space deformable net panels matching GoalNetSystem grids 1:1!
      const panelSpecs: Array<{ kind: NetPanelKind; cols: number; rows: number }> = [
        { kind: 'back', cols: 18, rows: 9 },
        { kind: 'top', cols: 7, rows: 14 },
        { kind: 'side_neg', cols: 7, rows: 9 },
        { kind: 'side_pos', cols: 7, rows: 9 },
      ];
      for (const spec of panelSpecs) {
        const refPanel = new DeformableNetPanel(side as 1 | -1, spec.kind, spec.cols, spec.rows);
        const geo = new THREE.PlaneGeometry(1, 1, spec.cols, spec.rows);
        const posAttr = geo.attributes.position as THREE.BufferAttribute;
        (posAttr.array as Float32Array).set(refPanel.restPos);
        posAttr.needsUpdate = true;
        geo.computeVertexNormals();
        geo.computeBoundingSphere();

        const mesh = new THREE.Mesh(geo, netMat);
        mesh.frustumCulled = false;
        g.add(mesh);
        this.netPanels.push({
          side: side as 1 | -1,
          mesh,
          kind: spec.kind,
          wasActive: false,
        });
      }

      this.scene.add(g);
    }

    // 4 Fluttering Corner Flags
    const poleMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.35 });
    const flagMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      side: THREE.DoubleSide,
      roughness: 0.55,
      emissive: 0x3a2000,
      emissiveIntensity: 0.35,
    });
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.52, 8), poleMat);
        pole.position.set(sx * HALF_W, 0.76, sz * HALF_H);
        this.scene.add(pole);
        const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.48, 0.32, 4, 1), flagMat);
        flag.position.set(sx * HALF_W + 0.24, 1.34, sz * HALF_H);
        this.scene.add(flag);
        this.cornerFlags.push(flag);
      }
    }
  }

  private _buildStadiumAndCrowd() {
    // Rich stadium track / perimeter apron
    const apron = new THREE.Mesh(
      new THREE.PlaneGeometry(290, 220),
      new THREE.MeshStandardMaterial({ color: 0x16263a, roughness: 0.90 })
    );
    apron.rotation.x = -Math.PI / 2;
    apron.position.y = -0.04;
    this.scene.add(apron);

    // Subtle blue running/technical track border framing the grass
    const track = new THREE.Mesh(
      new THREE.PlaneGeometry(132, 92),
      new THREE.MeshStandardMaterial({ color: 0x1a385c, roughness: 0.85 })
    );
    track.rotation.x = -Math.PI / 2;
    track.position.y = -0.02;
    this.scene.add(track);

    // Team Dugouts / Technical Benches with glass roof & club-accent seats
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.4, metalness: 0.55 });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0xbae6fd,
      transparent: true,
      opacity: 0.38,
      roughness: 0.15,
      metalness: 0.2,
    });
    const seatHomeMat = new THREE.MeshStandardMaterial({ color: 0x0ea5e9, roughness: 0.5 });
    const seatAwayMat = new THREE.MeshStandardMaterial({ color: 0xd4af37, roughness: 0.5 });

    for (const [idx, bx] of [-14.5, 14.5].entries()) {
      const canopy = new THREE.Mesh(new THREE.BoxGeometry(9.2, 0.14, 2.3), glassMat);
      canopy.position.set(bx, 2.25, -HALF_H - 3.9);
      this.scene.add(canopy);
      const backWall = new THREE.Mesh(new THREE.BoxGeometry(9.2, 2.2, 0.12), frameMat);
      backWall.position.set(bx, 1.1, -HALF_H - 5.0);
      this.scene.add(backWall);
      const seatRow = new THREE.Mesh(new THREE.BoxGeometry(8.4, 0.72, 0.9), idx === 0 ? seatAwayMat : seatHomeMat);
      seatRow.position.set(bx, 0.46, -HALF_H - 4.3);
      this.scene.add(seatRow);
    }

    // Illuminated Player Tunnel
    const tunnelOuter = new THREE.Mesh(new THREE.BoxGeometry(6.4, 3.6, 4.8), frameMat);
    tunnelOuter.position.set(0, 1.8, -HALF_H - 7.8);
    this.scene.add(tunnelOuter);
    const tunnelGlow = new THREE.Mesh(
      new THREE.PlaneGeometry(4.6, 2.8),
      new THREE.MeshBasicMaterial({ color: 0x1e3a5f })
    );
    tunnelGlow.position.set(0, 1.45, -HALF_H - 5.38);
    this.scene.add(tunnelGlow);

    // Crisp Broadcast LED Perimeter Advertising Boards (SRGBColorSpace!)
    const adCanvas = document.createElement('canvas');
    adCanvas.width = 2048;
    adCanvas.height = 128;
    const actx = adCanvas.getContext('2d')!;
    const grad = actx.createLinearGradient(0, 0, 2048, 0);
    grad.addColorStop(0.0, '#07142b');
    grad.addColorStop(0.28, '#0284c7');
    grad.addColorStop(0.50, '#00b37e');
    grad.addColorStop(0.75, '#1d4ed8');
    grad.addColorStop(1.0, '#07142b');
    actx.fillStyle = grad;
    actx.fillRect(0, 0, 2048, 128);
    actx.fillStyle = 'rgba(255,255,255,0.14)';
    actx.fillRect(0, 0, 2048, 8);
    actx.fillRect(0, 120, 2048, 8);
    actx.fillStyle = '#ffffff';
    actx.font = '900 50px Inter, Arial, sans-serif';
    actx.textAlign = 'center';
    actx.textBaseline = 'middle';
    actx.fillText('WEB FOOTBALL 26   ★   E-STADIUM ARENA   ★   WORLD TOUR 2026', 1024, 65);

    this.adTex = new THREE.CanvasTexture(adCanvas);
    this.adTex.colorSpace = THREE.SRGBColorSpace;
    this.adTex.wrapS = THREE.RepeatWrapping;
    this.adTex.repeat.set(4, 1);
    this.adTex.anisotropy = this.maxAniso;
    const adMat = new THREE.MeshBasicMaterial({ map: this.adTex });

    const northAd = new THREE.Mesh(new THREE.BoxGeometry(118, 1.15, 0.30), adMat);
    northAd.position.set(0, 0.58, -HALF_H - 5.5);
    this.scene.add(northAd);

    for (const sx of [-1, 1]) {
      const endAd = new THREE.Mesh(new THREE.BoxGeometry(0.30, 1.15, 74), adMat);
      endAd.position.set(sx * (HALF_W + 5.8), 0.58, 0);
      this.scene.add(endAd);
    }

    // 4-Sided Modern Tiered European Stadium Bowl (Properly Lit & Detailed!)
    const standConcreteMat = new THREE.MeshStandardMaterial({ color: 0x334766, roughness: 0.78 });
    const seatDeckMat = new THREE.MeshStandardMaterial({ color: 0x1e3a6d, roughness: 0.72 });
    const fasciaMat = new THREE.MeshStandardMaterial({
      color: 0x0f2544,
      emissive: 0x0b3a66,
      emissiveIntensity: 0.45,
      roughness: 0.45,
    });
    const skyboxMat = new THREE.MeshStandardMaterial({
      color: 0xfef3c7,
      emissive: 0xf59e0b,
      emissiveIntensity: 0.55,
      roughness: 0.25,
    });
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.48, metalness: 0.52 });
    const roofLightMat = new THREE.MeshBasicMaterial({ color: 0xf8fafc });

    // North Stand (Main Broadcast Background — 3 tiers + VIP skyboxes + illuminated roof ribbon)
    for (let tier = 0; tier < 3; tier++) {
      const yBase = 2.0 + tier * 4.2;
      const zBase = -HALF_H - 11.2 - tier * 5.8;
      const deck = new THREE.Mesh(new THREE.BoxGeometry(132, 3.8, 6.8), tier === 1 ? seatDeckMat : standConcreteMat);
      deck.position.set(0, yBase, zBase);
      this.scene.add(deck);

      // Luminous tier fascia ribbon
      const fascia = new THREE.Mesh(new THREE.BoxGeometry(132, 0.55, 0.35), fasciaMat);
      fascia.position.set(0, yBase + 1.85, zBase + 3.45);
      this.scene.add(fascia);
    }

    // Warm-lit VIP Hospitality Skyboxes between Tier 1 & Tier 2
    for (let x = -52; x <= 52; x += 13) {
      const box = new THREE.Mesh(new THREE.BoxGeometry(10.5, 1.5, 1.2), skyboxMat);
      box.position.set(x, 8.3, -HALF_H - 14.0);
      this.scene.add(box);
    }

    // Cantilevered North Roof + Under-roof Stadium LED Light Strip
    const northRoof = new THREE.Mesh(new THREE.BoxGeometry(138, 1.1, 22), roofMat);
    northRoof.position.set(0, 19.2, -HALF_H - 18.5);
    northRoof.rotation.x = 0.08;
    this.scene.add(northRoof);

    const northLedStrip = new THREE.Mesh(new THREE.BoxGeometry(128, 0.32, 0.55), roofLightMat);
    northLedStrip.position.set(0, 18.2, -HALF_H - 8.4);
    this.scene.add(northLedStrip);

    // South Stand (low foreground stand so broadcast camera never clips!)
    const southStand = new THREE.Mesh(new THREE.BoxGeometry(132, 3.0, 9), standConcreteMat);
    southStand.position.set(0, 1.5, HALF_H + 13);
    this.scene.add(southStand);

    // East & West End Stands + Roofs + LED strips
    for (const sx of [-1, 1]) {
      for (let tier = 0; tier < 3; tier++) {
        const yBase = 2.0 + tier * 4.2;
        const xBase = sx * (HALF_W + 11.2 + tier * 5.8);
        const es = new THREE.Mesh(new THREE.BoxGeometry(6.8, 3.8, 90), tier === 1 ? seatDeckMat : standConcreteMat);
        es.position.set(xBase, yBase, 0);
        this.scene.add(es);

        const fascia = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.55, 90), fasciaMat);
        fascia.position.set(xBase - sx * 3.45, yBase + 1.85, 0);
        this.scene.add(fascia);
      }
      const endRoof = new THREE.Mesh(new THREE.BoxGeometry(22, 1.1, 98), roofMat);
      endRoof.position.set(sx * (HALF_W + 18.5), 19.2, 0);
      endRoof.rotation.z = -sx * 0.08;
      this.scene.add(endRoof);

      const endLedStrip = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.32, 86), roofLightMat);
      endLedStrip.position.set(sx * (HALF_W + 8.4), 18.2, 0);
      this.scene.add(endLedStrip);
    }

    // 2 Live Corner Stadium Jumbotrons
    this.jumbotronCanvas = document.createElement('canvas');
    this.jumbotronCanvas.width = 512;
    this.jumbotronCanvas.height = 256;
    this.jumbotronCtx = this.jumbotronCanvas.getContext('2d')!;
    this.jumbotronTex = new THREE.CanvasTexture(this.jumbotronCanvas);
    this.jumbotronTex.colorSpace = THREE.SRGBColorSpace;
    this._drawJumbotron('RVL', 'BHC', 0, 0, '00:00');

    const jumboMat = new THREE.MeshBasicMaterial({ map: this.jumbotronTex });
    const jumboFrameMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.4, metalness: 0.6 });
    for (const sx of [-1, 1]) {
      const grp = new THREE.Group();
      grp.position.set(sx * (HALF_W + 13), 16.2, -HALF_H - 13);
      grp.lookAt(0, 6, 12);
      const frame = new THREE.Mesh(new THREE.BoxGeometry(14.5, 7.5, 0.8), jumboFrameMat);
      grp.add(frame);
      const screen = new THREE.Mesh(new THREE.PlaneGeometry(13.6, 6.6), jumboMat);
      screen.position.z = 0.44;
      grp.add(screen);
      this.scene.add(grp);
    }

    // 4 Tall Stadium Floodlight Towers with Glowing Halo Corona
    const towerMat = new THREE.MeshStandardMaterial({ color: 0x475569, metalness: 0.65, roughness: 0.35 });
    const bulbMat = new THREE.MeshBasicMaterial({ color: 0xfffbeb });
    const glowCanvas = document.createElement('canvas');
    glowCanvas.width = 128;
    glowCanvas.height = 128;
    const gctx = glowCanvas.getContext('2d')!;
    const rg = gctx.createRadialGradient(64, 64, 4, 64, 64, 62);
    rg.addColorStop(0, 'rgba(255, 250, 232, 0.85)');
    rg.addColorStop(0.35, 'rgba(200, 228, 255, 0.32)');
    rg.addColorStop(1, 'rgba(200, 228, 255, 0)');
    gctx.fillStyle = rg;
    gctx.fillRect(0, 0, 128, 128);
    const glowTex = new THREE.CanvasTexture(glowCanvas);
    glowTex.colorSpace = THREE.SRGBColorSpace;
    const haloMat = new THREE.SpriteMaterial({ map: glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });

    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const px = sx * (HALF_W + 20);
        const pz = sz * (HALF_H + 18);
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.92, 36, 10), towerMat);
        pole.position.set(px, 18, pz);
        this.scene.add(pole);
        const bank = new THREE.Mesh(new THREE.BoxGeometry(6.8, 3.0, 0.65), bulbMat);
        bank.position.set(px, 36, pz);
        bank.lookAt(0, 0, 0);
        this.scene.add(bank);
        const halo = new THREE.Sprite(haloMat);
        halo.position.set(px, 36, pz);
        halo.scale.set(22, 22, 1);
        this.scene.add(halo);
      }
    }

    // Metallic tier safety railings + concrete aisle staircases
    const railMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.35, metalness: 0.7 });
    const stairMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.85 });
    for (let tier = 0; tier < 3; tier++) {
      const yRail = 4.05 + tier * 4.2;
      const nRail = new THREE.Mesh(new THREE.BoxGeometry(132, 0.10, 0.08), railMat);
      nRail.position.set(0, yRail, -HALF_H - 7.8 - tier * 5.8);
      this.scene.add(nRail);
      for (const sx of [-1, 1]) {
        const eRail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.10, 90), railMat);
        eRail.position.set(sx * (HALF_W + 7.8 + tier * 5.8), yRail, 0);
        this.scene.add(eRail);
      }
    }
    for (let ax = -48; ax <= 48; ax += 24) {
      const aisle = new THREE.Mesh(new THREE.BoxGeometry(1.5, 13.5, 19.5), stairMat);
      aisle.position.set(ax, 6.4, -HALF_H - 17.0);
      aisle.rotation.x = 0.62;
      this.scene.add(aisle);
    }

    // Sculpted Single-Draw-Call InstancedMesh Crowd (Dense, Club-Cohesive European Matchday Palette)
    const specGeo = this._createSpectatorGeo();
    const specMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    const MAX_CROWD = 5200;
    this.crowdInstanced = new THREE.InstancedMesh(specGeo, specMat, MAX_CROWD);
    this.crowdInstanced.frustumCulled = false;
    this.crowdBaseY = new Float32Array(MAX_CROWD);
    this.crowdPositions = new Float32Array(MAX_CROWD * 3);

    // Realistic European matchday attire: dark jackets, navy, denim, crisp home white/gold & away sky-blue scarves
    const homePalette = [0x1e293b, 0x334155, 0xf1f5f9, 0xe2e8f0, 0x0f172a, 0x475569, 0xd4af37, 0x1e3a5f, 0xf8fafc, 0x273449];
    const awayPalette = [0x1e293b, 0x0f2544, 0x38bdf8, 0x60a5fa, 0x334155, 0xe2e8f0, 0x1d4ed8, 0x0f172a, 0x475569, 0x7dd3fc];
    const col = new THREE.Color();
    let idx = 0;

    // North Stand Crowd (3 tiers x 4 rows, tighter natural seating spacing)
    for (let tier = 0; tier < 3 && idx < MAX_CROWD; tier++) {
      for (let row = 0; row < 4 && idx < MAX_CROWD; row++) {
        for (let x = -61; x <= 61 && idx < MAX_CROWD; x += 1.05) {
          // Leave clean stairwell aisle gaps
          if (Math.abs(((x + 48) % 24 + 24) % 24) < 1.1) continue;
          const y = 3.92 + tier * 4.2 + row * 0.56;
          const z = -HALF_H - 8.9 - tier * 5.8 - row * 1.22;
          this.crowdDummy.position.set(x + (Math.random() - 0.5) * 0.22, y, z);
          this.crowdDummy.rotation.set(0, 0, 0);
          this.crowdDummy.scale.set(0.95 + Math.random() * 0.18, 0.90 + Math.random() * 0.22, 1);
          this.crowdDummy.updateMatrix();
          this.crowdInstanced.setMatrixAt(idx, this.crowdDummy.matrix);
          const pal = x > 22 ? awayPalette : homePalette;
          col.setHex(pal[(idx * 7 + tier * 3 + row) % pal.length]);
          this.crowdInstanced.setColorAt(idx, col);
          this.crowdBaseY[idx] = y;
          this.crowdPositions[idx * 3] = this.crowdDummy.position.x;
          this.crowdPositions[idx * 3 + 1] = y;
          this.crowdPositions[idx * 3 + 2] = z;
          idx++;
        }
      }
    }

    // East & West End Stand Crowd (Home end West, Away end East)
    for (const sx of [-1, 1]) {
      const pal = sx > 0 ? awayPalette : homePalette;
      for (let tier = 0; tier < 3 && idx < MAX_CROWD; tier++) {
        for (let row = 0; row < 4 && idx < MAX_CROWD; row++) {
          for (let z = -41; z <= 41 && idx < MAX_CROWD; z += 1.12) {
            const y = 3.92 + tier * 4.2 + row * 0.56;
            const x = sx * (HALF_W + 9.0 + tier * 5.8 + row * 1.22);
            this.crowdDummy.position.set(x, y, z + (Math.random() - 0.5) * 0.22);
            this.crowdDummy.rotation.set(0, sx > 0 ? -Math.PI / 2 : Math.PI / 2, 0);
            this.crowdDummy.scale.set(0.95 + Math.random() * 0.18, 0.90 + Math.random() * 0.22, 1);
            this.crowdDummy.updateMatrix();
            this.crowdInstanced.setMatrixAt(idx, this.crowdDummy.matrix);
            col.setHex(pal[(idx * 5 + tier * 3 + row) % pal.length]);
            this.crowdInstanced.setColorAt(idx, col);
            this.crowdBaseY[idx] = y;
            this.crowdPositions[idx * 3] = x;
            this.crowdPositions[idx * 3 + 1] = y;
            this.crowdPositions[idx * 3 + 2] = this.crowdDummy.position.z;
            idx++;
          }
        }
      }
    }

    this.crowdMaxCount = idx;
    this.crowdInstanced.count = idx;
    this.crowdInstanced.instanceMatrix.needsUpdate = true;
    if (this.crowdInstanced.instanceColor) this.crowdInstanced.instanceColor.needsUpdate = true;
    this.scene.add(this.crowdInstanced);
  }

  /**
   * Builds a sculpted spectator silhouette (torso + shoulders + head) via LatheGeometry
   * so all 4,000+ crowd members render in 1 single draw call with organic shapes!
   */
  private _createSpectatorGeo(): THREE.LatheGeometry {
    const pts = [
      new THREE.Vector2(0.01, 0.0),
      new THREE.Vector2(0.20, 0.02),
      new THREE.Vector2(0.25, 0.46), // shoulders
      new THREE.Vector2(0.11, 0.54), // neck
      new THREE.Vector2(0.145, 0.68), // head
      new THREE.Vector2(0.11, 0.80),
      new THREE.Vector2(0.01, 0.83),
    ];
    return new THREE.LatheGeometry(pts, 7);
  }

  private _drawJumbotron(home: string, away: string, hs: number, as: number, clock: string) {
    const ctx = this.jumbotronCtx;
    const g = ctx.createLinearGradient(0, 0, 512, 256);
    g.addColorStop(0, '#071326');
    g.addColorStop(1, '#10284c');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 256);
    ctx.strokeStyle = '#00e5a0';
    ctx.lineWidth = 6;
    ctx.strokeRect(8, 8, 496, 240);

    ctx.fillStyle = '#00e5a0';
    ctx.font = '900 26px Inter, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('NEXT GEN WEB FOOTBALL 2026', 256, 48);

    ctx.fillStyle = '#ffffff';
    ctx.font = '900 72px Inter, Arial, sans-serif';
    ctx.fillText(`${home}  ${hs} - ${as}  ${away}`, 256, 146);

    ctx.fillStyle = '#38bdf8';
    ctx.font = '800 38px Inter, Arial, sans-serif';
    ctx.fillText(clock, 256, 214);
    this.jumbotronTex.needsUpdate = true;
  }

  private _buildBallAndTrail() {
    // Crisp Modern Match-Ball Panel Texture (SRGBColorSpace)
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, 512, 256);

    // Bold geometric pentagon/star panels so ball spin is vividly readable in flight!
    ctx.fillStyle = '#0f172a';
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 5; col++) {
        const cx = col * 102 + (row % 2 ? 51 : 0) + 24;
        const cy = row * 84 + 42;
        ctx.beginPath();
        for (let k = 0; k < 5; k++) {
          const ang = (k * Math.PI * 2) / 5 - Math.PI / 2;
          const px = cx + Math.cos(ang) * 24;
          const py = cy + Math.sin(ang) * 24;
          if (k === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#00e5a0';
        ctx.lineWidth = 3.5;
        ctx.stroke();
      }
    }

    const ballTex = new THREE.CanvasTexture(c);
    ballTex.colorSpace = THREE.SRGBColorSpace;
    ballTex.anisotropy = this.maxAniso;

    this.ballMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.145, 24, 18),
      new THREE.MeshStandardMaterial({ color: 0xffffff, map: ballTex, roughness: 0.24, metalness: 0.08 })
    );
    this.ballMesh.castShadow = true;
    this.scene.add(this.ballMesh);

    this.ballShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(0.46, 0.46),
      new THREE.MeshBasicMaterial({ map: this.sharedGeos.shadowTex, transparent: true, opacity: 0.72, depthWrite: false })
    );
    this.ballShadow.rotation.x = -Math.PI / 2;
    this.ballShadow.position.y = 0.022;
    this.scene.add(this.ballShadow);

    // Pre-allocated Zero-GC Aerodynamic Shot Trail Ribbon (helps eye read curve/dip/rise/knuckle!)
    const segs = this.trailMaxPts - 1;
    const positions = new Float32Array(this.trailMaxPts * 2 * 3);
    const indices: number[] = [];
    for (let i = 0; i < segs; i++) {
      const a = i * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const trailGeo = new THREE.BufferGeometry();
    trailGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    trailGeo.setIndex(indices);
    const trailMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.36,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.trailMesh = new THREE.Mesh(trailGeo, trailMat);
    this.trailMesh.frustumCulled = false;
    this.trailMesh.visible = false;
    this.scene.add(this.trailMesh);
  }

  private _buildSelectionRings() {
    this.selRing = new THREE.Mesh(
      new THREE.RingGeometry(0.56, 0.74, 32),
      new THREE.MeshBasicMaterial({ color: 0x00e5a0, side: THREE.DoubleSide, transparent: true, opacity: 0.92 })
    );
    this.selRing.rotation.x = -Math.PI / 2;
    this.selRing.position.y = 0.032;
    this.scene.add(this.selRing);

    this.selChevron = new THREE.Mesh(
      new THREE.ConeGeometry(0.20, 0.34, 4),
      new THREE.MeshBasicMaterial({ color: 0x00e5a0 })
    );
    this.selChevron.rotation.x = Math.PI;
    this.scene.add(this.selChevron);

    // Subtle secondary preview ring showing who pressing S will switch to next!
    this.nextSwitchRing = new THREE.Mesh(
      new THREE.RingGeometry(0.48, 0.58, 24),
      new THREE.MeshBasicMaterial({ color: 0xf8fafc, side: THREE.DoubleSide, transparent: true, opacity: 0.42 })
    );
    this.nextSwitchRing.rotation.x = -Math.PI / 2;
    this.nextSwitchRing.position.y = 0.028;
    this.nextSwitchRing.visible = false;
    this.scene.add(this.nextSwitchRing);

    this.pressRing = new THREE.Mesh(
      new THREE.RingGeometry(0.50, 0.64, 24),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide, transparent: true, opacity: 0.82 })
    );
    this.pressRing.rotation.x = -Math.PI / 2;
    this.pressRing.position.y = 0.030;
    this.pressRing.visible = false;
    this.scene.add(this.pressRing);
  }

  private _buildDebugVisuals() {
    this.debugGroup = new THREE.Group();
    this.debugGroup.visible = false;

    const maxPts = 120;
    const trajGeo = new THREE.BufferGeometry();
    trajGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(maxPts * 3), 3));
    this.dbgTrajLine = new THREE.Line(trajGeo, new THREE.LineBasicMaterial({ color: 0x38bdf8 }));
    this.debugGroup.add(this.dbgTrajLine);

    const pIntGeo = new THREE.BufferGeometry();
    pIntGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
    this.dbgPlayerInterceptLine = new THREE.Line(
      pIntGeo,
      new THREE.LineBasicMaterial({ color: 0x00e5a0 })
    );
    this.dbgPlayerInterceptLine.visible = false;
    this.debugGroup.add(this.dbgPlayerInterceptLine);

    this.dbgInterceptMarker = new THREE.Mesh(
      new THREE.RingGeometry(0.35, 0.55, 20),
      new THREE.MeshBasicMaterial({ color: 0x00e5a0, side: THREE.DoubleSide })
    );
    this.dbgInterceptMarker.rotation.x = -Math.PI / 2;
    this.dbgInterceptMarker.visible = false;
    this.debugGroup.add(this.dbgInterceptMarker);

    this.dbgNextTouchMarker = new THREE.Mesh(
      new THREE.RingGeometry(0.20, 0.34, 18),
      new THREE.MeshBasicMaterial({ color: 0xf59e0b, side: THREE.DoubleSide })
    );
    this.dbgNextTouchMarker.rotation.x = -Math.PI / 2;
    this.dbgNextTouchMarker.visible = false;
    this.debugGroup.add(this.dbgNextTouchMarker);

    this.dbgGKMarker = new THREE.Mesh(
      new THREE.SphereGeometry(0.24, 12, 10),
      new THREE.MeshBasicMaterial({ color: 0xef4444, wireframe: true })
    );
    this.dbgGKMarker.visible = false;
    this.debugGroup.add(this.dbgGKMarker);

    this.scene.add(this.debugGroup);

    // Throw-in target receiver highlight ring + aim vector guide (always visible during human THROW_IN_READY)
    this.throwTargetRing = new THREE.Mesh(
      new THREE.RingGeometry(0.62, 0.88, 28),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.85, side: THREE.DoubleSide })
    );
    this.throwTargetRing.rotation.x = -Math.PI / 2;
    this.throwTargetRing.visible = false;
    this.scene.add(this.throwTargetRing);

    const aimGeo = new THREE.BufferGeometry();
    aimGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
    this.throwAimLine = new THREE.Line(
      aimGeo,
      new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.72 })
    );
    this.throwAimLine.visible = false;
    this.scene.add(this.throwAimLine);
  }

  syncPlayers(engine: any) {
    if (!this.ready) return;
    for (const r of this.playerRigs) {
      this.scene.remove(r.root);
      r.dispose();
    }
    this.playerRigs = [];
    for (const p of engine.players) {
      const team = p.teamIndex === 0 ? engine.homeTeam : engine.awayTeam;
      const rig = new HumanoidRig(p, team, this.sharedGeos, this.maxAniso);
      this.scene.add(rig.root);
      this.playerRigs.push(rig);
    }
    this.trailHead = 0;
    this.trailCount = 0;
  }

  triggerCameraShake(amount: number) {
    this.camShake = Math.min(1, Math.max(this.camShake, amount));
  }

  setRenderScale(scale: number) {
    this.renderScale = Math.max(0.60, Math.min(1.50, scale));
    this.resize();
  }

  applyGraphicsPreset(preset: string) {
    this.preset = preset;
    if (!this.ready) return;
    if (preset === 'low') {
      this.renderScale = 0.75;
      this.renderer.shadowMap.enabled = false;
      this.sunLight.castShadow = false;
      if (this.crowdInstanced) this.crowdInstanced.count = Math.floor(this.crowdMaxCount * 0.35);
    } else if (preset === 'medium') {
      this.renderScale = 1.00;
      this.renderer.shadowMap.enabled = !this.isSoftwareGl;
      this.sunLight.castShadow = !this.isSoftwareGl;
      if (this.crowdInstanced) this.crowdInstanced.count = Math.floor(this.crowdMaxCount * 0.65);
    } else if (preset === 'high') {
      this.renderScale = 1.00;
      this.dynamicRes = false;
      this.renderer.shadowMap.enabled = !this.isSoftwareGl;
      this.sunLight.castShadow = !this.isSoftwareGl;
      if (this.crowdInstanced) this.crowdInstanced.count = Math.floor(this.crowdMaxCount * 0.92);
    } else {
      this.renderScale = 1.25;
      this.dynamicRes = false;
      this.renderer.shadowMap.enabled = !this.isSoftwareGl;
      this.sunLight.castShadow = !this.isSoftwareGl;
      if (this.crowdInstanced) this.crowdInstanced.count = this.crowdMaxCount;
    }
    this.resize();
  }

  /**
   * Native sharp sizing: NEVER secretly lowers resolution on GPU devices!
   * On software WebGL (headless verification), caps pixelRatio to 1.0 to avoid CPU OOM.
   */
  resize() {
    if (!this.ready) return;
    const parent = this.canvas.parentElement;
    const cssW = Math.max(1, (parent ? parent.clientWidth : 0) || window.innerWidth);
    const cssH = Math.max(1, (parent ? parent.clientHeight : 0) || window.innerHeight);
    const browserDPR = window.devicePixelRatio || 1;
    const effPixelRatio = this.isSoftwareGl ? 1 : Math.min(2.5, browserDPR * this.renderScale);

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
      colorSpace: this.renderer.outputColorSpace,
      isSoftwareGl: this.isSoftwareGl,
      drawCalls: info ? info.render.calls : 0,
      triangles: info ? info.render.triangles : 0,
      textures: info ? info.memory.textures : 0,
    };
  }

  render(engine: any, dt: number, alpha = 1) {
    if (!this.ready) return;
    const a = Math.max(0, Math.min(1, alpha));

    // Sub-tick render interpolation for silky 60/120/144 FPS display over 60Hz fixed physics
    const bPrev = engine.ball.prevPos || engine.ball.pos;
    this._vPrev.set(bPrev.x, bPrev.y, bPrev.z);
    this._vCurr.set(engine.ball.pos.x, engine.ball.pos.y, engine.ball.pos.z);
    this._vInterp.lerpVectors(this._vPrev, this._vCurr, a);
    let bx = this._vInterp.x;
    let by = this._vInterp.y;
    let bz = this._vInterp.z;

    if (engine.phase === 'replay' && engine.replayFrames.length > 0) {
      const f = engine.replayFrames[Math.min(engine.replayFrames.length - 1, Math.floor(engine.replayIndex))];
      bx = f.ballPos[0];
      by = f.ballPos[1];
      bz = f.ballPos[2];
      for (let i = 0; i < this.playerRigs.length && i < f.players.length; i++) {
        const fp = f.players[i];
        this._qInterp.setFromAxisAngle(this._upAxis, fp.rotY);
        this.playerRigs[i].updateVisual(fp.x, fp.y, fp.z, fp.rotY, fp.anim, fp.animPhase, dt, bx, bz, engine.simTime, this._qInterp);
      }
    } else {
      for (let i = 0; i < this.playerRigs.length; i++) {
        const p = engine.players[i];
        if (!p) continue;
        this._vPrev.set(
          p.prevX !== undefined ? p.prevX : p.x,
          p.prevY !== undefined ? p.prevY : p.y,
          p.prevZ !== undefined ? p.prevZ : p.z
        );
        this._vCurr.set(p.x, p.y, p.z);
        this._vInterp.lerpVectors(this._vPrev, this._vCurr, a);

        const prevRot = p.prevRotY !== undefined ? p.prevRotY : p.rotY;
        this._qPrev.setFromAxisAngle(this._upAxis, prevRot);
        this._qCurr.setFromAxisAngle(this._upAxis, p.rotY);
        this._qInterp.slerpQuaternions(this._qPrev, this._qCurr, a);

        let rotDiff = p.rotY - prevRot;
        while (rotDiff > Math.PI) rotDiff -= Math.PI * 2;
        while (rotDiff < -Math.PI) rotDiff += Math.PI * 2;
        const pRot = prevRot + rotDiff * a;

        this.playerRigs[i].updateVisual(
          this._vInterp.x,
          this._vInterp.y,
          this._vInterp.z,
          pRot,
          p.animState,
          p.animPhase,
          dt,
          bx,
          bz,
          engine.simTime,
          this._qInterp
        );
      }
    }

    // Ball & soft contact shadow
    const minBallVisY = engine.ballControl?.state === 'RESTART_HELD' ? 0.145 : 0.145;
    this.ballMesh.position.set(bx, Math.max(minBallVisY, by), bz);
    const clampedRenderDt = Math.min(0.05, dt);
    this.ballMesh.rotation.x += engine.ball.spin.x * clampedRenderDt;
    this.ballMesh.rotation.y += engine.ball.spin.y * clampedRenderDt;
    this.ballMesh.rotation.z += engine.ball.spin.z * clampedRenderDt;
    this.ballShadow.position.set(bx, 0.022, bz);
    const shadowScale = Math.max(0.45, 1.18 - by * 0.065);
    this.ballShadow.scale.set(shadowScale, shadowScale, 1);

    // Update Zero-GC Aerodynamic Ball Trail Ribbon
    this._updateBallTrail(engine, bx, by, bz);

    // Sync real-time Verlet GoalNetSystem vertex positions across all 4 panels on both goals
    this._updateNetRipples(engine);

    // Scroll LED perimeter boards gently & flutter corner flags
    if (this.adTex) this.adTex.offset.x = (this.adTex.offset.x + clampedRenderDt * 0.045) % 1;
    const tNow = engine.simTime || performance.now() * 0.001;
    for (let i = 0; i < this.cornerFlags.length; i++) {
      this.cornerFlags[i].rotation.y = Math.sin(tNow * 4.5 + i * 1.4) * 0.28;
    }

    // Update live Stadium Jumbotrons on clock/score change
    const mins = Math.floor(engine.matchClockSec / 60);
    const secs = Math.floor(engine.matchClockSec % 60);
    const clkStr = engine.mode === 'training' ? 'TRAINING' : `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    const jKey = `${engine.homeTeam.shortName}_${engine.awayTeam.shortName}_${engine.stats.goals[0]}_${engine.stats.goals[1]}_${clkStr}`;
    if (jKey !== this.lastJumbotronKey) {
      this.lastJumbotronKey = jKey;
      this._drawJumbotron(engine.homeTeam.shortName, engine.awayTeam.shortName, engine.stats.goals[0], engine.stats.goals[1], clkStr);
    }

    // Controlled player cursor + Next-switch defender preview ring (all on identical interpolation timeline!)
    const cp = engine.controlledPlayer;
    const showCursor = !!(cp && engine.phase !== 'menu' && engine.phase !== 'replay');
    this.selRing.visible = showCursor;
    this.selChevron.visible = showCursor;
    let cpx = bx;
    let cpz = bz;
    if (showCursor) {
      cpx = cp.prevX !== undefined ? cp.prevX + (cp.x - cp.prevX) * a : cp.x;
      cpz = cp.prevZ !== undefined ? cp.prevZ + (cp.z - cp.prevZ) * a : cp.z;
      this.selRing.position.set(cpx, 0.032, cpz);
      this.selChevron.position.set(cpx, 2.38 + Math.sin(tNow * 7) * 0.07, cpz);
    }

    const nextId = engine.controlMgr?.nextCandidateId;
    const nextCand = nextId && nextId !== engine.controlledPlayerId ? engine.getPlayerById(nextId) : null;
    if (nextCand && showCursor && engine.phase === 'playing') {
      const ncx = nextCand.prevX !== undefined ? nextCand.prevX + (nextCand.x - nextCand.prevX) * a : nextCand.x;
      const ncz = nextCand.prevZ !== undefined ? nextCand.prevZ + (nextCand.z - nextCand.prevZ) * a : nextCand.z;
      this.nextSwitchRing.visible = true;
      this.nextSwitchRing.position.set(ncx, 0.028, ncz);
    } else {
      this.nextSwitchRing.visible = false;
    }

    if (engine.secondPressPlayer && engine.phase === 'playing') {
      const sp = engine.secondPressPlayer;
      const spx = sp.prevX !== undefined ? sp.prevX + (sp.x - sp.prevX) * a : sp.x;
      const spz = sp.prevZ !== undefined ? sp.prevZ + (sp.z - sp.prevZ) * a : sp.z;
      this.pressRing.visible = true;
      this.pressRing.position.set(spx, 0.030, spz);
    } else {
      this.pressRing.visible = false;
    }

    // Throw-in target receiver highlight & aim vector guide
    const ti = engine.throwIn;
    if (
      ti &&
      (ti.state === 'THROW_IN_READY' || ti.state === 'THROW_IN_PREPARATION') &&
      ti.throwTeam === 0 &&
      engine.phase !== 'menu'
    ) {
      const taker = ti.takerId ? engine.getPlayerById(ti.takerId) : null;
      const target = ti.targetId ? engine.getPlayerById(ti.targetId) : null;
      if (target) {
        const tx = target.prevX !== undefined ? target.prevX + (target.x - target.prevX) * a : target.x;
        const tz = target.prevZ !== undefined ? target.prevZ + (target.z - target.prevZ) * a : target.z;
        this.throwTargetRing.visible = true;
        this.throwTargetRing.position.set(tx, 0.045, tz);
      } else {
        this.throwTargetRing.visible = false;
      }
      if (taker) {
        const ax = taker.x + ti.aimX * 6.5;
        const az = taker.z + ti.aimZ * 6.5;
        const attr = this.throwAimLine.geometry.attributes.position as THREE.BufferAttribute;
        attr.setXYZ(0, taker.x, 0.14, taker.z);
        attr.setXYZ(1, ax, 0.14, az);
        attr.needsUpdate = true;
        this.throwAimLine.visible = true;
      } else {
        this.throwAimLine.visible = false;
      }
    } else {
      this.throwTargetRing.visible = false;
      this.throwAimLine.visible = false;
    }

    // F9 Developer 3D Debug Visuals
    if (this.debugGroup) {
      this.debugGroup.visible = this.debugEnabled && engine.phase !== 'menu';
      if (this.debugGroup.visible) {
        const traj = engine.ball.predictTrajectory(3.0, 1 / 30);
        const posAttr = this.dbgTrajLine.geometry.attributes.position as THREE.BufferAttribute;
        const count = Math.min(120, traj.length);
        for (let i = 0; i < count; i++) posAttr.setXYZ(i, traj[i].x, Math.max(0.08, traj[i].y), traj[i].z);
        posAttr.needsUpdate = true;
        this.dbgTrajLine.geometry.setDrawRange(0, count);

        if (engine.pendingPass && engine.pendingPass.interception) {
          this.dbgInterceptMarker.visible = true;
          this.dbgInterceptMarker.position.set(engine.pendingPass.interception.x, 0.06, engine.pendingPass.interception.z);
          const rec = engine.getPlayerById(engine.pendingPass.receiverId);
          if (rec) {
            const rx = rec.prevX !== undefined ? rec.prevX + (rec.x - rec.prevX) * a : rec.x;
            const rz = rec.prevZ !== undefined ? rec.prevZ + (rec.z - rec.prevZ) * a : rec.z;
            const pAttr = this.dbgPlayerInterceptLine.geometry.attributes.position as THREE.BufferAttribute;
            pAttr.setXYZ(0, rx, 0.14, rz);
            pAttr.setXYZ(1, engine.pendingPass.interception.x, 0.14, engine.pendingPass.interception.z);
            pAttr.needsUpdate = true;
            this.dbgPlayerInterceptLine.visible = true;
          } else {
            this.dbgPlayerInterceptLine.visible = false;
          }
        } else {
          this.dbgInterceptMarker.visible = false;
          this.dbgPlayerInterceptLine.visible = false;
        }

        if (engine.ballOwnerId && engine.ballControl && engine.ballControl.nextTouchPos && engine.ballControl.state !== 'RESTART_HELD') {
          this.dbgNextTouchMarker.visible = true;
          this.dbgNextTouchMarker.position.set(
            engine.ballControl.nextTouchPos.x,
            0.055,
            engine.ballControl.nextTouchPos.z
          );
        } else {
          this.dbgNextTouchMarker.visible = false;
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

    // Smoothly keep shadow frustum centered around active play (quantized threshold + 30Hz cadence avoids texel swim & cuts GPU work)
    if (this.sunLight && this.sunLight.castShadow && engine.phase !== 'menu') {
      const nowMs = performance.now();
      if (nowMs - this._lastSunUpdateMs >= 30) {
        const fx = Math.max(-28, Math.min(28, bx * 0.65));
        const fz = Math.max(-18, Math.min(18, bz * 0.65));
        if (Math.hypot(fx - this._lastSunFocusX, fz - this._lastSunFocusZ) > 0.65) {
          this._lastSunUpdateMs = nowMs;
          this._lastSunFocusX = fx;
          this._lastSunFocusZ = fz;
          this.sunLight.target.position.set(fx, 0, fz);
          this.sunLight.position.set(fx + 36, 68, fz + 38);
        }
      }
    }

    // Animated crowd jump on goal celebrations
    if (engine.phase === 'goal_celebration' && this.crowdInstanced && this.crowdPositions && this.crowdBaseY) {
      const count = Math.min(this.crowdInstanced.count, 500);
      for (let i = 0; i < count; i++) {
        const jump = Math.abs(Math.sin(tNow * 10 + i * 0.45)) * 0.42;
        this.crowdDummy.position.set(this.crowdPositions[i * 3], this.crowdBaseY[i] + jump, this.crowdPositions[i * 3 + 2]);
        this.crowdDummy.rotation.set(0, 0, 0);
        this.crowdDummy.scale.set(1, 1, 1);
        this.crowdDummy.updateMatrix();
        this.crowdInstanced.setMatrixAt(i, this.crowdDummy.matrix);
      }
      this.crowdInstanced.instanceMatrix.needsUpdate = true;
    }

    this._updateCamera(engine, bx, by, bz, cpx, cpz, showCursor, clampedRenderDt);
    this.renderer.render(this.scene, this.camera);
  }

  private _updateBallTrail(engine: any, bx: number, by: number, bz: number) {
    const bSpd = Math.hypot(engine.ball.vel.x, engine.ball.vel.y, engine.ball.vel.z);
    const active = !engine.ballOwnerId && bSpd > 14 && engine.ball.trailStrength > 0.08 && engine.phase !== 'menu';
    if (active) {
      this.trailHead = (this.trailHead - 1 + this.trailMaxPts) % this.trailMaxPts;
      this.trailX[this.trailHead] = bx;
      this.trailY[this.trailHead] = Math.max(0.14, by);
      this.trailZ[this.trailHead] = bz;
      if (this.trailCount < this.trailMaxPts) this.trailCount++;
    } else if (this.trailCount > 0) {
      this.trailCount--;
    }

    if (this.trailCount < 2) {
      this.trailMesh.visible = false;
      return;
    }

    this.trailMesh.visible = true;
    const mat = this.trailMesh.material as THREE.MeshBasicMaterial;
    mat.color.setHex(engine.ball.trailColor || 0x38bdf8);
    mat.opacity = Math.min(0.42, 0.14 + engine.ball.trailStrength * 0.30);

    const attr = this.trailMesh.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < this.trailMaxPts; i++) {
      const idx = (this.trailHead + Math.min(i, this.trailCount - 1)) % this.trailMaxPts;
      const taper = (1 - i / this.trailMaxPts) * 0.13;
      attr.setXYZ(i * 2, this.trailX[idx], this.trailY[idx] + taper, this.trailZ[idx]);
      attr.setXYZ(i * 2 + 1, this.trailX[idx], Math.max(0.05, this.trailY[idx] - taper), this.trailZ[idx]);
    }
    attr.needsUpdate = true;
  }

  private _updateNetRipples(engine: any) {
    const goalNet = engine.ball.goalNet;
    if (!goalNet) return;

    for (const panel of this.netPanels) {
      const phys = goalNet.getPanel(panel.side, panel.kind);
      if (!phys) continue;
      const isActive = phys.activeTimer > 0 || phys.peakDisplacement > 0.002;
      if (!isActive && !panel.wasActive) continue;

      const attr = panel.mesh.geometry.attributes.position as THREE.BufferAttribute;
      (attr.array as Float32Array).set(phys.pos);
      attr.needsUpdate = true;
      panel.mesh.geometry.computeVertexNormals();
      panel.wasActive = isActive;
    }
  }

  private _updateCamera(
    engine: any,
    bx: number,
    by: number,
    bz: number,
    cpx: number,
    cpz: number,
    hasInterpCp: boolean,
    dt: number
  ) {
    let tx: number;
    let ty: number;
    let tz: number;
    let lx: number;
    let ly: number;
    let lz: number;
    const zScale = 1 / this.camZoom;
    const hScale = this.camHeight;

    if (engine.phase === 'menu') {
      const a = performance.now() * 0.00016;
      tx = Math.sin(a) * 48;
      ty = 21;
      tz = Math.cos(a) * 40;
      lx = 0;
      ly = 2.0;
      lz = -4;
    } else if (engine.phase === 'replay') {
      const a = engine.replayIndex * 0.015;
      tx = bx - Math.sign(bx || 1) * 11 + Math.cos(a) * 4.5;
      ty = 4.4 + by * 0.45;
      tz = bz + 9.5 + Math.sin(a) * 3.8;
      lx = bx;
      ly = Math.max(0.8, by);
      lz = bz;
    } else if (engine.phase === 'throw_in' && engine.throwIn && engine.throwIn.takerId) {
      const ti = engine.throwIn;
      const sx = ti.crossingX ?? bx;
      const sz = ti.crossingZ ?? bz;
      const aimX = ti.aimX ?? 0;
      const aimZ = ti.aimZ ?? -Math.sign(sz || 1);
      if (sz >= 0) {
        // Near/bottom touchline: step back behind touchline so taker, overhead ball, aim line & target ring are all cleanly framed
        tx = Math.max(-44, Math.min(44, sx + aimX * 2.5));
        ty = 13.8 * hScale;
        tz = sz + 18.5 * zScale;
        lx = Math.max(-48, Math.min(48, sx + aimX * 4.5));
        ly = 1.1;
        lz = sz - 5.2 + aimZ * 1.5;
      } else {
        // Far/top touchline: frame taker on far line + infield receivers cleanly
        tx = Math.max(-44, Math.min(44, sx + aimX * 2.5));
        ty = 14.5 * hScale;
        tz = sz + 23.5 * zScale;
        lx = Math.max(-48, Math.min(48, sx + aimX * 4.5));
        ly = 1.1;
        lz = sz + 5.8 + aimZ * 1.5;
      }
    } else {
      // Smoothly damp controlled-player focus so instant player switches NEVER cause a camera snap/hitch!
      if (hasInterpCp) {
        if (!this._smoothCpInit) {
          this._smoothCpX = cpx;
          this._smoothCpZ = cpz;
          this._smoothCpInit = true;
        } else {
          const cpAlpha = 1 - Math.exp(-5.6 * Math.min(0.05, dt));
          this._smoothCpX += (cpx - this._smoothCpX) * cpAlpha;
          this._smoothCpZ += (cpz - this._smoothCpZ) * cpAlpha;
        }
      } else {
        this._smoothCpInit = false;
      }

      const leadX = Math.max(-7, Math.min(7, engine.ball.vel.x * 0.28));
      const focusX = hasInterpCp ? bx * 0.72 + this._smoothCpX * 0.28 + leadX : bx;
      const focusZ = hasInterpCp ? bz * 0.72 + this._smoothCpZ * 0.28 : bz;
      const nearTouchBoost = Math.max(0, (focusZ - 20) / 14);

      if (this.cameraMode === 'tactical') {
        tx = focusX * 0.78;
        ty = 34 * hScale;
        tz = focusZ * 0.45 + 44 * zScale;
        lx = focusX * 0.85;
        ly = 0;
        lz = focusZ * 0.58;
      } else if (this.cameraMode === 'tele') {
        tx = focusX * 0.85;
        ty = 22 * hScale;
        tz = focusZ * 0.55 + 32 * zScale + nearTouchBoost * 4;
        lx = focusX * 0.94;
        ly = 0.6;
        lz = focusZ * (0.74 + nearTouchBoost * 0.08);
      } else if (this.cameraMode === 'dynamic') {
        const boxZoom = Math.max(0.82, Math.min(1.08, (HALF_W - Math.abs(focusX)) / 36));
        tx = Math.max(-40, Math.min(40, focusX * 0.86));
        ty = 14.8 * boxZoom * hScale;
        tz = Math.max(18, Math.min(50, focusZ * 0.62 + 24.5 * boxZoom * zScale + nearTouchBoost * 4.5));
        lx = Math.max(-46, Math.min(46, focusX * 0.96));
        ly = 0.8;
        lz = focusZ * (0.78 + nearTouchBoost * 0.08);
      } else if (this.cameraMode === 'player' && hasInterpCp) {
        const atk = engine.getAttackDir(0);
        tx = cpx - atk * 9.5 * zScale;
        ty = 5.4 * hScale;
        tz = cpz * 0.85 + 8.5 * zScale;
        lx = bx * 0.65 + cpx * 0.35;
        ly = 1.1;
        lz = bz * 0.65 + cpz * 0.35;
      } else {
        const wingZoom = Math.abs(focusZ) * 0.12;
        tx = Math.max(-38, Math.min(38, focusX * 0.85));
        ty = (15.8 + wingZoom) * hScale;
        tz = Math.max(19, Math.min(51, focusZ * 0.60 + (26.5 + wingZoom) * zScale + nearTouchBoost * 4.5));
        lx = Math.max(-45, Math.min(45, focusX * 0.95));
        ly = 0.8;
        lz = focusZ * (0.76 + nearTouchBoost * 0.09);
      }
    }

    // Frame-rate independent exponential damping (slightly snappier during restarts/throw-ins)
    const dampRate = engine.phase === 'throw_in' ? 11.0 : 6.2;
    const smooth = 1 - Math.exp(-dampRate * Math.min(0.05, dt));
    this.camPos.x += (tx - this.camPos.x) * smooth;
    this.camPos.y += (ty - this.camPos.y) * smooth;
    this.camPos.z += (tz - this.camPos.z) * smooth;
    this.camLook.x += (lx - this.camLook.x) * smooth;
    this.camLook.y += (ly - this.camLook.y) * smooth;
    this.camLook.z += (lz - this.camLook.z) * smooth;

    // Decaying trauma^2 camera shake on thunderbolt power shots / post hits
    let sx = 0;
    let sy = 0;
    if (this.camShake > 0.005) {
      const mag = this.camShake * this.camShake * 0.42;
      sx = (Math.random() - 0.5) * mag;
      sy = (Math.random() - 0.5) * mag;
      this.camShake = Math.max(0, this.camShake - dt * 2.8);
    }

    this.camera.position.set(this.camPos.x + sx, this.camPos.y + sy, this.camPos.z);
    this.camera.lookAt(this.camLook.x, this.camLook.y, this.camLook.z);
  }
}
