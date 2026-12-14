import * as THREE from 'three';
import { BOTTLE_BASE_X, BOTTLE_NECK_START_X, SEA_STACKS, sampleOceanWave } from './OceanMath';
import { AtmosphereState } from './SkySystem';
import { clamp, createSoftParticleTexture, mulberry32, smoothstep } from '../utils/noise';

interface BirdSpec {
  centerX: number;
  centerZ: number;
  radiusX: number;
  radiusZ: number;
  altitude: number;
  speed: number;
  phase: number;
  flapSpeed: number;
  flapPhase: number;
  scale: number;
  direction: number;
}

interface SprayPuff {
  originX: number;
  originZ: number;
  vx: number;
  vy: number;
  vz: number;
  lifeOffset: number;
  lifeDur: number;
  baseSize: number;
  isWaveCrest: boolean;
}

/**
 * Photoreal Living Motion System:
 *  - Smooth anatomical Herring Gulls (streamlined fuselage, swept cambered 6-segment gull wings
 *    with natural elbow-wrist articulation, silver-grey mantle, snow-white underside & charcoal wingtips!)
 *  - Fine sunlit spindrift ocean mist & breaking rock spray (subtle micro-droplet sheen, zero big circles)
 *  - Gently drifting morning sunbeam dust motes in the quiet room during reveal
 */
export class LifeSystem {
  public readonly group = new THREE.Group();

  private readonly birdSpecs: BirdSpec[] = [];
  private readonly birdMeshes: THREE.Mesh[] = [];
  private readonly birdMaterials: THREE.ShaderMaterial[] = [];

  private readonly sprayPuffs: SprayPuff[] = [];
  private readonly sprayPositions: Float32Array;
  private readonly spraySizes: Float32Array;
  private readonly sprayAlphas: Float32Array;
  private readonly sprayGeo: THREE.BufferGeometry;
  private readonly sprayMat: THREE.ShaderMaterial;

  private readonly motePositions: Float32Array;
  private readonly moteSeeds: Float32Array;
  private readonly moteGeo: THREE.BufferGeometry;
  private readonly moteMat: THREE.ShaderMaterial;
  private readonly motePoints: THREE.Points;

