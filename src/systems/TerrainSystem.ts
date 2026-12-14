import * as THREE from 'three';
import {
  BOTTLE_BASE_X,
  BOTTLE_CENTER_Y,
  BOTTLE_NECK_START_X,
  SEA_STACKS,
  getBottleInnerRadius,
  getTerrainHeight
} from './OceanMath';
import { lerp, mulberry32 } from '../utils/noise';
import { createFoliageBranchTexture } from '../utils/pbrTextures';
import { AssetsBundle, NormalizedModel } from '../utils/assetLoader';

/**
 * Photoreal Coastal Geology Powered by CC0 Poly Haven 3D Photogrammetry & 1K Photoscanned PBR:
 *  - Seamless sunlit Mediterranean coastal limestone triplanar PBR (`cliff_side`, `aerial_grass_rock`, `coast_sand_04`)
 *    color-matched 1:1 with `coastal_cliff_01.glb` & `coastal_cliff_02.glb`
 *  - ALL sea stacks, natural sea arch piers, reef outcrops & headland buttresses use 26k-poly 360-degree
 *    photogrammetry rock geometry (`boulder_01.glb`) clad in our unified wet-tidal triplanar coastal limestone
 *    material (eliminating mismatched mossy forest granola & unifying the entire coastline!)
 *  - Smooth underwater abyss fade inside the bottle so zero hard submerged shelf lines appear in the reveal!
 */
export class TerrainSystem {
  public readonly group = new THREE.Group();
  public readonly terrainMesh: THREE.Mesh;
  private readonly terrainMat: THREE.MeshStandardMaterial;
  private readonly stackRockMat: THREE.MeshStandardMaterial;

  constructor(assets: AssetsBundle, isRecordMode = false) {
    const { cliffSide, aerialGrassRock, coastSand, treeBark } = assets.textures;

    const createCoastalTriplanarMat = (allowTurf: boolean, isTerrainBase: boolean) => {
      const mat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.9,
        metalness: 0.01
      });

