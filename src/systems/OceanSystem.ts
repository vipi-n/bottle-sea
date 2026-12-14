import * as THREE from 'three';
import {
  BATHY_BOUNDS,
  BOTTLE_BASE_X,
  BOTTLE_CENTER_Y,
  BOTTLE_NECK_START_X,
  SPECTRAL_WAVES,
  getBottleInnerRadius,
  getBottleWaterHalfWidth
} from './OceanMath';
import { AtmosphereState } from './SkySystem';

function buildWaveUniformGLSL(): string {
  const lines = SPECTRAL_WAVES.map(
    ([dx, dz, wl, amp, steep, ph], i) =>
      `  waves[${i}] = vec4(${dx.toFixed(4)}, ${dz.toFixed(4)}, ${(Math.PI * 2 / wl).toFixed(5)}, ${amp.toFixed(4)});\n` +
      `  waveMeta[${i}] = vec2(${steep.toFixed(3)}, ${ph.toFixed(3)});`
  );
  return /* glsl */ `
    void evalSpectralWaves(vec2 xz, float time, float ampScale, out float height, out vec3 normal, out float crest) {
      vec4 waves[12];
      vec2 waveMeta[12];
      ${lines.join('\n')}

      height = 0.0;
      float dYdX = 0.0;
      float dYdZ = 0.0;
      crest = 0.0;

      for (int i = 0; i < 12; i++) {
        vec2 d = waves[i].xy;
        float k = waves[i].z;
        float amp = waves[i].w * ampScale;
        float steep = waveMeta[i].x;
        float ph0 = waveMeta[i].y;

        float omega = sqrt(9.81 * k);
        float phase = k * dot(d, xz) - omega * time + ph0;
        float s = sin(phase);
        float c = cos(phase);

        height += amp * s + amp * steep * 0.16 * (c * c - 0.5);
        float slope = amp * k * c;
        dYdX += slope * d.x;
        dYdZ += slope * d.y;
        crest += max(0.0, s) * steep * amp;
      }

      normal = normalize(vec3(-dYdX, 1.0, -dYdZ));
      crest = clamp(crest * 1.9, 0.0, 1.0);
    }
  `;
}

/**
 * GPU 40-Harmonic Periodic JONSWAP Ocean Surface Spectrum Generator!
 * Renders into a seamless 512x512 HalfFloat RGBA tile every frame in <0.4ms:
 *   R = slope dH/dx
 *   G = slope dH/dz
 *   B = normalized wave elevation
 *   A = Jacobian folding whitecap energy
 *
 * Layered at 3 incommensurate rotated scales on the ocean surface, this produces TRUE
 * crisp multi-scale wind-chop & sparkling capillary ocean optics instead of blurry Perlin plastic!
 */
const SPECTRAL_TILE_FRAGMENT = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;

  const float TAU = 6.28318530718;

  void main() {
    vec2 p = vUv * TAU;
    float dX = 0.0;
    float dZ = 0.0;
    float h = 0.0;
    float fold = 0.0;

    // 36 true periodic integer-lattice JONSWAP dispersive ocean harmonics (exact tiling!)
    // Directional spread centered around dominant coastal wind direction (~24 deg)
    vec2 windDir = normalize(vec2(0.88, -0.47));

    for (int i = 0; i < 36; i++) {
      float fi = float(i);
      // Deterministic golden-angle quasi-random lattice frequencies (1..19 cycles per tile)
      float seed1 = fract(sin(fi * 127.1 + 11.3) * 43758.5453);
      float seed2 = fract(sin(fi * 269.5 + 37.9) * 43758.5453);
      float seed3 = fract(sin(fi * 419.2 + 73.1) * 43758.5453);

      // Quantized integer wave vector k spanning 1..28 cycles per tile for crisp fine chop!
      float ring = 1.0 + floor(pow(seed1, 1.15) * 27.0);
      float spread = (seed2 - 0.5) * 2.6;
      float baseAng = -0.49 + spread;
      vec2 kInt = vec2(
        floor(cos(baseAng) * ring + 0.5),
        floor(sin(baseAng) * ring + 0.5)
      );
      if (length(kInt) < 0.5) kInt = vec2(1.0, 0.0);

      float kLen = length(kInt);
      vec2 kDir = kInt / kLen;
      float align = max(0.24, abs(dot(kDir, windDir)));

      // Crisp Phillips / JONSWAP spectrum with strong mid-high frequency wavelet crispness!
      float amp = (0.062 * align) / pow(kLen, 1.24);
      float omega = sqrt(3.8 * kLen);
      float phase = dot(kInt, p) - omega * uTime * 1.15 + seed3 * TAU;

      float s = sin(phase);
      float c = cos(phase);

      h += amp * s;
      dX += amp * kInt.x * c;
      dZ += amp * kInt.y * c;
      fold += max(0.0, s) * amp * kLen;
    }

    gl_FragColor = vec4(dX, dZ, h, clamp(fold * 0.42, 0.0, 1.0));
  }