  constructor() {
    const softTex = createSoftParticleTexture(1.7);
    this.initAnatomicalGulls();

    // Fine realistic wind-blown spindrift & cliff-base breaking surf spray
    const rand = mulberry32(9042);
    const surfHotspots: [number, number][] = [
      ...SEA_STACKS.map((s) => [s.x, s.z + s.rz * 0.72] as [number, number]),
      [-26, -2.5], [-19, 1.5], [-54, -4.5], [-36, -6.0], [-12, -2.5],
      [8, -2.0], [18, -3.5], [27, -5.0], [72, -1.5]
    ];

    const totalSpray = 540;
    for (let i = 0; i < totalSpray; i++) {
      const isWaveCrest = i >= 340;
      const ox = isWaveCrest ? -88 + rand() * 158 : surfHotspots[i % surfHotspots.length][0] + (rand() - 0.5) * 6.0;
      const oz = isWaveCrest ? 10 + rand() * 34 : surfHotspots[i % surfHotspots.length][1] + (rand() - 0.5) * 4.2;
      this.sprayPuffs.push({
        originX: ox,
        originZ: oz,
        vx: 1.5 + rand() * 2.4,
        vy: isWaveCrest ? 0.9 + rand() * 1.4 : 1.9 + rand() * 3.2,
        vz: (rand() - 0.35) * 2.0,
        lifeOffset: rand() * 4.0,
        lifeDur: isWaveCrest ? 1.3 + rand() * 1.1 : 1.5 + rand() * 1.4,
        baseSize: isWaveCrest ? 0.30 + rand() * 0.38 : 0.45 + rand() * 0.65,
        isWaveCrest
      });
    }

    this.sprayPositions = new Float32Array(totalSpray * 3);
    this.spraySizes = new Float32Array(totalSpray);
    this.sprayAlphas = new Float32Array(totalSpray);

    this.sprayGeo = new THREE.BufferGeometry();
    this.sprayGeo.setAttribute('position', new THREE.BufferAttribute(this.sprayPositions, 3));
    this.sprayGeo.setAttribute('aSize', new THREE.BufferAttribute(this.spraySizes, 1));
    this.sprayGeo.setAttribute('aAlpha', new THREE.BufferAttribute(this.sprayAlphas, 1));

    this.sprayMat = new THREE.ShaderMaterial({
      uniforms: {
        uSunColor: { value: new THREE.Color('#fff1d4') },
        uGoldenMix: { value: 0 },
        uReveal: { value: 0 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) }
      },
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        attribute float aSize;
        attribute float aAlpha;
        uniform float uPixelRatio;
        varying float vAlpha;
        varying float vSeed;
        void main() {
          vAlpha = aAlpha;
          vSeed = fract(sin(dot(position.xz, vec2(12.9898, 78.233))) * 43758.5453);
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = clamp((aSize * 165.0 * uPixelRatio) / max(-mvPos.z, 3.0), 1.2, 18.0);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uSunColor;
        uniform float uGoldenMix;
        uniform float uReveal;
        varying float vAlpha;
        varying float vSeed;
        void main() {
          vec2 uv = gl_PointCoord - 0.5;
          float r = length(uv) * 2.0;
          if (r > 1.0) discard;
          float speckle = fract(sin(dot(floor(gl_PointCoord * 7.0) + vSeed * 23.0, vec2(127.1, 311.7))) * 43758.54);
          float falloff = pow(1.0 - r, 2.3) * (0.42 + 0.58 * speckle);
          float a = falloff * vAlpha * (1.0 - smoothstep(0.22, 0.70, uReveal) * 0.88);
          if (a < 0.01) discard;
          vec3 col = mix(vec3(0.76, 0.84, 0.88), uSunColor * vec3(1.05, 0.86, 0.62), 0.35 + 0.55 * uGoldenMix);
          gl_FragColor = vec4(col, a);
        }
      `
    });
    const sprayPoints = new THREE.Points(this.sprayGeo, this.sprayMat);
    sprayPoints.renderOrder = 3;
    sprayPoints.frustumCulled = false;
    this.group.add(sprayPoints);

    // Morning sunbeam room dust motes
    const moteCount = 190;
    this.motePositions = new Float32Array(moteCount * 3);
    this.moteSeeds = new Float32Array(moteCount * 3);
    for (let i = 0; i < moteCount; i++) {
      this.moteSeeds[i * 3] = -185 + rand() * 390;
      this.moteSeeds[i * 3 + 1] = -40 + rand() * 195;
      this.moteSeeds[i * 3 + 2] = -60 + rand() * 270;
    }
    this.moteGeo = new THREE.BufferGeometry();
    this.moteGeo.setAttribute('position', new THREE.BufferAttribute(this.motePositions, 3));

    this.moteMat = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: softTex },
        uReveal: { value: 0 },
        uTime: { value: 0 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) }
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        uniform float uPixelRatio;
        uniform float uTime;
        varying float vTwinkle;
        void main() {
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          float h = fract(sin(dot(position.xz, vec2(12.989, 78.233))) * 43758.54);
          vTwinkle = 0.52 + 0.48 * sin(uTime * 1.4 + h * 18.0);
          gl_PointSize = clamp(((1.6 + h * 2.2) * 260.0 * uPixelRatio) / max(-mvPos.z, 10.0), 1.4, 9.5);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        uniform float uReveal;
        varying float vTwinkle;
        void main() {
          float vis = smoothstep(0.32, 0.85, uReveal);
          float a = texture2D(uMap, gl_PointCoord).a * vis * vTwinkle * 0.36;
          if (a < 0.005) discard;
          gl_FragColor = vec4(1.0, 0.92, 0.76, a);
        }
      `
    });
    this.motePoints = new THREE.Points(this.moteGeo, this.moteMat);
    this.motePoints.renderOrder = 14;
    this.motePoints.frustumCulled = false;
    this.group.add(this.motePoints);
  }

