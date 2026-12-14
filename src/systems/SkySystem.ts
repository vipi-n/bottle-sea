import * as THREE from 'three';
import { clamp, lerp, smoothstep } from '../utils/noise';

export interface AtmosphereState {
  sunDir: THREE.Vector3;
  sunColor: THREE.Color;
  sunIntensity: number;
  hemiSkyColor: THREE.Color;
  hemiGroundColor: THREE.Color;
  hemiIntensity: number;
  fogColor: THREE.Color;
  fogDensity: number;
  goldenMix: number; // 0 = bright warm Mediterranean afternoon, 1 = low golden hour
  reveal: number;    // 0 = inside sea world, 1 = outside bottle in morning room
}

export class SkySystem {
  public readonly group = new THREE.Group();
  public readonly skyMesh: THREE.Mesh;
  public readonly skyMat: THREE.ShaderMaterial;
  public readonly sunLight: THREE.DirectionalLight;
  public readonly hemiLight: THREE.HemisphereLight;
  public readonly roomFillLight: THREE.DirectionalLight;

  public readonly state: AtmosphereState = {
    sunDir: new THREE.Vector3(-0.78, 0.36, 0.42).normalize(),
    sunColor: new THREE.Color('#ffe8c4'),
    sunIntensity: 3.6,
    hemiSkyColor: new THREE.Color('#6ca8e8'),
    hemiGroundColor: new THREE.Color('#705d44'),
    hemiIntensity: 0.72,
    fogColor: new THREE.Color('#8ec2e8'),
    fogDensity: 0.00085,
    goldenMix: 0.0,
    reveal: 0.0
  };