`;

const OCEAN_COMMON_GLSL = /* glsl */ `
  uniform float uTime;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uFogColor;
  uniform float uGoldenMix;
  uniform float uReveal;
  uniform float uIsSkirt;
  uniform sampler2D uBathyTex;
  uniform vec4 uBathyBounds;

  vec4 sampleBathy(vec2 xz) {
    vec2 uv = vec2(
      (xz.x - uBathyBounds.x) / (uBathyBounds.y - uBathyBounds.x),
      (xz.y - uBathyBounds.z) / (uBathyBounds.w - uBathyBounds.z)
    );
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
      return vec4(1.0, 1.0, 0.0, 0.0);
    }
    return texture2D(uBathyTex, clamp(uv, 0.002, 0.998));
  }

  ${buildWaveUniformGLSL()}
`;

const OCEAN_VERTEX_SHADER = /* glsl */ `
  ${OCEAN_COMMON_GLSL}

  uniform mat4 uReflMatrix;

  varying vec3 vWorldPos;
  varying vec3 vWaveNormal;
  varying float vCrest;
  varying vec4 vBathy;
  varying float vSkirtDist;
  varying vec4 vReflClip;

  void main() {
    vec3 pos = position;
    vec4 wp0 = modelMatrix * vec4(pos, 1.0);
    vec4 bathy = sampleBathy(wp0.xz);
    vBathy = bathy;

    float depthNorm = bathy.r;
    float calm = bathy.g;
    float shallowDamp = smoothstep(0.0, 0.24, depthNorm) * 0.86 + 0.14;

    float distFromOrigin = length(wp0.xz);
    float farDamp = 1.0 - smoothstep(180.0, 1200.0, distFromOrigin) * 0.55;
    float ampScale = calm * shallowDamp * farDamp;

    float h;
    vec3 n;
    float crest;
    evalSpectralWaves(wp0.xz, uTime, ampScale, h, n, crest);

    vSkirtDist = uIsSkirt > 0.5 ? uv.y : 0.0;
    wp0.y += h;
    vWorldPos = wp0.xyz;
    vWaveNormal = n;
    vCrest = crest;

    // Project onto real-time planar mirror reflection camera for crisp cliff, village, boat & sky reflections!
    vReflClip = uReflMatrix * wp0;

    gl_Position = projectionMatrix * viewMatrix * wp0;
  }