  private initAnatomicalGulls(): void {
    const birdGeo = this.buildAnatomicalGullGeometry();
    const rand = mulberry32(3141);

    // Soaring coastal gull flocks positioned gracefully in natural mid-ground airspace (NEVER colliding with lens!)
    const flocks: Array<{ cx: number; cz: number; alt: number; count: number; rx: number; rz: number }> = [
      { cx: -40, cz: -4, alt: 16.5, count: 7, rx: 22, rz: 12 },
      { cx: 16,  cz: -9, alt: 24.5, count: 6, rx: 16, rz: 10 },
      { cx: 54,  cz: -9, alt: 19.0, count: 7, rx: 18, rz: 10 }
    ];

    for (const fl of flocks) {
      for (let i = 0; i < fl.count; i++) {
        const spec: BirdSpec = {
          centerX: fl.cx + (rand() - 0.5) * 14,
          centerZ: fl.cz + (rand() - 0.5) * 9,
          radiusX: fl.rx * (0.62 + rand() * 0.6),
          radiusZ: fl.rz * (0.62 + rand() * 0.6),
          altitude: fl.alt + (rand() - 0.5) * 6.5,
          speed: 0.22 + rand() * 0.14,
          phase: rand() * Math.PI * 2,
          flapSpeed: 5.2 + rand() * 2.0,
          flapPhase: rand() * Math.PI * 2,
          scale: 0.54 + rand() * 0.24,
          direction: rand() > 0.35 ? 1 : -1
        };
        this.birdSpecs.push(spec);

        const mat = new THREE.ShaderMaterial({
          side: THREE.DoubleSide,
          uniforms: {
            uFlap: { value: 0 },
            uSunDir: { value: new THREE.Vector3(-0.78, 0.36, 0.42).normalize() },
            uSunColor: { value: new THREE.Color('#fff0d0') }
          },
          vertexShader: /* glsl */ `
            uniform float uFlap;
            varying vec3 vNormal;
            varying float vSpan;
            varying float vBodyZ;
            void main() {
              vec3 pos = position;
              float span = abs(pos.x);
              vSpan = span;
              vBodyZ = pos.z;

              // Realistic two-joint avian wing articulation: inner elbow lifts, outer hand-wing trails smoothly!
              float innerFlex = smoothstep(0.06, 0.58, span);
              float outerFlex = smoothstep(0.50, 1.32, span);
              float bendY = sin(uFlap) * innerFlex * 0.30 + sin(uFlap - 0.68) * outerFlex * 0.26;
              // Natural slight gull-wing M-dihedral even when gliding!
              float glideArch = sin(clamp(span / 1.35, 0.0, 1.0) * 3.14159) * 0.12 - outerFlex * 0.08;
              pos.y += bendY + glideArch;
              pos.z -= outerFlex * 0.14;

              vNormal = normalize(mat3(modelMatrix) * normal);
              gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
            }
          `,
          fragmentShader: /* glsl */ `
            uniform vec3 uSunDir;
            uniform vec3 uSunColor;
            varying vec3 vNormal;
            varying float vSpan;
            varying float vBodyZ;
            void main() {
              vec3 n = normalize(vNormal);
              if (!gl_FrontFacing) n = -n;
              float ndl = max(dot(n, normalize(uSunDir)), 0.0);

              // Authentic Herring Gull plumage (true linear RGB):
              // Snow-white belly/head/tail, pale silver-grey upper wing mantle, charcoal-black primary wingtips!
              vec3 whitePlum = vec3(0.84, 0.83, 0.80);
              vec3 greyMantle = vec3(0.42, 0.46, 0.50);
              vec3 blackTip = vec3(0.025, 0.028, 0.036);

              float isUpper = smoothstep(-0.1, 0.35, n.y);
              vec3 wingCol = mix(whitePlum, greyMantle, isUpper * smoothstep(0.10, 0.42, vSpan));
              wingCol = mix(wingCol, blackTip, smoothstep(0.92, 1.18, vSpan) * smoothstep(-0.35, 0.12, vBodyZ));
              // Subtle golden beak tip at front of head
              wingCol = mix(wingCol, vec3(0.75, 0.52, 0.08), smoothstep(0.46, 0.56, vBodyZ) * (1.0 - smoothstep(0.0, 0.07, vSpan)));

              vec3 col = wingCol * (vec3(0.24, 0.35, 0.52) + uSunColor * ndl * 0.92);
              gl_FragColor = vec4(col, 1.0);
            }
          `
        });

        const mesh = new THREE.Mesh(birdGeo, mat);
        mesh.scale.setScalar(spec.scale);
        this.group.add(mesh);
        this.birdMeshes.push(mesh);
        this.birdMaterials.push(mat);
      }
    }
  }

