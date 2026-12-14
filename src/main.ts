import * as THREE from 'three';
import { createBathymetryTexture } from './systems/OceanMath';
import { SkySystem } from './systems/SkySystem';
import { OceanSystem } from './systems/OceanSystem';
import { TerrainSystem } from './systems/TerrainSystem';
import { VillageSystem } from './systems/VillageSystem';
import { LifeSystem } from './systems/LifeSystem';
import { BottleRoomSystem } from './systems/BottleRoomSystem';
import { CameraDirector, FILM_DURATION, NAMED_PRESETS } from './systems/CameraDirector';
import { AudioSystem } from './systems/AudioSystem';
import { PostFX } from './systems/PostFX';
import { loadAllCC0Assets } from './utils/assetLoader';
import { clamp } from './utils/noise';

const params = new URLSearchParams(window.location.search);
const hudHidden = params.get('hud') === '0' || params.has('record');
const isRecordMode = params.has('record') || params.get('quality') === 'ultra';
const startCam = params.get('cam');
const startTimeParam = params.get('t');
const autoPlay = params.get('autoplay') === '1';

if (hudHidden) {
  document.body.classList.add('hud-off');
}

const wrap = document.getElementById('canvas-wrap')!;

// Full-resolution WebGL2 renderer (preserveDrawingBuffer in record mode for pixel-exact temporal motion blur!)
const renderer = new THREE.WebGLRenderer({
  antialias: true,
  powerPreference: 'high-performance',
  preserveDrawingBuffer: isRecordMode
});
const maxDpr = isRecordMode ? 1 : Math.min(window.devicePixelRatio || 1, 2);
renderer.setPixelRatio(maxDpr);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
// Tone mapping & sRGB handled cleanly in our PostFX ACES Filmic shader pass (no double tone-mapping!)
renderer.toneMapping = THREE.NoToneMapping;
renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
wrap.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color('#bfdcf0');
const fog = new THREE.FogExp2('#bfdcf0', 0.0011);
scene.fog = fog;

const camera = new THREE.PerspectiveCamera(48, window.innerWidth / window.innerHeight, 0.35, 3400);

// UI Elements
const introPill = document.getElementById('intro-pill')!;
const btnStartFilm = document.getElementById('btn-start-film') as HTMLButtonElement;
const playIcon = document.getElementById('play-icon');
const playLabel = document.getElementById('play-label');
const hudEl = document.getElementById('hud')!;
const btnPlay = document.getElementById('btn-play')!;
const btnViewToggle = document.getElementById('btn-view-toggle')!;
const btnReplay = document.getElementById('btn-replay')!;
const btnSound = document.getElementById('btn-sound')!;
const scrubber = document.getElementById('scrubber')!;
const scrubberFill = document.getElementById('scrubber-fill')!;
const timeLabel = document.getElementById('time-label')!;
const modeHint = document.getElementById('mode-hint')!;
const touchPad = document.getElementById('touch-pad')!;

let hintTimer: number | null = null;
function showHint(text: string, durationMs = 3600): void {
  if (hudHidden) return;
  modeHint.textContent = text;
  modeHint.classList.add('visible');
  if (hintTimer !== null) window.clearTimeout(hintTimer);
  hintTimer = window.setTimeout(() => {
    modeHint.classList.remove('visible');
  }, durationMs);
}

function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

declare global {
  interface Window {
    __BOTTLE_SEA__: {
      ready: boolean;
      duration: number;
      presets: typeof NAMED_PRESETS;
      seek: (t: number) => void;
      setCameraPreset: (name: string) => void;
      step: (dt: number) => void;
      renderFrameWithMotionBlur: (t: number, frameDt: number, subsamples: number) => string;
      renderAudioWavBase64: () => Promise<string>;
      getMetrics: () => {
        time: number;
        fps: number;
        calls: number;
        triangles: number;
        reveal: number;
        goldenMix: number;
        mode: string;
        camPos: number[];
      };
    };
  }
}

