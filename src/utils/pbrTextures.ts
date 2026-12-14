import * as THREE from 'three';
import { clamp, fbm2D, lerp, mulberry32, ridgedFbm2D, smoothstep } from './noise';

export interface PBRTextureSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

/**
 * Converts a 2D grayscale height array [0..1] into a crisp tangent-space NormalMap CanvasTexture.
 */
function heightFieldToNormalTexture(
  heights: Float32Array,
  w: number,
  h: number,
  strength: number,
  wrap = true
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(w, h);

  const sample = (x: number, y: number): number => {
    const sx = wrap ? ((x % w) + w) % w : clamp(x, 0, w - 1);
    const sy = wrap ? ((y % h) + h) % h : clamp(y, 0, h - 1);
    return heights[sy * w + sx];
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // 3x3 Sobel operator for crisp artifact-free micro-normals
      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const dz = 1.0;
      const invLen = 1.0 / Math.sqrt(dx * dx + dy * dy + dz * dz);

      const idx = (y * w + x) * 4;
      img.data[idx] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      img.data[idx + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
      img.data[idx + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      img.data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = wrap ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.anisotropy = 8;
  return tex;
}

function makeCanvasTex(canvas: HTMLCanvasElement, srgb: boolean, wrap = true): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = wrap ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.anisotropy = 8;
  return tex;
}

// Seamless periodic hash for tileable Voronoi rock cracks
function tileHash(ix: number, iy: number, period: number, seed: number): [number, number] {
  const px = ((ix % period) + period) % period;
  const py = ((iy % period) + period) % period;
  const h1 = Math.sin(px * 127.1 + py * 311.7 + seed * 74.7) * 43758.5453;
  const h2 = Math.sin(px * 269.5 + py * 183.3 + seed * 19.1) * 43758.5453;
  return [h1 - Math.floor(h1), h2 - Math.floor(h2)];
}

function tileVoronoiEdge(u: number, v: number, cells: number, seed: number): { edge: number; cellVal: number } {
  const x = u * cells;
  const y = v * cells;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let d1 = 99;
  let d2 = 99;
  let idVal = 0;

  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const [ox, oy] = tileHash(ix + dx, iy + dy, cells, seed);
      const px = ix + dx + ox;
      const py = iy + dy + oy;
      const dist = Math.hypot(x - px, y - py);
      if (dist < d1) {
        d2 = d1;
        d1 = dist;
        idVal = ox * 0.6 + oy * 0.4;
      } else if (dist < d2) {
        d2 = dist;
      }
    }
  }
  return { edge: clamp(d2 - d1, 0, 1), cellVal: idVal };
}

function tileFbm(u: number, v: number, baseFreq: number, octaves: number): number {
  let sum = 0;
  let amp = 0.5;
  let freq = baseFreq;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    const x = u * freq;
    const y = v * freq;
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const p = Math.round(freq);
    const a = tileHash(ix, iy, p, o + 1)[0];
    const b = tileHash(ix + 1, iy, p, o + 1)[0];
    const c = tileHash(ix, iy + 1, p, o + 1)[0];
    const d = tileHash(ix + 1, iy + 1, p, o + 1)[0];
    sum += lerp(lerp(a, b, sx), lerp(c, d, sx), sy) * amp;
    norm += amp;
    freq *= 2;
    amp *= 0.5;
  }
  return sum / norm;
}

/**
 * 1. Photoreal 1024x1024 Stratified Mediterranean / Algarve Coastal Limestone PBR Set
 *
 * Designed directly from refs/cliffs/01, 03, 05 & village/06 (Cassis):
 *  - Bright sunlit pale cream-ivory limestone, warm honey-sandstone strata & cool weathered chalk-grey rock
 *  - Realistic multi-thickness horizontal sedimentary bedding planes with crisp recessed bedding ledges
 *  - Sparse natural geological joint cracks & fine gritty mineral rock grain (ZERO dark Voronoi mud-crack cobwebs!)
 *  - High-definition 1024x1024 Sobel normal map + physical rock roughness map
 */
