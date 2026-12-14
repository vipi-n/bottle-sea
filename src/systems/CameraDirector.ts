import * as THREE from 'three';
import {
  BOTTLE_BASE_X,
  BOTTLE_CENTER_Y,
  BOTTLE_NECK_START_X,
  getBottleInnerRadius,
  getTerrainHeight,
  sampleOceanWave
} from './OceanMath';
import { clamp, lerp, smootherstep, smoothstep } from '../utils/noise';

export const FILM_DURATION = 50.0;

export type AppMode = 'film' | 'freefly' | 'windowsill' | 'transitioning';

export interface CameraKeyframe {
  t: number;
  pos: [number, number, number];
  look: [number, number, number];
  fov: number;
  rollDeg: number;
}

/**
 * 50-second continuous unbroken single-take drone flight -> glass bottle windowsill reveal.
 * Something new enters frame every 3-4 seconds. Zero cuts, zero fades.
 */
const FILM_KEYFRAMES: CameraKeyframe[] = [
  // 0-4s: Scroll-stopping epic aerial opening — sweeping over sparkling deep cobalt & turquoise surf toward dramatic fractured cliffs & sea stacks!
  { t: 0.0,  pos: [-94.0, 14.5,  42.0], look: [-18.0,  7.2, -11.0], fov: 46, rollDeg:  2.0 },
  { t: 3.5,  pos: [-64.0, 11.2,  31.5], look: [-18.0,  7.2,  -9.0], fov: 46, rollDeg:  3.0 },
  // 4-8.5s: Gliding past jagged Algarve sea stacks & natural limestone sea arch with wheeling gulls & lacy turquoise surf
  { t: 7.5,  pos: [-36.0,  9.5,  24.5], look: [-10.0,  7.8,  -8.5], fov: 46, rollDeg: -2.5 },
  // 8.5-13s: Proud wide headland sweep — full red-and-white striped lighthouse standing tall above the sunlit limestone cliff & blue sky!
  { t: 12.4, pos: [  8.0, 23.0,  26.5], look: [ 23.0, 23.2, -15.0], fov: 44, rollDeg: -4.2 },
  // 13-17s: Gliding past the striped lighthouse & brass Fresnel lantern as the sheltered Cassis harbour village opens below!
  { t: 16.5, pos: [ 36.0, 20.5,  19.5], look: [ 48.0,  9.5, -19.5], fov: 45, rollDeg: -3.2 },
  // 17-21.5s: Panoramic sweep over whitewashed shuttered village, mottled terracotta roofs, stone quay & shimmering boat reflections!
  { t: 20.5, pos: [ 54.0, 13.8,  16.5], look: [ 49.0,  6.8, -19.5], fov: 46, rollDeg:  2.2 },
  // 21.5-25.5s: Swooping smoothly past the moored wooden *pointu* boats & timber fishing pier in warm golden cross-light
  { t: 24.8, pos: [ 66.0,  6.2,  13.5], look: [ 46.0,  3.2,  -9.5], fov: 47, rollDeg:  4.8 },
  // 25.5-29.5s: Banking smoothly out over open water directly into the blazing low golden sun!
  { t: 28.5, pos: [ 54.0,  4.4,  28.0], look: [-40.0,  2.2,  48.0], fov: 48, rollDeg:  6.5 },
  // 29.5-34.0s: Skimming cleanly above crisp glittering golden ocean swells toward the low sun — thousands of sparkling wavelets!
  { t: 32.5, pos: [ 14.0,  3.4,  34.0], look: [-90.0,  1.6,  55.0], fov: 50, rollDeg:  8.5 },
  // 34.0-37.5s: Banking dramatically across a backlit translucent emerald-gold wave crest with fine sunlit spray!
  { t: 35.8, pos: [-24.0,  2.9,  35.5], look: [-100.0, 2.2,  42.0], fov: 51, rollDeg: -8.5 },
  // 37.5-40.0s: Climbing & arcing back around to frame the entire sunlit coastal bay (cliffs, arch, lighthouse & village)!
  { t: 39.4, pos: [-40.0, 11.5,  37.5], look: [ 14.0,  6.8, -10.0], fov: 47, rollDeg: -4.0 },
  // 40.0-43.8s: PULLING BACK THROUGH THE CURVED GLASS WALL — horizon curves, glass rim sweeps into frame!
  { t: 42.0, pos: [-16.0, 24.5,  98.0], look: [ 14.0,  6.5,  -4.0], fov: 43, rollDeg: -0.8 },
  { t: 44.8, pos: [ 10.0, 36.5, 202.0], look: [ 15.0,  5.0,  -4.0], fov: 39, rollDeg:  0.0 },
  // 47.2-50.0s: DSLR-framed full corked glass bottle resting on worn oak windowsill in quiet morning light — poetic 2.8s hold!
  { t: 47.2, pos: [ 18.0, 42.0, 326.0], look: [ 14.0,  3.5,  -4.0], fov: 36, rollDeg:  0.0 },
  { t: 50.0, pos: [ 24.0, 40.5, 336.0], look: [ 14.0,  3.0,  -4.0], fov: 36, rollDeg:  0.0 }
];

