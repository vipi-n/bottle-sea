import * as THREE from 'three';

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function clamp(x: number, min: number, max: number): number {
  return x < min ? min : x > max ? max : x;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function smootherstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function hash2i(ix: number, iy: number): number {
  const h = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453123;
  return h - Math.floor(h);
}

export function valueNoise2D(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2i(ix, iy);
  const b = hash2i(ix + 1, iy);
  const c = hash2i(ix, iy + 1);
  const d = hash2i(ix + 1, iy + 1);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uy);
}

export function fbm2D(x: number, y: number, octaves = 5): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1.0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise2D(x * freq, y * freq) * amp;
    norm += amp;
    // Rotate slightly per octave to break axis-aligned artifacts
    const nx = x * 0.8 - y * 0.6;
    const ny = x * 0.6 + y * 0.8;
    x = nx;
    y = ny;
    freq *= 2.04;
    amp *= 0.5;
  }
  return sum / norm;
}

export function ridgedFbm2D(x: number, y: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1.0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n = 1.0 - Math.abs(valueNoise2D(x * freq, y * freq) * 2.0 - 1.0);
    sum += n * n * amp;
    norm += amp;
    freq *= 2.08;
    amp *= 0.5;
  }
  return sum / norm;
}

// Procedural weathered oak windowsill texture set (albedo + bump + roughness)
export function createOakWoodTextures(): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const w = 1024;
  const h = 512;

  const colCanvas = document.createElement('canvas');
  colCanvas.width = w;
  colCanvas.height = h;
  const cCtx = colCanvas.getContext('2d')!;
  const cImg = cCtx.createImageData(w, h);

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = w;
  bumpCanvas.height = h;
  const bCtx = bumpCanvas.getContext('2d')!;
  const bImg = bCtx.createImageData(w, h);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = w;
  roughCanvas.height = h;
  const rCtx = roughCanvas.getContext('2d')!;
  const rImg = rCtx.createImageData(w, h);

  for (let y = 0; y < h; y++) {
    const v = y / h;
    // Two wide aged oak planks along the sill
    const plankSeam = Math.min(Math.abs(v - 0.52), Math.abs(v - 0.02), Math.abs(v - 0.98));
    const seamDark = smoothstep(0.0, 0.009, plankSeam);
    const plankShift = v > 0.52 ? 17.3 : 0.0;

    for (let x = 0; x < w; x++) {
      const u = x / w;
      const warp = fbm2D(u * 4.2 + plankShift, v * 11.0, 4) * 0.45;
      const rings = Math.sin((v * 26.0 + warp * 9.0 + Math.sin(u * 5.0 + plankShift) * 0.6) * Math.PI);
      const grain = 0.5 + 0.5 * rings;
      const fineFibers = fbm2D(u * 38.0 + plankShift, v * 145.0, 3);
      const ageWear = fbm2D(u * 3.1 + 4.0, v * 5.2 + 2.0, 4);

      // Sun-bleached golden-honey aged oak palette matching windowsill refs
      const tone = lerp(0.58, 1.04, grain * 0.62 + fineFibers * 0.38);
      const bleach = smoothstep(0.45, 0.85, ageWear) * 0.14;
      const seamFactor = lerp(0.32, 1.0, seamDark);

      const r = clamp((168 * tone + 28 * bleach) * seamFactor, 0, 255);
      const g = clamp((124 * tone + 24 * bleach) * seamFactor, 0, 255);
      const b = clamp((84 * tone + 18 * bleach) * seamFactor, 0, 255);

      const idx = (y * w + x) * 4;
      cImg.data[idx] = r;
      cImg.data[idx + 1] = g;
      cImg.data[idx + 2] = b;
      cImg.data[idx + 3] = 255;

      const bumpVal = clamp((grain * 0.45 + fineFibers * 0.55) * seamFactor * 255, 0, 255);
      bImg.data[idx] = bumpVal;
      bImg.data[idx + 1] = bumpVal;
      bImg.data[idx + 2] = bumpVal;
      bImg.data[idx + 3] = 255;

      // Satin worn wood: slightly smoother on raised grain, rougher in pores & seams
      const roughVal = clamp(lerp(185, 118, grain * 0.5 + fineFibers * 0.25 + bleach * 1.4) + (1 - seamDark) * 65, 95, 245);
      rImg.data[idx] = roughVal;
      rImg.data[idx + 1] = roughVal;
      rImg.data[idx + 2] = roughVal;
      rImg.data[idx + 3] = 255;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  const map = new THREE.CanvasTexture(colCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 8;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.anisotropy = 8;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.anisotropy = 8;

  return { map, bumpMap, roughnessMap };
}

// Procedural natural porous cork texture
export function createCorkTextures(): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 512;
  const colCanvas = document.createElement('canvas');
  colCanvas.width = size;
  colCanvas.height = size;
  const cCtx = colCanvas.getContext('2d')!;
  const cImg = cCtx.createImageData(size, size);

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;
  const bImg = bCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const base = fbm2D(u * 14.0, v * 14.0, 4);
      const pores = fbm2D(u * 48.0 + 7.2, v * 36.0 + 3.1, 3);
      const lenticels = ridgedFbm2D(u * 10.0, v * 28.0, 3);
      const pit = smoothstep(0.68, 0.84, lenticels) * 0.65 + smoothstep(0.64, 0.78, pores) * 0.35;

      const shade = lerp(0.95, 0.36, clamp(pit, 0, 1)) * lerp(0.84, 1.12, base);
      const idx = (y * size + x) * 4;
      cImg.data[idx] = clamp(188 * shade, 0, 255);
      cImg.data[idx + 1] = clamp(143 * shade, 0, 255);
      cImg.data[idx + 2] = clamp(96 * shade, 0, 255);
      cImg.data[idx + 3] = 255;

      const bv = clamp((1.0 - pit * 0.85) * 240, 0, 255);
      bImg.data[idx] = bv;
      bImg.data[idx + 1] = bv;
      bImg.data[idx + 2] = bv;
      bImg.data[idx + 3] = 255;
    }
  }
  cCtx.putImageData(cImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);

  const map = new THREE.CanvasTexture(colCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;

  return { map, bumpMap };
}