export function createLimestonePBR(): PBRTextureSet {
  const size = 1024;
  const heights = new Float32Array(size * size);

  const colC = document.createElement('canvas');
  colC.width = colC.height = size;
  const colCtx = colC.getContext('2d')!;
  const colImg = colCtx.createImageData(size, size);

  const rghC = document.createElement('canvas');
  rghC.width = rghC.height = size;
  const rghCtx = rghC.getContext('2d')!;
  const rghImg = rghCtx.createImageData(size, size);

  // Pre-build 1D realistic non-uniform sedimentary geological stratum profile (varied thick & thin limestone beds!)
  const strataColor = new Float32Array(size);
  const strataHardness = new Float32Array(size);
  const strataSeam = new Float32Array(size);
  const rand = mulberry32(2026);
  let yCur = 0;
  while (yCur < size) {
    const bedThick = Math.floor(14 + Math.pow(rand(), 1.4) * 58);
    const tone = rand(); // 0 = pale chalky grey-ivory, 0.5 = warm cream, 1 = sunlit honey ochre
    const hard = 0.45 + rand() * 0.55;
    for (let dy = 0; dy < bedThick && yCur + dy < size; dy++) {
      const f = dy / bedThick;
      strataColor[yCur + dy] = tone;
      // Gently beveled rock ledge lip on each harder stratum + crisp recessed shadow groove between strata!
      const lip = smoothstep(0.0, 0.14, f) * smoothstep(1.0, 0.88, f);
      strataHardness[yCur + dy] = hard * (0.65 + 0.35 * lip);
      strataSeam[yCur + dy] = smoothstep(0.0, 0.08, f) * smoothstep(1.0, 0.93, f);
    }
    yCur += bedThick;
  }

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;

      // Subtle geological folding warp of horizontal sedimentary beds
      const foldWarp = (tileFbm(u, v, 4, 3) - 0.5) * 0.065 + (tileFbm(u + 0.31, v + 0.17, 8, 3) - 0.5) * 0.022;
      const syIdx = (((Math.floor((v + foldWarp) * size) % size) + size) % size);

      const bedTone = strataColor[syIdx];
      const bedHard = strataHardness[syIdx];
      const bedSeam = strataSeam[syIdx];

      // Subtle vertical erosion flutings & sparse crisp rock joint fractures (NOT dense black cobwebs!)
      const flute = tileFbm(u * 2.0, v * 0.5, 8, 4);
      const roughChip = tileFbm(u, v, 16, 4);
      const fineGrit = tileFbm(u + 0.17, v + 0.43, 64, 3);
      const microGrain = tileHash(x, y, size, 13)[0];

      // Sparse subtle hairline vertical rock joints
      const jNoise = tileFbm(u * 1.5 + 0.2, v * 0.35 + 0.1, 8, 3);
      const verticalCrack = smoothstep(0.0, 0.032, Math.abs(jNoise - 0.5));
      const crackMask = 0.68 + 0.32 * verticalCrack;

      // Subtle rainwater vertical weathering drip streaks
      const streak = tileFbm(u * 3.0 + 0.4, v * 0.25, 8, 3);
      const streakDark = lerp(0.84, 1.04, smoothstep(0.28, 0.72, streak));

      // Combine into crisp physical stone heightfield (ledges + eroded rock chips + fine mineral grain!)
      const h =
        (bedHard * 0.46 + flute * 0.24 + roughChip * 0.20 + fineGrit * 0.08 + microGrain * 0.02) *
        (0.55 + 0.45 * bedSeam) *
        crackMask;
      heights[y * size + x] = h;

      // Authentic Algarve / Cassis sunlit limestone palette (matches refs/cliffs/01 & 05!):
      // Pale sunlit chalk-cream (#e2d5be), warm golden honey limestone (#cfa978), cool pale stone-grey (#b8b3a8)
      let r: number;
      let g: number;
      let b: number;
      if (bedTone < 0.35) {
        // Cool weathered pale limestone grey-ivory
        const t = bedTone / 0.35;
        r = lerp(188, 218, t);
        g = lerp(182, 206, t);
        b = lerp(170, 184, t);
      } else if (bedTone < 0.78) {
        // Sunlit warm cream-buff limestone
        const t = (bedTone - 0.35) / 0.43;
        r = lerp(218, 220, t);
        g = lerp(206, 184, t);
        b = lerp(184, 138, t);
      } else {
        // Warm Algarve honey-ochre sandstone bed
        const t = (bedTone - 0.78) / 0.22;
        r = lerp(220, 204, t);
        g = lerp(184, 152, t);
        b = lerp(138, 102, t);
      }

      // Natural subtle stone surface mottling & fine sandy mineral sparkle
      const surfaceMod =
        lerp(0.84, 1.08, roughChip * 0.6 + fineGrit * 0.4) *
        lerp(0.95, 1.05, microGrain) *
        lerp(0.58, 1.0, bedSeam) *
        lerp(0.72, 1.0, verticalCrack) *
        streakDark;

      const idx = (y * size + x) * 4;
      colImg.data[idx] = clamp(r * surfaceMod, 0, 255);
      colImg.data[idx + 1] = clamp(g * surfaceMod, 0, 255);
      colImg.data[idx + 2] = clamp(b * surfaceMod, 0, 255);
      colImg.data[idx + 3] = 255;

      const rgh = clamp(lerp(245, 188, bedHard * 0.5 + fineGrit * 0.5) + (1 - bedSeam) * 30, 170, 255);
      rghImg.data[idx] = rghImg.data[idx + 1] = rghImg.data[idx + 2] = rgh;
      rghImg.data[idx + 3] = 255;
    }
  }

  colCtx.putImageData(colImg, 0, 0);
  rghCtx.putImageData(rghImg, 0, 0);

  return {
    map: makeCanvasTex(colC, true),
    normalMap: heightFieldToNormalTexture(heights, size, size, 5.2, true),
    roughnessMap: makeCanvasTex(rghC, false)
  };
}