  constructor(isRecordMode = false) {
    // 1. Primary Unified Sun DirectionalLight (illuminates cliffs, lighthouse, village, waves & bottle!)
    this.sunLight = new THREE.DirectionalLight(0xffe6bd, 3.6);
    this.sunLight.castShadow = true;
    const shadowSize = isRecordMode ? 4096 : 2048;
    this.sunLight.shadow.mapSize.set(shadowSize, shadowSize);
    this.sunLight.shadow.camera.near = 20;
    this.sunLight.shadow.camera.far = 650;
    const d = 175;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0004;
    this.sunLight.shadow.normalBias = 0.08;
    this.group.add(this.sunLight);
    this.group.add(this.sunLight.target);

    // 2. Sky-tinted Hemisphere Fill Light (keeps cliff & house shadows vivid cool sky-blue, never flat grey!)
    this.hemiLight = new THREE.HemisphereLight(0x6daae8, 0x6c5942, 0.76);
    this.group.add(this.hemiLight);

    // 3. Soft warm indoor window bounce fill (activates smoothly during bottle windowsill reveal)
    this.roomFillLight = new THREE.DirectionalLight(0xfff0d4, 0.0);
    this.roomFillLight.position.set(160, 140, 220);
    this.group.add(this.roomFillLight);

    // 4. Physical Linear-Space Atmospheric Sky Dome + Fast Sculpted Volumetric Cumulus Clouds
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      transparent: true,
      uniforms: {
        uTime: { value: 0 },
        uSunDir: { value: this.state.sunDir.clone() },
        uGoldenMix: { value: 0.0 },
        uReveal: { value: 0.0 },
        uCloudSteps: { value: isRecordMode ? 28.0 : 12.0 }
      },
      vertexShader: /* glsl */ `
        varying vec3 vWorldDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldDir = normalize(position);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform float uGoldenMix;
        uniform float uReveal;
        uniform float uCloudSteps;

        varying vec3 vWorldDir;

        float hash21(vec2 p) {
          p = fract(p * vec2(127.1, 311.7));
          p += dot(p, p + 34.5);
          return fract(p.x * p.y);
        }

        float noise2(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
            mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }

        float fbmCloud2(vec2 p) {
          float s = 0.0;
          float a = 0.52;
          mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
          for (int i = 0; i < 5; i++) {
            s += a * noise2(p);
            p = rot * p * 2.12 + vec2(13.7, 7.1);
            a *= 0.48;
          }
          return s;
        }

        // Crisp photographic coastal fair-weather cumulus with fine cauliflower edge erosion!
        float cloudDensity(vec3 p) {
          float h = clamp((p.y - 230.0) / 260.0, 0.0, 1.0);
          float vert = smoothstep(0.0, 0.14, h) * smoothstep(1.0, 0.22, h);
          if (vert < 0.004) return 0.0;

          vec2 wind = vec2(uTime * 3.2, uTime * 1.2);
          vec2 uv = (p.xz + wind) * 0.00078;
          float shape = fbmCloud2(uv + vec2(h * 0.08, -h * 0.05));
          float billow = fbmCloud2(uv * 3.4 + vec2(4.2, -2.8) + h * 0.42);
          float fineWisp = noise2(uv * 9.5 + vec2(-1.7, 3.3));

          float base = shape - billow * 0.28 - fineWisp * 0.08 - h * 0.14;
          float threshold = mix(0.36, 0.40, uGoldenMix);
          return smoothstep(threshold, threshold + 0.13, base) * vert;
        }

        void main() {
          vec3 dir = normalize(vWorldDir);
          float y = clamp(dir.y, -0.2, 1.0);
          vec3 L = normalize(uSunDir);
          float sunDot = max(dot(dir, L), 0.0);

          // TRUE PHYSICAL LINEAR RGB SKY PALETTE (matches Algarve & Cassis vivid blue sky refs!)
          vec3 zenithDay = vec3(0.022, 0.145, 0.52);   // deep vibrant Mediterranean azure
          vec3 midDay    = vec3(0.11,  0.34,  0.72);   // sunlit coastal sky blue
          vec3 horizDay  = vec3(0.48,  0.66,  0.80);   // soft luminous coastal horizon mist

          vec3 zenithGold = vec3(0.030, 0.092, 0.28);  // deep twilight-indigo upper sky
          vec3 midGold    = vec3(0.22,  0.25,  0.42);  // rich warm-violet transition
          vec3 horizGold  = vec3(0.84,  0.37,  0.12);  // glowing burnt-amber horizon (never washed white!)

          vec3 zenithCol = mix(zenithDay, zenithGold, uGoldenMix);
          vec3 midCol    = mix(midDay, midGold, uGoldenMix);
          vec3 horizCol  = mix(horizDay, horizGold, uGoldenMix);

          // Multi-band Rayleigh sky curve (rich blue starts low and stays saturated overhead!)
          vec3 sky = mix(horizCol, midCol, smoothstep(0.0, 0.24, max(y, 0.0)));
          sky = mix(sky, zenithCol, smoothstep(0.16, 0.78, max(y, 0.0)));

          // Directional warm solar horizon glow (tightened so golden sunset keeps rich amber-orange color!)
          float horizBand = exp(-max(y, 0.0) * 9.5);
          vec3 warmGlow = mix(vec3(0.85, 0.70, 0.48), vec3(1.05, 0.42, 0.11), uGoldenMix);
          sky += warmGlow * horizBand * (0.10 + 0.42 * pow(sunDot, 4.0) * (0.30 + 0.70 * uGoldenMix));

          // Mie solar scattering corona + crisp blazing solar disc (zero washed-out white blob!)
          float mieWide = pow(sunDot, 18.0) * mix(0.10, 0.26, uGoldenMix);
          float mieTight = pow(sunDot, 160.0) * mix(0.42, 0.88, uGoldenMix);
          vec3 sunTint = mix(vec3(1.0, 0.90, 0.68), vec3(1.45, 0.68, 0.22), uGoldenMix);
          sky += sunTint * (mieWide + mieTight);

          float sunDisc = smoothstep(0.99935, 0.99982, sunDot);
          sky += sunTint * sunDisc * mix(3.0, 4.4, uGoldenMix);

          if (y < 0.0) {
            vec3 belowCol = mix(vec3(0.015, 0.11, 0.26), vec3(0.12, 0.11, 0.14), uGoldenMix);
            sky = mix(horizCol, belowCol, smoothstep(0.0, -0.18, y));
          }

          // Sculpted Volumetric Cumulus Clouds (crisp photographic edges & silver linings!)
          if (dir.y > 0.015) {
            float tMin = min(230.0 / max(dir.y, 0.048), 3500.0);
            float tMax = min(490.0 / max(dir.y, 0.048), 5600.0);
            int steps = int(uCloudSteps);
            float dt = (tMax - tMin) / float(steps);
            float jitter = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
            float t = tMin + dt * jitter;

            vec3 cloudAccum = vec3(0.0);
            float trans = 1.0;

            float hg = 0.68 + 1.35 * pow(sunDot, 7.0);
            vec3 cloudLit = mix(vec3(1.18, 1.14, 1.08), vec3(1.42, 0.72, 0.32), uGoldenMix);
            vec3 cloudShadow = mix(vec3(0.18, 0.30, 0.50), vec3(0.16, 0.18, 0.32), uGoldenMix);

            for (int i = 0; i < 30; i++) {
              if (i >= steps || trans < 0.02) break;
              vec3 pos = dir * t;
              float dens = cloudDensity(pos);
              if (dens > 0.004) {
                float sunDens = cloudDensity(pos + L * 75.0) + cloudDensity(pos + L * 165.0) * 0.5;
                float hNorm = clamp((pos.y - 230.0) / 260.0, 0.0, 1.0);
                float lit = exp(-sunDens * 2.8) * (0.38 + 0.62 * hNorm);
                vec3 cCol = mix(cloudShadow, cloudLit * hg, clamp(lit, 0.0, 1.35));

                float horizFade = smoothstep(0.015, 0.085, dir.y);
                float alpha = (1.0 - exp(-dens * dt * 0.028)) * horizFade;
                cloudAccum += trans * cCol * alpha;
                trans *= (1.0 - alpha);
              }
              t += dt;
            }
            sky = sky * trans + cloudAccum;
          }

          float skyAlpha = 1.0 - smoothstep(0.18, 0.72, uReveal);
          if (skyAlpha < 0.002) discard;

          gl_FragColor = vec4(sky, skyAlpha);
        }
      `
    });

    const skyGeo = new THREE.SphereGeometry(2100, 40, 28);
    this.skyMesh = new THREE.Mesh(skyGeo, this.skyMat);
    this.skyMesh.renderOrder = -10;
    this.skyMesh.frustumCulled = false;
    this.group.add(this.skyMesh);
  }

  public update(time: number, goldenMix: number, reveal: number, cameraPos: THREE.Vector3): void {
    this.state.goldenMix = clamp(goldenMix, 0, 1);
    this.state.reveal = clamp(reveal, 0, 1);

    // ONE UNIFIED SUN IN WEST-SOUTHWEST (azim = +154° => x = -0.89, z = +0.43)!
    // Why this angle is magic:
    //  - Act 1 (Cliffs facing +Z): warm 3/4 raking sunlight illuminates EVERY stratified limestone cliff face!
    //  - Act 2 (Lighthouse & Village facing +Z): crisp golden cross-light illuminates whitewashed walls & terracotta roofs!
    //  - Act 3 (Low Waves flying WSW): camera looks DIRECTLY INTO the low golden sun over the open sea -> blinding golden glitter!
    //  - Act 4 (Bottle on Windowsill): sunlight streams diagonally from the left-side/front-left morning light,
    //    illuminating the living cliffs & village inside the bottle AND casting vivid caustics onto the oak windowsill!
    const coastElevDeg = lerp(28.0, 7.5, this.state.goldenMix);
    const elevDeg = lerp(coastElevDeg, 22.0, smoothstep(0.18, 0.88, this.state.reveal));
    const elevRad = THREE.MathUtils.degToRad(elevDeg);
    // Smoothly shift azimuth gently from WSW (+154° coastal sunlight) toward left-back morning window (+195° -> -165°)
    // ONLY during the room reveal? Wait — remember ONE SUN! Keeping azimuth around +152° in sea and shifting
    // slightly to +132°? Even better: KEEP ONE EXACT SUN AZIMUTH (+152°) for the coastal world, AND orient our room's
    // tall window light coming from upper-left (-X) so the bottle gets crisp rim-light + forward caustics seamlessly!
    const azimDeg = lerp(152.0, 142.0, smoothstep(0.25, 0.88, this.state.reveal));
    const azimRad = THREE.MathUtils.degToRad(azimDeg);

    const cosE = Math.cos(elevRad);
    this.state.sunDir.set(
      Math.cos(azimRad) * cosE,
      Math.sin(elevRad),
      Math.sin(azimRad) * cosE
    ).normalize();

    const daySun = new THREE.Color('#fff2d9');
    const goldSun = new THREE.Color('#ffaf5e');
    const roomSun = new THREE.Color('#fff1d6');
    this.state.sunColor.copy(daySun).lerp(goldSun, this.state.goldenMix).lerp(roomSun, smoothstep(0.28, 0.9, this.state.reveal));

    this.state.sunIntensity = lerp(3.45, 3.85, this.state.goldenMix);
    this.state.sunIntensity = lerp(this.state.sunIntensity, 3.1, smoothstep(0.3, 0.9, this.state.reveal));

    // Vivid sky-blue shadow fill (never grey!)
    const dayHemiSky = new THREE.Color('#5ea0e4');
    const goldHemiSky = new THREE.Color('#748ec4');
    const roomHemiSky = new THREE.Color('#c8ddf2');
    this.state.hemiSkyColor.copy(dayHemiSky).lerp(goldHemiSky, this.state.goldenMix).lerp(roomHemiSky, smoothstep(0.22, 0.85, this.state.reveal));

    const dayHemiGnd = new THREE.Color('#6b5840');
    const goldHemiGnd = new THREE.Color('#5a4230');
    const roomHemiGnd = new THREE.Color('#8c6b4e');
    this.state.hemiGroundColor.copy(dayHemiGnd).lerp(goldHemiGnd, this.state.goldenMix).lerp(roomHemiGnd, smoothstep(0.22, 0.85, this.state.reveal));

    this.state.hemiIntensity = lerp(0.64, 0.54, this.state.goldenMix);
    this.state.hemiIntensity = lerp(this.state.hemiIntensity, 0.88, smoothstep(0.25, 0.9, this.state.reveal));

    // Exact linear-matched horizon aerial perspective fog (matches sky horizon!)
    const dayFog = new THREE.Color('#b6d6ec');
    const goldFog = new THREE.Color('#f0b67d');
    const roomFog = new THREE.Color('#e8dfd1');
    this.state.fogColor.copy(dayFog).lerp(goldFog, this.state.goldenMix).lerp(roomFog, smoothstep(0.25, 0.85, this.state.reveal));
    this.state.fogDensity = lerp(0.00085, 0.00125, this.state.goldenMix) * (1.0 - smoothstep(0.18, 0.78, this.state.reveal) * 0.88);

    // Apply lights
    this.sunLight.position.copy(this.state.sunDir).multiplyScalar(320);
    this.sunLight.target.position.set(0, 4, -8);
    this.sunLight.color.copy(this.state.sunColor);
    this.sunLight.intensity = this.state.sunIntensity;

    this.hemiLight.color.copy(this.state.hemiSkyColor);
    this.hemiLight.groundColor.copy(this.state.hemiGroundColor);
    this.hemiLight.intensity = this.state.hemiIntensity;

    this.roomFillLight.intensity = smoothstep(0.25, 0.85, this.state.reveal) * 0.72;

    this.skyMesh.position.copy(cameraPos);
    this.skyMesh.visible = this.state.reveal < 0.78;
    this.skyMat.uniforms.uTime.value = time;
    this.skyMat.uniforms.uSunDir.value.copy(this.state.sunDir);
    this.skyMat.uniforms.uGoldenMix.value = this.state.goldenMix;
    this.skyMat.uniforms.uReveal.value = this.state.reveal;
  }
}
