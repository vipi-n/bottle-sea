import * as THREE from 'three';
import { clamp, fbm2D, ridgedFbm2D, smoothstep } from '../utils/noise';

/**
 * Bottle Sea — Unified Coastal Geography, Bathymetry & Spectral Ocean Physics
 *
 * ONE shared spatial truth inside the hand-blown glass bottle cavity:
 *  - Natural sweeping Mediterranean cove coastline (sandy beach cove, dramatic tiered limestone headlands,
 *    offshore jagged rocky reefs, sheltered level-terraced harbour village)
 *  - Identical macro Gerstner wave spectrum evaluated on both CPU (boats, camera) and GPU (ocean vertices)
 */

export const BOTTLE_CENTER_Y = 8.0;
export const BOTTLE_INNER_RADIUS = 55.0;
export const BOTTLE_GLASS_THICKNESS = 2.6;
export const BOTTLE_BASE_X = -116.0;
export const BOTTLE_SHOULDER_START_X = 86.0;
export const BOTTLE_NECK_START_X = 116.0;
export const BOTTLE_LIP_X = 146.0;
export const BOTTLE_NECK_RADIUS = 16.0;

export function getBottleInnerRadius(x: number): number {
  if (x < BOTTLE_BASE_X + 3.0 || x > BOTTLE_LIP_X - 2.0) return 0;

  if (x < BOTTLE_BASE_X + 18.0) {
    const t = clamp((x - (BOTTLE_BASE_X + 3.0)) / 15.0, 0, 1);
    const curve = Math.sqrt(clamp(1.0 - (1.0 - t) * (1.0 - t) * 0.72, 0, 1));
    return BOTTLE_INNER_RADIUS * curve;
  }

  if (x <= BOTTLE_SHOULDER_START_X) {
    return BOTTLE_INNER_RADIUS;
  }

  if (x <= BOTTLE_NECK_START_X) {
    const t = (x - BOTTLE_SHOULDER_START_X) / (BOTTLE_NECK_START_X - BOTTLE_SHOULDER_START_X);
    const s = t * t * (3 - 2 * t);
    return BOTTLE_INNER_RADIUS * (1 - s) + BOTTLE_NECK_RADIUS * s;
  }

  return BOTTLE_NECK_RADIUS;
}

export function getBottleWaterHalfWidth(x: number): number {
  const r = getBottleInnerRadius(x);
  if (r <= BOTTLE_CENTER_Y + 0.5) return 0;
  return Math.sqrt(Math.max(0, r * r - BOTTLE_CENTER_Y * BOTTLE_CENTER_Y));
}

export function getBottleWaterMargin(x: number, z: number): number {
  const halfW = getBottleWaterHalfWidth(x);
  if (halfW <= 0) return -10.0;
  return halfW - Math.abs(z);
}

export interface SeaStackDef {
  x: number;
  z: number;
  rx: number;
  rz: number;
  height: number;
  seed: number;
}

export const SEA_STACKS: SeaStackDef[] = [
  { x: -64, z: 1.5, rx: 6.2, rz: 5.0, height: 12.5, seed: 1.7 },
  { x: -45, z: 6.5, rx: 4.8, rz: 4.1, height: 9.8, seed: 4.2 },
  { x: -23, z: 9.5, rx: 3.9, rz: 3.4, height: 7.4, seed: 7.9 },
  { x: -4.5, z: 8.0, rx: 5.4, rz: 4.6, height: 10.6, seed: 11.3 },
  { x: -81, z: -5.5, rx: 8.0, rz: 6.2, height: 16.0, seed: 15.1 },
  { x: 14.5, z: 2.5, rx: 3.8, rz: 3.2, height: 5.8, seed: 19.4 }
];

/**
 * Natural coastal elevation & bathymetry (y = 0 is mean sea level).
 * Features:
 *  - Sweeping western Algarve/Cassis stratified limestone cliffs with natural sandy cove apron
 *  - Proud rocky headland plateau at (21, -15, y=16.5m) for the red-and-white lighthouse
 *  - Properly graded sheltered turquoise harbour basin & level stepped terraces for the fishing village!
 */