/**
 * 2. Dressed Ashlar Coastal Stone Masonry PBR Set (for harbour quay seawall, stairs, lighthouse plinth)
 */
export function createStoneMasonryPBR(): PBRTextureSet {
  const size = 512;
  const heights = new Float32Array(size * size);

  const colC = document.createElement('canvas');
  colC.width = colC.height = size;
  const colCtx = colC.getContext('2d')!;
  const colImg = colCtx.createImageData(size, size);

  const rghC = document.createElement('canvas');
  rghC.width = rghC.height = size;
  const rghCtx = rghC.getContext('2d')!;
  const rghImg = rghCtx.createImageData(size, size);

  const rows = 10;
  const cols = 5;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const row = Math.floor(v * rows);
    const rv = (v * rows) % 1;
    const stagger = (row % 2) * 0.5;

    for (let x = 0; x < size; x++) {
      const u = x / size;
      const cu = (u * cols + stagger) % 1;
      const col = Math.floor(u * cols + stagger) % cols;

      const jitter = (tileFbm(u, v, 16, 3) - 0.5) * 0.045;
      const mortarH = smoothstep(0.0, 0.075, Math.min(rv + jitter, 1 - rv - jitter));
      const mortarV = smoothstep(0.0, 0.055, Math.min(cu + jitter, 1 - cu - jitter));
      const stoneMask = mortarH * mortarV;

      const blockSeed = tileHash(col, row, 16, 9)[0];
      const grain = tileFbm(u, v, 16, 4);

      heights[y * size + x] = stoneMask * (0.62 + 0.38 * grain);

      // Aged sunlit harbour limestone blocks (warm pale stone + weathered grey mortar)
      const baseTone = lerp(0.76, 1.08, blockSeed) * lerp(0.86, 1.08, grain);
      const r = lerp(128, 198 * baseTone, stoneMask);
      const g = lerp(122, 185 * baseTone, stoneMask);
      const b = lerp(112, 164 * baseTone, stoneMask);

      const idx = (y * size + x) * 4;
      colImg.data[idx] = clamp(r, 0, 255);
      colImg.data[idx + 1] = clamp(g, 0, 255);
      colImg.data[idx + 2] = clamp(b, 0, 255);
      colImg.data[idx + 3] = 255;

      const rgh = clamp(lerp(245, 195, stoneMask * (0.5 + 0.5 * grain)), 165, 255);
      rghImg.data[idx] = rghImg.data[idx + 1] = rghImg.data[idx + 2] = rgh;
      rghImg.data[idx + 3] = 255;
    }
  }

  colCtx.putImageData(colImg, 0, 0);
  rghCtx.putImageData(rghImg, 0, 0);

  return {
    map: makeCanvasTex(colC, true),
    normalMap: heightFieldToNormalTexture(heights, size, size, 3.8, true),
    roughnessMap: makeCanvasTex(rghC, false)
  };
}

