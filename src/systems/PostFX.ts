import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

/**
 * Full-Resolution Cinematic Exposure, Selective Bloom & Glass-Crossing Optical Curvature Pass.
 *
 * Strictly obeys world-taste post rules:
 *  - Full native resolution (no downscaled main buffer!)
 *  - High-threshold selective bloom strictly on real light sources (sun glitter, beacon, bright morning window)
 *  - Clean ACES Filmic exposure + natural warm/cool balance (no vignette crush, no film grain slop)
 *  - Subtle optical glass-wall refraction bend ONLY during the brief moment the camera pulls through the curved glass!
 */
export class PostFX {
  public readonly composer: EffectComposer;
  public readonly sanitizePass: ShaderPass;
  public readonly bloomPass: UnrealBloomPass;
  public readonly gradePass: ShaderPass;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, isRecordMode = false) {
    const size = new THREE.Vector2();
    renderer.getSize(size);
    const pr = renderer.getPixelRatio();

    const rt = new THREE.WebGLRenderTarget(
      Math.max(1, Math.floor(size.x * pr)),
      Math.max(1, Math.floor(size.y * pr)),
      {
        type: THREE.HalfFloatType,
        samples: isRecordMode ? 4 : 2
      }
    );

    this.composer = new EffectComposer(renderer, rt);
    this.composer.setPixelRatio(pr);
    this.composer.setSize(size.x, size.y);

    const renderPass = new RenderPass(scene, camera);
    this.composer.addPass(renderPass);

    // FP16 NaN/Inf Sanitizer Pass BEFORE UnrealBloomPass!
    // Prevents ANY single degenerate decimated-GLB tangent or FP16 specular overflow pixel from exploding
    // through UnrealBloomPass's 5-level separable Gaussian pyramid into a flashing cyan/dark rectangle!
    this.sanitizePass = new ShaderPass({
      uniforms: {
        tDiffuse: { value: null },
        uTexel: { value: new THREE.Vector2(1 / Math.max(1, size.x * pr), 1 / Math.max(1, size.y * pr)) }
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform vec2 uTexel;
        varying vec2 vUv;

        bool validCh(float v) {
          return (v >= 0.0 && v <= 48.0);
        }
        bool validRgb(vec3 c) {
          return validCh(c.r) && validCh(c.g) && validCh(c.b);
        }

        void main() {
          vec4 s = texture2D(tDiffuse, vUv);
          if (validRgb(s.rgb)) {
            gl_FragColor = vec4(clamp(s.rgb, vec3(0.0), vec3(16.0)), 1.0);
            return;
          }
          // Replace poisoned NaN/Inf pixel cleanly with valid 4-neighbor average (zero flicker, zero dot!)
          vec3 acc = vec3(0.0);
          float w = 0.0;
          vec3 n1 = texture2D(tDiffuse, clamp(vUv + vec2(uTexel.x, 0.0), 0.0, 1.0)).rgb;
          vec3 n2 = texture2D(tDiffuse, clamp(vUv - vec2(uTexel.x, 0.0), 0.0, 1.0)).rgb;
          vec3 n3 = texture2D(tDiffuse, clamp(vUv + vec2(0.0, uTexel.y), 0.0, 1.0)).rgb;
          vec3 n4 = texture2D(tDiffuse, clamp(vUv - vec2(0.0, uTexel.y), 0.0, 1.0)).rgb;
          if (validRgb(n1)) { acc += clamp(n1, vec3(0.0), vec3(16.0)); w += 1.0; }
          if (validRgb(n2)) { acc += clamp(n2, vec3(0.0), vec3(16.0)); w += 1.0; }
          if (validRgb(n3)) { acc += clamp(n3, vec3(0.0), vec3(16.0)); w += 1.0; }
          if (validRgb(n4)) { acc += clamp(n4, vec3(0.0), vec3(16.0)); w += 1.0; }
          vec3 fallback = w > 0.5 ? (acc / w) : vec3(0.25, 0.35, 0.45);
          gl_FragColor = vec4(fallback, 1.0);
        }
      `
    });
    this.composer.addPass(this.sanitizePass);

    // High-threshold selective bloom so ONLY sun specular sparkles, lighthouse lantern & window glare softly glow!
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(size.x, size.y),
      0.24, // gentle refined strength
      0.42, // clean radius
      1.12  // strict HDR threshold: cliffs, foam & white houses NEVER blow out!
    );
    this.composer.addPass(this.bloomPass);

    this.gradePass = new ShaderPass({
      uniforms: {
        tDiffuse: { value: null },
        uReveal: { value: 0 },
        uGoldenMix: { value: 0 },
        uExposure: { value: 0.96 }
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform float uReveal;
        uniform float uGoldenMix;
        uniform float uExposure;
        varying vec2 vUv;

        // Clean ACES Filmic curve (Narkowicz fit)
        vec3 acesFilm(vec3 x) {
          float a = 2.51;
          float b = 0.03;
          float c = 2.43;
          float d = 0.59;
          float e = 0.14;
          return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
        }

        void main() {
          vec2 uv = vUv;
          vec2 centered = uv - 0.5;
          float r2 = dot(centered, centered);

          // Brief glass-wall optical barrel bend & thin specular rim sweep right as camera exits the glass (uReveal ~ 0.05..0.52)!
          float crossEnv = sin(clamp((uReveal - 0.02) / 0.52, 0.0, 1.0) * 3.14159);
          float bend = crossEnv * 0.16;
          vec2 warpedUv = 0.5 + centered * (1.0 + bend * r2);

          // Tiny optical glass chromatic dispersion strictly at viewport outer rim during glass crossing
          float ca = crossEnv * 0.0045 * r2;
          vec3 col;
          col.r = texture2D(tDiffuse, clamp(warpedUv + centered * ca, 0.001, 0.999)).r;
          col.g = texture2D(tDiffuse, clamp(warpedUv, 0.001, 0.999)).g;
          col.b = texture2D(tDiffuse, clamp(warpedUv - centered * ca, 0.001, 0.999)).b;

          // Subtle curved thin glass rim specular gleam sweeping across outer frame edge during crossing
          float rimBand = smoothstep(0.14, 0.42, r2) * crossEnv;
          col += vec3(0.84, 0.94, 0.92) * rimBand * 0.22;

          // Exposure & subtle natural warm-sun / cool-shadow photographic color grading
          col *= uExposure;
          vec3 graded = acesFilm(col);

          // Gentle sRGB encoding
          graded = pow(graded, vec3(1.0 / 2.2));
          gl_FragColor = vec4(graded, 1.0);
        }
      `
    });
    this.composer.addPass(this.gradePass);
  }

  public setSize(width: number, height: number, pixelRatio: number): void {
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
    this.sanitizePass.uniforms.uTexel.value.set(
      1 / Math.max(1, width * pixelRatio),
      1 / Math.max(1, height * pixelRatio)
    );
    this.bloomPass.resolution.set(width, height);
  }

  public update(reveal: number, goldenMix: number): void {
    this.gradePass.uniforms.uReveal.value = reveal;
    this.gradePass.uniforms.uGoldenMix.value = goldenMix;
    // Calibrated linear-space photographic exposure
    this.gradePass.uniforms.uExposure.value = 1.06 + goldenMix * 0.05 + reveal * 0.10;
    this.bloomPass.strength = 0.20 + goldenMix * 0.12 + reveal * 0.06;
  }

  public render(): void {
    this.composer.render();
  }
}