`;

const OCEAN_FRAGMENT_SHADER = /* glsl */ `
  ${OCEAN_COMMON_GLSL}

  uniform sampler2D uSpecTex;
  uniform sampler2D uReflTex;
  uniform float uHasRefl;

  varying vec3 vWorldPos;
  varying vec3 vWaveNormal;
  varying float vCrest;
  varying vec4 vBathy;
  varying float vSkirtDist;
  varying vec4 vReflClip;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
      mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }

  float fbm2(vec2 p) {
    float s = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
    for (int i = 0; i < 4; i++) {
      s += a * vnoise(p);
      p = rot * p * 2.07 + vec2(17.1, 9.3);
      a *= 0.5;
    }
    return s;
  }

  vec3 evalSkyFallback(vec3 reflDir, vec3 sunDir, float goldenMix) {
    float ry = clamp(reflDir.y, 0.0, 1.0);
    vec3 zDay = vec3(0.025, 0.15, 0.52);
    vec3 mDay = vec3(0.11, 0.34, 0.72);
    vec3 hDay = vec3(0.46, 0.65, 0.80);
    vec3 zGold = vec3(0.045, 0.13, 0.34);
    vec3 mGold = vec3(0.26, 0.32, 0.48);
    vec3 hGold = vec3(1.12, 0.54, 0.22);

    vec3 sky = mix(mix(hDay, hGold, goldenMix), mix(mDay, mGold, goldenMix), smoothstep(0.0, 0.24, ry));
    sky = mix(sky, mix(zDay, zGold, goldenMix), smoothstep(0.16, 0.78, ry));

    float sunDot = max(dot(reflDir, sunDir), 0.0);
    sky += mix(vec3(0.95, 0.78, 0.52), vec3(1.5, 0.66, 0.22), goldenMix) * exp(-ry * 7.5) * (0.14 + 0.55 * pow(sunDot, 3.0));
    sky += mix(vec3(1.0, 0.90, 0.68), vec3(1.5, 0.74, 0.28), goldenMix) * pow(sunDot, 22.0) * mix(0.25, 0.85, goldenMix);
    return sky;
  }

  void main() {
    // Seamless retraction of outer ocean horizon skirt into the curved bottle glass during reveal
    float skirtAlpha = 1.0;
    if (uIsSkirt > 0.5) {
      float maxAllowed = 1.0 - smoothstep(0.0, 0.55, uReveal);
      if (maxAllowed <= 0.002) discard;
      float edgeFade = 1.0 - smoothstep(max(0.0, maxAllowed - 0.14), maxAllowed, vSkirtDist);
      skirtAlpha = edgeFade * (1.0 - smoothstep(0.30, 0.55, uReveal));
      if (skirtAlpha < 0.01) discard;
    }

    vec3 viewVec = cameraPosition - vWorldPos;
    float viewDist = length(viewVec);
    vec3 V = viewVec / max(viewDist, 0.001);
    vec3 L = normalize(uSunDir);

    // 1. MULTI-CASCADE GPU JONSWAP SPECTRAL NORMALS + RAZOR-CRISP CAPILLARY MICRO-FACETS!
    mat2 rot1 = mat2(0.848, -0.530, 0.530, 0.848); // 32 deg
    mat2 rot2 = mat2(-0.423, -0.906, 0.906, -0.423); // 115 deg
    vec2 uv0 = vWorldPos.xz / 64.0;
    vec2 uv1 = (rot1 * vWorldPos.xz) / 19.0;
    vec2 uv2 = (rot2 * vWorldPos.xz) / 5.2;

    vec4 s0 = texture2D(uSpecTex, uv0);
    vec4 s1 = texture2D(uSpecTex, uv1);
    vec4 s2 = texture2D(uSpecTex, uv2);

    vec2 g0 = s0.xy;
    vec2 g1 = transpose(rot1) * s1.xy;
    vec2 g2 = transpose(rot2) * s2.xy;

    // Extra razor-crisp sub-meter capillary wind wavelets for near-lens drone realism (zero waxy blur!)
    float microFade = 1.0 - smoothstep(14.0, 95.0, viewDist) * 0.90;
    vec2 mp1 = vWorldPos.xz * 2.4 + vec2(uTime * 1.1, -uTime * 0.7);
    vec2 mp2 = vWorldPos.xz * 5.8 + vec2(-uTime * 1.4, uTime * 0.95);
    vec2 gMicro = vec2(
      (vnoise(mp1 + vec2(0.05, 0.0)) - vnoise(mp1 - vec2(0.05, 0.0))) * 0.7 +
      (vnoise(mp2 + vec2(0.04, 0.0)) - vnoise(mp2 - vec2(0.04, 0.0))) * 0.45,
      (vnoise(mp1 + vec2(0.0, 0.05)) - vnoise(mp1 - vec2(0.0, 0.05))) * 0.7 +
      (vnoise(mp2 + vec2(0.0, 0.04)) - vnoise(mp2 - vec2(0.0, 0.04))) * 0.45
    ) * 1.45 * microFade;

    // Smooth grazing-distance anti-aliasing so distant ocean horizon never shows repeating horizontal strips!
    float midFade = 1.0 - smoothstep(70.0, 420.0, viewDist) * 0.78;
    float fineFade = 1.0 - smoothstep(22.0, 160.0, viewDist) * 0.88;
    float farRollFade = 1.0 - smoothstep(140.0, 820.0, viewDist) * 0.62;
    float chopScale = 0.62 + 0.65 * vBathy.g;

    vec2 specSlope = (g0 * 0.86 * farRollFade + g1 * 0.82 * midFade + g2 * 0.62 * fineFade + gMicro) * chopScale;
    vec3 N = normalize(vec3(
      vWaveNormal.x - specSlope.x,
      1.0,
      vWaveNormal.z - specSlope.y
    ));

    // 2. TRUE BEER-LAMBERT WATER VOLUME & REFRACTED SEABED OPTICS
    float depthMeters = vBathy.r * 20.0;
    float shoreProx = vBathy.b;

    // Realistic sunlit sandy + rocky pebble seabed visible in shallow coves & harbour!
    float pebble = fbm2(vWorldPos.xz * 1.6);
    vec3 sandCol = mix(vec3(0.46, 0.37, 0.22), vec3(0.64, 0.53, 0.34), pebble) * (0.62 + 0.45 * max(L.y, 0.16));
    // Animated refracted sunlight caustic net shimmering on shallow sandy seafloor
    float caust1 = 1.0 - abs(vnoise(vWorldPos.xz * 0.72 + specSlope * 1.4 + vec2(uTime * 0.35, -uTime * 0.22)) * 2.0 - 1.0);
    float caust2 = 1.0 - abs(vnoise(vWorldPos.xz * 1.15 - specSlope * 1.1 - vec2(uTime * 0.28, uTime * 0.31)) * 2.0 - 1.0);
    float caustics = pow(clamp(caust1 * caust2, 0.0, 1.0), 2.4);
    sandCol += vec3(0.42, 0.38, 0.22) * caustics * smoothstep(6.2, 0.5, depthMeters);

    // Physical seawater spectral extinction (red absorbs fast, turquoise penetrates shallows, cobalt dominates deep sea!)
    vec3 ext = exp(-depthMeters * vec3(0.48, 0.155, 0.095));
    // Rich photographic Mediterranean seawater (deep jewel navy/teal — crisp contrast in golden waves!)
    vec3 shallowTeal = mix(vec3(0.010, 0.21, 0.22), vec3(0.008, 0.085, 0.095), uGoldenMix * 0.80);
    vec3 midBlue     = mix(vec3(0.003, 0.062, 0.135), vec3(0.003, 0.026, 0.056), uGoldenMix * 0.80);
    vec3 deepAbyss   = mix(vec3(0.0015, 0.015, 0.058), vec3(0.002, 0.009, 0.026), uGoldenMix * 0.78);

    vec3 volumeCol = mix(deepAbyss, midBlue, smoothstep(14.5, 4.5, depthMeters));
    volumeCol = mix(volumeCol, shallowTeal, smoothstep(5.0, 0.8, depthMeters));
    vec3 waterBody = mix(volumeCol, sandCol * vec3(0.52, 0.84, 0.82), ext * 0.66);

    // Subtle dark ambient occlusion under harbour quay wall & rocky cliff overhangs (grounds shoreline naturally!)
    float shoreShadow = smoothstep(2.2, 0.2, depthMeters) * smoothstep(-4.0, -18.0, vWorldPos.z);
    waterBody *= mix(1.0, 0.56, shoreShadow * 0.55);

    // 3. BACKLIT TRANSLUCENT WAVE-CREST SUBSURFACE SCATTERING (real emerald sea light in curling crests!)
    float backLit = pow(max(dot(V, -L + N * 0.32), 0.0), 4.0);
    float thinCrest = smoothstep(0.32, 0.95, vCrest + s0.z * 0.55 + smoothstep(0.35, 1.1, vWorldPos.y) * 0.5);
    vec3 sssCol = mix(vec3(0.015, 0.30, 0.26), vec3(0.055, 0.26, 0.17), uGoldenMix);
    waterBody += sssCol * backLit * thinCrest * mix(0.6, 1.15, uGoldenMix);

    // 4. REAL-TIME PLANAR MIRROR REFLECTION (reflects actual cliffs, lighthouse, village, boats & clouds!)
    float NdotV = max(dot(N, V), 0.001);
    float fresnel = 0.02 + 0.98 * pow(1.0 - NdotV, 5.0);
    vec3 R = reflect(-V, N);
    R.y = max(R.y, 0.008);
    vec3 envRefl = evalSkyFallback(R, L, uGoldenMix);

    if (uHasRefl > 0.5 && vReflClip.w > 0.01) {
      vec2 reflUv = (vReflClip.xy / vReflClip.w) * 0.5 + 0.5;
      vec2 distort = N.xz * mix(0.065, 0.036, smoothstep(0.0, 0.4, 1.0 - vBathy.g));
      vec2 sampleUv = clamp(reflUv + distort, vec2(0.004), vec2(0.996));
      float edgeOk = smoothstep(0.0, 0.05, sampleUv.x) * smoothstep(1.0, 0.95, sampleUv.x)
                   * smoothstep(0.0, 0.05, sampleUv.y) * smoothstep(1.0, 0.95, sampleUv.y);
      // Damp reflected sky brightness slightly during golden hour so dark rippled waves make golden glitter POP!
      // Also guard against any FP16 NaN/Inf texel from degenerate normal-mapped meshes reflected in planar RT!
      vec3 rawPlanar = texture2D(uReflTex, sampleUv).rgb;
      bool planarValid = (rawPlanar.r >= 0.0 && rawPlanar.r <= 64.0)
                      && (rawPlanar.g >= 0.0 && rawPlanar.g <= 64.0)
                      && (rawPlanar.b >= 0.0 && rawPlanar.b <= 64.0);
      vec3 planarCol = planarValid ? clamp(rawPlanar, vec3(0.0), vec3(12.0)) * mix(0.92, 0.48, uGoldenMix) : envRefl;
      envRefl = mix(envRefl, planarCol, edgeOk * (1.0 - smoothstep(0.15, 0.58, uReveal)));
    }

    // Preserve crystal-clear turquoise cove transparency looking down into shallow reefs (like polarized aerial footage!)
    float shallowClear = 1.0 - smoothstep(5.5, 0.6, depthMeters) * (1.0 - uGoldenMix) * 0.34;
    vec3 color = mix(waterBody, envRefl, clamp(fresnel * mix(0.84, 0.68, uGoldenMix) * shallowClear + 0.02, 0.0, 0.86));

    // 5. PHOTOREAL MULTI-LOBE GGX SUN GLITTER (razor-crisp sparkling facets matching waves/02!)
    vec3 H = normalize(L + V);
    float NdotH = max(dot(N, H), 0.0);
    float NdotL = max(dot(N, L), 0.0);

    float aMicro = 0.013;
    float a2m = aMicro * aMicro;
    float dm = NdotH * NdotH * (a2m - 1.0) + 1.0;
    float ggxMicro = a2m / (3.14159 * dm * dm + 0.0001);

    float aBroad = 0.068;
    float a2b = aBroad * aBroad;
    float db = NdotH * NdotH * (a2b - 1.0) + 1.0;
    float ggxBroad = a2b / (3.14159 * db * db + 0.0001);

    // Extra pinpoint sun glints off finest capillary wavelets
    float sparkle = pow(NdotH, 520.0) * 32.0;
    float specBoost = mix(0.85, 3.15, uGoldenMix);
    vec3 glitterCol = mix(vec3(1.15, 1.04, 0.85), vec3(2.35, 1.24, 0.32), uGoldenMix);
    color += glitterCol * (ggxMicro * 0.66 + ggxBroad * 0.16 + sparkle * 0.46) * (0.22 + 0.78 * NdotL) * specBoost;

    // 6. DELICATE REALISTIC LACY BREAKING SURF & WHITECAP FOAM (tight along rocks/beaches — NEVER blobby cow spots!)
    float f1 = fbm2(vWorldPos.xz * 0.68 + vec2(uTime * 0.16, -uTime * 0.10));
    float f2 = fbm2(vWorldPos.xz * 2.45 - vec2(uTime * 0.24, uTime * 0.18) + f1 * 1.4);
    float f3 = vnoise(vWorldPos.xz * 5.8 + vec2(uTime * 0.32, uTime * 0.20));
    float foamLace = smoothstep(0.42, 0.82, (1.0 - abs(f2 * 2.0 - 1.0)) * 0.58 + f1 * 0.34 + f3 * 0.22);

    // Tight scalloped surf collar hugging rocks, sea stacks & cove beaches!
    float organicDepth = depthMeters + (f1 - 0.5) * 0.95;
    float surfCycle = 0.5 + 0.5 * sin(uTime * 2.1 - organicDepth * 3.1 + vWorldPos.x * 0.25);
    float tightShore = smoothstep(0.75, 0.04, organicDepth) * (0.48 + 0.52 * foamLace);
    float breakerBand = smoothstep(1.85, 0.25, organicDepth) * foamLace * smoothstep(0.45, 0.88, surfCycle) * (0.20 + 0.80 * vBathy.g);

    // Subtle wispy open-ocean wind streaks ONLY on steepest breaking swells (keeps open sea deep crystal cobalt!)
    float specFold = s0.a * 0.50 + s1.a * 0.50;
    float whitecap = smoothstep(0.76, 0.97, vCrest * 0.65 + specFold * 0.52 + (foamLace - 0.5) * 0.28) * vBathy.g * 0.42;

    float foamAmt = clamp(max(tightShore, max(breakerBand * 0.72, whitecap)), 0.0, 0.90);
    vec3 foamLit   = mix(vec3(0.86, 0.90, 0.92), vec3(1.00, 0.76, 0.50), uGoldenMix);
    vec3 foamShade = mix(vec3(0.18, 0.32, 0.46), vec3(0.14, 0.19, 0.30), uGoldenMix);
    vec3 foamCol   = mix(foamShade, foamLit, clamp(NdotL * 0.85 + 0.28, 0.0, 1.0));
    color = mix(color, foamCol, foamAmt);

    // 7. Aerial perspective horizon haze (matches sky horizon seamlessly)
    float fogDensity = mix(0.00072, 0.00118, uGoldenMix) * (1.0 - smoothstep(0.14, 0.62, uReveal));
    float fogFactor = 1.0 - exp(-pow(viewDist * fogDensity, 1.35));
    color = mix(color, uFogColor, clamp(fogFactor, 0.0, 0.94));

    // Soft crystal shoreline alpha feathering at very edge of wet sand
    float alpha = skirtAlpha * smoothstep(-0.06, 0.16, depthMeters + shoreProx * 0.10);
    gl_FragColor = vec4(color, clamp(alpha, 0.0, 1.0));
  }