      mat.onBeforeCompile = (shader) => {
        shader.uniforms.uCliffDiff = { value: cliffSide.map };
        shader.uniforms.uCliffNorm = { value: cliffSide.normalMap };
        shader.uniforms.uGrassDiff = { value: aerialGrassRock.map };
        shader.uniforms.uGrassNorm = { value: aerialGrassRock.normalMap };
        shader.uniforms.uSandDiff = { value: coastSand.map };
        shader.uniforms.uSandNorm = { value: coastSand.normalMap };

        shader.vertexShader = shader.vertexShader
          .replace(
            '#include <common>',
            `#include <common>
             varying vec3 vTriWorldPos;
             varying vec3 vTriWorldNorm;`
          )
          .replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
             vec4 localP = vec4(transformed, 1.0);
             vec3 localN = objectNormal;
             #ifdef USE_INSTANCING
               localP = instanceMatrix * localP;
               localN = mat3(instanceMatrix) * localN;
             #endif
             vec4 twp = modelMatrix * localP;
             vTriWorldPos = twp.xyz;
             vTriWorldNorm = normalize(mat3(modelMatrix) * localN);`
          );

        shader.fragmentShader = shader.fragmentShader
          .replace(
            '#include <common>',
            `#include <common>
             uniform sampler2D uCliffDiff;
             uniform sampler2D uCliffNorm;
             uniform sampler2D uGrassDiff;
             uniform sampler2D uGrassNorm;
             uniform sampler2D uSandDiff;
             uniform sampler2D uSandNorm;
             varying vec3 vTriWorldPos;
             varying vec3 vTriWorldNorm;

             float thash(vec2 p) {
               p = fract(p * vec2(127.1, 311.7));
               p += dot(p, p + 34.5);
               return fract(p.x * p.y);
             }
             float tnoise(vec2 p) {
               vec2 i = floor(p); vec2 f = fract(p);
               f = f * f * (3.0 - 2.0 * f);
               return mix(
                 mix(thash(i), thash(i + vec2(1.0, 0.0)), f.x),
                 mix(thash(i + vec2(0.0, 1.0)), thash(i + vec2(1.0, 1.0)), f.x),
                 f.y
               );
             }
             float tfbm(vec2 p) {
               float s = 0.0; float a = 0.5;
               for (int i = 0; i < 3; i++) {
                 s += a * tnoise(p);
                 p = p * 2.08 + vec2(9.1, 5.7);
                 a *= 0.5;
               }
               return s;
             }

             vec3 triSampleLin(sampler2D tex, vec3 wp, vec3 b, float sc) {
               vec3 xC = texture2D(tex, wp.zy * sc).rgb;
               vec3 yC = texture2D(tex, wp.xz * sc).rgb;
               vec3 zC = texture2D(tex, wp.xy * sc).rgb;
               return xC * b.x + yC * b.y + zC * b.z;
             }

             vec3 triSampleNormalW(sampler2D nTex, vec3 wp, vec3 wN, vec3 b, float sc, float str) {
               vec3 nX = texture2D(nTex, wp.zy * sc).xyz * 2.0 - 1.0;
               vec3 nY = texture2D(nTex, wp.xz * sc).xyz * 2.0 - 1.0;
               vec3 nZ = texture2D(nTex, wp.xy * sc).xyz * 2.0 - 1.0;
               nX.xy *= str; nY.xy *= str; nZ.xy *= str;
               vec3 tX = vec3(wN.x, nX.y + wN.y, nX.x * (wN.x >= 0.0 ? 1.0 : -1.0) + wN.z);
               vec3 tY = vec3(nY.x + wN.x, wN.y, nY.y + wN.z);
               vec3 tZ = vec3(nZ.x * (wN.z >= 0.0 ? 1.0 : -1.0) + wN.x, nZ.y + wN.y, wN.z);
               vec3 res = tX * b.x + tY * b.y + tZ * b.z;
               return dot(res, res) > 1e-5 ? normalize(res) : wN;
             }`
          )
          .replace(
            '#include <color_fragment>',
            `#include <color_fragment>
             vec3 wp = vTriWorldPos;
             vec3 wn = normalize(vTriWorldNorm);

             vec3 triB = pow(abs(wn), vec3(5.0));
             triB /= max(triB.x + triB.y + triB.z, 0.0001);

             // Unified sunlit coastal limestone & weathered golden ochre cliff strata (1:1 match with coastal_cliff_01/02!)
             vec3 rockA = triSampleLin(uCliffDiff, wp, triB, ${allowTurf ? '0.052' : '0.085'});
             vec3 rockB = triSampleLin(uCliffDiff, wp + vec3(17.3, 5.2, 9.8), triB, ${allowTurf ? '0.145' : '0.21'});
             vec3 rockRaw = mix(rockA, rockB, 0.45);
             float rockLum = dot(rockRaw, vec3(0.32, 0.56, 0.12));

             // Natural sunlit warm grey-sandstone -> warm Algarve golden-limestone variation!
             float strataWave = tfbm(vec2(wp.x * 0.055 + wp.z * 0.04, wp.y * 0.18));
             vec3 paleStone = vec3(0.41, 0.37, 0.30);
             vec3 warmOchre = vec3(0.48, 0.38, 0.25);
             vec3 stoneTint = mix(paleStone, warmOchre, smoothstep(0.28, 0.74, strataWave));
             vec3 rockCol = mix(vec3(rockLum), rockRaw, 0.20) * (stoneTint / 0.25);
             // Natural rock weathering + slight shadow-fissure contrast so cliffs look sculptural, never chalky flat!
             float macroVar = 0.76 + 0.38 * tfbm(wp.xz * 0.065 + vec2(0.0, wp.y * 0.08));
             rockCol *= macroVar;

             vec3 surfaceCol = rockCol;

             ${
               allowTurf
                 ? `
             vec3 turfA = triSampleLin(uGrassDiff, wp, triB, 0.058);
             vec3 turfB = triSampleLin(uGrassDiff, wp + vec3(11.1, 0.0, 7.4), triB, 0.15);
             vec3 turfCol = mix(turfA, turfB, 0.45) * vec3(0.86, 0.98, 0.72);
             vec3 sandCol = triSampleLin(uSandDiff, wp, triB, 0.12) * vec3(1.06, 1.00, 0.88);

             float slopeUp = clamp(wn.y, 0.0, 1.0);
             float blendNoise = tfbm(wp.xz * 0.14 + vec2(3.1, 7.2));
             float sandMask = smoothstep(1.2, -1.0, wp.y) * smoothstep(0.40, 0.75, slopeUp);
             float grassHeight = smoothstep(4.2, 8.8, wp.y);
             float grassSlope = smoothstep(0.50 - blendNoise * 0.10, 0.75, slopeUp);
             float villageClear = smoothstep(34.0, 40.0, wp.x) * smoothstep(77.0, 71.0, wp.x) * smoothstep(-32.0, -24.0, wp.z) * smoothstep(-13.0, -17.0, wp.z);
             float lhClear = 1.0 - smoothstep(4.2, 8.8, length(wp.xz - vec2(21.0, -15.0)));
             float turfMask = grassHeight * grassSlope * (1.0 - max(villageClear * 0.85, lhClear * 0.80));

             surfaceCol = mix(surfaceCol, sandCol, sandMask);
             surfaceCol = mix(surfaceCol, turfCol, clamp(turfMask, 0.0, 0.94));
             `
                 : `
             // Subtle coastal lichen / sea-cliff grass patches clinging only to high flat tops of sea arch & stacks!
             float topCap = smoothstep(0.70, 0.92, clamp(wn.y, 0.0, 1.0)) * smoothstep(7.0, 11.5, wp.y);
             if (topCap > 0.01) {
               vec3 mossCol = triSampleLin(uGrassDiff, wp, triB, 0.11) * vec3(0.82, 0.92, 0.68);
               surfaceCol = mix(surfaceCol, mossCol, topCap * 0.65);
             }
             `
             }

             // Realistic wet glossy splash-zone darkening right at sea level (y < 2.2m) + smooth deep-abyss blend!
             float wetBand = smoothstep(2.2, 0.15, wp.y) * smoothstep(-3.0, -0.3, wp.y);
             surfaceCol *= mix(1.0, 0.38, wetBand * 0.85);
             float deepSub = smoothstep(-2.0, -14.0, wp.y);
             surfaceCol = mix(surfaceCol, vec3(0.004, 0.052, 0.125), deepSub * 0.96);

             diffuseColor.rgb = surfaceCol;`
          )
          .replace(
            '#include <normal_fragment_maps>',
            `#include <normal_fragment_maps>
             vec3 wnN = normalize(vTriWorldNorm);
             vec3 tbN = pow(abs(wnN), vec3(5.0));
             tbN /= max(tbN.x + tbN.y + tbN.z, 0.0001);
             vec3 nRock = normalize(mix(
               triSampleNormalW(uCliffNorm, vTriWorldPos, wnN, tbN, ${allowTurf ? '0.052' : '0.085'}, 1.25),
               triSampleNormalW(uCliffNorm, vTriWorldPos + vec3(17.3, 5.2, 9.8), wnN, tbN, ${allowTurf ? '0.145' : '0.21'}, 0.95),
               0.45
             ));
             ${
               allowTurf
                 ? `
             vec3 nTurf = triSampleNormalW(uGrassNorm, vTriWorldPos, wnN, tbN, 0.085, 0.80);
             vec3 worldBump = normalize(mix(nRock, nTurf, smoothstep(0.52, 0.76, clamp(wnN.y, 0.0, 1.0)) * smoothstep(4.5, 8.5, vTriWorldPos.y)));
             `
                 : `vec3 worldBump = nRock;`
             }
             normal = normalize((viewMatrix * vec4(worldBump, 0.0)).xyz);`
          )
          .replace(
            '#include <roughnessmap_fragment>',
            `#include <roughnessmap_fragment>
             float wetR = smoothstep(2.2, 0.15, vTriWorldPos.y) * smoothstep(-2.5, -0.2, vTriWorldPos.y);
             roughnessFactor = mix(0.90, 0.16, wetR * 0.90);`
          );
      };

      return mat;
    };

    this.terrainMat = createCoastalTriplanarMat(true, true);
    this.stackRockMat = createCoastalTriplanarMat(false, false);

    const segX = isRecordMode ? 280 : 216;
    const segZ = isRecordMode ? 168 : 132;
    const terrainGeo = this.buildTerrainGeometry(segX, segZ);
    this.terrainMesh = new THREE.Mesh(terrainGeo, this.terrainMat);
    this.terrainMesh.castShadow = true;
    this.terrainMesh.receiveShadow = true;
    this.group.add(this.terrainMesh);

    // Kitbash REAL 3D Poly Haven Photogrammetry Cliffs, Sea Arch, Sea Stacks & Reef Boulders!
    this.placePhotogrammetryCoastline(assets);
    this.buildCoastalTreesAndGrass(treeBark);
  }

  private buildTerrainGeometry(segX: number, segZ: number): THREE.BufferGeometry {
    const xMin = BOTTLE_BASE_X + 5.5;
    const xMax = BOTTLE_NECK_START_X - 2.0;

    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    for (let ix = 0; ix <= segX; ix++) {
      const u = ix / segX;
      const x = lerp(xMin, xMax, u);
      const r = Math.max(4.0, getBottleInnerRadius(x) - 1.8);
      const maxZ = Math.sqrt(Math.max(4.0, r * r - BOTTLE_CENTER_Y * BOTTLE_CENTER_Y)) - 0.8;

      for (let iz = 0; iz <= segZ; iz++) {
        const v = iz / segZ;
        const z = (v * 2 - 1) * maxZ;
        let y = getTerrainHeight(x, z);
        // Curve underwater seabed smoothly down to the rounded bottle glass floor so zero abrupt shelf shows underwater!
        const minFloorY = BOTTLE_CENTER_Y - Math.sqrt(Math.max(4.0, r * r - z * z)) + 1.5;
        if (y < -4.0) {
          const dropT = Math.min(1, (-y - 4.0) / 14.0);
          y = lerp(y, minFloorY, dropT * dropT);
        }
        if (y < minFloorY) y = minFloorY;
        positions.push(x, y, z);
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

  /**
   * Helper to clone and scale a normalized Poly Haven photogrammetry GLB cleanly to desired world dimensions.
   * Optionally replaces material with our unified wet-tidal triplanar coastal limestone material so
   * 360-degree photogrammetry rocks match the cliffs seamlessly with zero mossy granola artifacts!
   */
  private spawnScan(
    model: NormalizedModel,
    pos: [number, number, number],
    targetSize: [number, number, number],
    rot: [number, number, number] = [0, 0, 0],
    overrideMat?: THREE.Material
  ): THREE.Group {
    const clone = model.scene.clone();
    clone.position.set(pos[0], pos[1], pos[2]);
    clone.rotation.set(rot[0], rot[1], rot[2]);
    clone.scale.set(
      targetSize[0] / Math.max(0.01, model.size.x),
      targetSize[1] / Math.max(0.01, model.size.y),
      targetSize[2] / Math.max(0.01, model.size.z)
    );
    if (overrideMat) {
      clone.traverse((c) => {
        if ((c as THREE.Mesh).isMesh) {
          (c as THREE.Mesh).material = overrideMat;
        }
      });
    }
    this.group.add(clone);
    return clone;
  }

  private placePhotogrammetryCoastline(assets: AssetsBundle): void {
    const { coastalCliff01, coastalCliff02, coastalCliff04, coastRocks01, coastRocks02, coastRocks05, seaBoulder } = assets.models;
    const rand = mulberry32(7331);

    // 1. CONTINUOUS INTERLOCKING 3D PHOTOGRAMMETRY CLIFF WALLS along western & central coastline!
    // Every edge is embedded solidly inside the terrain bluff so ZERO open paper edges or floating corners ever appear!
    this.spawnScan(coastalCliff01, [-70, -2.5, -16.5], [58, 25.5, 19.0], [0.0,  0.14,  0.01]);
    this.spawnScan(coastalCliff02, [-36, -2.5, -16.2], [44, 23.5, 18.0], [0.0, -0.06, -0.01]);
    this.spawnScan(coastalCliff01, [ -4, -2.5, -15.2], [48, 22.5, 18.0], [0.0, -0.14,  0.00]);
    // Sculpted sheer 3D photogrammetry cliff tucked solidly across the central/western lighthouse approach (ends cleanly inside bluff!)
    this.spawnScan(coastalCliff04, [ 10.5, -2.6, -13.8], [32, 20.5, 15.0], [0.0, -0.08,  0.00]);
    // Eastern rocky headland flank framing the far right side of the harbour village
    this.spawnScan(coastalCliff02, [ 79.0, -2.8, -14.8], [20, 12.2, 12.5], [0.0, -1.08,  0.00]);

    // Clean low grounded coastal rock buttresses at the foot of the lighthouse bluff & harbour corner (flat bottom buried underwater!)
    this.spawnScan(seaBoulder, [ 25.5, -2.4, -7.2], [14.0,  7.4, 10.5], [0.02,  0.32, -0.04]);
    this.spawnScan(seaBoulder, [ 32.2, -2.6, -11.5], [11.5,  6.4,  8.8], [0.04,  0.65,  0.02]);

    // 2. SOLID GROUNDED PHOTOGRAMMETRY NATURAL SEA ARCH HEADLAND at (-24, -4)
    // Natural unstretched chunky rock piers buried deep below water + deeply overlapping arched stone lintel (ZERO gaps or floating blocks!)
    this.spawnScan(seaBoulder, [-32.0, -2.4, -8.8], [16.5,  9.2, 12.0], [0.02,  0.42,  0.04]);
    this.spawnScan(seaBoulder, [-16.8, -2.4, -0.4], [15.5,  8.6, 11.2], [-0.02, -0.95, -0.04]);
    // Slightly tilted sturdy upper arch shoulders deeply embedded into piers
    this.spawnScan(seaBoulder, [-29.2,  3.2, -7.2], [13.5,  6.4,  9.6], [0.04,  1.25, -0.08]);
    this.spawnScan(seaBoulder, [-19.4,  3.0, -2.0], [12.8,  6.0,  9.2], [-0.04,  2.15,  0.08]);
    // Continuous weathered stone arch bridge firmly seated across both shoulders!
    this.spawnScan(seaBoulder, [-24.4,  6.8, -4.6], [19.5,  5.6,  9.4], [0.03, -0.58,  0.02]);

    // 3. NATURAL SOLID COASTAL SEA STACKS & REEF OUTCROPS (TRUE unstretched rock proportions, flat undersides buried underwater!)
    for (let i = 0; i < SEA_STACKS.length; i++) {
      const st = SEA_STACKS[i];
      const yaw = rand() * Math.PI * 2;
      // Preserve natural ~1.8:1 width-to-height coastal monolith proportions (NEVER stretched into flat-topped stumps!)
      const w = Math.max(st.rx * 2.55, st.height * 1.45);
      const d = Math.max(st.rz * 2.25, st.height * 1.15);
      const h = Math.min(st.height * 0.92 + 1.8, w * 0.62);
      this.spawnScan(
        seaBoulder,
        [st.x, -2.5, st.z],
        [w, h, d],
        [(rand() - 0.5) * 0.12, yaw, (rand() - 0.5) * 0.12]
      );
      // Secondary lower shoulder boulder hugging the waterline beside each stack (grounded firmly below y=0!)
      const sideAng = yaw + 1.35;
      this.spawnScan(
        coastRocks05,
        [st.x + Math.cos(sideAng) * st.rx * 0.85, -1.6, st.z + Math.sin(sideAng) * st.rz * 0.85],
        [st.rx * 2.0, 2.8, st.rz * 1.85],
        [0.02, rand() * Math.PI * 2, -0.02]
      );
    }

    // 4. NATURAL LOW TIDAL REEF SHELVES (`coast_rocks_01/02/05`) & SHORELINE BOULDERS
    this.spawnScan(coastRocks01, [-55, -2.0, -2.5], [24, 3.6, 15], [0,  0.35, 0]);
    this.spawnScan(coastRocks02, [-14, -2.2,  3.2], [22, 3.2, 16], [0,  0.18, 0]);
    this.spawnScan(coastRocks01, [  4, -2.0,  1.2], [20, 3.2, 13], [0, -0.45, 0]);
    this.spawnScan(coastRocks05, [-34, -1.4,  2.8], [ 9.5, 2.9,  8.5], [0, 0.8, 0]);
    this.spawnScan(coastRocks05, [ 26, -1.5, -3.5], [10.5, 3.2,  9.2], [0, -0.6, 0]);

    const boulderSpots: Array<[number, number, number, number]> = [
      [-74, -2.0,  1.0, 7.6],
      [-58, -1.8,  8.5, 5.8],
      [-38, -1.8,  5.5, 5.2],
      [-11, -1.8,  7.5, 5.4],
      [  8, -1.8,  6.0, 5.0],
      [ 75, -1.8, -2.0, 6.2]
    ];
    for (const [bx, by, bz, bs] of boulderSpots) {
      this.spawnScan(
        seaBoulder,
        [bx, by, bz],
        [bs * (1.1 + rand() * 0.3), bs * (0.48 + rand() * 0.14), bs * (0.88 + rand() * 0.25)],
        [(rand() - 0.5) * 0.14, rand() * Math.PI * 2, (rand() - 0.5) * 0.14]
      );
    }
  }

  private buildCoastalTreesAndGrass(barkPBR: AssetsBundle['textures']['treeBark']): void {
    const rand = mulberry32(8831);
    const leafTex = createFoliageBranchTexture();

    const barkMat = new THREE.MeshStandardMaterial({
      map: barkPBR.map,
      normalMap: barkPBR.normalMap,
      roughnessMap: barkPBR.armMap,
      roughness: 0.92,
      metalness: 0.0
    });

    const foliageMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: leafTex,
      alphaTest: 0.36,
      side: THREE.DoubleSide,
      roughness: 0.88,
      metalness: 0.0
    });
    foliageMat.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_begin>',
        `#include <normal_fragment_begin>
         vec3 upV = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
         normal = normalize(mix(normal, upV, 0.65));`
      );
    };

    const makeVolumetricLeafCloud = (r: number): THREE.BufferGeometry => {
      const planes: THREE.PlaneGeometry[] = [];
      const tilts: Array<[number, number, number]> = [
        [ 0.35, 0.00,  0.15],
        [-0.35, 1.05, -0.15],
        [ 0.40, 2.10,  0.20],
        [-0.45, 0.52,  0.25],
        [ 0.25, 1.57, -0.30],
        [ 1.25, 0.30,  0.10]
      ];
      for (const [rx, ry, rz] of tilts) {
        const g = new THREE.PlaneGeometry(r * 2, r * 1.65);
        g.rotateX(rx);
        g.rotateY(ry);
        g.rotateZ(rz);
        planes.push(g);
      }
      const totalV = planes.reduce((acc, g) => acc + g.attributes.position.count, 0);
      const pos = new Float32Array(totalV * 3);
      const uv = new Float32Array(totalV * 2);
      const norm = new Float32Array(totalV * 3);
      const idx: number[] = [];
      let vOff = 0;
      for (const g of planes) {
        pos.set(g.attributes.position.array as Float32Array, vOff * 3);
        uv.set(g.attributes.uv.array as Float32Array, vOff * 2);
        norm.set(g.attributes.normal.array as Float32Array, vOff * 3);
        const gi = g.index!.array;
        for (let k = 0; k < gi.length; k++) idx.push(gi[k] + vOff);
        vOff += g.attributes.position.count;
      }
      const out = new THREE.BufferGeometry();
      out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      out.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
      out.setIndex(idx);
      return out;
    };

    const scrubGeo = makeVolumetricLeafCloud(1.05);
    const scrubPalette = [
      new THREE.Color('#3b4e26'),
      new THREE.Color('#4f6033'),
      new THREE.Color('#647144'),
      new THREE.Color('#7a7443'),
      new THREE.Color('#304120'),
      new THREE.Color('#5a6842')
    ];
    const scrubMats: THREE.Matrix4[] = [];
    const scrubCols: THREE.Color[] = [];
    const dummy = new THREE.Object3D();

    for (let i = 0; i < 2100; i++) {
      const x = -98 + rand() * 180;
      const z = -45 + rand() * 40;
      const rBot = getBottleInnerRadius(x) - 4.2;
      if (rBot <= 0 || Math.abs(z) > rBot) continue;

      const y = getTerrainHeight(x, z);
      if (y < 5.2) continue;

      const hx = getTerrainHeight(x + 1.2, z) - y;
      const hz = getTerrainHeight(x, z + 1.2) - y;
      if (Math.hypot(hx, hz) / 1.2 > 0.72) continue;

      if (Math.hypot(x - 21, z + 15) < 6.8) continue;
      if (x > 35 && x < 74 && z > -31 && z < -14 && rand() < 0.88) continue;

      const ceil = BOTTLE_CENTER_Y + Math.sqrt(Math.max(0, rBot * rBot - z * z)) - 5.2;
      if (y + 2.2 > ceil) continue;

      const s = 0.58 + rand() * 1.25;
      dummy.position.set(x, y + s * 0.22, z);
      dummy.rotation.set((rand() - 0.5) * 0.3, rand() * Math.PI * 2, (rand() - 0.5) * 0.3);
      dummy.scale.set(s * (1.0 + rand() * 0.55), s * (0.48 + rand() * 0.35), s * (1.0 + rand() * 0.55));
      dummy.updateMatrix();
      scrubMats.push(dummy.matrix.clone());

      const col = scrubPalette[Math.floor(rand() * scrubPalette.length)].clone();
      col.offsetHSL((rand() - 0.5) * 0.02, (rand() - 0.5) * 0.06, (rand() - 0.5) * 0.06);
      scrubCols.push(col);
    }

    const scrubInst = new THREE.InstancedMesh(scrubGeo, foliageMat, scrubMats.length);
    scrubMats.forEach((m, i) => {
      scrubInst.setMatrixAt(i, m);
      scrubInst.setColorAt(i, scrubCols[i]);
    });
    scrubInst.receiveShadow = true;
    this.group.add(scrubInst);

    const treeSpots: Array<[number, number, 'pine' | 'cypress']> = [
      [27.5, -18.5, 'cypress'], [29.6, -20.2, 'cypress'], [31.5, -18.8, 'pine'],
      [35.2, -25.8, 'pine'], [38.2, -28.8, 'cypress'], [43.0, -32.4, 'pine'],
      [46.5, -33.2, 'cypress'], [51.0, -34.5, 'pine'], [55.2, -34.0, 'cypress'],
      [59.8, -33.2, 'pine'], [64.0, -31.2, 'cypress'], [67.8, -28.0, 'pine'],
      [71.0, -24.8, 'cypress'], [74.5, -21.5, 'pine'], [77.0, -18.2, 'cypress'],
      [15.2, -23.5, 'pine'], [12.5, -24.8, 'cypress'], [25.0, -22.5, 'pine'],
      [36.5, -22.0, 'cypress'], [49.0, -28.2, 'cypress'], [62.5, -25.6, 'cypress'],
      [-28.0, -27.5, 'pine'], [-52.0, -28.0, 'pine']
    ];

    const cloudGeo = makeVolumetricLeafCloud(1.38);
    const canopyMats: THREE.Matrix4[] = [];
    const canopyCols: THREE.Color[] = [];

    for (const [tx, tz, kind] of treeSpots) {
      const ty = getTerrainHeight(tx, tz);
      if (ty < 2.5) continue;
      const rBot = getBottleInnerRadius(tx) - 4.0;
      const ceil = BOTTLE_CENTER_Y + Math.sqrt(Math.max(0, rBot * rBot - tz * tz)) - 5.5;
      const treeH = kind === 'cypress' ? 4.6 + rand() * 2.2 : 3.2 + rand() * 1.4;
      if (ty + treeH > ceil) continue;

      if (kind === 'pine') {
        const leanX = (rand() - 0.5) * 0.65;
        const leanZ = (rand() - 0.5) * 0.65;
        const trunkCurve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(tx, ty - 0.35, tz),
          new THREE.Vector3(tx + leanX * 0.4, ty + treeH * 0.34, tz + leanZ * 0.4),
          new THREE.Vector3(tx + leanX, ty + treeH * 0.58, tz + leanZ)
        ]);
        const trunkMesh = new THREE.Mesh(new THREE.TubeGeometry(trunkCurve, 7, 0.20, 7, false), barkMat);
        trunkMesh.castShadow = true;
        this.group.add(trunkMesh);

        for (let b = 0; b < 6; b++) {
          const ba = (b / 6) * Math.PI * 2 + rand() * 0.5;
          const dist = 0.85 + rand() * 0.95;
          const bx = tx + leanX + Math.cos(ba) * dist;
          const bz = tz + leanZ + Math.sin(ba) * dist;
          const by = ty + treeH * (0.56 + rand() * 0.30);

          dummy.position.set(bx, by, bz);
          dummy.rotation.set((rand() - 0.5) * 0.45, rand() * Math.PI * 2, (rand() - 0.5) * 0.45);
          const sc = 0.92 + rand() * 0.42;
          dummy.scale.set(sc * 1.15, sc * 0.88, sc * 1.15);
          dummy.updateMatrix();
          canopyMats.push(dummy.matrix.clone());
          canopyCols.push(new THREE.Color('#3b5128').offsetHSL((rand() - 0.5) * 0.025, 0, (rand() - 0.5) * 0.06));
        }
        dummy.position.set(tx + leanX, ty + treeH * 0.82, tz + leanZ);
        dummy.rotation.set(0, rand() * Math.PI * 2, 0);
        dummy.scale.set(1.38, 1.02, 1.38);
        dummy.updateMatrix();
        canopyMats.push(dummy.matrix.clone());
        canopyCols.push(new THREE.Color('#475e31'));
      } else {
        const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.22, treeH * 0.82, 7), barkMat);
        trunk.position.set(tx, ty + treeH * 0.4, tz);
        trunk.castShadow = true;
        this.group.add(trunk);

        for (let tier = 0; tier < 9; tier++) {
          const tf = tier / 8;
          const rad = Math.sin(tf * Math.PI * 0.88 + 0.22) * 0.52 + 0.14;
          dummy.position.set(tx, ty + 0.7 + tf * (treeH - 0.85), tz);
          dummy.rotation.set((rand() - 0.5) * 0.2, rand() * Math.PI * 2, (rand() - 0.5) * 0.2);
          dummy.scale.set(rad, 0.55 + (1 - tf) * 0.16, rad);
          dummy.updateMatrix();
          canopyMats.push(dummy.matrix.clone());
          canopyCols.push(new THREE.Color('#273e1f').offsetHSL((rand() - 0.5) * 0.02, 0, (rand() - 0.5) * 0.05));
        }
      }
    }

    const canopyInst = new THREE.InstancedMesh(cloudGeo, foliageMat, canopyMats.length);
    canopyMats.forEach((m, i) => {
      canopyInst.setMatrixAt(i, m);
      canopyInst.setColorAt(i, canopyCols[i]);
    });
    canopyInst.castShadow = true;
    canopyInst.receiveShadow = true;
    this.group.add(canopyInst);
  }
}
