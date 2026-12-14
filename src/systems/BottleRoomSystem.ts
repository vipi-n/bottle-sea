import * as THREE from 'three';
import {
  BOTTLE_BASE_X,
  BOTTLE_CENTER_Y,
  BOTTLE_GLASS_THICKNESS,
  BOTTLE_INNER_RADIUS,
  BOTTLE_LIP_X,
  BOTTLE_NECK_RADIUS,
  BOTTLE_NECK_START_X,
  BOTTLE_SHOULDER_START_X,
  getBottleInnerRadius
} from './OceanMath';
import { AtmosphereState } from './SkySystem';
import { smoothstep } from '../utils/noise';
import { createNaturalCorkPBR } from '../utils/pbrTextures';
import { AssetsBundle } from '../utils/assetLoader';

const OUTER_RADIUS = BOTTLE_INNER_RADIUS + BOTTLE_GLASS_THICKNESS;
export const SILL_TOP_Y = BOTTLE_CENTER_Y - OUTER_RADIUS;

/**
 * DSLR-Grade Hand-Blown Clear Glass Bottle, Fractured Natural Cork,
 * Normal-Mapped Aged Oak Windowsill with Animated Refractive Water Caustics,
 * and Quiet Sunlit Morning Room (detailed sash woodwork, soft bokeh garden outside,
 * woven linen curtain, embossed hardcover books, handmade stoneware mug).
 */
export class BottleRoomSystem {
  public readonly group = new THREE.Group();
  public readonly roomGroup = new THREE.Group();

  private readonly bottleOuterMat: THREE.ShaderMaterial;
  private readonly bottleInnerMat: THREE.ShaderMaterial;
  private readonly bottleAirVeilMat: THREE.ShaderMaterial;
  private readonly bottleOuterMesh: THREE.Mesh;
  private readonly bottleInnerMesh: THREE.Mesh;
  private readonly bottleAirVeilMesh: THREE.Mesh;
  private readonly corkMesh: THREE.Mesh;

  private readonly sillUniforms = {
    uTime: { value: 0 },
    uReveal: { value: 0 },
    uSunDir: { value: new THREE.Vector3(-0.78, 0.36, 0.42).normalize() }
  };

  private readonly curtainMat: THREE.ShaderMaterial;
  private readonly sunbeamMat: THREE.ShaderMaterial;
  private readonly windowSkyMat: THREE.ShaderMaterial;
  private readonly contactShadowMat: THREE.MeshBasicMaterial;