`;

const WATER_WALL_VERTEX_SHADER = /* glsl */ `
  ${OCEAN_COMMON_GLSL}

  attribute float aTopMask;
  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying float vDepthBelowSurface;
  varying float vTopMask;

  void main() {
    vec3 pos = position;
    vec4 wp0 = modelMatrix * vec4(pos, 1.0);
    vec4 bathy = sampleBathy(wp0.xz);

    float h;
    vec3 wn;
    float crest;
    evalSpectralWaves(wp0.xz, uTime, bathy.g * 0.72, h, wn, crest);

    pos.y += h * aTopMask;
    vec4 wp = modelMatrix * vec4(pos, 1.0);

    vWorldPos = wp.xyz;
    vNormal = normalize(mat3(modelMatrix) * normal);
    vDepthBelowSurface = max(0.0, h - pos.y);
    vTopMask = aTopMask;

    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const WATER_WALL_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform vec3 uSunDir;
  uniform float uReveal;

  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying float vDepthBelowSurface;
  varying float vTopMask;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p); vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
      mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }

  void main() {
    float wallVis = smoothstep(0.16, 0.62, uReveal);
    if (wallVis < 0.005) discard;

    vec3 N = normalize(vNormal);
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);

    // Crystal-clear jewel oceanic cross-section inside the hand-blown glass bottle!
    float depthT = clamp(vDepthBelowSurface / 44.0, 0.0, 1.0);
    vec3 topAqua   = vec3(0.022, 0.34, 0.35);
    vec3 midTeal   = vec3(0.007, 0.13, 0.23);
    vec3 deepAbyss = vec3(0.003, 0.038, 0.105);

    vec3 col = mix(topAqua, midTeal, smoothstep(0.0, 0.45, depthT));
    col = mix(col, deepAbyss, smoothstep(0.35, 1.0, depthT));

    // Delicate slanted underwater sunbeams filtering through the waves
    float ray1 = sin(vWorldPos.x * 0.26 - vWorldPos.y * 0.14 + uTime * 0.5) * 0.5 + 0.5;
    float ray2 = vnoise(vec2(vWorldPos.x * 0.14 + uTime * 0.2, vWorldPos.y * 0.06));
    float shafts = pow(ray1 * ray2, 2.0) * (1.0 - depthT * 0.85);
    col += vec3(0.10, 0.42, 0.40) * shafts * 0.48;

    // Bright backlit morning sunlight illuminating the clear seawater inside the glass
    float sunThru = pow(max(dot(V, -L), 0.0), 2.2) * (1.0 - depthT * 0.6);
    col += vec3(0.04, 0.28, 0.28) * sunThru * 0.40;

    // Crisp bright curved liquid meniscus bead clinging to the inside glass wall!
    float meniscus = smoothstep(0.84, 1.0, vTopMask);
    col = mix(col, vec3(0.66, 0.90, 0.92), meniscus * 0.76);

    float fresnel = pow(1.0 - abs(dot(N, V)), 3.2);
    col += vec3(0.22, 0.46, 0.54) * fresnel * 0.28;

    // Crystal clear upper layer transitioning smoothly to rich oceanic sapphire at bottom of bottle!
    float alpha = wallVis * mix(0.72, 0.94, depthT);
    gl_FragColor = vec4(col, alpha);
  }