/**
 * 3. Aged Weathered Mediterranean Barrel-Tile Terracotta Roof PBR Set
 * Mottled dusty ochre, burnt terracotta, dark lichen & curved half-cylinder tile normal map!
 */
export function createAgedTerracottaPBR(): PBRTextureSet {
  const size = 512;
  const heights = new Float32Array(size * size);

  const colC = document.createElement('canvas');
  colC.width = colC.height = size;
  const colCtx = colC.getContext('2d')!;
  const colImg = colCtx.createImageData(size, size);

  const rghC = document.createElement('canvas');
  rghC.width = rghC.height = size;
  const rghCtx = rghC.getContext('2d')!;
  const rghImg = rghCtx.createImageData(size, size);

  const cols = 16;
  const rows = 12;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const row = Math.floor(v * rows);
    const rv = (v * rows) % 1;

    for (let x = 0; x < size; x++) {
      const u = x / size;
      const col = Math.floor(u * cols);
      const cu = (u * cols) % 1;

      // Half-cylinder barrel curvature across each column + stepped lip overlap per row
      const barrel = Math.sqrt(Math.max(0, 1.0 - Math.pow(cu * 2 - 1, 2) * 0.88));
      const rowOverlap = smoothstep(0.0, 0.14, rv) * (0.78 + 0.22 * (1 - rv));
      const grain = tileFbm(u, v, 16, 3);
      const tileVar = tileHash(col, row, 32, 4)[0];
      const tileVar2 = tileHash(col + 7, row + 3, 32, 8)[0];

      heights[y * size + x] = (barrel * 0.68 + rowOverlap * 0.32) * (0.88 + 0.12 * grain);

      // Authentic aged Provencal/Mediterranean clay tiles: varied pale ochre, dusty rose-terracotta, burnt sienna & lichen!
      let r: number;
      let g: number;
      let b: number;
      if (tileVar < 0.28) {
        // Sun-bleached pale ochre clay tile
        r = 196; g = 148; b = 104;
      } else if (tileVar < 0.72) {
        // Weathered dusty terracotta
        r = 176; g = 104; b = 74;
      } else {
        // Aged dark burnt-umber / kiln-fired tile
        r = 138; g = 78; b = 56;
      }

      const grime = lerp(0.62, 1.06, rowOverlap) * lerp(0.76, 1.12, barrel) * lerp(0.86, 1.1, tileVar2);
      // Subtle grey-olive lichen speckles on old roof crevices
      const lichen = smoothstep(0.68, 0.86, grain) * (1 - barrel * 0.5) * 0.35;
      r = lerp(r * grime, 132, lichen);
      g = lerp(g * grime, 128, lichen);
      b = lerp(b * grime, 108, lichen);

      const idx = (y * size + x) * 4;
      colImg.data[idx] = clamp(r, 0, 255);
      colImg.data[idx + 1] = clamp(g, 0, 255);
      colImg.data[idx + 2] = clamp(b, 0, 255);
      colImg.data[idx + 3] = 255;

      const rgh = clamp(lerp(240, 185, barrel * 0.6 + grain * 0.4), 170, 255);
      rghImg.data[idx] = rghImg.data[idx + 1] = rghImg.data[idx + 2] = rgh;
      rghImg.data[idx + 3] = 255;
    }
  }

  colCtx.putImageData(colImg, 0, 0);
  rghCtx.putImageData(rghImg, 0, 0);

  return {
    map: makeCanvasTex(colC, true),
    normalMap: heightFieldToNormalTexture(heights, size, size, 4.2, true),
    roughnessMap: makeCanvasTex(rghC, false)
  };
}