export interface NamedPreset {
  name: string;
  time: number;
  label: string;
}

export const NAMED_PRESETS: Record<string, NamedPreset> = {
  hero:       { name: 'hero',       time:  1.2, label: 'Turquoise Cliffs' },
  cliffs:     { name: 'cliffs',     time:  5.8, label: 'Sea Arch & Surf' },
  village:    { name: 'village',    time: 18.5, label: 'Lighthouse & Village' },
  waves:      { name: 'waves',      time: 33.4, label: 'Golden Waves' },
  transition: { name: 'transition', time: 42.0, label: 'Through the Glass' },
  bottle:     { name: 'bottle',     time: 48.5, label: 'Bottle on Windowsill' }
};

export interface FrameState {
  time: number;
  goldenMix: number;
  reveal: number;
  droneSpeed: number;
  altitude: number;
  mode: AppMode;
}

export class CameraDirector {
  public readonly camera: THREE.PerspectiveCamera;
  public mode: AppMode = 'film';
  public filmTime = 0;
  public isPlaying = false;

  // Smooth spline curves for position & lookAt (C2 continuous Catmull-Rom centripetal — zero jerky corners!)
  private readonly posCurve: THREE.CatmullRomCurve3;
  private readonly lookCurve: THREE.CatmullRomCurve3;
  private readonly kfTimes: number[];

  // Free-fly state (inside bottle)
  private readonly flyPos = new THREE.Vector3(-42, 11, 20);
  private flyYaw = 0.65;
  private flyPitch = -0.1;
  private readonly flyVel = new THREE.Vector3();

  // Windowsill orbit state (outside bottle)
  private sillAzimuth = 0.08;
  private sillElevation = 0.13;
  private sillRadius = 310;

  // Smooth transition state (freefly <-> windowsill)
  private transFromPos = new THREE.Vector3();
  private transFromLook = new THREE.Vector3();
  private transToPos = new THREE.Vector3();
  private transToLook = new THREE.Vector3();
  private transFromReveal = 0;
  private transToReveal = 1;
  private transProgress = 0;
  private transTargetMode: AppMode = 'windowsill';

  // Input tracking
  private readonly keys = new Set<string>();
  private isDragging = false;
  private lastPtrX = 0;
  private lastPtrY = 0;
  public touchMoveX = 0;
  public touchMoveY = 0;

  private readonly prevPos = new THREE.Vector3();
  private readonly currentLook = new THREE.Vector3();
  private readonly tempPos = new THREE.Vector3();
  private readonly tempLook = new THREE.Vector3();

  public currentState: FrameState = {
    time: 0,
    goldenMix: 0,
    reveal: 0,
    droneSpeed: 18,
    altitude: 7,
    mode: 'film'
  };

  constructor(camera: THREE.PerspectiveCamera) {
    this.camera = camera;
    this.kfTimes = FILM_KEYFRAMES.map((k) => k.t);
    this.posCurve = new THREE.CatmullRomCurve3(
      FILM_KEYFRAMES.map((k) => new THREE.Vector3(...k.pos)),
      false,
      'centripetal',
      0.5
    );
    this.lookCurve = new THREE.CatmullRomCurve3(
      FILM_KEYFRAMES.map((k) => new THREE.Vector3(...k.look)),
      false,
      'centripetal',
      0.5
    );

    // Initialize cleanly at hero opening frame t = 0 so the very first frame stops the scroll!
    this.applyFilmFrame(0);
    this.prevPos.copy(this.camera.position);
  }