  /**
   * Sculpted aerodynamic Herring Gull mesh: streamlined 3D fuselage + neck/head/beak +
   * smoothly tapered 6-station swept cambered airfoil wings + splayed tail fan!
   */
  private buildAnatomicalGullGeometry(): THREE.BufferGeometry {
    const verts: number[] = [];
    const pushTri = (a: [number, number, number], b: [number, number, number], c: [number, number, number]) => {
      verts.push(...a, ...b, ...c);
    };

    // 1. Streamlined 3D elliptical bird torso + tapered tail + slender neck/head/beak (+Z forward)
    const bodyStations: Array<[number, number, number, number]> = [
      // [z, rx, ry, yCenter]
      [ 0.58, 0.012, 0.010, 0.03], // beak tip
      [ 0.46, 0.048, 0.045, 0.04], // head
      [ 0.34, 0.042, 0.040, 0.03], // neck
      [ 0.16, 0.095, 0.078, 0.01], // chest
      [-0.04, 0.088, 0.070, 0.00], // mid torso
      [-0.26, 0.052, 0.040, 0.01], // rump
      [-0.44, 0.025, 0.015, 0.02]  // tail base
    ];
    const ringSegs = 8;
    for (let s = 0; s < bodyStations.length - 1; s++) {
      const [z0, rx0, ry0, yc0] = bodyStations[s];
      const [z1, rx1, ry1, yc1] = bodyStations[s + 1];
      for (let i = 0; i < ringSegs; i++) {
        const a0 = (i / ringSegs) * Math.PI * 2;
        const a1 = ((i + 1) / ringSegs) * Math.PI * 2;
        const p00: [number, number, number] = [Math.cos(a0) * rx0, yc0 + Math.sin(a0) * ry0, z0];
        const p10: [number, number, number] = [Math.cos(a1) * rx0, yc0 + Math.sin(a1) * ry0, z0];
        const p01: [number, number, number] = [Math.cos(a0) * rx1, yc1 + Math.sin(a0) * ry1, z1];
        const p11: [number, number, number] = [Math.cos(a1) * rx1, yc1 + Math.sin(a1) * ry1, z1];
        pushTri(p00, p01, p10);
        pushTri(p10, p01, p11);
      }
    }

    // Splayed feathered tail fan
    pushTri([0, 0.02, -0.34], [-0.15, 0.015, -0.62], [0.0, 0.02, -0.64]);
    pushTri([0, 0.02, -0.34], [0.0, 0.02, -0.64], [0.15, 0.015, -0.62]);

    // 2. Smooth 6-station swept gull airfoil wings (real curved leading edge + scalloped trailing edge!)
    // [spanX, leadZ, trailZ, camberY]
    const wingStations: Array<[number, number, number, number]> = [
      [0.06,  0.22, -0.16, 0.04],
      [0.28,  0.25, -0.15, 0.07],
      [0.52,  0.24, -0.12, 0.09], // wrist joint
      [0.78,  0.16, -0.13, 0.06],
      [1.04,  0.04, -0.16, 0.02],
      [1.28, -0.09, -0.20, -0.02],
      [1.40, -0.18, -0.22, -0.04] // pointed primary wingtip
    ];

    for (const side of [-1, 1]) {
      for (let i = 0; i < wingStations.length - 1; i++) {
        const [x0, lz0, tz0, y0] = wingStations[i];
        const [x1, lz1, tz1, y1] = wingStations[i + 1];
        const a: [number, number, number] = [side * x0, y0, lz0];
        const b: [number, number, number] = [side * x1, y1, lz1];
        const c: [number, number, number] = [side * x0, y0 - 0.015, tz0];
        const d: [number, number, number] = [side * x1, y1 - 0.01, tz1];
        if (side > 0) {
          pushTri(a, c, b);
          pushTri(b, c, d);
        } else {
          pushTri(a, b, c);
          pushTri(b, d, c);
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geo.computeVertexNormals();
    return geo;
  }

  public update(time: number, atm: AtmosphereState): void {
    for (let i = 0; i < this.birdSpecs.length; i++) {
      const sp = this.birdSpecs[i];
      const mesh = this.birdMeshes[i];
      const mat = this.birdMaterials[i];

      const ang = time * sp.speed * sp.direction + sp.phase;
      const x = clamp(sp.centerX + Math.cos(ang) * sp.radiusX, BOTTLE_BASE_X + 18, BOTTLE_NECK_START_X - 10);
      const z = clamp(sp.centerZ + Math.sin(ang) * sp.radiusZ, -36, 32);
      const bob = Math.sin(ang * 2.0 + sp.flapPhase) * 1.1;
      const y = sp.altitude + bob;

      const vx = -Math.sin(ang) * sp.radiusX * sp.speed * sp.direction;
      const vz = Math.cos(ang) * sp.radiusZ * sp.speed * sp.direction;
      const vy = Math.cos(ang * 2.0 + sp.flapPhase) * 2.0 * sp.speed * sp.direction * 1.1;

      mesh.position.set(x, y, z);
      const yaw = Math.atan2(vx, vz);
      const horizSpeed = Math.hypot(vx, vz);
      const pitch = -Math.atan2(vy, Math.max(horizSpeed, 0.1)) * 0.55;
      const bank = sp.direction * 0.34;
      mesh.rotation.set(pitch, yaw, bank, 'YXZ');

      const glideCycle = 0.5 + 0.5 * Math.sin(time * 0.85 + sp.flapPhase * 1.7);
      const flapAmp = smoothstep(0.32, 0.68, glideCycle);
      const flapVal = Math.sin(time * sp.flapSpeed + sp.flapPhase) * flapAmp + (1 - flapAmp) * 0.15;
      mat.uniforms.uFlap.value = flapVal * 1.1;
      mat.uniforms.uSunDir.value.copy(atm.sunDir);
      mat.uniforms.uSunColor.value.copy(atm.sunColor);
    }

    for (let i = 0; i < this.sprayPuffs.length; i++) {
      const p = this.sprayPuffs[i];
      const age = ((time + p.lifeOffset) % p.lifeDur) / p.lifeDur;
      const tSec = age * p.lifeDur;

      const wave = sampleOceanWave(p.originX, p.originZ, time);
      const px = p.originX + p.vx * tSec;
      const pz = p.originZ + p.vz * tSec;
      const py = wave.y + 0.2 + p.vy * tSec - 1.7 * tSec * tSec;

      this.sprayPositions[i * 3] = px;
      this.sprayPositions[i * 3 + 1] = Math.max(wave.y - 0.15, py);
      this.sprayPositions[i * 3 + 2] = pz;
      this.spraySizes[i] = p.baseSize * (0.55 + age * 1.15);

      const env = Math.sin(age * Math.PI);
      const waveBoost = p.isWaveCrest ? smoothstep(0.25, 0.72, wave.crest) * 0.42 : 0.38;
      this.sprayAlphas[i] = env * env * waveBoost;
    }
    this.sprayGeo.attributes.position.needsUpdate = true;
    this.sprayGeo.attributes.aSize.needsUpdate = true;
    this.sprayGeo.attributes.aAlpha.needsUpdate = true;
    this.sprayMat.uniforms.uSunColor.value.copy(atm.sunColor);
    this.sprayMat.uniforms.uGoldenMix.value = atm.goldenMix;
    this.sprayMat.uniforms.uReveal.value = atm.reveal;

    this.motePoints.visible = atm.reveal > 0.28;
    if (this.motePoints.visible) {
      const count = this.moteSeeds.length / 3;
      for (let i = 0; i < count; i++) {
        const bx = this.moteSeeds[i * 3];
        const by = this.moteSeeds[i * 3 + 1];
        const bz = this.moteSeeds[i * 3 + 2];
        this.motePositions[i * 3] = bx + Math.sin(time * 0.28 + i * 1.1) * 6.5 + time * 0.45;
        this.motePositions[i * 3 + 1] = by + Math.cos(time * 0.22 + i * 0.8) * 4.5 + Math.sin(time * 0.14 + i) * 2.5;
        this.motePositions[i * 3 + 2] = bz + Math.sin(time * 0.19 + i * 1.6) * 5.0;
      }
      this.moteGeo.attributes.position.needsUpdate = true;
      this.moteMat.uniforms.uReveal.value = atm.reveal;
      this.moteMat.uniforms.uTime.value = time;
    }
  }
}