export function getTerrainHeight(x: number, z: number): number {
  let h = -19.0;

  // Curved natural coastal shoreline with gentle coves and projecting limestone headlands
  const cliffCoastZ =
    -11.0 +
    Math.sin(x * 0.052 + 0.7) * 6.0 +
    Math.cos(x * 0.105 - 0.4) * 2.8 +
    (fbm2D(x * 0.042 + 12.0, z * 0.042 + 5.0, 3) - 0.5) * 8.0;

  // Headland promontory holding the lighthouse
  const headlandDist = Math.hypot((x - 20.5) / 16.5, (z + 13.0) / 14.0);
  const headlandMask = smoothstep(1.25, 0.25, headlandDist);

  // Sheltered crescent harbour cove carved behind the headland (x in [34, 78], z in [-20, +6])
  const coveDist = Math.hypot((x - 56.0) / 23.0, (z + 10.5) / 14.5);
  const coveCarve = smoothstep(1.18, 0.28, coveDist);

  const westLimit = smoothstep(-109, -92, x);
  const eastLimit = smoothstep(94, 76, x);
  const effectiveCoastZ = cliffCoastZ - coveCarve * 16.0 + headlandMask * 8.2;
  const inlandDist = effectiveCoastZ - z;

  // Wide shallow sandy cove shelf (creates luminous turquoise coastal shallows fading naturally into cobalt!)
  const shelf = smoothstep(-30.0, 3.0, inlandDist) * westLimit * eastLimit;
  h = Math.max(h, -19.0 + shelf * 17.6);

  // Natural terraced coastal limestone cliffs & undulating Mediterranean plateau (ZERO spiky sawtooth teeth!)
  if (inlandDist > -3.5 && westLimit * eastLimit > 0.001) {
    // Broad realistic coastal headland profile: steep lower cliff face rounding naturally into a vegetated coastal plateau!
    const cliffFace = smoothstep(-0.8, 9.5, inlandDist);
    const plateauRoll = fbm2D(x * 0.032 + 3.2, z * 0.032 + 8.1, 4);
    const eastTapering = 1.0 - smoothstep(22.0, 70.0, x) * 0.42;

    // Realistic vertical rainwater erosion gullies & ribs carved down the steep cliff slope (like Algarve refs!)
    const gullyWave = Math.sin(x * 0.34 + fbm2D(x * 0.09, z * 0.09, 2) * 3.8);
    const gullyCarve = gullyWave * 1.15 * smoothstep(0.0, 4.5, inlandDist) * smoothstep(14.5, 5.5, inlandDist);

    let cliffH = cliffFace * (19.5 + plateauRoll * 11.5) * eastTapering + gullyCarve;
    // Soft horizontal geological rock bench ledges
    const strataBench = Math.sin(cliffH * 0.48) * 0.42;
    cliffH += strataBench * smoothstep(2.0, 12.0, cliffH);

    h = Math.max(h, (-1.6 + cliffH) * westLimit * eastLimit);
  }

  // Proud Lighthouse Headland Promontory Plateau at (21, -15, y = 17.5m)
  const lhR = Math.hypot(x - 21.0, z + 15.0);
  if (lhR < 18.5) {
    const lhMound = smoothstep(18.0, 6.2, lhR);
    const gentleRock = (fbm2D(x * 0.12, z * 0.12, 3) - 0.5) * 1.4 * smoothstep(5.2, 13.5, lhR);
    h = Math.max(h, 17.6 * lhMound + gentleRock);
    if (lhR < 6.0) {
      const flat = smoothstep(6.0, 3.6, lhR);
      h = h * (1 - flat) + 17.5 * flat;
    }
  }

  // Sheltered Harbour Waterfront & Stepped Mediterranean Village Amphitheater Terraces!
  // Cleanly graded terraces so EVERY house sits naturally on stone-retained levels (zero hanging blocks!)
  if (x > 33 && x < 82 && z > -42 && z < -13) {
    const sideMask = smoothstep(33, 38.5, x) * smoothstep(82, 75, x);
    if (sideMask > 0.01) {
      // Smoothly stepped 3-tier coastal hillside terrace (y=2.2m quay -> y=6.8m mid -> y=11.6m upper!)
      const t1 = smoothstep(-14.5, -18.0, z);
      const t2 = smoothstep(-21.2, -24.0, z);
      const t3 = smoothstep(-27.2, -30.5, z);
      const backSlope = smoothstep(-32.0, -40.0, z) * 7.5;
      const terraceH = 2.1 + t1 * 0.3 + t2 * 4.6 + t3 * 4.8 + backSlope;
      const blend = sideMask * smoothstep(-13.0, -16.5, z);
      h = h * (1 - blend) + terraceH * blend;
    }
  }

  // Clean turquoise harbour water basin directly in front of the stone quay (depth 2.5m -> 7.5m)
  if (coveCarve > 0.05 && z > -16.2 && z < 8.0) {
    const harbourFloor = -2.6 - smoothstep(-14.5, 8.0, z) * 5.8;
    const basinMask = smoothstep(-16.2, -13.2, z) * smoothstep(33.5, 39.0, x) * smoothstep(76.5, 70.5, x);
    if (basinMask > 0.01) {
      h = h * (1 - basinMask) + harbourFloor * basinMask;
    }
  }

  // Eastern rocky breakwater promontory shielding the harbour
  const bwR = Math.hypot((x - 78.5) / 6.5, (z + 7.5) / 11.5);
  if (bwR < 1.25) {
    const bwMask = smoothstep(1.22, 0.35, bwR);
    h = Math.max(h, bwMask * (4.4 + fbm2D(x * 0.25, z * 0.25, 3) * 2.5) - 1.2);
  }

  // Offshore Sea Stack shallow turquoise aprons (3D sculpted rock stacks sit on top of these reefs!)
  for (const st of SEA_STACKS) {
    const r = Math.hypot((x - st.x) / st.rx, (z - st.z) / st.rz);
    if (r < 2.4) {
      const apron = smoothstep(2.4, 0.75, r);
      h = Math.max(h, -15.0 + apron * 13.4);
    }
  }

  // Strict clean containment inside glass bottle interior cavity
  const bottleR = getBottleInnerRadius(x);
  if (bottleR <= 1.0) return -18.0;
  const maxR = Math.max(0, bottleR - 2.6);
  const absZ = Math.abs(z);
  const radialMargin = maxR - absZ;
  if (radialMargin <= 0) return -18.0;

  const glassCeiling = BOTTLE_CENTER_Y + Math.sqrt(Math.max(0, maxR * maxR - absZ * absZ)) - 4.5;
  const edgeFade = smoothstep(0.0, 9.5, radialMargin);
  const endFadeLeft = smoothstep(BOTTLE_BASE_X + 7.5, BOTTLE_BASE_X + 20.5, x);
  const endFadeRight = smoothstep(BOTTLE_SHOULDER_START_X + 12.0, BOTTLE_SHOULDER_START_X - 4.0, x);
  const bottleMask = edgeFade * endFadeLeft * endFadeRight;

  if (h > -18.0) {
    h = -18.0 + (h + 18.0) * bottleMask;
  }
  return Math.min(h, glassCeiling);
}