  public bindControls(domElement: HTMLElement): void {
    window.addEventListener('keydown', (e) => {
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    domElement.addEventListener('pointerdown', (e) => {
      if (this.mode !== 'freefly' && this.mode !== 'windowsill') return;
      this.isDragging = true;
      this.lastPtrX = e.clientX;
      this.lastPtrY = e.clientY;
    });
    window.addEventListener('pointermove', (e) => {
      if (!this.isDragging) return;
      const dx = e.clientX - this.lastPtrX;
      const dy = e.clientY - this.lastPtrY;
      this.lastPtrX = e.clientX;
      this.lastPtrY = e.clientY;

      if (this.mode === 'freefly') {
        this.flyYaw -= dx * 0.0042;
        this.flyPitch = clamp(this.flyPitch - dy * 0.0036, -0.85, 0.72);
      } else if (this.mode === 'windowsill') {
        this.sillAzimuth = clamp(this.sillAzimuth - dx * 0.0045, -0.75, 0.75);
        this.sillElevation = clamp(this.sillElevation + dy * 0.0035, 0.02, 0.58);
      }
    });
    window.addEventListener('pointerup', () => {
      this.isDragging = false;
    });

    domElement.addEventListener(
      'wheel',
      (e) => {
        if (this.mode === 'windowsill') {
          this.sillRadius = clamp(this.sillRadius + e.deltaY * 0.16, 175, 360);
        }
      },
      { passive: true }
    );
  }

  /**
   * Maps film time (seconds) smoothly to piecewise spline parameter u in [0, 1]
   * so each segment respects exact keyframe timestamps without speed lurches.
   */
  private timeToSplineU(t: number): { u: number; segIdx: number; segFrac: number } {
    const n = this.kfTimes.length - 1;
    const clampedT = clamp(t, 0, FILM_DURATION);
    for (let i = 0; i < n; i++) {
      if (clampedT <= this.kfTimes[i + 1] || i === n - 1) {
        const dt = Math.max(0.0001, this.kfTimes[i + 1] - this.kfTimes[i]);
        const frac = clamp((clampedT - this.kfTimes[i]) / dt, 0, 1);
        return { u: (i + frac) / n, segIdx: i, segFrac: frac };
      }
    }
    return { u: 1, segIdx: n - 1, segFrac: 1 };
  }

  /**
   * Deterministic film frame evaluation at exact timestamp `t` (seconds).
   */
  public applyFilmFrame(t: number): FrameState {
    this.filmTime = clamp(t, 0, FILM_DURATION);
    const { u, segIdx, segFrac } = this.timeToSplineU(this.filmTime);

    this.posCurve.getPoint(u, this.tempPos);
    this.lookCurve.getPoint(u, this.tempLook);

    // Subtle real-drone micro-turbulence inside the coast + gentle handheld breath outside on sill
    const reveal = smootherstep(39.4, 44.2, this.filmTime);
    // Warm Mediterranean afternoon -> Golden hour over village & waves -> luminous morning sunlight for bottle reveal!
    const goldenIn = smootherstep(10.5, 30.5, this.filmTime);
    const morningReturn = smootherstep(38.5, 44.6, this.filmTime);
    const goldenMix = lerp(goldenIn, 0.14, morningReturn);

    const droneTurbulence = (1.0 - reveal) * 0.16;
    const bobX = Math.sin(this.filmTime * 1.35) * droneTurbulence;
    const bobY = Math.cos(this.filmTime * 1.72) * droneTurbulence * 0.85;
    this.tempPos.x += bobX;
    this.tempPos.y += bobY;

    // During Act 3 wave-crest skim (27..37s), ride safely above live spectral waves so camera NEVER dips underwater!
    if (this.filmTime > 26.0 && this.filmTime < 38.5) {
      const wave = sampleOceanWave(this.tempPos.x, this.tempPos.z, this.filmTime);
      const minClearY = wave.y + 1.05;
      if (this.tempPos.y < minClearY) {
        this.tempPos.y = lerp(this.tempPos.y, minClearY, 0.88);
      }
    }

    // Smoothly interpolate FOV & drone roll angle
    const kfA = FILM_KEYFRAMES[segIdx];
    const kfB = FILM_KEYFRAMES[Math.min(FILM_KEYFRAMES.length - 1, segIdx + 1)];
    const smoothFrac = segFrac * segFrac * (3 - 2 * segFrac);
    const fov = lerp(kfA.fov, kfB.fov, smoothFrac);
    const rollRad = THREE.MathUtils.degToRad(lerp(kfA.rollDeg, kfB.rollDeg, smoothFrac));

    // Dynamic near plane (0.35 inside sea -> 1.8 outside room) for razor-sharp 24-bit depth precision everywhere!
    const desiredNear = lerp(0.35, 1.8, reveal);
    if (Math.abs(this.camera.fov - fov) > 0.01 || Math.abs(this.camera.near - desiredNear) > 0.02) {
      this.camera.fov = fov;
      this.camera.near = desiredNear;
      this.camera.updateProjectionMatrix();
    }

    this.camera.position.copy(this.tempPos);
    this.currentLook.copy(this.tempLook);
    this.camera.lookAt(this.currentLook);
    if (Math.abs(rollRad) > 0.0005) {
      this.camera.rotateZ(rollRad);
    }

    // Compute instantaneous velocity for sound engine
    const prevU = this.timeToSplineU(Math.max(0, this.filmTime - 0.08)).u;
    const pBefore = this.posCurve.getPoint(prevU);
    const speed = this.tempPos.distanceTo(pBefore) / 0.08;

    this.currentState = {
      time: this.filmTime,
      goldenMix,
      reveal,
      droneSpeed: clamp(speed, 0, 45),
      altitude: Math.max(0.5, this.tempPos.y),
      mode: this.mode
    };
    return this.currentState;
  }

  public startFilm(): void {
    this.mode = 'film';
    this.filmTime = 0;
    this.isPlaying = true;
    this.applyFilmFrame(0);
  }

  public enterFreeFly(startInside = true): void {
    if (startInside && this.currentState.reveal > 0.35) {
      // Smoothly dive right back through the glass bottle into the miniature ocean!
      this.transitionToMode('freefly');
      return;
    }
    this.mode = 'freefly';
    this.isPlaying = false;
    if (startInside) {
      this.flyPos.set(-34, 9.5, 18.0);
      this.flyYaw = 0.58;
      this.flyPitch = -0.06;
    }
    this.flyVel.set(0, 0, 0);
  }

  public transitionToMode(target: 'freefly' | 'windowsill'): void {
    this.isPlaying = false;
    this.transFromPos.copy(this.camera.position);
    this.transFromLook.copy(this.currentLook);
    this.transFromReveal = this.currentState.reveal;
    this.transProgress = 0;
    this.transTargetMode = target;
    this.mode = 'transitioning';

    if (target === 'windowsill') {
      this.sillAzimuth = 0.08;
      this.sillElevation = 0.125;
      this.sillRadius = 310;
      this.transToPos.set(
        16 + Math.sin(this.sillAzimuth) * Math.cos(this.sillElevation) * this.sillRadius,
        4 + Math.sin(this.sillElevation) * this.sillRadius,
        -4 + Math.cos(this.sillAzimuth) * Math.cos(this.sillElevation) * this.sillRadius
      );
      this.transToLook.set(16, 4, -4);
      this.transToReveal = 1.0;
    } else {
      this.flyPos.set(-32, 9.5, 18.0);
      this.flyYaw = 0.55;
      this.flyPitch = -0.06;
      this.transToPos.copy(this.flyPos);
      this.transToLook.set(10, 7.5, -10);
      this.transToReveal = 0.0;
    }
  }

  public jumpToPreset(name: string): void {
    const preset = NAMED_PRESETS[name] || NAMED_PRESETS.hero;
    this.mode = 'film';
    this.isPlaying = false;
    this.applyFilmFrame(preset.time);
  }

  public update(dt: number, elapsedLiveTime: number): FrameState {
    if (this.mode === 'film') {
      if (this.isPlaying) {
        this.filmTime += dt;
        if (this.filmTime >= FILM_DURATION) {
          this.filmTime = FILM_DURATION;
          this.isPlaying = false;
          // Film ended cleanly on the windowsill — keep live motion running & let user explore or dive back in!
          this.applyFilmFrame(FILM_DURATION);
          this.mode = 'windowsill';
          this.sillAzimuth = 0.044;
          this.sillElevation = 0.118;
          this.sillRadius = 280;
          this.currentState.mode = 'windowsill';
          return this.currentState;
        }
      }
      return this.applyFilmFrame(this.filmTime);
    }

    if (this.mode === 'transitioning') {
      this.transProgress = clamp(this.transProgress + dt / 2.6, 0, 1);
      const e = smootherstep(0, 1, this.transProgress);

      this.camera.position.lerpVectors(this.transFromPos, this.transToPos, e);
      this.currentLook.lerpVectors(this.transFromLook, this.transToLook, e);
      this.camera.lookAt(this.currentLook);

      const reveal = lerp(this.transFromReveal, this.transToReveal, e);
      const fov = lerp(48, 37, reveal);
      this.camera.fov = fov;
      this.camera.near = lerp(0.35, 1.8, reveal);
      this.camera.updateProjectionMatrix();

      if (this.transProgress >= 1) {
        this.mode = this.transTargetMode;
      }

      this.currentState = {
        time: elapsedLiveTime,
        goldenMix: 0.42,
        reveal,
        droneSpeed: 16,
        altitude: Math.max(1.5, this.camera.position.y),
        mode: this.mode
      };
      return this.currentState;
    }

    if (this.mode === 'windowsill') {
      const target = new THREE.Vector3(12, 4, -4);
      // Gentle living breathing drift while orbiting the bottle on the windowsill
      const breatheX = Math.sin(elapsedLiveTime * 0.35) * 1.4;
      const breatheY = Math.cos(elapsedLiveTime * 0.28) * 0.9;
      this.camera.position.set(
        target.x + Math.sin(this.sillAzimuth) * Math.cos(this.sillElevation) * this.sillRadius + breatheX,
        target.y + Math.sin(this.sillElevation) * this.sillRadius + breatheY,
        target.z + Math.cos(this.sillAzimuth) * Math.cos(this.sillElevation) * this.sillRadius
      );
      this.currentLook.copy(target);
      this.camera.lookAt(target);
      if (Math.abs(this.camera.fov - 37) > 0.05) {
        this.camera.fov = lerp(this.camera.fov, 37, Math.min(1, dt * 4));
        this.camera.near = 1.8;
        this.camera.updateProjectionMatrix();
      }
      this.currentState = {
        time: elapsedLiveTime,
        goldenMix: 0.14,
        reveal: 1.0,
        droneSpeed: 0,
        altitude: 36,
        mode: 'windowsill'
      };
      return this.currentState;
    }

    // Free-Fly Drone Mode inside the Bottle!
    const forward = new THREE.Vector3(
      Math.sin(this.flyYaw) * Math.cos(this.flyPitch),
      Math.sin(this.flyPitch),
      -Math.cos(this.flyYaw) * Math.cos(this.flyPitch)
    ).normalize();
    const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();

    const accel = new THREE.Vector3();
    const speedMax = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') ? 32 : 19;

    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) accel.add(forward);
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) accel.sub(forward);
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) accel.add(right);
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) accel.sub(right);
    if (this.keys.has('KeyE') || this.keys.has('Space')) accel.y += 0.85;
    if (this.keys.has('KeyQ') || this.keys.has('KeyC')) accel.y -= 0.85;

    if (Math.abs(this.touchMoveY) > 0.02) accel.addScaledVector(forward, -this.touchMoveY);
    if (Math.abs(this.touchMoveX) > 0.02) accel.addScaledVector(right, this.touchMoveX);

    if (accel.lengthSq() > 0.001) {
      accel.normalize().multiplyScalar(speedMax);
    }
    this.flyVel.lerp(accel, Math.min(1, dt * 4.5));
    this.flyPos.addScaledVector(this.flyVel, dt);

    // Gently keep free-fly drone inside the glass bottle cavity & safely above terrain/waves!
    this.flyPos.x = clamp(this.flyPos.x, BOTTLE_BASE_X + 14, BOTTLE_NECK_START_X - 8);
    const maxR = Math.max(12, getBottleInnerRadius(this.flyPos.x) - 5.5);
    const dyFromAxis = this.flyPos.y - BOTTLE_CENTER_Y;
    const rad = Math.hypot(this.flyPos.z, dyFromAxis);
    if (rad > maxR) {
      const scale = maxR / rad;
      this.flyPos.z *= scale;
      this.flyPos.y = BOTTLE_CENTER_Y + dyFromAxis * scale;
    }

    const groundH = getTerrainHeight(this.flyPos.x, this.flyPos.z);
    const waveH = sampleOceanWave(this.flyPos.x, this.flyPos.z, elapsedLiveTime).y;
    const minY = Math.max(groundH + 2.4, waveH + 1.5);
    if (this.flyPos.y < minY) this.flyPos.y = minY;

    this.camera.position.copy(this.flyPos);
    this.currentLook.copy(this.flyPos).addScaledVector(forward, 20);
    this.camera.lookAt(this.currentLook);
    // Subtle banking roll proportional to lateral velocity
    const lateralSpeed = this.flyVel.dot(right);
    this.camera.rotateZ(-clamp(lateralSpeed * 0.006, -0.14, 0.14));

    if (Math.abs(this.camera.fov - 49) > 0.05) {
      this.camera.fov = lerp(this.camera.fov, 49, Math.min(1, dt * 4));
      this.camera.near = 0.35;
      this.camera.updateProjectionMatrix();
    }

    this.currentState = {
      time: elapsedLiveTime,
      goldenMix: 0.38,
      reveal: 0.0,
      droneSpeed: this.flyVel.length(),
      altitude: Math.max(1.0, this.flyPos.y),
      mode: 'freefly'
    };
    return this.currentState;
  }
}