/**
 * 4. Detailed Mediterranean Plaster Stucco + Architectural Facade PBR Set
 * Renders authentic weathered limewash plaster with subtle damp lower stone course,
 * multi-story louvered shuttered windows, stone lintels, recessed dark reflective glass & iron balcony detail!
 */
export function createMediterraneanFacadePBR(
  plasterHex: string,
  shutterHex: string,
  seed: number,
  floors = 2,
  cols = 3
): PBRTextureSet {
  const w = 512;
  const h = 512;
  const rand = mulberry32(seed);

  const colC = document.createElement('canvas');
  colC.width = w;
  colC.height = h;
  const ctx = colC.getContext('2d')!;

  const hC = document.createElement('canvas');
  hC.width = w;
  hC.height = h;
  const hCtx = hC.getContext('2d')!;

  const rghC = document.createElement('canvas');
  rghC.width = w;
  rghC.height = h;
  const rCtx = rghC.getContext('2d')!;

  // Base warm limewash plaster wall
  ctx.fillStyle = plasterHex;
  ctx.fillRect(0, 0, w, h);
  hCtx.fillStyle = '#a0a0a0';
  hCtx.fillRect(0, 0, w, h);
  rCtx.fillStyle = '#e0e0e0';
  rCtx.fillRect(0, 0, w, h);

  // Authentic plaster trowel mottling, subtle salt weathering & water streaks under eaves!
  for (let i = 0; i < 950; i++) {
    const px = rand() * w;
    const py = rand() * h;
    const rw = 8 + rand() * 38;
    const rh = 6 + rand() * 30;
    ctx.fillStyle = rand() > 0.45 ? 'rgba(138,118,95,0.045)' : 'rgba(255,250,240,0.055)';
    ctx.fillRect(px, py, rw, rh);
    hCtx.fillStyle = rand() > 0.5 ? 'rgba(220,220,220,0.08)' : 'rgba(120,120,120,0.08)';
    hCtx.fillRect(px, py, rw * 0.6, rh * 0.6);
  }

  // Soft grime shadow under roof eaves (top 10%) & weathered stone base plinth (bottom 14%)
  const eaveGrad = ctx.createLinearGradient(0, 0, 0, h * 0.14);
  eaveGrad.addColorStop(0, 'rgba(62,50,38,0.34)');
  eaveGrad.addColorStop(1, 'rgba(62,50,38,0.0)');
  ctx.fillStyle = eaveGrad;
  ctx.fillRect(0, 0, w, h * 0.14);

  const plinthTop = h * 0.86;
  ctx.fillStyle = 'rgba(145,134,118,0.52)';
  ctx.fillRect(0, plinthTop, w, h - plinthTop);
  ctx.strokeStyle = 'rgba(80,72,62,0.38)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, plinthTop);
  ctx.lineTo(w, plinthTop);
  ctx.stroke();

  // Horizontal subtle plaster cornice stringcourse between floors
  if (floors >= 2) {
    const midY = h * 0.49;
    ctx.fillStyle = 'rgba(255,250,242,0.45)';
    ctx.fillRect(0, midY - 4, w, 6);
    ctx.fillStyle = 'rgba(65,54,44,0.22)';
    ctx.fillRect(0, midY + 2, w, 5);
    hCtx.fillStyle = '#dcdcdc';
    hCtx.fillRect(0, midY - 4, w, 7);
  }

  // Stone quoins on vertical building corners
  for (let q = 0; q < 14; q++) {
    const qy = q * (h / 14);
    const qw = q % 2 === 0 ? 22 : 14;
    ctx.fillStyle = 'rgba(195,184,166,0.32)';
    ctx.fillRect(0, qy + 2, qw, h / 14 - 4);
    ctx.fillRect(w - qw, qy + 2, qw, h / 14 - 4);
    hCtx.fillStyle = '#c8c8c8';
    hCtx.fillRect(0, qy + 2, qw, h / 14 - 4);
    hCtx.fillRect(w - qw, qy + 2, qw, h / 14 - 4);
  }

  // Draw recessed shuttered Mediterranean windows + arched wooden ground door!
  const winW = w / (cols * 2.15);
  const winH = floors === 2 ? h * 0.24 : h * 0.32;

  for (let fl = 0; fl < floors; fl++) {
    const wy = floors === 2 ? (fl === 0 ? h * 0.14 : h * 0.56) : h * 0.30;
    for (let c = 0; c < cols; c++) {
      const cx = ((c + 0.5) / cols) * w;
      const isGroundDoor = fl === floors - 1 && c === Math.floor(cols / 2);

      if (isGroundDoor) {
        // Arched wooden Mediterranean doorway with carved stone surround!
        const dw = winW * 1.18;
        const dh = h - wy;
        const dx = cx - dw * 0.5;
        ctx.fillStyle = '#cfc3b0';
        ctx.fillRect(dx - 8, wy - 8, dw + 16, dh + 8);
        ctx.fillStyle = '#473121';
        ctx.fillRect(dx, wy, dw, dh);
        // Timber door vertical plank grooves & arch shadow
        ctx.strokeStyle = 'rgba(22,14,9,0.55)';
        ctx.lineWidth = 2;
        for (let p = 1; p < 5; p++) {
          ctx.beginPath();
          ctx.moveTo(dx + (dw * p) / 5, wy);
          ctx.lineTo(dx + (dw * p) / 5, h);
          ctx.stroke();
        }
        hCtx.fillStyle = '#424242';
        hCtx.fillRect(dx, wy, dw, dh);
        continue;
      }

      const wx = cx - winW * 0.5;
      // Stone window surround & projecting sill with drop shadow!
      ctx.fillStyle = 'rgba(42,36,30,0.28)';
      ctx.fillRect(wx - 4, wy + winH + 4, winW + 8, 9);
      ctx.fillStyle = '#d8cec0';
      ctx.fillRect(wx - 6, wy - 6, winW + 12, winH + 12);
      ctx.fillStyle = '#ebe4d8';
      ctx.fillRect(wx - 8, wy + winH + 1, winW + 16, 7);

      // Deep recessed window glass (rich dark blue-slate interior with subtle sky reflection!)
      const gGrad = ctx.createLinearGradient(wx, wy, wx, wy + winH);
      gGrad.addColorStop(0, '#1c2b3a');
      gGrad.addColorStop(0.55, '#2b4054');
      gGrad.addColorStop(1, '#121b24');
      ctx.fillStyle = gGrad;
      ctx.fillRect(wx, wy, winW, winH);

      // Crisp white wooden muntin sash crossbars inside glass
      ctx.strokeStyle = '#ece6db';
      ctx.lineWidth = 3;
      ctx.strokeRect(wx + 2, wy + 2, winW - 4, winH - 4);
      ctx.beginPath();
      ctx.moveTo(cx, wy);
      ctx.lineTo(cx, wy + winH);
      ctx.moveTo(wx, wy + winH * 0.45);
      ctx.lineTo(wx + winW, wy + winH * 0.45);
      ctx.stroke();

      // Glossy glass roughness
      rCtx.fillStyle = '#222222';
      rCtx.fillRect(wx, wy, winW, winH);
      hCtx.fillStyle = '#383838';
      hCtx.fillRect(wx, wy, winW, winH);

      // Pair of detailed louvered wooden shutters flanking window (with slat shadows!)
      const shW = winW * 0.48;
      for (const side of [-1, 1]) {
        const sx = side < 0 ? wx - shW - 3 : wx + winW + 3;
        // Shutter drop shadow on plaster
        ctx.fillStyle = 'rgba(36,28,22,0.24)';
        ctx.fillRect(sx + 4, wy + 4, shW, winH);
        ctx.fillStyle = shutterHex;
        ctx.fillRect(sx, wy, shW, winH);
        // Horizontal louver slats
        ctx.strokeStyle = 'rgba(18,24,28,0.34)';
        ctx.lineWidth = 1.6;
        for (let sl = wy + 6; sl < wy + winH - 4; sl += 6) {
          ctx.beginPath();
          ctx.moveTo(sx + 3, sl);
          ctx.lineTo(sx + shW - 3, sl);
          ctx.stroke();
        }
        ctx.strokeStyle = 'rgba(255,255,255,0.16)';
        ctx.strokeRect(sx + 1, wy + 1, shW - 2, winH - 2);
        hCtx.fillStyle = '#d4d4d4';
        hCtx.fillRect(sx, wy, shW, winH);
      }

      // Delicate dark wrought-iron Juliet balcony rail on upper-floor windows
      if (fl === 0 && rand() > 0.32) {
        const railTop = wy + winH * 0.68;
        ctx.strokeStyle = '#26292d';
        ctx.lineWidth = 2.2;
        ctx.strokeRect(wx - 5, railTop, winW + 10, winH * 0.34);
        for (let bx = wx; bx <= wx + winW; bx += 7) {
          ctx.beginPath();
          ctx.moveTo(bx, railTop);
          ctx.lineTo(bx, wy + winH + 2);
          ctx.stroke();
        }
      }
    }
  }

  // Extract height array from hCanvas for crisp normal map
  const hData = hCtx.getImageData(0, 0, w, h).data;
  const heights = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) heights[i] = hData[i * 4] / 255;

  return {
    map: makeCanvasTex(colC, true, false),
    normalMap: heightFieldToNormalTexture(heights, w, h, 3.0, false),
    roughnessMap: makeCanvasTex(rghC, false, false)
  };
}