export function getWaterDepth(x: number, z: number): number {
  return Math.max(0, -getTerrainHeight(x, z));
}

export function getWaveCalmFactor(x: number, z: number): number {
  const d = Math.hypot((x - 55.0) / 25.0, (z + 10.5) / 16.5);
  const harbourCalm = smoothstep(0.32, 1.15, d);
  return 0.16 + 0.84 * harbourCalm;
}

/**
 * 12-Component Macro Directional JONSWAP Swells (shared identically between CPU & GPU vertices).
 * Fine wavelets & glittering wind chop are computed on GPU via a 512x512 44-harmonic spectral texture!
 */
export const SPECTRAL_WAVES: ReadonlyArray<readonly [number, number, number, number, number, number]> = [
  [ 0.91, -0.41, 48.0, 0.54, 0.36, 0.0],
  [ 0.82, -0.57, 33.0, 0.38, 0.38, 1.7],
  [ 0.96, -0.26, 24.0, 0.28, 0.40, 3.1],
  [ 0.70, -0.71, 18.0, 0.21, 0.38, 4.9],
  [ 0.52, -0.85, 13.5, 0.15, 0.36, 2.3],
  [ 0.95,  0.30, 11.4, 0.11, 0.34, 5.4],
  [ 0.36, -0.93,  8.8, 0.085, 0.32, 0.8],
  [ 0.87, -0.49,  6.9, 0.065, 0.30, 3.9],
  [ 0.68, -0.73,  5.2, 0.048, 0.28, 1.2],
  [ 0.98, -0.14,  3.9, 0.036, 0.26, 4.4],
  [ 0.42, -0.91,  3.0, 0.026, 0.24, 2.7],
  [ 0.80,  0.60,  2.3, 0.018, 0.22, 5.9]
];