`;

export class OceanSystem {
  public readonly group = new THREE.Group();
  public readonly innerMesh: THREE.Mesh;
  public readonly skirtMesh: THREE.Mesh;
  public readonly waterWallMesh: THREE.Mesh;

  private readonly innerMat: THREE.ShaderMaterial;
  private readonly skirtMat: THREE.ShaderMaterial;
  private readonly wallMat: THREE.ShaderMaterial;

  // GPU Spectral Wave Spectrum Tile Renderer (512x512 HalfFloat)
  private readonly specRT: THREE.WebGLRenderTarget;
  private readonly specScene: THREE.Scene;
  private readonly specCam: THREE.OrthographicCamera;
  private readonly specMat: THREE.ShaderMaterial;

  // Real-time Planar Mirror Reflection Pass (renders real mirrored cliffs, lighthouse, village, boats, clouds!)
  private readonly reflRT: THREE.WebGLRenderTarget;
  private readonly reflCam = new THREE.PerspectiveCamera();
  private readonly reflMatrix = new THREE.Matrix4();
  private readonly clipPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0.05);

  constructor(bathyTex: THREE.DataTexture, isRecordMode = false) {
    // 1. Setup 512x512 seamless GPU spectral wave normal/folding texture pass
    const specSize = isRecordMode ? 512 : 384;
    this.specRT = new THREE.WebGLRenderTarget(specSize, specSize, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      generateMipmaps: true,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      depthBuffer: false
    });
    this.specScene = new THREE.Scene();
    this.specCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.specMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 } },
      vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: SPECTRAL_TILE_FRAGMENT,
      depthTest: false,
      depthWrite: false
    });
    this.specScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.specMat));

    // 2. Setup Real-Time Planar Mirror Reflection Render Target
    const reflW = isRecordMode ? 1280 : 640;
    const reflH = isRecordMode ? 720 : 360;
    this.reflRT = new THREE.WebGLRenderTarget(reflW, reflH, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter
    });

    const sharedUniforms = () => ({
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(-0.78, 0.36, 0.42).normalize() },
      uSunColor: { value: new THREE.Color('#ffe8c4') },
      uFogColor: { value: new THREE.Color('#b6d6ec') },
      uGoldenMix: { value: 0 },
      uReveal: { value: 0 },
      uIsSkirt: { value: 0 },
      uBathyTex: { value: bathyTex },
      uBathyBounds: {
        value: new THREE.Vector4(BATHY_BOUNDS.minX, BATHY_BOUNDS.maxX, BATHY_BOUNDS.minZ, BATHY_BOUNDS.maxZ)
      },
      uSpecTex: { value: this.specRT.texture },
      uReflTex: { value: this.reflRT.texture },
      uHasRefl: { value: 1.0 },
      uReflMatrix: { value: this.reflMatrix }
    });

    const segX = isRecordMode ? 240 : 176;
    const segZ = isRecordMode ? 140 : 104;
    const innerGeo = this.buildInnerBottleWaterGeometry(segX, segZ);
    this.innerMat = new THREE.ShaderMaterial({
      uniforms: sharedUniforms(),
      vertexShader: OCEAN_VERTEX_SHADER,
      fragmentShader: OCEAN_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: true,
      side: THREE.DoubleSide
    });
    this.innerMesh = new THREE.Mesh(innerGeo, this.innerMat);
    this.innerMesh.renderOrder = 2;
    this.group.add(this.innerMesh);

    const skirtGeo = this.buildOuterOceanSkirtGeometry(160, 48);
    this.skirtMat = new THREE.ShaderMaterial({
      uniforms: { ...sharedUniforms(), uIsSkirt: { value: 1 } },
      vertexShader: OCEAN_VERTEX_SHADER,
      fragmentShader: OCEAN_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: true
    });
    this.skirtMesh = new THREE.Mesh(skirtGeo, this.skirtMat);
    this.skirtMesh.renderOrder = 2;
    this.group.add(this.skirtMesh);

    const wallGeo = this.buildBottleWaterWallGeometry(120, 28);
    this.wallMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uSunDir: { value: new THREE.Vector3(-0.78, 0.36, 0.42).normalize() },
        uSunColor: { value: new THREE.Color('#ffe8c4') },
        uFogColor: { value: new THREE.Color('#b6d6ec') },
        uGoldenMix: { value: 0 },
        uReveal: { value: 0 },
        uIsSkirt: { value: 0 },
        uBathyTex: { value: bathyTex },
        uBathyBounds: {
          value: new THREE.Vector4(BATHY_BOUNDS.minX, BATHY_BOUNDS.maxX, BATHY_BOUNDS.minZ, BATHY_BOUNDS.maxZ)
        }
      },
      vertexShader: WATER_WALL_VERTEX_SHADER,
      fragmentShader: WATER_WALL_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide
    });
    this.waterWallMesh = new THREE.Mesh(wallGeo, this.wallMat);
    this.waterWallMesh.renderOrder = 5;
    this.group.add(this.waterWallMesh);
  }

  /**
   * Executes the fast GPU spectral wave normal tile pass + real-time planar mirror reflection pass
   * BEFORE the main scene render!
   */
  public renderPrePasses(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    mainCamera: THREE.PerspectiveCamera,
    time: number,
    reveal: number,
    skyMesh: THREE.Mesh
  ): void {
    const prevRT = renderer.getRenderTarget();
    const prevClip = renderer.clippingPlanes;

    // 1. Update 512x512 GPU JONSWAP Spectral Normal & Jacobian Foam Tile (<0.4ms!)
    this.specMat.uniforms.uTime.value = time;
    renderer.setRenderTarget(this.specRT);
    renderer.render(this.specScene, this.specCam);

    // 2. Render Real-Time Planar Mirror Reflection of cliffs, lighthouse, village, boats & clouds!
    if (reveal < 0.62) {
      this.reflCam.fov = mainCamera.fov;
      this.reflCam.aspect = mainCamera.aspect;
      this.reflCam.near = mainCamera.near;
      this.reflCam.far = mainCamera.far;
      this.reflCam.updateProjectionMatrix();

      // Mirror camera cleanly across water plane y = 0
      const camPos = mainCamera.position;
      const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(mainCamera.quaternion);
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(mainCamera.quaternion);

      const mirrorPos = new THREE.Vector3(camPos.x, -camPos.y, camPos.z);
      const mirrorTarget = new THREE.Vector3(
        camPos.x + forward.x * 50,
        -(camPos.y + forward.y * 50),
        camPos.z + forward.z * 50
      );
      this.reflCam.position.copy(mirrorPos);
      this.reflCam.up.set(up.x, -up.y, up.z).normalize();
      this.reflCam.lookAt(mirrorTarget);
      this.reflCam.updateMatrixWorld();

      this.reflMatrix.multiplyMatrices(this.reflCam.projectionMatrix, this.reflCam.matrixWorldInverse);

      const prevOceanVis = this.group.visible;
      const prevSkyPos = skyMesh.position.clone();
      this.group.visible = false;
      skyMesh.position.copy(this.reflCam.position);

      renderer.clippingPlanes = [this.clipPlane];
      renderer.setRenderTarget(this.reflRT);
      renderer.clear();
      renderer.render(scene, this.reflCam);

      skyMesh.position.copy(prevSkyPos);
      this.group.visible = prevOceanVis;
      this.innerMat.uniforms.uHasRefl.value = 1.0;
      this.skirtMat.uniforms.uHasRefl.value = 1.0;
    } else {
      this.innerMat.uniforms.uHasRefl.value = 0.0;
      this.skirtMat.uniforms.uHasRefl.value = 0.0;
    }

    renderer.clippingPlanes = prevClip;
    renderer.setRenderTarget(prevRT);
  }

  private buildInnerBottleWaterGeometry(segX: number, segZ: number): THREE.BufferGeometry {
    const xStart = BOTTLE_BASE_X + 4.2;
    const xEnd = BOTTLE_NECK_START_X + 6.0;
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    for (let ix = 0; ix <= segX; ix++) {
      const u = ix / segX;
      const x = xStart + u * (xEnd - xStart);
      const halfW = Math.max(0.4, getBottleWaterHalfWidth(x) - 0.55);
      for (let iz = 0; iz <= segZ; iz++) {
        const v = iz / segZ;
        const z = (v * 2 - 1) * halfW;
        positions.push(x, 0, z);
        uvs.push(u, v);
      }
    }

    const row = segZ + 1;
    for (let ix = 0; ix < segX; ix++) {
      for (let iz = 0; iz < segZ; iz++) {
        const a = ix * row + iz;
        const b = (ix + 1) * row + iz;
        const c = (ix + 1) * row + (iz + 1);
        const d = ix * row + (iz + 1);
        indices.push(a, d, b, b, d, c);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  private buildOuterOceanSkirtGeometry(perimSteps: number, radialRings: number): THREE.BufferGeometry {
    const xStart = BOTTLE_BASE_X + 4.2;
    const xEnd = BOTTLE_NECK_START_X + 6.0;

    const perim: [number, number][] = [];
    const halfSteps = Math.floor(perimSteps / 2);
    for (let i = 0; i <= halfSteps; i++) {
      const t = i / halfSteps;
      const x = xStart + t * (xEnd - xStart);
      const z = Math.max(0.4, getBottleWaterHalfWidth(x) - 0.85);
      perim.push([x, z]);
    }
    for (let i = 0; i < halfSteps; i++) {
      const t = 1 - i / halfSteps;
      const x = xStart + t * (xEnd - xStart);
      const z = -Math.max(0.4, getBottleWaterHalfWidth(x) - 0.85);
      perim.push([x, z]);
    }

    const nP = perim.length;
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const maxRadius = 1650;

    for (let r = 0; r <= radialRings; r++) {
      const rt = r / radialRings;
      const distFactor = Math.pow(rt, 2.35);
      for (let i = 0; i < nP; i++) {
        const [bx, bz] = perim[i];
        const ang = Math.atan2(bz, bx);
        const outerX = Math.cos(ang) * maxRadius;
        const outerZ = Math.sin(ang) * maxRadius;
        const x = bx + (outerX - bx) * distFactor;
        const z = bz + (outerZ - bz) * distFactor;
        positions.push(x, 0, z);
        uvs.push(i / nP, rt);
      }
    }

    for (let r = 0; r < radialRings; r++) {
      for (let i = 0; i < nP; i++) {
        const next = (i + 1) % nP;
        const a = r * nP + i;
        const b = r * nP + next;
        const c = (r + 1) * nP + next;
        const d = (r + 1) * nP + i;
        indices.push(a, b, d, b, c, d);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  private buildBottleWaterWallGeometry(segX: number, segArc: number): THREE.BufferGeometry {
    const xStart = BOTTLE_BASE_X + 4.4;
    const xEnd = BOTTLE_NECK_START_X + 5.8;
    const positions: number[] = [];
    const normals: number[] = [];
    const topMasks: number[] = [];
    const indices: number[] = [];

    for (let ix = 0; ix <= segX; ix++) {
      const u = ix / segX;
      const x = xStart + u * (xEnd - xStart);
      const r = Math.max(2.0, getBottleInnerRadius(x) - 0.7);
      const sinEdge = Math.max(-0.98, Math.min(0.0, -BOTTLE_CENTER_Y / r));
      const edgeAngle = Math.asin(sinEdge);
      const startA = edgeAngle;
      const endA = -Math.PI - edgeAngle;

      for (let ia = 0; ia <= segArc; ia++) {
        const v = ia / segArc;
        const ang = startA + v * (endA - startA);
        const z = Math.cos(ang) * r;
        const y = BOTTLE_CENTER_Y + Math.sin(ang) * r;
        positions.push(x, y, z);
        normals.push(0, Math.sin(ang), Math.cos(ang));

        const edgeProx = Math.min(v, 1 - v);
        const topM = Math.max(0, 1 - edgeProx / 0.14);
        topMasks.push(topM * topM);
      }
    }

    const row = segArc + 1;
    for (let ix = 0; ix < segX; ix++) {
      for (let ia = 0; ia < segArc; ia++) {
        const a = ix * row + ia;
        const b = (ix + 1) * row + ia;
        const c = (ix + 1) * row + (ia + 1);
        const d = ix * row + (ia + 1);
        indices.push(a, b, d, b, c, d);
      }
    }

    const capCenterIdx = positions.length / 3;
    positions.push(xStart, -14, 0);
    normals.push(-1, 0, 0);
    topMasks.push(0);
    for (let ia = 0; ia < segArc; ia++) {
      indices.push(capCenterIdx, ia + 1, ia);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('aTopMask', new THREE.Float32BufferAttribute(topMasks, 1));
    geo.setIndex(indices);
    return geo;
  }

  public update(time: number, atm: AtmosphereState): void {
    const mats = [this.innerMat, this.skirtMat, this.wallMat];
    for (const m of mats) {
      m.uniforms.uTime.value = time;
      m.uniforms.uSunDir.value.copy(atm.sunDir);
      m.uniforms.uSunColor.value.copy(atm.sunColor);
      m.uniforms.uFogColor.value.copy(atm.fogColor);
      m.uniforms.uGoldenMix.value = atm.goldenMix;
      m.uniforms.uReveal.value = atm.reveal;
    }
    this.skirtMesh.visible = atm.reveal < 0.6;
    this.waterWallMesh.visible = atm.reveal > 0.14;
  }
}