/**
 * 5. Botanical Mediterranean Olive / Pine Leaf Cluster Texture (alpha-cutout foliage cards with individual leaves!)
 */
export function createFoliageBranchTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  const rand = mulberry32(7129);
  // Subtle dark woody twigs radiating from center-bottom
  ctx.strokeStyle = '#473c2d';
  ctx.lineWidth = 3;
  for (let b = 0; b < 5; b++) {
    const ang = -Math.PI / 2 + (b - 2) * 0.38;
    ctx.beginPath();
    ctx.moveTo(128, 224);
    ctx.quadraticCurveTo(128 + Math.cos(ang) * 45, 165, 128 + Math.cos(ang) * 95, 128 + Math.sin(ang) * 95);
    ctx.stroke();
  }

  // Hundreds of distinct elongated Mediterranean olive/pine leaves (varied brightness for natural self-occlusion!)
  for (let i = 0; i < 240; i++) {
    const a = rand() * Math.PI * 2;
    const rad = Math.pow(rand(), 0.62) * 96;
    const lx = 128 + Math.cos(a) * rad;
    const ly = 126 + Math.sin(a) * rad * 0.86;
    const rot = a + (rand() - 0.5) * 1.1;
    const len = 11 + rand() * 14;
    const wid = 3.8 + rand() * 4.5;
    const lum = Math.round(135 + rand() * 120);
    ctx.save();
    ctx.translate(lx, ly);
    ctx.rotate(rot);
    ctx.fillStyle = `rgb(${Math.round(lum * 0.92)}, ${lum}, ${Math.round(lum * 0.78)})`;
    ctx.beginPath();
    ctx.ellipse(0, 0, len, wid, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * 6. Weathered Sunlit Oak Windowsill PBR Set (1024x512 with real Sobel normalMap + plank joints!)
 */
export function createAgedOakSillPBR(): PBRTextureSet {
  const w = 1024;
  const h = 512;
  const heights = new Float32Array(w * h);

  const colC = document.createElement('canvas');
  colC.width = w;
  colC.height = h;
  const cCtx = colC.getContext('2d')!;
  const cImg = cCtx.createImageData(w, h);

  const rghC = document.createElement('canvas');
  rghC.width = w;
  rghC.height = h;
  const rCtx = rghC.getContext('2d')!;
  const rImg = rCtx.createImageData(w, h);

  for (let y = 0; y < h; y++) {
    const v = y / h;
    const seam = Math.min(Math.abs(v - 0.51), Math.abs(v - 0.015), Math.abs(v - 0.985));
    const seamMask = smoothstep(0.0, 0.008, seam);
    const plankOffset = v > 0.51 ? 21.4 : 0.0;

    for (let x = 0; x < w; x++) {
      const u = x / w;
      const warp = fbm2D(u * 3.8 + plankOffset, v * 12.0, 4) * 0.48;
      const rings = 0.5 + 0.5 * Math.sin((v * 28.0 + warp * 10.5 + Math.sin(u * 4.5 + plankOffset) * 0.55) * Math.PI);
      const pores = fbm2D(u * 44.0 + plankOffset, v * 165.0, 3);
      const sunBleach = fbm2D(u * 2.8 + 4.0, v * 4.5 + 2.0, 4);
      const wearCrack = ridgedFbm2D(u * 14.0 + plankOffset, v * 52.0, 3);

      const grainH = (rings * 0.45 + pores * 0.45 + (1 - smoothstep(0.78, 0.94, wearCrack)) * 0.1) * seamMask;
      heights[y * w + x] = grainH;

      // Rich natural aged warm oak tones (authentic weathered timber, not orange plastic!)
      const tone = lerp(0.56, 1.04, rings * 0.58 + pores * 0.42);
      const bleach = smoothstep(0.42, 0.86, sunBleach) * 0.18;
      const crackDark = 1 - smoothstep(0.80, 0.94, wearCrack) * 0.35;
      const seamDark = lerp(0.28, 1.0, seamMask);

      const idx = (y * w + x) * 4;
      cImg.data[idx] = clamp((154 * tone + 30 * bleach) * seamDark * crackDark, 0, 255);
      cImg.data[idx + 1] = clamp((114 * tone + 25 * bleach) * seamDark * crackDark, 0, 255);
      cImg.data[idx + 2] = clamp((78 * tone + 20 * bleach) * seamDark * crackDark, 0, 255);
      cImg.data[idx + 3] = 255;

      const rgh = clamp(lerp(205, 112, rings * 0.45 + bleach * 1.4) + (1 - seamMask) * 60, 90, 248);
      rImg.data[idx] = rImg.data[idx + 1] = rImg.data[idx + 2] = rgh;
      rImg.data[idx + 3] = 255;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return {
    map: makeCanvasTex(colC, true),
    normalMap: heightFieldToNormalTexture(heights, w, h, 2.8, true),
    roughnessMap: makeCanvasTex(rghC, false)
  };
}

/**
 * 7. Photoreal Porous Natural Cork PBR Set (with real micro-lenticel cavities + normal map)
 */
export function createNaturalCorkPBR(): PBRTextureSet {
  const size = 512;
  const heights = new Float32Array(size * size);

  const colC = document.createElement('canvas');
  colC.width = colC.height = size;
  const cCtx = colC.getContext('2d')!;
  const cImg = cCtx.createImageData(size, size);

  const rghC = document.createElement('canvas');
  rghC.width = rghC.height = size;
  const rCtx = rghC.getContext('2d')!;
  const rImg = rCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // Authentic soft porous wine-cork grain (micro-lenticels & fine speckled wood pores — NOT dark mud cracks!)
      const base = tileFbm(u, v, 8, 4);
      const fine = tileFbm(u + 0.4, v + 0.2, 32, 3);
      const lenticels = smoothstep(0.64, 0.82, tileFbm(u * 0.65, v * 2.8, 16, 3));
      const pores = smoothstep(0.70, 0.86, tileFbm(u * 1.4 + 0.15, v * 1.8 + 0.3, 24, 3));
      const pit = clamp(lenticels * 0.65 + pores * 0.42, 0, 1);

      heights[y * size + x] = (1 - pit * 0.72) * (0.82 + 0.18 * fine);

      const shade = lerp(1.0, 0.42, pit) * lerp(0.84, 1.10, base * 0.65 + fine * 0.35);
      const idx = (y * size + x) * 4;
      cImg.data[idx] = clamp(188 * shade, 0, 255);
      cImg.data[idx + 1] = clamp(146 * shade, 0, 255);
      cImg.data[idx + 2] = clamp(104 * shade, 0, 255);
      cImg.data[idx + 3] = 255;

      const rgh = clamp(lerp(222, 252, pit), 205, 255);
      rImg.data[idx] = rImg.data[idx + 1] = rImg.data[idx + 2] = rgh;
      rImg.data[idx + 3] = 255;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return {
    map: makeCanvasTex(colC, true),
    normalMap: heightFieldToNormalTexture(heights, size, size, 4.4, true),
    roughnessMap: makeCanvasTex(rghC, false)
  };
}