  constructor(assets: AssetsBundle) {
    this.group.add(this.roomGroup);

    const { outerGeo, innerGeo } = this.buildBottleGeometries();

    const makeGlassMaterial = (isOuter: boolean) =>
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: isOuter ? THREE.FrontSide : THREE.BackSide,
        uniforms: {
          uTime: { value: 0 },
          uReveal: { value: 0 },
          uSunDir: { value: new THREE.Vector3(-0.78, 0.36, 0.42).normalize() },
          uIsOuter: { value: isOuter ? 1.0 : 0.0 }
        },
        vertexShader: /* glsl */ `
          attribute float aThickness;
          varying vec3 vWorldPos;
          varying vec3 vWorldNormal;
          varying float vThickness;

          void main() {
            vThickness = aThickness;
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vWorldPos = wp.xyz;
            vWorldNormal = normalize(mat3(modelMatrix) * normal);
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uTime;
          uniform float uReveal;
          uniform vec3 uSunDir;
          uniform float uIsOuter;

          varying vec3 vWorldPos;
          varying vec3 vWorldNormal;
          varying float vThickness;

          float ghash(vec2 p) {
            p = fract(p * vec2(127.1, 311.7));
            p += dot(p, p + 34.5);
            return fract(p.x * p.y);
          }

          float gnoise(vec2 p) {
            vec2 i = floor(p);
            vec2 f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            return mix(
              mix(ghash(i), ghash(i + vec2(1.0, 0.0)), f.x),
              mix(ghash(i + vec2(0.0, 1.0)), ghash(i + vec2(1.0, 1.0)), f.x),
              f.y
            );
          }

          void main() {
            float glassVis = smoothstep(0.06, 0.48, uReveal);
            if (glassVis < 0.004) discard;

            vec3 N = normalize(vWorldNormal);
            if (uIsOuter < 0.5) N = -N;
            vec3 V = normalize(cameraPosition - vWorldPos);
            vec3 L = normalize(uSunDir);

            // Subtle hand-blown glass waviness (barely perceptible center, organic liquid reflection along cylinder curve!)
            float blowWave = (gnoise(vec2(vWorldPos.x * 0.042, vWorldPos.y * 0.055)) - 0.5) * 0.026;
            N = normalize(N + vec3(blowWave, blowWave * 0.75, 0.0));

            float NdotV = clamp(abs(dot(N, V)), 0.0, 1.0);
            // Physical soda-lime glass Fresnel (IOR 1.52)
            float fresnel = 0.043 + 0.957 * pow(1.0 - NdotV, 4.3);

            vec3 R = reflect(-V, N);

            // High-contrast curved morning window reflection environment (crisp bright panes divided by dark sash mullions!)
            float winMaskX = smoothstep(-0.90, -0.76, R.x) * smoothstep(0.86, 0.72, R.x);
            float winMaskY = smoothstep(0.06, 0.16, R.y) * smoothstep(0.95, 0.82, R.y);
            float winMaskZ = smoothstep(0.32, -0.18, R.z);
            float inWindow = winMaskX * winMaskY * winMaskZ;

            float vBar1 = smoothstep(0.032, 0.058, abs(R.x + 0.25));
            float vBar2 = smoothstep(0.032, 0.058, abs(R.x - 0.25));
            float hBar1 = smoothstep(0.032, 0.058, abs(R.y - 0.46));
            float paneBright = inWindow * vBar1 * vBar2 * hBar1;

            // Rich DSLR contrast between dark room shadows, warm oak wood bounce & blazing sunlit window panes!
            vec3 roomDark  = vec3(0.075, 0.095, 0.125);
            vec3 roomMid   = vec3(0.28,  0.26,  0.24);
            vec3 oakBounce = vec3(0.18,  0.10,  0.045);
            vec3 envRefl   = mix(oakBounce, mix(roomDark, roomMid, smoothstep(0.0, 0.75, R.y)), smoothstep(-0.20, 0.10, R.y));
            vec3 windowGlow = vec3(1.85, 1.72, 1.48);
            envRefl = mix(envRefl, windowGlow, paneBright * 0.94);

            // Razor-crisp optical specular streaks sweeping horizontally across top bottle shoulder & cylinder!
            vec3 H = normalize(L + V);
            float specTight = pow(max(dot(N, H), 0.0), 320.0) * 4.5;
            float specBroad = pow(max(dot(N, H), 0.0), 36.0) * 0.32;

            vec3 L2 = normalize(vec3(0.08, 0.86, 0.50));
            vec3 H2 = normalize(L2 + V);
            float specTopStrip = pow(max(dot(N, H2), 0.0), 140.0) * 1.9;

            // Classic antique hand-blown sea-green thick glass edge absorption (punt base, heel, shoulder & rolled lip!)
            vec3 sodaGreen   = vec3(0.055, 0.24, 0.21);
            vec3 deepGlass   = vec3(0.018, 0.095, 0.092);
            float edgeThick = pow(1.0 - NdotV, 2.1) * (0.44 + 0.56 * vThickness);

            // Delicate subtle prismatic dispersion along sharpest Fresnel rim
            vec3 disp = vec3(
              smoothstep(0.62, 0.96, 1.0 - NdotV),
              smoothstep(0.68, 0.98, 1.0 - NdotV),
              smoothstep(0.54, 0.92, 1.0 - NdotV)
            ) * vec3(1.08, 1.0, 1.14);

            float microDust = smoothstep(0.78, 0.95, gnoise(vWorldPos.xy * 0.58 + vWorldPos.z * 0.45)) * 0.028;

            vec3 thickCol = mix(sodaGreen, deepGlass, smoothstep(0.50, 1.0, vThickness) * (1.0 - paneBright));
            vec3 color = mix(thickCol, envRefl, clamp(fresnel * 1.05 + paneBright * 0.58, 0.0, 1.0));
            color *= mix(vec3(1.0), disp, 0.14 * fresnel);
            color += vec3(1.25, 1.15, 0.98) * (specTight + specBroad + specTopStrip);
            color += vec3(0.55, 0.52, 0.46) * microDust;

            float baseAlpha = uIsOuter > 0.5
              ? clamp(0.02 + fresnel * 0.82 + edgeThick * 0.62 + paneBright * fresnel * 0.62 + specTight * 0.72 + microDust, 0.0, 0.97)
              : clamp(0.012 + edgeThick * 0.36 + fresnel * 0.34, 0.0, 0.64);

            float thickBoost = smoothstep(0.45, 1.0, vThickness) * 0.34;
            float alpha = clamp(baseAlpha + thickBoost, 0.0, 0.97) * glassVis;

            gl_FragColor = vec4(color, alpha);
          }
        `
      });

    this.bottleOuterMat = makeGlassMaterial(true);
    this.bottleInnerMat = makeGlassMaterial(false);

    this.bottleOuterMesh = new THREE.Mesh(outerGeo, this.bottleOuterMat);
    this.bottleOuterMesh.position.y = BOTTLE_CENTER_Y;
    this.bottleOuterMesh.renderOrder = 10;
    this.group.add(this.bottleOuterMesh);

    this.bottleInnerMesh = new THREE.Mesh(innerGeo, this.bottleInnerMat);
    this.bottleInnerMesh.position.y = BOTTLE_CENTER_Y;
    this.bottleInnerMesh.renderOrder = 6;
    this.group.add(this.bottleInnerMesh);

    // Delicate encapsulated azure coastal atmosphere inside the upper dome of the bottle!
    this.bottleAirVeilMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide,
      uniforms: {
        uReveal: { value: 0 },
        uTime: { value: 0 }
      },
      vertexShader: /* glsl */ `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uReveal;
        uniform float uTime;
        varying vec3 vWorldPos;
        void main() {
          float vis = smoothstep(0.22, 0.72, uReveal);
          if (vis < 0.005 || vWorldPos.y < -1.0) discard;
          float h = clamp(vWorldPos.y / 58.0, 0.0, 1.0);
          vec3 horiz = vec3(0.48, 0.58, 0.68);
          vec3 skyTop = vec3(0.06, 0.24, 0.56);
          vec3 col = mix(horiz, skyTop, pow(h, 0.65));
          float wisp = 0.5 + 0.5 * sin(vWorldPos.x * 0.055 + uTime * 0.08) * cos(vWorldPos.z * 0.075 - uTime * 0.04);
          col = mix(col, vec3(0.86, 0.84, 0.80), smoothstep(0.55, 0.88, wisp) * smoothstep(0.18, 0.55, h) * 0.34);
          float alpha = vis * smoothstep(-0.5, 14.0, vWorldPos.y) * 0.24;
          gl_FragColor = vec4(col, alpha);
        }
      `
    });
    this.bottleAirVeilMesh = new THREE.Mesh(innerGeo, this.bottleAirVeilMat);
    this.bottleAirVeilMesh.position.y = BOTTLE_CENTER_Y;
    this.bottleAirVeilMesh.renderOrder = 3;
    this.group.add(this.bottleAirVeilMesh);

    this.corkMesh = this.buildCorkStopper();
    this.group.add(this.corkMesh);

    this.contactShadowMat = this.buildWindowsillAndCaustics(assets);
    this.windowSkyMat = this.buildMorningWindowAndWalls(assets);
    this.curtainMat = this.buildSheerCurtain();
    this.sunbeamMat = this.buildMorningSunbeams();
    this.buildDetailedScaleProps(assets);
  }

  private buildBottleGeometries(): { outerGeo: THREE.BufferGeometry; innerGeo: THREE.BufferGeometry } {
    const buildLathe = (isOuter: boolean): THREE.BufferGeometry => {
      const pts: THREE.Vector2[] = [];
      const thicknessProfile: number[] = [];

      const pushPt = (x: number, r: number, thick: number) => {
        pts.push(new THREE.Vector2(Math.max(0.001, r), x));
        thicknessProfile.push(thick);
      };

      const offset = isOuter ? BOTTLE_GLASS_THICKNESS : 0.0;

      // Smooth rounded hand-blown punt heel (no protruding ring!)
      if (isOuter) {
        pushPt(BOTTLE_BASE_X - 0.2, 0.001, 1.0);
        pushPt(BOTTLE_BASE_X - 0.1, 20.0, 0.96);
        pushPt(BOTTLE_BASE_X + 0.6, 32.0, 0.92);
        pushPt(BOTTLE_BASE_X + 1.8, 40.0, 0.88);
      } else {
        pushPt(BOTTLE_BASE_X + 6.4, 0.001, 0.95);
        pushPt(BOTTLE_BASE_X + 5.2, 18.0, 0.90);
        pushPt(BOTTLE_BASE_X + 3.6, 31.0, 0.84);
      }

      const steps = 68;
      const x0 = BOTTLE_BASE_X + 3.0;
      const x1 = BOTTLE_LIP_X - 3.0;
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const x = x0 + t * (x1 - x0);
        const rInner = getBottleInnerRadius(x);
        const baseThick = smoothstep(BOTTLE_BASE_X + 24, BOTTLE_BASE_X + 4, x) * 0.72;
        const shoulderThick = Math.exp(-Math.pow((x - (BOTTLE_SHOULDER_START_X + 12)) / 18, 2)) * 0.44;
        const neckThick = smoothstep(BOTTLE_NECK_START_X - 4, BOTTLE_LIP_X - 4, x) * 0.68;
        const thick = Math.min(1.0, 0.14 + baseThick + shoulderThick + neckThick);
        pushPt(x, rInner + offset, thick);
      }

      if (isOuter) {
        pushPt(BOTTLE_LIP_X - 1.0, BOTTLE_NECK_RADIUS + offset + 2.3, 0.95);
        pushPt(BOTTLE_LIP_X + 1.8, BOTTLE_NECK_RADIUS + offset + 3.1, 1.0);
        pushPt(BOTTLE_LIP_X + 3.8, BOTTLE_NECK_RADIUS + offset + 1.9, 0.95);
        pushPt(BOTTLE_LIP_X + 4.2, BOTTLE_NECK_RADIUS + 0.5, 0.90);
      } else {
        pushPt(BOTTLE_LIP_X + 2.5, BOTTLE_NECK_RADIUS + 0.2, 0.85);
      }

      const radialSegs = 68;
      const geo = new THREE.LatheGeometry(pts, radialSegs);
      const count = geo.attributes.position.count;
      const thickAttr = new Float32Array(count);
      const nPts = pts.length;
      for (let i = 0; i < count; i++) {
        thickAttr[i] = thicknessProfile[i % nPts];
      }
      geo.setAttribute('aThickness', new THREE.BufferAttribute(thickAttr, 1));
      geo.rotateZ(-Math.PI / 2);
      geo.computeVertexNormals();
      return geo;
    };

    return { outerGeo: buildLathe(true), innerGeo: buildLathe(false) };
  }

  private buildCorkStopper(): THREE.Mesh {
    const corkPBR = createNaturalCorkPBR();
    const pts: THREE.Vector2[] = [
      new THREE.Vector2(0.001, 129.0),
      new THREE.Vector2(13.5, 129.0),
      new THREE.Vector2(14.8, 130.5),
      new THREE.Vector2(16.0, 146.0),
      new THREE.Vector2(18.5, 164.5),
      new THREE.Vector2(17.7, 167.2),
      new THREE.Vector2(15.0, 168.4),
      new THREE.Vector2(0.001, 168.6)
    ];
    const geo = new THREE.LatheGeometry(pts, 44);
    geo.rotateZ(-Math.PI / 2);
    geo.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
      map: corkPBR.map,
      normalMap: corkPBR.normalMap,
      normalScale: new THREE.Vector2(1.4, 1.4),
      roughnessMap: corkPBR.roughnessMap,
      roughness: 0.95,
      metalness: 0.0
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = BOTTLE_CENTER_Y;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }

  private buildWindowsillAndCaustics(assets: AssetsBundle): THREE.MeshBasicMaterial {
    // Real CC0 Poly Haven `oak_wood_planks` 1K photoscanned PBR wood grain!
    const oak = assets.textures.oakPlanks;
    const oakMap = oak.map.clone();
    const oakNorm = oak.normalMap.clone();
    const oakArm = oak.armMap.clone();
    [oakMap, oakNorm, oakArm].forEach((t) => {
      t.repeat.set(3.2, 1.35);
      t.needsUpdate = true;
    });

    const sillMat = new THREE.MeshStandardMaterial({
      map: oakMap,
      normalMap: oakNorm,
      normalScale: new THREE.Vector2(1.25, 1.25),
      roughnessMap: oakArm,
      color: 0xd8c3a5,
      roughness: 0.80,
      metalness: 0.02
    });

    sillMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.sillUniforms.uTime;
      shader.uniforms.uReveal = this.sillUniforms.uReveal;
      shader.uniforms.uSunDir = this.sillUniforms.uSunDir;

      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\nvarying vec3 vSillWorldPos;`)
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>\nvSillWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform float uTime;
           uniform float uReveal;
           uniform vec3 uSunDir;
           varying vec3 vSillWorldPos;

           float chash(vec2 p) {
             p = fract(p * vec2(127.1, 311.7));
             p += dot(p, p + 41.2);
             return fract(p.x * p.y);
           }
           float cnoise(vec2 p) {
             vec2 i = floor(p); vec2 f = fract(p);
             f = f * f * (3.0 - 2.0 * f);
             return mix(
               mix(chash(i), chash(i + vec2(1.0, 0.0)), f.x),
               mix(chash(i + vec2(0.0, 1.0)), chash(i + vec2(1.0, 1.0)), f.x),
               f.y
             );
           }`
        )
        .replace(
          '#include <dithering_fragment>',
          `vec3 wp = vSillWorldPos;
           if (wp.y > ${(SILL_TOP_Y - 1.5).toFixed(2)}) {
             // Delicate shimmering optical water + glass caustics focused onto the oak wood grain!
             vec2 caustPos = vec2((wp.x - 14.0) / 116.0, (wp.z - 58.0) / 46.0);
             float ellipse = 1.0 - dot(caustPos, caustPos);
             float causticMask = smoothstep(0.0, 0.65, ellipse);

             vec2 cp1 = wp.xz * 0.09 + vec2(uTime * 0.26, -uTime * 0.15);
             vec2 cp2 = wp.xz * 0.135 + vec2(-uTime * 0.20, uTime * 0.22);
             float w1 = abs(cnoise(cp1) * 2.0 - 1.0);
             float w2 = abs(cnoise(cp2 + vec2(w1 * 0.85)) * 2.0 - 1.0);
             float ridges = pow(clamp(1.0 - min(w1, w2), 0.0, 1.0), 5.2);
             float focusBand = exp(-pow((wp.z - 52.0) / 22.0, 2.0));

             vec3 causticColor = mix(vec3(0.08, 0.50, 0.48), vec3(0.92, 0.72, 0.34), 0.50 + 0.38 * ridges);
             gl_FragColor.rgb += causticColor * (ridges * 0.48 + 0.08 * focusBand) * causticMask * smoothstep(0.2, 0.7, uReveal);

             vec2 underPos = vec2((wp.x + 12.0) / 114.0, wp.z / 38.0);
             float underMask = smoothstep(1.15, 0.15, length(underPos));
             gl_FragColor.rgb *= mix(1.0, 0.38, underMask * 0.88);

             // Diagonal morning window sash mullion shadow across sill
             float mullionX = abs(mod(wp.x + 120.0, 145.0) - 72.5);
             float mullionShadow = smoothstep(4.5, 11.0, mullionX);
             gl_FragColor.rgb *= mix(0.70, 1.0, mullionShadow);
           }
           #include <dithering_fragment>`
        );
    };

    const sillW = 820;
    const sillH = 26;
    const sillD = 265;
    const sillMesh = new THREE.Mesh(new THREE.BoxGeometry(sillW, sillH, sillD), sillMat);
    sillMesh.position.set(10, SILL_TOP_Y - sillH * 0.5, 16);
    sillMesh.receiveShadow = true;
    this.roomGroup.add(sillMesh);

    // Bullnose rounded wood molding along front sill lip
    const bullnose = new THREE.Mesh(new THREE.CylinderGeometry(13, 13, sillW, 18), sillMat);
    bullnose.rotation.z = Math.PI / 2;
    bullnose.position.set(10, SILL_TOP_Y - 13, 148.5);
    bullnose.receiveShadow = true;
    this.roomGroup.add(bullnose);

    const apron = new THREE.Mesh(new THREE.BoxGeometry(sillW - 20, 32, 18), sillMat);
    apron.position.set(10, SILL_TOP_Y - sillH - 15, 134);
    apron.receiveShadow = true;
    this.roomGroup.add(apron);

    // Grounding soft contact shadow right underneath bottle glass belly
    const shadowCanvas = document.createElement('canvas');
    shadowCanvas.width = 256;
    shadowCanvas.height = 128;
    const ctx = shadowCanvas.getContext('2d')!;
    const grad = ctx.createRadialGradient(128, 64, 14, 128, 64, 120);
    grad.addColorStop(0, 'rgba(18, 12, 8, 0.62)');
    grad.addColorStop(0.55, 'rgba(26, 20, 14, 0.28)');
    grad.addColorStop(1, 'rgba(26, 20, 14, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 128);
    const contactMat = new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(shadowCanvas),
      transparent: true,
      depthWrite: false,
      opacity: 0.9
    });
    const contactPlane = new THREE.Mesh(new THREE.PlaneGeometry(258, 88), contactMat);
    contactPlane.rotation.x = -Math.PI / 2;
    contactPlane.position.set(-10, SILL_TOP_Y + 0.2, 6);
    this.roomGroup.add(contactPlane);

    return contactMat;
  }

  private buildMorningWindowAndWalls(assets: AssetsBundle): THREE.ShaderMaterial {
    // Dreamy photographic DSLR shallow-DOF outdoor sunlit morning garden & bokeh circles outside the window!
    const windowSkyMat = new THREE.ShaderMaterial({
      side: THREE.FrontSide,
      uniforms: { uTime: { value: 0 } },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        varying vec2 vUv;

        float whash(vec2 p) {
          p = fract(p * vec2(127.1, 311.7));
          p += dot(p, p + 34.5);
          return fract(p.x * p.y);
        }
        float wnoise(vec2 p) {
          vec2 i = floor(p); vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(whash(i), whash(i + vec2(1.0, 0.0)), f.x),
            mix(whash(i + vec2(0.0, 1.0)), whash(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }

        void main() {
          // Exact 16:9 viewport framing maps vUv.y in [0.18..0.58] across the visible window panes!
          // Crisp luminous morning blue sky above + rich warm golden sunlight streaming from upper-left!
          vec3 horiz = vec3(0.92, 0.80, 0.62);
          vec3 upper = vec3(0.16, 0.42, 0.82);
          vec3 col = mix(horiz, upper, smoothstep(0.32, 0.60, vUv.y));

          // Golden morning sun glowing through the upper-left window pane right in frame!
          float sunDist = length((vUv - vec2(0.34, 0.50)) * vec2(2.2, 3.0));
          col += vec3(1.18, 0.80, 0.38) * exp(-sunDist * 2.4);

          // Rich out-of-focus sunlit Mediterranean garden foliage along lower window pane (vUv.y < 0.37)!
          float treeRidge = 0.33 + 0.055 * wnoise(vec2(vUv.x * 7.0 + 1.2, 2.0)) + 0.03 * wnoise(vec2(vUv.x * 15.0, 4.0));
          float treeMask = smoothstep(treeRidge + 0.045, treeRidge - 0.035, vUv.y);
          float dapple = wnoise(vec2(vUv.x * 14.0 + sin(uTime * 0.2) * 0.03, vUv.y * 18.0));
          vec3 leafShade = vec3(0.055, 0.14, 0.05);
          vec3 leafSun   = vec3(0.26,  0.38, 0.14);
          vec3 bokehLeaves = mix(leafShade, leafSun, dapple);

          // Delicate warm circular DSLR lens bokeh highlights sparkling through morning garden leaves!
          vec2 bGrid = vUv * vec2(22.0, 16.0);
          vec2 bId = floor(bGrid);
          vec2 bF = fract(bGrid) - 0.5;
          float bRnd = whash(bId + vec2(3.1, 7.4));
          float bCircle = smoothstep(0.28, 0.12, length(bF + (vec2(whash(bId), whash(bId + 9.2)) - 0.5) * 0.45));
          bokehLeaves += vec3(0.75, 0.60, 0.28) * bCircle * smoothstep(0.55, 0.92, bRnd) * 0.58;

          // Subtle soft morning air behind window glass
          bokehLeaves = mix(bokehLeaves, vec3(0.45, 0.48, 0.38), 0.18);
          col = mix(col, bokehLeaves, treeMask * 0.94);

          gl_FragColor = vec4(col, 1.0);
        }
      `
    });

    const backdrop = new THREE.Mesh(new THREE.PlaneGeometry(1180, 720), windowSkyMat);
    backdrop.position.set(0, 145, -245);
    this.roomGroup.add(backdrop);

    // Painted vintage timber window frame using real Poly Haven wood normal map (warm shadowed cream, never blown flat white)
    const paintWoodMat = new THREE.MeshStandardMaterial({
      color: 0xd4c8b8,
      normalMap: assets.textures.oakPlanks.normalMap,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughness: 0.64,
      metalness: 0.02
    });

    const frameZ = -112;
    const winW = 540;
    const winH = 440;
    const sillY = SILL_TOP_Y;

    const leftJamb = new THREE.Mesh(new THREE.BoxGeometry(28, winH, 32), paintWoodMat);
    leftJamb.position.set(-winW * 0.5, sillY + winH * 0.5, frameZ);
    leftJamb.castShadow = true;
    leftJamb.receiveShadow = true;
    this.roomGroup.add(leftJamb);

    const rightJamb = new THREE.Mesh(new THREE.BoxGeometry(28, winH, 32), paintWoodMat);
    rightJamb.position.set(winW * 0.5, sillY + winH * 0.5, frameZ);
    rightJamb.castShadow = true;
    rightJamb.receiveShadow = true;
    this.roomGroup.add(rightJamb);

    const topHeader = new THREE.Mesh(new THREE.BoxGeometry(winW + 40, 28, 34), paintWoodMat);
    topHeader.position.set(0, sillY + winH, frameZ);
    this.roomGroup.add(topHeader);

    const bottomRail = new THREE.Mesh(new THREE.BoxGeometry(winW, 20, 26), paintWoodMat);
    bottomRail.position.set(0, sillY + 10, frameZ);
    bottomRail.receiveShadow = true;
    this.roomGroup.add(bottomRail);

    // Classic profiled sash muntins + antique brass window latch
    for (const mx of [-95, 95]) {
      const vMullion = new THREE.Mesh(new THREE.BoxGeometry(10, winH, 16), paintWoodMat);
      vMullion.position.set(mx, sillY + winH * 0.5, frameZ);
      vMullion.castShadow = true;
      this.roomGroup.add(vMullion);
    }
    const hMullion = new THREE.Mesh(new THREE.BoxGeometry(winW, 13, 18), paintWoodMat);
    hMullion.position.set(0, sillY + 195, frameZ);
    hMullion.castShadow = true;
    this.roomGroup.add(hMullion);

    // Warm textured real CC0 Poly Haven `beige_wall_001` lime-plaster interior room walls!
    const wallMap = assets.textures.plasterWall.map.clone();
    const wallNorm = assets.textures.plasterWall.normalMap.clone();
    const wallArm = assets.textures.plasterWall.armMap.clone();
    [wallMap, wallNorm, wallArm].forEach((t) => {
      t.repeat.set(3.5, 3.0);
      t.needsUpdate = true;
    });
    const plasterMat = new THREE.MeshStandardMaterial({
      map: wallMap,
      normalMap: wallNorm,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughnessMap: wallArm,
      color: 0xece3d5,
      roughness: 0.94,
      metalness: 0.0
    });

    const wallLeft = new THREE.Mesh(new THREE.BoxGeometry(420, 760, 46), plasterMat);
    wallLeft.position.set(-winW * 0.5 - 210, sillY + 210, frameZ + 22);
    wallLeft.receiveShadow = true;
    this.roomGroup.add(wallLeft);

    const revealLeft = new THREE.Mesh(new THREE.BoxGeometry(24, winH + 60, 120), plasterMat);
    revealLeft.position.set(-winW * 0.5 - 12, sillY + winH * 0.5, frameZ + 52);
    revealLeft.receiveShadow = true;
    this.roomGroup.add(revealLeft);

    const wallRight = new THREE.Mesh(new THREE.BoxGeometry(420, 760, 46), plasterMat);
    wallRight.position.set(winW * 0.5 + 210, sillY + 210, frameZ + 22);
    wallRight.receiveShadow = true;
    this.roomGroup.add(wallRight);

    const revealRight = new THREE.Mesh(new THREE.BoxGeometry(24, winH + 60, 120), plasterMat);
    revealRight.position.set(winW * 0.5 + 12, sillY + winH * 0.5, frameZ + 52);
    revealRight.receiveShadow = true;
    this.roomGroup.add(revealRight);

    const lowerWall = new THREE.Mesh(new THREE.BoxGeometry(1280, 320, 50), plasterMat);
    lowerWall.position.set(0, sillY - 186, 108);
    lowerWall.receiveShadow = true;
    this.roomGroup.add(lowerWall);

    const upperWall = new THREE.Mesh(new THREE.BoxGeometry(1280, 260, 60), plasterMat);
    upperWall.position.set(0, sillY + winH + 130, frameZ + 25);
    this.roomGroup.add(upperWall);

    const backWall = new THREE.Mesh(new THREE.PlaneGeometry(1400, 900), plasterMat);
    backWall.position.set(0, 160, 480);
    backWall.rotation.y = Math.PI;
    this.roomGroup.add(backWall);

    return windowSkyMat;
  }

  private buildSheerCurtain(): THREE.ShaderMaterial {
    const geo = new THREE.PlaneGeometry(132, 430, 32, 24);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const pleat = Math.sin(x * 0.14) * 10.5 + Math.cos(x * 0.28) * 3.8;
      const gather = 0.85 + 0.15 * (1 - (y + 215) / 430);
      pos.setXYZ(i, x * gather, y, pleat);
    }
    geo.computeVertexNormals();

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: { uTime: { value: 0 }, uReveal: { value: 0 } },
      vertexShader: /* glsl */ `
        uniform float uTime;
        varying vec2 vUv;
        varying vec3 vNormal;
        void main() {
          vUv = uv;
          vec3 p = position;
          float loose = smoothstep(0.95, 0.05, uv.y);
          p.z += sin(uTime * 0.72 + uv.x * 4.5 + uv.y * 2.0) * 6.5 * loose;
          p.x += cos(uTime * 0.52 + uv.y * 3.0) * 3.2 * loose;
          vNormal = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uReveal;
        varying vec2 vUv;
        varying vec3 vNormal;
        void main() {
          float vis = smoothstep(0.15, 0.65, uReveal);
          float fold = 0.5 + 0.5 * vNormal.z;
          // Fine woven linen thread texture
          float weave = 0.94 + 0.06 * sin(vUv.x * 320.0) * sin(vUv.y * 420.0);
          vec3 litLinen = vec3(0.88, 0.82, 0.72) * weave;
          vec3 shadeLinen = vec3(0.44, 0.41, 0.38) * weave;
          vec3 col = mix(shadeLinen, litLinen, fold * 0.72 + 0.25);
          float alpha = mix(0.66, 0.28, smoothstep(0.65, 1.0, vUv.x)) * vis;
          gl_FragColor = vec4(col, alpha);
        }
      `
    });

    const curtain = new THREE.Mesh(geo, mat);
    curtain.position.set(-224, SILL_TOP_Y + 215, -72);
    curtain.rotation.y = 0.16;
    curtain.renderOrder = 12;
    this.roomGroup.add(curtain);

    const rod = new THREE.Mesh(
      new THREE.CylinderGeometry(2.6, 2.6, 590, 12),
      new THREE.MeshStandardMaterial({ color: 0x7b5f38, roughness: 0.32, metalness: 0.76 })
    );
    rod.rotation.z = Math.PI / 2;
    rod.position.set(0, SILL_TOP_Y + 428, -68);
    this.roomGroup.add(rod);

    return mat;
  }

  private buildMorningSunbeams(): THREE.ShaderMaterial {
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: { uReveal: { value: 0 }, uTime: { value: 0 } },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uReveal;
        uniform float uTime;
        varying vec2 vUv;
        void main() {
          float vis = smoothstep(0.28, 0.84, uReveal);
          float edgeX = sin(vUv.x * 3.14159);
          float fadeY = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.18, vUv.y);
          float shimmer = 0.85 + 0.15 * sin(vUv.x * 16.0 + uTime * 0.25);
          float alpha = edgeX * edgeX * fadeY * shimmer * 0.052 * vis;
          gl_FragColor = vec4(1.0, 0.92, 0.76, alpha);
        }
      `
    });

    for (const [bx, bz, rotY] of [
      [-65, -20, 0.38],
      [42, -5, 0.34]
    ]) {
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(155, 360), mat);
      plane.position.set(bx, SILL_TOP_Y + 145, bz);
      plane.rotation.set(0.32, rotY, -0.44);
      plane.renderOrder = 13;
      this.roomGroup.add(plane);
    }
    return mat;
  }

  private buildDetailedScaleProps(assets: AssetsBundle): void {
    // 1. Hand-thrown speckled ceramic morning coffee mug (with hollowed interior, coffee surface & terracotta clay foot!)
    const mugGroup = new THREE.Group();
    mugGroup.position.set(194, SILL_TOP_Y, -24);

    const mugCanvas = document.createElement('canvas');
    mugCanvas.width = 256;
    mugCanvas.height = 256;
    const mCtx = mugCanvas.getContext('2d')!;
    mCtx.fillStyle = '#e5ddd0';
    mCtx.fillRect(0, 0, 256, 256);
    // Subtle stoneware glaze speckles & wheel-thrown horizontal ribs
    for (let y = 0; y < 256; y += 8) {
      mCtx.fillStyle = 'rgba(130,115,96,0.06)';
      mCtx.fillRect(0, y, 256, 3);
    }
    for (let i = 0; i < 420; i++) {
      mCtx.fillStyle = 'rgba(92,74,56,0.28)';
      mCtx.fillRect((i * 73) % 256, (i * 139) % 256, 2, 2);
    }
    const mugTex = new THREE.CanvasTexture(mugCanvas);
    mugTex.colorSpace = THREE.SRGBColorSpace;

    const glazeMat = new THREE.MeshStandardMaterial({ map: mugTex, roughness: 0.32, metalness: 0.04 });
    const clayMat = new THREE.MeshStandardMaterial({ color: 0x9b7658, roughness: 0.85 });

    // Lathe organic slightly barrel-curved ceramic mug profile (glazed upper belly starting cleanly above clay foot -> ZERO z-fighting!)
    const mugPts = [
      new THREE.Vector2(0.01, 5.0),
      new THREE.Vector2(18.6, 5.0),
      new THREE.Vector2(19.6, 10),
      new THREE.Vector2(20.6, 22),
      new THREE.Vector2(20.0, 41),
      new THREE.Vector2(18.6, 42.5),
      new THREE.Vector2(17.6, 41),
      new THREE.Vector2(17.0, 12)
    ];
    const mugBody = new THREE.Mesh(new THREE.LatheGeometry(mugPts, 32), glazeMat);
    mugBody.castShadow = true;
    mugBody.receiveShadow = true;
    mugGroup.add(mugBody);

    const mugFoot = new THREE.Mesh(new THREE.CylinderGeometry(18.5, 17.6, 5.1, 32), clayMat);
    mugFoot.position.y = 2.55;
    mugFoot.castShadow = true;
    mugFoot.receiveShadow = true;
    mugGroup.add(mugFoot);

    const coffeeTop = new THREE.Mesh(
      new THREE.CircleGeometry(17.2, 24),
      new THREE.MeshStandardMaterial({ color: 0x26150b, roughness: 0.08, metalness: 0.1 })
    );
    coffeeTop.rotation.x = -Math.PI / 2;
    coffeeTop.position.y = 35.0;
    mugGroup.add(coffeeTop);

    const handle = new THREE.Mesh(new THREE.TorusGeometry(11.5, 2.8, 12, 24, Math.PI), glazeMat);
    handle.rotation.z = -Math.PI / 2;
    handle.position.set(19.5, 22, 0);
    handle.castShadow = true;
    mugGroup.add(handle);
    mugGroup.rotation.y = -0.58;
    this.roomGroup.add(mugGroup);

    // 2. REAL CC0 Poly Haven 3D Photogrammetry Vintage Encyclopedia Book Stack (`book_encyclopedia_set_01.glb`)!
    const booksModel = assets.models.books;
    const bookStack = booksModel.scene.clone();
    const targetBookWidth = 104;
    const uScale = targetBookWidth / Math.max(0.01, Math.max(booksModel.size.x, booksModel.size.z));
    bookStack.scale.setScalar(uScale);
    bookStack.position.set(-206, SILL_TOP_Y, -16);
    bookStack.rotation.y = 0.34;
    this.roomGroup.add(bookStack);
  }

  public update(time: number, atm: AtmosphereState): void {
    const rev = atm.reveal;
    const isVisible = rev > 0.04;

    this.bottleOuterMesh.visible = isVisible;
    this.bottleInnerMesh.visible = isVisible;
    this.bottleAirVeilMesh.visible = rev > 0.20;
    this.corkMesh.visible = rev > 0.08;
    this.roomGroup.visible = isVisible;

    if (!isVisible) return;

    this.bottleOuterMat.uniforms.uTime.value = time;
    this.bottleOuterMat.uniforms.uReveal.value = rev;
    this.bottleOuterMat.uniforms.uSunDir.value.copy(atm.sunDir);

    this.bottleInnerMat.uniforms.uTime.value = time;
    this.bottleInnerMat.uniforms.uReveal.value = rev;
    this.bottleInnerMat.uniforms.uSunDir.value.copy(atm.sunDir);

    this.bottleAirVeilMat.uniforms.uReveal.value = rev;
    this.bottleAirVeilMat.uniforms.uTime.value = time;

    this.sillUniforms.uTime.value = time;
    this.sillUniforms.uReveal.value = rev;
    this.sillUniforms.uSunDir.value.copy(atm.sunDir);

    this.windowSkyMat.uniforms.uTime.value = time;
    this.curtainMat.uniforms.uTime.value = time;
    this.curtainMat.uniforms.uReveal.value = rev;
    this.sunbeamMat.uniforms.uTime.value = time;
    this.sunbeamMat.uniforms.uReveal.value = rev;
    this.contactShadowMat.opacity = 0.9 * smoothstep(0.18, 0.7, rev);
  }
}