async function init(): Promise<void> {
  // 1. Load real CC0 Poly Haven 2K coastal sky HDRI, 1K PBR textures & decimated 3D photogrammetry GLBs in parallel
  const assets = await loadAllCC0Assets(renderer);

  // Genuine 2K Equirectangular Coastal Sky HDRI Image-Based Lighting (PMREM)
  scene.environment = assets.hdriEnv;
  scene.environmentIntensity = 0.52;

  // 2. Build all unified coastal world & windowsill systems powered by CC0 photogrammetry + PBR
  const bathyTex = createBathymetryTexture();
  const skySystem = new SkySystem(isRecordMode);
  const oceanSystem = new OceanSystem(bathyTex, isRecordMode);
  const terrainSystem = new TerrainSystem(assets, isRecordMode);
  const villageSystem = new VillageSystem(assets);
  const lifeSystem = new LifeSystem();
  const bottleRoomSystem = new BottleRoomSystem(assets);

  scene.add(skySystem.group);
  scene.add(terrainSystem.group);
  scene.add(villageSystem.group);
  scene.add(oceanSystem.group);
  scene.add(lifeSystem.group);
  scene.add(bottleRoomSystem.group);

  const director = new CameraDirector(camera);
  director.bindControls(renderer.domElement);

  const postFX = new PostFX(renderer, scene, camera, isRecordMode);
  const audio = new AudioSystem();

  let hasStartedOnce = false;
  let liveTime = 0;
  let manualStepping = isRecordMode || params.get('paused') === '1' || Boolean(startCam) || startTimeParam !== null;

  function syncWorldToFrame(timeVal: number, goldenMix: number, reveal: number): void {
    skySystem.update(timeVal, goldenMix, reveal, camera.position);
    fog.color.copy(skySystem.state.fogColor);
    fog.density = skySystem.state.fogDensity;
    scene.background = skySystem.state.fogColor;

    oceanSystem.update(timeVal, skySystem.state);
    villageSystem.update(timeVal, goldenMix);
    lifeSystem.update(timeVal, skySystem.state);
    bottleRoomSystem.update(timeVal, skySystem.state);
    postFX.update(reveal, goldenMix);

    // Run fast GPU JONSWAP spectral wave tile + real-time planar mirror reflection pass!
    oceanSystem.renderPrePasses(renderer, scene, camera, timeVal, reveal, skySystem.skyMesh);
  }

  function updateHudUI(): void {
    if (hudHidden) return;
    const pct = clamp((director.filmTime / FILM_DURATION) * 100, 0, 100);
    scrubberFill.style.width = `${pct.toFixed(2)}%`;
    timeLabel.textContent = formatTime(director.filmTime);

    if (director.mode === 'film') {
      btnPlay.textContent = director.isPlaying ? 'Pause' : 'Play';
    } else {
      btnPlay.textContent = 'Play Film';
    }

    if (director.mode === 'windowsill') {
      btnViewToggle.textContent = 'Fly Into Bottle';
    } else {
      btnViewToggle.textContent = 'Pull Back to Sill';
    }

    btnSound.textContent = audio.getMuted() ? 'Muted' : 'Sound';

    const isCoarse = window.matchMedia('(pointer: coarse)').matches;
    touchPad.classList.toggle('active', isCoarse && director.mode === 'freefly' && !hudHidden);
  }

  function beginFilmPlayback(): void {
    hasStartedOnce = true;
    manualStepping = false;
    introPill.classList.add('hidden');
    hudEl.classList.remove('hidden');
    audio.start();
    director.startFilm();
    liveTime = 0;
    updateHudUI();
  }

  // Enable Play button cleanly once all CC0 photogrammetry scans & textures are ready
  btnStartFilm.disabled = false;
  if (playIcon) playIcon.textContent = '▶';
  if (playLabel) playLabel.textContent = 'Play Bottle Sea';

  btnStartFilm.addEventListener('click', () => {
    beginFilmPlayback();
  });

  btnPlay.addEventListener('click', () => {
    audio.start();
    if (director.mode !== 'film') {
      beginFilmPlayback();
      return;
    }
    director.isPlaying = !director.isPlaying;
    manualStepping = false;
    updateHudUI();
  });

  btnReplay.addEventListener('click', () => {
    beginFilmPlayback();
  });

  btnViewToggle.addEventListener('click', () => {
    audio.start();
    hasStartedOnce = true;
    manualStepping = false;
    introPill.classList.add('hidden');
    hudEl.classList.remove('hidden');
    if (director.mode === 'windowsill') {
      director.transitionToMode('freefly');
      showHint('Free-fly inside the bottle · WASD / Arrows to fly · Drag to steer');
    } else {
      director.transitionToMode('windowsill');
      showHint('Windowsill view · Drag to orbit the bottle · Scroll to zoom');
    }
    updateHudUI();
  });

  btnSound.addEventListener('click', () => {
    audio.start();
    audio.setMuted(!audio.getMuted());
    updateHudUI();
  });

  scrubber.addEventListener('click', (e) => {
    const rect = scrubber.getBoundingClientRect();
    const frac = clamp((e.clientX - rect.left) / rect.width, 0, 1);
    director.mode = 'film';
    director.applyFilmFrame(frac * FILM_DURATION);
    liveTime = director.filmTime;
    syncWorldToFrame(liveTime, director.currentState.goldenMix, director.currentState.reveal);
    updateHudUI();
  });

  // Keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && director.mode !== 'freefly') {
      e.preventDefault();
      if (!hasStartedOnce) {
        beginFilmPlayback();
      } else if (director.mode === 'film') {
        director.isPlaying = !director.isPlaying;
        updateHudUI();
      }
    } else if (e.code === 'KeyR') {
      beginFilmPlayback();
    } else if (e.code === 'KeyB') {
      btnViewToggle.click();
    } else if (e.code === 'KeyM') {
      btnSound.click();
    } else if (e.code === 'KeyH') {
      document.body.classList.toggle('hud-off');
    } else if (e.key >= '1' && e.key <= '6') {
      const presetKeys = Object.keys(NAMED_PRESETS);
      const key = presetKeys[Number(e.key) - 1];
      if (key) {
        hasStartedOnce = true;
        introPill.classList.add('hidden');
        hudEl.classList.remove('hidden');
        director.jumpToPreset(key);
        liveTime = director.filmTime;
        syncWorldToFrame(liveTime, director.currentState.goldenMix, director.currentState.reveal);
        showHint(`Camera ${e.key}: ${NAMED_PRESETS[key].label}`, 2200);
        updateHudUI();
      }
    }
  });

  // Touch pad controls for mobile Free-Fly
  touchPad.querySelectorAll<HTMLButtonElement>('.touch-key').forEach((btn) => {
    const dir = btn.dataset.dir;
    const setDir = (active: boolean) => {
      const v = active ? 1 : 0;
      if (dir === 'fwd') director.touchMoveY = -v;
      if (dir === 'back') director.touchMoveY = v;
      if (dir === 'left') director.touchMoveX = -v;
      if (dir === 'right') director.touchMoveX = v;
    };
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      setDir(true);
    });
    btn.addEventListener('pointerup', () => setDir(false));
    btn.addEventListener('pointerleave', () => setDir(false));
    btn.addEventListener('pointercancel', () => setDir(false));
  });

  // Resize handling
  window.addEventListener('resize', () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const pr = isRecordMode ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(pr);
    renderer.setSize(w, h);
    postFX.setSize(w, h, pr);
  });

  // Handle URL startup presets (?cam=..., ?t=..., ?autoplay=1)
  if (startCam && NAMED_PRESETS[startCam]) {
    director.jumpToPreset(startCam);
    liveTime = director.filmTime;
    introPill.classList.add('hidden');
  } else if (startTimeParam !== null) {
    const tVal = parseFloat(startTimeParam);
    if (!Number.isNaN(tVal)) {
      director.applyFilmFrame(tVal);
      liveTime = director.filmTime;
      introPill.classList.add('hidden');
    }
  } else if (autoPlay) {
    beginFilmPlayback();
  } else {
    // Beautiful live idle opening frame at t = 0.8s (waves rolling, gulls circling, sunlight sparkling!)
    director.applyFilmFrame(0.8);
    liveTime = 0.8;
  }

  // Perform immediate initial render so the very first painted frame is already stunning!
  syncWorldToFrame(liveTime, director.currentState.goldenMix, director.currentState.reveal);
  postFX.render();

  // FPS EMA tracker
  let lastFrameMs = performance.now();
  let emaFrameMs = 16.6;
  let prevMode = director.mode;

  function tick(nowMs: number): void {
    requestAnimationFrame(tick);
    if (manualStepping) return;

    const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastFrameMs) / 1000));
    lastFrameMs = nowMs;
    emaFrameMs = emaFrameMs * 0.92 + dt * 1000 * 0.08;

    if (!hasStartedOnce && !autoPlay) {
      liveTime += dt;
      syncWorldToFrame(liveTime, director.currentState.goldenMix, director.currentState.reveal);
      postFX.render();
      return;
    }

    if (director.mode === 'film' && director.isPlaying) {
      const st = director.update(dt, liveTime);
      liveTime = st.time;
      syncWorldToFrame(liveTime, st.goldenMix, st.reveal);
      audio.update(st, liveTime);

      if (prevMode === 'film' && st.mode === 'windowsill') {
        showHint('Film complete · Drag to orbit bottle, or click "Fly Into Bottle" to explore!', 6000);
      }
      prevMode = st.mode;
    } else if (director.mode !== 'film') {
      liveTime += dt;
      const st = director.update(dt, liveTime);
      syncWorldToFrame(liveTime, st.goldenMix, st.reveal);
      audio.update(st, liveTime);
      prevMode = director.mode;
    } else {
      syncWorldToFrame(liveTime, director.currentState.goldenMix, director.currentState.reveal);
    }

    postFX.render();
    updateHudUI();
  }

  if (!isRecordMode) {
    requestAnimationFrame(tick);
  }

  // =========================================================================
  // Verification, World-Check & Frame-by-Frame Recorder Hook
  // Assigned ONLY after all CC0 photogrammetry scans, textures & HDRI are ready!
  // =========================================================================
  let mbCanvas: HTMLCanvasElement | null = null;
  let mbCtx: CanvasRenderingContext2D | null = null;

  window.__BOTTLE_SEA__ = {
    ready: true,
    duration: FILM_DURATION,
    presets: NAMED_PRESETS,

    seek(t: number) {
      manualStepping = true;
      director.mode = 'film';
      director.isPlaying = false;
      const st = director.applyFilmFrame(t);
      liveTime = st.time;
      syncWorldToFrame(liveTime, st.goldenMix, st.reveal);
      postFX.render();
      updateHudUI();
    },

    setCameraPreset(name: string) {
      manualStepping = true;
      director.jumpToPreset(name);
      liveTime = director.filmTime;
      syncWorldToFrame(liveTime, director.currentState.goldenMix, director.currentState.reveal);
      postFX.render();
      updateHudUI();
    },

    step(dt: number) {
      manualStepping = true;
      liveTime += dt;
      if (director.mode === 'film') {
        const st = director.applyFilmFrame(liveTime);
        syncWorldToFrame(liveTime, st.goldenMix, st.reveal);
      } else {
        const st = director.update(dt, liveTime);
        syncWorldToFrame(liveTime, st.goldenMix, st.reveal);
      }
      postFX.render();
    },

    renderFrameWithMotionBlur(t: number, frameDt: number, subsamples = 2): string {
      manualStepping = true;
      const srcCanvas = renderer.domElement;
      const w = srcCanvas.width;
      const h = srcCanvas.height;

      if (subsamples <= 1) {
        this.seek(t);
        return srcCanvas.toDataURL('image/jpeg', 0.95);
      }

      if (!mbCanvas || mbCanvas.width !== w || mbCanvas.height !== h) {
        mbCanvas = document.createElement('canvas');
        mbCanvas.width = w;
        mbCanvas.height = h;
        mbCtx = mbCanvas.getContext('2d')!;
      }

      const ctx2d = mbCtx!;
      const shutterSpan = frameDt * 0.55;

      // Exact equal-weight GPU-accelerated N-subframe temporal motion blur (alpha_k = 1 / (k + 1))!
      for (let s = 0; s < subsamples; s++) {
        const frac = subsamples === 1 ? 0 : s / (subsamples - 1) - 0.5;
        const stTime = clamp(t + frac * shutterSpan, 0, FILM_DURATION);
        const st = director.applyFilmFrame(stTime);
        syncWorldToFrame(st.time, st.goldenMix, st.reveal);
        postFX.render();

        ctx2d.globalAlpha = 1 / (s + 1);
        ctx2d.drawImage(srcCanvas, 0, 0);
      }
      ctx2d.globalAlpha = 1.0;
      return mbCanvas.toDataURL('image/jpeg', 0.94);
    },

    async renderAudioWavBase64(): Promise<string> {
      return AudioSystem.renderOfflineFilmWavBase64(FILM_DURATION);
    },

    getMetrics() {
      return {
        time: director.filmTime,
        fps: Math.round(1000 / Math.max(1, emaFrameMs)),
        calls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        reveal: director.currentState.reveal,
        goldenMix: director.currentState.goldenMix,
        mode: director.mode,
        camPos: camera.position.toArray()
      };
    }
  };
}

init().catch((err) => {
  console.error('Bottle Sea initialization failed:', err);
  if (playLabel) playLabel.textContent = 'Load failed — refresh';
});