// Procedural terracotta barrel roof tiles
export function createTerracottaTextures(): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 256;
  const colCanvas = document.createElement('canvas');
  colCanvas.width = size;
  colCanvas.height = size;
  const cCtx = colCanvas.getContext('2d')!;
  const cImg = cCtx.createImageData(size, size);

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;
  const bImg = bCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const colWave = 0.5 + 0.5 * Math.cos(u * 12 * Math.PI * 2);
      const rowPhase = (v * 10) % 1;
      const rowStep = smoothstep(0.0, 0.12, rowPhase);
      const tileIdX = Math.floor(u * 12);
      const tileIdY = Math.floor(v * 10);
      const tileVar = hash2i(tileIdX + 13, tileIdY + 29);
      const weather = fbm2D(u * 14, v * 14, 3);

      const shade = lerp(0.68, 1.12, colWave * 0.55 + rowStep * 0.45) * lerp(0.84, 1.14, tileVar) * lerp(0.88, 1.06, weather);
      const idx = (y * size + x) * 4;
      cImg.data[idx] = clamp(188 * shade, 0, 255);
      cImg.data[idx + 1] = clamp(92 * shade, 0, 255);
      cImg.data[idx + 2] = clamp(56 * shade, 0, 255);
      cImg.data[idx + 3] = 255;

      const bv = clamp((colWave * 0.65 + rowStep * 0.35) * 255, 0, 255);
      bImg.data[idx] = bv;
      bImg.data[idx + 1] = bv;
      bImg.data[idx + 2] = bv;
      bImg.data[idx + 3] = 255;
    }
  }
  cCtx.putImageData(cImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);

  const map = new THREE.CanvasTexture(colCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(2, 2);

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(2, 2);

  return { map, bumpMap };
}

// Soft radial glow/puff sprite for sea spray & morning dust motes
export function createSoftParticleTexture(sharpness = 1.6): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x / (size - 1)) * 2 - 1;
      const dy = (y / (size - 1)) * 2 - 1;
      const r = Math.sqrt(dx * dx + dy * dy);
      const falloff = Math.pow(clamp(1.0 - r, 0, 1), sharpness);
      const wisps = 0.72 + 0.28 * fbm2D(x * 0.08 + 3.1, y * 0.08 + 1.7, 3);
      const a = clamp(falloff * wisps * 255, 0, 255);
      const idx = (y * size + x) * 4;
      img.data[idx] = 255;
      img.data[idx + 1] = 255;
      img.data[idx + 2] = 255;
      img.data[idx + 3] = a;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