export interface WaveSample {
  y: number;
  normal: THREE.Vector3;
  crest: number;
}

const GRAVITY = 9.81;

export function sampleOceanWave(x: number, z: number, time: number, outNormal?: THREE.Vector3): WaveSample {
  const calm = getWaveCalmFactor(x, z);
  const depth = getWaterDepth(x, z);
  const shallowDamp = smoothstep(0.0, 4.2, depth) * 0.86 + 0.14;
  const ampScale = calm * shallowDamp;

  let y = 0;
  let dYdX = 0;
  let dYdZ = 0;
  let crestSum = 0;

  for (let i = 0; i < SPECTRAL_WAVES.length; i++) {
    const [dx, dz, wl, amp0, steep, phase0] = SPECTRAL_WAVES[i];
    const amp = amp0 * ampScale;
    const k = (Math.PI * 2) / wl;
    const omega = Math.sqrt(GRAVITY * k);
    const phase = k * (dx * x + dz * z) - omega * time + phase0;
    const s = Math.sin(phase);
    const c = Math.cos(phase);

    y += amp * s + amp * steep * 0.16 * (c * c - 0.5);
    const slope = amp * k * c;
    dYdX += slope * dx;
    dYdZ += slope * dz;
    crestSum += Math.max(0, s) * steep * amp;
  }

  const normal = outNormal ?? new THREE.Vector3();
  normal.set(-dYdX, 1.0, -dYdZ).normalize();
  return { y, normal, crest: clamp(crestSum * 1.9, 0, 1) };
}

export const BATHY_BOUNDS = {
  minX: -132,
  maxX: 132,
  minZ: -76,
  maxZ: 76
};

export function createBathymetryTexture(): THREE.DataTexture {
  const w = 512;
  const h = 256;
  const data = new Uint8Array(w * h * 4);

  for (let iy = 0; iy < h; iy++) {
    const vz = iy / (h - 1);
    const z = BATHY_BOUNDS.minZ + vz * (BATHY_BOUNDS.maxZ - BATHY_BOUNDS.minZ);
    for (let ix = 0; ix < w; ix++) {
      const ux = ix / (w - 1);
      const x = BATHY_BOUNDS.minX + ux * (BATHY_BOUNDS.maxX - BATHY_BOUNDS.minX);

      const elev = getTerrainHeight(x, z);
      const depth = clamp(-elev / 20.0, 0, 1);
      const calm = clamp(getWaveCalmFactor(x, z), 0, 1);
      const landProx = clamp(1.0 - Math.max(0, -elev) / 6.0, 0, 1);
      const bottleInside = clamp((getBottleWaterMargin(x, z) + 2.0) / 8.0, 0, 1);

      const idx = (iy * w + ix) * 4;
      data[idx] = Math.round(depth * 255);
      data[idx + 1] = Math.round(calm * 255);
      data[idx + 2] = Math.round(landProx * 255);
      data[idx + 3] = Math.round(bottleInside * 255);
    }
  }

  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}
