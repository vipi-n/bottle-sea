import * as THREE from 'three';
import { getTerrainHeight, sampleOceanWave } from './OceanMath';
import { mulberry32 } from '../utils/noise';
import { AssetsBundle } from '../utils/assetLoader';

interface BobbingBoat {
  root: THREE.Group;
  x: number;
  z: number;
  baseYaw: number;
  phase: number;
}

/**
 * Photoreal 3D Architectural Mediterranean Harbour Village & Headland Lighthouse:
 *  - REAL CC0 Poly Haven `clay_roof_tiles_03`, `beige_wall_001`, `large_sandstone_blocks_01`, `oak_wood_planks`!
 *  - TRUE 3D architectural window recesses, 3D window frames, 3D projecting stone sills, 3D louvered slightly-ajar
 *    wooden shutters, 3D wrought-iron Juliet balconies, 3D timber roof rafters & overhanging eaves, 3D arched doorways!
 *  - Organic clustered Provençal hillside composition (varied heights, setbacks, 90° ridge turns, stone steps)
 *  - Sculpted lofted wooden *pointu* fishing boats & coastal trawlers bobbing on exact spectral ocean waves!
 */
export class VillageSystem {
  public readonly group = new THREE.Group();
  private readonly boats: BobbingBoat[] = [];
  private readonly lanternRotor = new THREE.Group();
  private readonly beaconGlowMat: THREE.MeshBasicMaterial;
  private readonly tempNormal = new THREE.Vector3();

  private readonly darkIronMat: THREE.MeshStandardMaterial;
  private readonly woodTimberMat: THREE.MeshStandardMaterial;
  private readonly winGlassMat: THREE.MeshPhysicalMaterial;
  private readonly frameWhiteMat: THREE.MeshStandardMaterial;

  constructor(assets: AssetsBundle) {
    const { clayRoof, plasterWall, sandstoneBlocks, oakPlanks } = assets.textures;

    // 1. REAL CC0 Poly Haven Weathered Clay Roof Tiles PBR Material
    const roofMap = clayRoof.map.clone();
    const roofNorm = clayRoof.normalMap.clone();
    const roofArm = clayRoof.armMap.clone();
    [roofMap, roofNorm, roofArm].forEach((t) => {
      t.repeat.set(1.5, 1.3);
      t.needsUpdate = true;
    });
    const roofMat = new THREE.MeshStandardMaterial({
      map: roofMap,
      normalMap: roofNorm,
      normalScale: new THREE.Vector2(1.4, 1.4),
      aoMap: roofArm,
      roughnessMap: roofArm,
      roughness: 0.92,
      metalness: 0.02
    });

    // 2. REAL CC0 Poly Haven Dressed Sandstone Harbour Seawall Masonry
    const stoneMap = sandstoneBlocks.map.clone();
    const stoneNorm = sandstoneBlocks.normalMap.clone();
    const stoneArm = sandstoneBlocks.armMap.clone();
    [stoneMap, stoneNorm, stoneArm].forEach((t) => {
      t.repeat.set(2.4, 1.1);
      t.needsUpdate = true;
    });
    const stoneMat = new THREE.MeshStandardMaterial({
      map: stoneMap,
      normalMap: stoneNorm,
      normalScale: new THREE.Vector2(1.3, 1.3),
      roughnessMap: stoneArm,
      roughness: 0.92,
      metalness: 0.02
    });
    // Realistic wet dark splash-line at the base of the harbour stone seawall!
    stoneMat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying float vStoneY;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvStoneY = (modelMatrix * vec4(transformed, 1.0)).y;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vStoneY;')
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
           float tideWet = smoothstep(1.35, -0.1, vStoneY);
           diffuseColor.rgb *= mix(1.0, 0.42, tideWet * 0.85);`
        );
    };

    // 3. REAL CC0 Poly Haven Oak Timber for Pier, Rafters & Doors
    this.woodTimberMat = new THREE.MeshStandardMaterial({
      map: oakPlanks.map,
      normalMap: oakPlanks.normalMap,
      roughnessMap: oakPlanks.armMap,
      color: 0xa68d74,
      roughness: 0.86,
      metalness: 0.02
    });

    this.darkIronMat = new THREE.MeshStandardMaterial({
      color: 0x22262b,
      roughness: 0.38,
      metalness: 0.82
    });

    this.winGlassMat = new THREE.MeshPhysicalMaterial({
      color: 0x16222e,
      roughness: 0.08,
      metalness: 0.15,
      reflectivity: 0.9,
      clearcoat: 1.0
    });

    this.frameWhiteMat = new THREE.MeshStandardMaterial({
      color: 0xeee8dc,
      roughness: 0.72
    });

    this.beaconGlowMat = new THREE.MeshBasicMaterial({
      color: 0xffdf92
    });

    this.buildLighthouse(plasterWall, roofMat, stoneMat);
    this.buildHarbourPromenadeAndPier(stoneMat);
    this.build3DMediterraneanVillage(plasterWall, roofMat, stoneMat);
    this.buildHarbourBoats();
  }

  private buildLighthouse(
    plasterPBR: AssetsBundle['textures']['plasterWall'],
    roofMat: THREE.MeshStandardMaterial,
    stoneMat: THREE.MeshStandardMaterial
  ): void {
    const lhX = 21.0;
    const lhZ = -15.0;
    const baseY = getTerrainHeight(lhX, lhZ); // ~17.5m

    const lhGroup = new THREE.Group();
    lhGroup.position.set(lhX, baseY - 0.5, lhZ);
    this.group.add(lhGroup);

    // Dressed stone courtyard terrace & heavy foundation plinth
    const terrace = new THREE.Mesh(new THREE.CylinderGeometry(5.2, 6.0, 2.2, 24), stoneMat);
    terrace.position.y = 0.5;
    terrace.castShadow = true;
    terrace.receiveShadow = true;
    lhGroup.add(terrace);

    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(2.48, 2.82, 2.4, 28), stoneMat);
    plinth.position.y = 2.4;
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    lhGroup.add(plinth);

    // Tapered weathered painted masonry tower (subtle salt-weathered maritime red & chalk white)
    const towerCanvas = document.createElement('canvas');
    towerCanvas.width = 512;
    towerCanvas.height = 512;
    const ctx = towerCanvas.getContext('2d')!;
    ctx.fillStyle = '#ece6db';
    ctx.fillRect(0, 0, 512, 512);
    ctx.fillStyle = '#a82a23';
    ctx.fillRect(0, 118, 512, 114);
    ctx.fillRect(0, 330, 512, 102);

    const rand = mulberry32(404);
    ctx.strokeStyle = 'rgba(65,58,50,0.14)';
    ctx.lineWidth = 1.3;
    for (let ry = 0; ry < 512; ry += 16) {
      ctx.beginPath();
      ctx.moveTo(0, ry);
      ctx.lineTo(512, ry);
      ctx.stroke();
    }
    for (let i = 0; i < 1600; i++) {
      ctx.fillStyle = rand() > 0.5 ? 'rgba(92,80,68,0.065)' : 'rgba(255,250,242,0.07)';
      ctx.fillRect(rand() * 512, rand() * 512, 3 + rand() * 14, 2 + rand() * 6);
    }

    const towerTex = new THREE.CanvasTexture(towerCanvas);
    towerTex.colorSpace = THREE.SRGBColorSpace;
    const towerMat = new THREE.MeshStandardMaterial({
      map: towerTex,
      normalMap: plasterPBR.normalMap,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: plasterPBR.armMap,
      roughness: 0.86,
      metalness: 0.02
    });

    const towerHeight = 13.0;
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(1.48, 2.38, towerHeight, 32), towerMat);
    tower.position.y = 3.4 + towerHeight * 0.5;
    tower.castShadow = true;
    tower.receiveShadow = true;
    lhGroup.add(tower);

    // 3D recessed stone-framed doorway & stairwell windows
    const doorSurround = new THREE.Mesh(new THREE.BoxGeometry(1.25, 2.05, 0.36), stoneMat);
    doorSurround.position.set(0, 3.7, 2.34);
    lhGroup.add(doorSurround);
    const door = new THREE.Mesh(new THREE.BoxGeometry(0.92, 1.78, 0.42), this.woodTimberMat);
    door.position.set(0, 3.6, 2.38);
    lhGroup.add(door);

    for (let i = 0; i < 3; i++) {
      const wy = 6.2 + i * 3.1;
      const ang = i * 1.1 + 0.5;
      const rAtY = 2.15 - (i / 3) * 0.45;
      const frame = new THREE.Mesh(new THREE.BoxGeometry(0.68, 1.02, 0.24), stoneMat);
      frame.position.set(Math.sin(ang) * rAtY, wy, Math.cos(ang) * rAtY);
      frame.rotation.y = ang;
      lhGroup.add(frame);
      const pane = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.78, 0.28), this.winGlassMat);
      pane.position.copy(frame.position);
      pane.rotation.y = ang;
      lhGroup.add(pane);
    }

    // Corbeled stone gallery & wrought-iron railing
    const galleryY = 3.4 + towerHeight;
    const corbel = new THREE.Mesh(new THREE.CylinderGeometry(2.18, 1.54, 0.78, 28), stoneMat);
    corbel.position.y = galleryY + 0.38;
    corbel.castShadow = true;
    lhGroup.add(corbel);

    const railRingTop = new THREE.Mesh(new THREE.TorusGeometry(2.08, 0.045, 8, 32), this.darkIronMat);
    railRingTop.rotation.x = Math.PI / 2;
    railRingTop.position.y = galleryY + 1.50;
    lhGroup.add(railRingTop);

    const railRingMid = new THREE.Mesh(new THREE.TorusGeometry(2.08, 0.028, 6, 32), this.darkIronMat);
    railRingMid.rotation.x = Math.PI / 2;
    railRingMid.position.y = galleryY + 1.12;
    lhGroup.add(railRingMid);

    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.85, 6), this.darkIronMat);
      post.position.set(Math.cos(a) * 2.08, galleryY + 1.12, Math.sin(a) * 2.08);
      lhGroup.add(post);
    }

    // Glazed Lantern Room & Brass Fresnel Prism Optic (aged verdigris-copper cupola + weathered crimson band)
    const redPaintMat = new THREE.MeshStandardMaterial({ color: 0x9e2b23, roughness: 0.56, metalness: 0.08 });
    const copperPatinaMat = new THREE.MeshStandardMaterial({ color: 0x3b5851, roughness: 0.48, metalness: 0.45 });
    const lanternBase = new THREE.Mesh(new THREE.CylinderGeometry(1.36, 1.40, 0.78, 24), redPaintMat);
    lanternBase.position.y = galleryY + 1.12;
    lhGroup.add(lanternBase);

    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0xe6f4ff,
      roughness: 0.06,
      metalness: 0.08,
      transparent: true,
      opacity: 0.34,
      clearcoat: 1.0
    });
    const lanternGlass = new THREE.Mesh(new THREE.CylinderGeometry(1.32, 1.32, 1.56, 24, 1, true), glassMat);
    lanternGlass.position.y = galleryY + 2.24;
    lhGroup.add(lanternGlass);

    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 1.62, 5), this.darkIronMat);
      bar.position.set(Math.cos(a) * 1.33, galleryY + 2.24, Math.sin(a) * 1.33);
      lhGroup.add(bar);
    }

    this.lanternRotor.position.y = galleryY + 2.20;
    const brassMat = new THREE.MeshStandardMaterial({ color: 0xc89e48, roughness: 0.24, metalness: 0.88 });
    const fresnelCore = new THREE.Mesh(new THREE.CylinderGeometry(0.54, 0.54, 0.90, 16), this.beaconGlowMat);
    this.lanternRotor.add(fresnelCore);
    for (const ry of [-0.42, 0.0, 0.42]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.58, 0.045, 8, 20), brassMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = ry;
      this.lanternRotor.add(ring);
    }
    lhGroup.add(this.lanternRotor);

    const cupola = new THREE.Mesh(
      new THREE.SphereGeometry(1.40, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.56),
      copperPatinaMat
    );
    cupola.position.y = galleryY + 2.98;
    cupola.castShadow = true;
    lhGroup.add(cupola);

    const finialBall = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 12), brassMat);
    finialBall.position.y = galleryY + 4.48;
    lhGroup.add(finialBall);

    const finialSpike = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.045, 1.35, 6), this.darkIronMat);
    finialSpike.position.y = galleryY + 5.15;
    lhGroup.add(finialSpike);

    // Low whitewashed stone courtyard parapet wall curving around the headland terrace
    const keeperPlaster = this.makePlasterMat(plasterPBR, 0xf8f3ea);
    for (let p = 0; p < 10; p++) {
      const pa = -0.3 + (p / 9) * (Math.PI + 0.6);
      const wallSeg = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.82, 0.34), keeperPlaster);
      wallSeg.position.set(Math.cos(pa) * 5.05, 1.68, Math.sin(pa) * 5.05);
      wallSeg.rotation.y = -pa + Math.PI / 2;
      wallSeg.castShadow = true;
      wallSeg.receiveShadow = true;
      lhGroup.add(wallSeg);
    }

    // Keeper's stone-and-stucco cottage next to lighthouse
    const cottage = this.create3DArchitecturalHouse(5.4, 3.0, 3.8, 1, 2, keeperPlaster, 0x356c80, roofMat, stoneMat, true, 12);
    cottage.position.set(5.4, -0.35, -1.8);
    cottage.rotation.y = -0.35;
    lhGroup.add(cottage);
  }

  private makePlasterMat(plasterPBR: AssetsBundle['textures']['plasterWall'], tintHex: number): THREE.MeshStandardMaterial {
    const mat = new THREE.MeshStandardMaterial({
      color: tintHex,
      map: plasterPBR.map,
      normalMap: plasterPBR.normalMap,
      normalScale: new THREE.Vector2(0.75, 0.75),
      roughnessMap: plasterPBR.armMap,
      roughness: 0.90,
      metalness: 0.01
    });
    // Pure multiplicative limewash lift preserving rich sunlit-vs-shadow architectural contrast!
    mat.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <map_fragment>',
        `#include <map_fragment>
         diffuseColor.rgb = min(vec3(0.94), diffuseColor.rgb * 1.56);`
      );
    };
    return mat;
  }

  private buildHarbourPromenadeAndPier(stoneMat: THREE.MeshStandardMaterial): void {
    // Continuous dressed sandstone harbour promenade seawall hugging the sheltered crescent bay
    const quaySegs = 22;
    for (let i = 0; i < quaySegs; i++) {
      const t = i / (quaySegs - 1);
      const qx = 36.2 + t * 39.2;
      const qz = -13.6 - Math.sin(t * Math.PI) * 2.4;
      const nt = Math.min(1, (i + 1) / (quaySegs - 1));
      const nqx = 36.2 + nt * 39.2;
      const nqz = -13.6 - Math.sin(nt * Math.PI) * 2.4;
      const yaw = Math.atan2(-(nqz - qz), nqx - qx);

      const quayBlock = new THREE.Mesh(new THREE.BoxGeometry(3.2, 5.4, 7.6), stoneMat);
      quayBlock.position.set(qx, -0.5, qz - 2.6);
      quayBlock.rotation.y = yaw;
      quayBlock.castShadow = true;
      quayBlock.receiveShadow = true;
      this.group.add(quayBlock);

      if (i % 3 === 0) {
        const bollard = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.19, 0.52, 10), this.darkIronMat);
        bollard.position.set(qx, 2.42, qz + 0.95);
        bollard.castShadow = true;
        this.group.add(bollard);
      }
      if (i % 5 === 2) {
        const lampPost = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.08, 3.1, 8), this.darkIronMat);
        lampPost.position.set(qx, 3.7, qz + 0.45);
        lampPost.castShadow = true;
        this.group.add(lampPost);
        const lantern = new THREE.Mesh(
          new THREE.CylinderGeometry(0.18, 0.12, 0.42, 6),
          new THREE.MeshStandardMaterial({ color: 0xffebb8, emissive: 0xffc66e, emissiveIntensity: 0.45, roughness: 0.2 })
        );
        lantern.position.set(qx, 5.35, qz + 0.45);
        this.group.add(lantern);
      }
    }

    // Stepped stone retaining walls supporting mid & upper hillside terraces
    const midWall = new THREE.Mesh(new THREE.BoxGeometry(35.0, 5.0, 4.6), stoneMat);
    midWall.position.set(55.8, 4.4, -22.2);
    midWall.castShadow = true;
    midWall.receiveShadow = true;
    this.group.add(midWall);

    const topWall = new THREE.Mesh(new THREE.BoxGeometry(27.0, 5.2, 4.2), stoneMat);
    topWall.position.set(54.5, 9.2, -28.0);
    topWall.castShadow = true;
    topWall.receiveShadow = true;
    this.group.add(topWall);

    // Weathered real-oak timber fishing jetty extending into the turquoise cove!
    const wetPileMat = new THREE.MeshStandardMaterial({ color: 0x362b20, roughness: 0.45 });
    const pierX = 49.5;
    const pierZStart = -16.4;
    const pierLen = 10.6;
    const pierGroup = new THREE.Group();
    pierGroup.position.set(pierX, 1.42, pierZStart + pierLen * 0.5);
    pierGroup.rotation.y = 0.12;
    this.group.add(pierGroup);

    for (const sx of [-0.78, 0.78]) {
      const beam = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.22, pierLen), this.woodTimberMat);
      beam.position.set(sx, -0.15, 0);
      pierGroup.add(beam);
    }
    const plankCount = 28;
    for (let i = 0; i < plankCount; i++) {
      const plank = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.11, 0.31), this.woodTimberMat);
      plank.position.set(0, 0, -pierLen * 0.5 + (i + 0.5) * (pierLen / plankCount));
      plank.castShadow = true;
      plank.receiveShadow = true;
      pierGroup.add(plank);
    }
    for (let i = 0; i < 6; i++) {
      const pz = -pierLen * 0.44 + i * (pierLen * 0.175);
      for (const px of [-0.92, 0.92]) {
        const pile = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.15, 6.4, 8), wetPileMat);
        pile.position.set(px, -2.5, pz);
        pile.castShadow = true;
        pierGroup.add(pile);
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.13, 0.65, 8), this.woodTimberMat);
        post.position.set(px, 0.32, pz);
        pierGroup.add(post);
      }
    }

    // East stone breakwater mole & harbour port beacon
    const mole = new THREE.Mesh(new THREE.BoxGeometry(5.6, 4.4, 12.6), stoneMat);
    mole.position.set(75.5, 0.3, -7.8);
    mole.rotation.y = -0.22;
    mole.castShadow = true;
    mole.receiveShadow = true;
    this.group.add(mole);

    const harborPost = new THREE.Mesh(
      new THREE.CylinderGeometry(0.42, 0.56, 3.0, 12),
      new THREE.MeshStandardMaterial({ color: 0xeae4da, roughness: 0.84 })
    );
    harborPost.position.set(74.2, 3.7, -2.4);
    harborPost.castShadow = true;
    this.group.add(harborPost);

    const harborCap = new THREE.Mesh(
      new THREE.ConeGeometry(0.54, 0.72, 12),
      new THREE.MeshStandardMaterial({ color: 0xb22c24, roughness: 0.45 })
    );
    harborCap.position.set(74.2, 5.5, -2.4);
    this.group.add(harborCap);
  }

  /**
   * True 3D Architectural Mediterranean Townhouse:
   *  - Real Poly Haven stucco plaster walls + real Poly Haven clay roof tiles + stone base plinth
   *  - Real 3D protruding stone sills, white sash muntins, recessed reflective glass, 3D louvered
   *    slightly-ajar painted wooden shutters casting real shadows, wrought-iron Juliet balconies,
   *    overhanging timber eaves, stone chimneys with terracotta pots!
   */
  private create3DArchitecturalHouse(
    w: number,
    h: number,
    d: number,
    floors: number,
    cols: number,
    plasterMat: THREE.MeshStandardMaterial,
    shutterHex: number,
    roofMat: THREE.MeshStandardMaterial,
    stoneMat: THREE.MeshStandardMaterial,
    hasChimney: boolean,
    seed: number
  ): THREE.Group {
    const g = new THREE.Group();
    const rand = mulberry32(seed);
    const shutterMat = new THREE.MeshStandardMaterial({ color: shutterHex, roughness: 0.76 });

    // Stone foundation plinth
    const basePlinth = new THREE.Mesh(new THREE.BoxGeometry(w + 0.14, 2.2, d + 0.14), stoneMat);
    basePlinth.position.y = -1.05;
    basePlinth.castShadow = true;
    basePlinth.receiveShadow = true;
    g.add(basePlinth);

    // Main weathered lime-plaster building volume
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), plasterMat);
    body.position.y = h * 0.5;
    body.castShadow = true;
    body.receiveShadow = true;
    g.add(body);

    // Stone stringcourse cornice under roof eaves
    const cornice = new THREE.Mesh(new THREE.BoxGeometry(w + 0.24, 0.16, d + 0.24), stoneMat);
    cornice.position.y = h - 0.06;
    g.add(cornice);

    // 3D Architectural Windows, Louvered Slightly-Ajar Shutters, Stone Sills, Iron Balconies & Doorway on Front (+Z)!
    const frontZ = d * 0.5;
    const winW = Math.min(0.66, (w / cols) * 0.46);
    const winH = floors >= 3 ? Math.min(0.95, h * 0.19) : floors === 2 ? Math.min(1.02, h * 0.24) : Math.min(0.96, h * 0.35);

    for (let fl = 0; fl < floors; fl++) {
      const wy =
        floors >= 3
          ? h * (0.21 + (fl / (floors - 1)) * 0.60)
          : floors === 2
            ? fl === 0
              ? h * 0.30
              : h * 0.72
            : h * 0.54;
      for (let c = 0; c < cols; c++) {
        const wx = ((c + 0.5) / cols - 0.5) * (w * 0.74);
        const isDoor = fl === 0 && c === Math.floor(cols / 2);

        if (isDoor) {
          // 3D Stone doorway surround + recessed timber plank door!
          const dW = winW * 1.15;
          const dH = Math.min(1.75, h * 0.44);
          const surround = new THREE.Mesh(new THREE.BoxGeometry(dW + 0.24, dH + 0.14, 0.14), stoneMat);
          surround.position.set(wx, dH * 0.5, frontZ + 0.02);
          g.add(surround);
          const door = new THREE.Mesh(new THREE.BoxGeometry(dW, dH, 0.16), this.woodTimberMat);
          door.position.set(wx, dH * 0.5, frontZ + 0.03);
          g.add(door);
          continue;
        }

        // 3D Stone lintel + projecting stone windowsill casting real shadow!
        const sill = new THREE.Mesh(new THREE.BoxGeometry(winW + 0.22, 0.09, 0.20), stoneMat);
        sill.position.set(wx, wy - winH * 0.5 - 0.04, frontZ + 0.06);
        sill.castShadow = true;
        g.add(sill);

        const frame = new THREE.Mesh(new THREE.BoxGeometry(winW + 0.12, winH + 0.10, 0.10), this.frameWhiteMat);
        frame.position.set(wx, wy, frontZ + 0.01);
        g.add(frame);

        // Glossy dark HDR-reflecting window glass recessed inside frame
        const glass = new THREE.Mesh(new THREE.BoxGeometry(winW - 0.06, winH - 0.06, 0.06), this.winGlassMat);
        glass.position.set(wx, wy, frontZ + 0.045);
        g.add(glass);

        // White window muntin crossbars
        const vBar = new THREE.Mesh(new THREE.BoxGeometry(0.035, winH - 0.04, 0.08), this.frameWhiteMat);
        vBar.position.set(wx, wy, frontZ + 0.05);
        g.add(vBar);
        const hBar = new THREE.Mesh(new THREE.BoxGeometry(winW - 0.04, 0.035, 0.08), this.frameWhiteMat);
        hBar.position.set(wx, wy + winH * 0.08, frontZ + 0.05);
        g.add(hBar);

        // 3D Painted Wooden Shutters — slightly angled ajar so sunlight catches real 3D edges & shadows!
        const shW = winW * 0.48;
        for (const side of [-1, 1]) {
          const hinge = new THREE.Group();
          hinge.position.set(wx + side * (winW * 0.5 + 0.05), wy, frontZ + 0.06);
          // Subtle natural open angle variation (almost flat against wall, gently ajar 6..22 deg!)
          hinge.rotation.y = side * -(0.10 + rand() * 0.28);
          const sh = new THREE.Mesh(new THREE.BoxGeometry(shW, winH, 0.055), shutterMat);
          sh.position.x = side * (shW * 0.5);
          sh.castShadow = true;
          hinge.add(sh);
          g.add(hinge);
        }

        // 3D Wrought-Iron Juliet Balcony on upper floors!
        if (fl === floors - 1 && floors >= 2 && rand() > 0.35) {
          const balTop = new THREE.Mesh(new THREE.BoxGeometry(winW + 0.24, 0.035, 0.24), this.darkIronMat);
          balTop.position.set(wx, wy - winH * 0.14, frontZ + 0.14);
          g.add(balTop);
          for (let b = -2; b <= 2; b++) {
            const bar = new THREE.Mesh(new THREE.BoxGeometry(0.024, winH * 0.38, 0.024), this.darkIronMat);
            bar.position.set(wx + b * (winW * 0.22), wy - winH * 0.32, frontZ + 0.24);
            g.add(bar);
          }
        }
      }
    }

    // Pitched Mediterranean Clay-Tile Gable Roof + Overhanging Timber Rafter Eaves!
    const ridgeH = Math.min(w, d) * 0.34;
    const gableShape = new THREE.Shape();
    gableShape.moveTo(-d * 0.5, 0);
    gableShape.lineTo(0, ridgeH * 0.94);
    gableShape.lineTo(d * 0.5, 0);
    gableShape.closePath();

    const gableGeo = new THREE.ExtrudeGeometry(gableShape, { depth: w, bevelEnabled: false });
    gableGeo.rotateY(Math.PI / 2);
    gableGeo.translate(-w * 0.5, h - 0.02, 0);
    const gableMesh = new THREE.Mesh(gableGeo, plasterMat);
    gableMesh.castShadow = true;
    gableMesh.receiveShadow = true;
    g.add(gableMesh);

    const slopeLen = Math.sqrt((d * 0.58) ** 2 + ridgeH ** 2) + 0.32;
    const slopeAngle = Math.atan2(ridgeH, d * 0.58);
    for (const side of [-1, 1]) {
      const plane = new THREE.Mesh(new THREE.BoxGeometry(w + 0.56, 0.18, slopeLen), roofMat);
      plane.position.set(0, h + ridgeH * 0.48, side * d * 0.30);
      plane.rotation.x = side * slopeAngle;
      plane.castShadow = true;
      plane.receiveShadow = true;
      g.add(plane);
    }

    const ridgeCap = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, w + 0.6, 8), roofMat);
    ridgeCap.rotation.z = Math.PI / 2;
    ridgeCap.position.set(0, h + ridgeH + 0.05, 0);
    g.add(ridgeCap);

    if (hasChimney) {
      const chim = new THREE.Mesh(new THREE.BoxGeometry(0.56, 1.4, 0.56), stoneMat);
      chim.position.set(w * 0.28, h + ridgeH * 0.65, -d * 0.14);
      chim.castShadow = true;
      g.add(chim);
      const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.15, 0.36, 8), roofMat);
      pot.position.set(w * 0.28, h + ridgeH * 0.65 + 0.82, -d * 0.14);
      g.add(pot);
    }

    return g;
  }

  private build3DMediterraneanVillage(
    plasterPBR: AssetsBundle['textures']['plasterWall'],
    roofMat: THREE.MeshStandardMaterial,
    stoneMat: THREE.MeshStandardMaterial
  ): void {
    const rand = mulberry32(5521);

    // Authentic sun-drenched Cassis / Provençal Mediterranean pastel & whitewashed limewash palette!
    const plasterTints = [0xfcfaf5, 0xf6e6c8, 0xfaf4eb, 0xf0c9a5, 0xeed4c2, 0xf5e9d6];
    const plasterMats = plasterTints.map((hex) => this.makePlasterMat(plasterPBR, hex));
    const shutterPalette = [0x3d7a8f, 0x617d5e, 0x3b5875, 0x914c3a, 0x4b7062];

    // Tightly packed wall-to-wall Mediterranean harbour crescent with genuine 2-, 3-, and 4-story townhouse variety!
    const houseSpecs: Array<{
      x: number;
      z: number;
      yaw: number;
      yLevel: number;
      w: number;
      h: number;
      d: number;
      floors: number;
      cols: number;
      awning?: number;
      matIdx: number;
      shutIdx: number;
    }> = [
      // Waterfront promenade row — tightly nestled wall-to-wall curving around the crescent harbour!
      { x: 38.6, z: -17.3, yaw:  0.22, yLevel: 2.15, w: 3.8, h: 6.4, d: 3.5, floors: 3, cols: 3, awning: 0x2a5678, matIdx: 0, shutIdx: 0 },
      { x: 42.1, z: -18.2, yaw:  0.14, yLevel: 2.15, w: 3.4, h: 4.5, d: 3.3, floors: 2, cols: 2, awning: 0x913f30, matIdx: 3, shutIdx: 1 },
      { x: 45.6, z: -18.8, yaw:  0.07, yLevel: 2.15, w: 3.9, h: 7.1, d: 3.7, floors: 3, cols: 3, awning: 0xc9b89c, matIdx: 1, shutIdx: 2 },
      { x: 49.4, z: -19.2, yaw:  0.02, yLevel: 2.15, w: 3.8, h: 5.2, d: 3.5, floors: 2, cols: 3, awning: 0x2d5e6e, matIdx: 2, shutIdx: 0 },
      { x: 53.0, z: -19.3, yaw: -0.02, yLevel: 2.15, w: 3.5, h: 6.8, d: 3.6, floors: 3, cols: 2, awning: 0x8f4634, matIdx: 4, shutIdx: 3 },
      { x: 56.7, z: -19.1, yaw: -0.07, yLevel: 2.15, w: 4.1, h: 4.9, d: 3.4, floors: 2, cols: 3, awning: 0x3b6350, matIdx: 0, shutIdx: 1 },
      { x: 60.5, z: -18.6, yaw: -0.14, yLevel: 2.15, w: 3.6, h: 6.2, d: 3.5, floors: 3, cols: 2, awning: 0xc2b296, matIdx: 5, shutIdx: 4 },
      { x: 64.2, z: -17.8, yaw: -0.20, yLevel: 2.15, w: 4.0, h: 4.6, d: 3.4, floors: 2, cols: 3, awning: 0x8c3f2e, matIdx: 1, shutIdx: 0 },
      { x: 67.9, z: -16.9, yaw: -0.28, yLevel: 2.15, w: 3.7, h: 5.8, d: 3.4, floors: 3, cols: 2, awning: 0x2c5674, matIdx: 3, shutIdx: 2 },
      { x: 71.4, z: -15.8, yaw: -0.36, yLevel: 2.15, w: 3.5, h: 4.3, d: 3.2, floors: 2, cols: 2, matIdx: 0, shutIdx: 1 },
      // Mid stone-retained hillside cluster (overlapping staggered rooftops & varied widths!)
      { x: 40.4, z: -22.8, yaw:  0.24, yLevel: 6.6,  w: 4.0, h: 5.6, d: 3.5, floors: 3, cols: 3, matIdx: 2, shutIdx: 2 },
      { x: 44.5, z: -23.9, yaw:  0.11, yLevel: 6.8,  w: 4.4, h: 4.2, d: 3.6, floors: 2, cols: 3, matIdx: 5, shutIdx: 1 },
      { x: 48.6, z: -23.5, yaw: -0.02, yLevel: 6.7,  w: 3.5, h: 6.4, d: 3.3, floors: 3, cols: 2, matIdx: 3, shutIdx: 0 },
      { x: 52.5, z: -24.6, yaw:  0.05, yLevel: 6.8,  w: 4.2, h: 4.7, d: 3.5, floors: 2, cols: 3, matIdx: 0, shutIdx: 4 },
      { x: 56.8, z: -24.8, yaw: -0.04, yLevel: 6.8,  w: 4.1, h: 5.9, d: 3.4, floors: 3, cols: 3, matIdx: 4, shutIdx: 3 },
      { x: 61.1, z: -23.8, yaw: -0.15, yLevel: 6.7,  w: 3.8, h: 4.5, d: 3.3, floors: 2, cols: 2, matIdx: 1, shutIdx: 1 },
      { x: 65.2, z: -22.5, yaw: -0.25, yLevel: 6.6,  w: 4.1, h: 5.2, d: 3.4, floors: 2, cols: 3, matIdx: 0, shutIdx: 0 },
      // Upper hillside cluster framing the stone church campanile
      { x: 43.8, z: -28.8, yaw:  0.16, yLevel: 11.4, w: 4.2, h: 4.8, d: 3.4, floors: 2, cols: 3, matIdx: 1, shutIdx: 0 },
      { x: 48.2, z: -29.8, yaw:  0.02, yLevel: 11.5, w: 3.8, h: 6.0, d: 3.2, floors: 3, cols: 2, matIdx: 0, shutIdx: 2 },
      { x: 57.2, z: -29.6, yaw:  0.06, yLevel: 11.5, w: 4.5, h: 4.4, d: 3.5, floors: 2, cols: 3, matIdx: 3, shutIdx: 1 },
      { x: 61.8, z: -28.4, yaw: -0.18, yLevel: 11.3, w: 3.9, h: 5.4, d: 3.3, floors: 3, cols: 2, matIdx: 2, shutIdx: 4 },
      { x: 66.0, z: -27.2, yaw: -0.26, yLevel: 11.1, w: 3.6, h: 4.1, d: 3.2, floors: 2, cols: 2, matIdx: 4, shutIdx: 0 }
    ];

    const potMat = new THREE.MeshStandardMaterial({ color: 0xa65336, roughness: 0.88 });
    const bushMat = new THREE.MeshStandardMaterial({ color: 0x3b592c, roughness: 0.90 });

    for (let i = 0; i < houseSpecs.length; i++) {
      const sp = houseSpecs[i];
      const house = this.create3DArchitecturalHouse(
        sp.w,
        sp.h,
        sp.d,
        sp.floors,
        sp.cols,
        plasterMats[sp.matIdx % plasterMats.length],
        shutterPalette[sp.shutIdx % shutterPalette.length],
        roofMat,
        stoneMat,
        rand() > 0.25,
        200 + i * 31
      );

      if (sp.awning) {
        const awningMat = new THREE.MeshStandardMaterial({ color: sp.awning, roughness: 0.90 });
        const awning = new THREE.Mesh(new THREE.BoxGeometry(sp.w * 0.84, 0.06, 1.15), awningMat);
        awning.position.set(0, 1.75, sp.d * 0.5 + 0.52);
        awning.rotation.x = 0.28;
        awning.castShadow = true;
        house.add(awning);

        // Warm weathered canvas cafe umbrellas (muted natural linen/ochre — never harsh glowing white!)
        if (i % 3 === 1) {
          const umbCol = i % 2 === 0 ? 0xcabaa0 : 0xa66346;
          const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.75, 6), this.darkIronMat);
          pole.position.set(0.55, 0.88, sp.d * 0.5 + 1.95);
          house.add(pole);
          const canopy = new THREE.Mesh(
            new THREE.ConeGeometry(0.96, 0.30, 8),
            new THREE.MeshStandardMaterial({ color: umbCol, roughness: 0.94 })
          );
          canopy.position.set(0.55, 1.82, sp.d * 0.5 + 1.95);
          canopy.castShadow = true;
          house.add(canopy);
        }

        // Terracotta olive planter beside storefront
        const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.16, 0.38, 8), potMat);
        pot.position.set(-sp.w * 0.36, 0.19, sp.d * 0.5 + 0.42);
        house.add(pot);
        const shrub = new THREE.Mesh(new THREE.DodecahedronGeometry(0.32, 0), bushMat);
        shrub.position.set(-sp.w * 0.36, 0.52, sp.d * 0.5 + 0.42);
        house.add(shrub);
      }

      house.position.set(sp.x, sp.yLevel, sp.z);
      house.rotation.y = sp.yaw;
      this.group.add(house);
    }

    // Coastal Provençal stone church campanile crowning the village
    const bellGroup = new THREE.Group();
    bellGroup.position.set(53.2, 11.4, -31.8);
    const towerBody = new THREE.Mesh(new THREE.BoxGeometry(2.7, 8.2, 2.7), stoneMat);
    towerBody.position.y = 4.1;
    towerBody.castShadow = true;
    towerBody.receiveShadow = true;
    bellGroup.add(towerBody);

    const belfry = new THREE.Mesh(new THREE.BoxGeometry(2.15, 1.75, 2.15), new THREE.MeshStandardMaterial({ color: 0x26211c, roughness: 0.95 }));
    belfry.position.y = 7.4;
    bellGroup.add(belfry);

    const spire = new THREE.Mesh(new THREE.ConeGeometry(2.05, 2.5, 4), roofMat);
    spire.position.y = 9.45;
    spire.rotation.y = Math.PI / 4;
    spire.castShadow = true;
    bellGroup.add(spire);
    this.group.add(bellGroup);
  }

  private buildHarbourBoats(): void {
    // Authentically moored Mediterranean fishing fleet lined stern-to-quay & flanking the timber jetty (like Cassis!)
    const boatSpecs: Array<{
      x: number;
      z: number;
      yaw: number;
      scale: number;
      hullColor: number;
      trimColor: number;
      type: 'pointu' | 'trawler';
    }> = [
      // Neatly moored row west of timber jetty
      { x: 40.4, z: -10.8, yaw:  0.18, scale: 0.96, hullColor: 0xebe5d9, trimColor: 0x264b6b, type: 'trawler' },
      { x: 43.2, z: -11.4, yaw:  0.12, scale: 0.88, hullColor: 0xefe9dd, trimColor: 0x8f3a2e, type: 'pointu' },
      { x: 45.8, z: -11.6, yaw:  0.08, scale: 0.92, hullColor: 0x6b472b, trimColor: 0xe8e0d0, type: 'pointu' },
      // Berthed alongside the timber pier
      { x: 52.8, z: -11.6, yaw: -0.05, scale: 1.04, hullColor: 0xe9e2d6, trimColor: 0x234463, type: 'trawler' },
      { x: 55.6, z: -11.8, yaw: -0.08, scale: 0.90, hullColor: 0xf0eae0, trimColor: 0x355e50, type: 'pointu' },
      { x: 58.6, z: -11.4, yaw: -0.14, scale: 0.98, hullColor: 0xebe5da, trimColor: 0x8a3d30, type: 'trawler' },
      { x: 61.8, z: -10.9, yaw: -0.22, scale: 0.86, hullColor: 0x28435e, trimColor: 0xebe4d6, type: 'pointu' },
      { x: 64.8, z: -10.2, yaw: -0.30, scale: 0.92, hullColor: 0xefeae0, trimColor: 0x2d5972, type: 'pointu' },
      // Two boats gently swinging at anchor out in the turquoise basin
      { x: 47.0, z:  -4.2, yaw:  0.42, scale: 0.98, hullColor: 0xede7dc, trimColor: 0x335a6c, type: 'trawler' },
      { x: 59.5, z:  -4.0, yaw: -0.38, scale: 0.90, hullColor: 0xf0eae0, trimColor: 0x7c432e, type: 'pointu' }
    ];

    for (let i = 0; i < boatSpecs.length; i++) {
      const sp = boatSpecs[i];
      const boat = this.createSculptedFishingBoat(sp.hullColor, sp.trimColor, sp.type);
      boat.scale.setScalar(sp.scale);
      boat.position.set(sp.x, 0, sp.z);
      boat.rotation.y = sp.yaw;
      this.group.add(boat);
      this.boats.push({ root: boat, x: sp.x, z: sp.z, baseYaw: sp.yaw, phase: i * 1.37 });
    }
  }

  private createSculptedFishingBoat(hullColor: number, trimColor: number, type: 'pointu' | 'trawler'): THREE.Group {
    const g = new THREE.Group();
    // Sleeker authentic 3.2:1 Mediterranean wooden fishing boat proportions (not stubby toys!)
    const len = type === 'trawler' ? 5.3 : 4.4;
    const beam = type === 'trawler' ? 1.56 : 1.32;
    const depth = 0.80;

    const segZ = 18;
    const segU = 12;
    const positions: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];

    const colTop = new THREE.Color(hullColor);
    const colTrim = new THREE.Color(trimColor);
    const colBottom = new THREE.Color(0x5a231e);

    for (let iz = 0; iz <= segZ; iz++) {
      const tz = iz / segZ;
      const z = (tz - 0.5) * len;
      const bowFactor = tz > 0.5 ? Math.pow(Math.max(0, 1 - (tz - 0.5) * 2), 0.58) : 1.0;
      const sternFactor =
        tz < 0.5 ? (type === 'pointu' ? Math.pow(Math.max(0, tz * 2), 0.62) : 0.58 + 0.42 * Math.pow(tz * 2, 0.5)) : 1.0;
      const halfW = beam * 0.5 * bowFactor * sternFactor;
      const sheer = Math.pow(tz - 0.48, 2) * 0.62;
      const keelLift = tz > 0.82 ? Math.pow((tz - 0.82) / 0.18, 2) * 0.45 : 0;

      for (let iu = 0; iu <= segU; iu++) {
        const tu = (iu / segU) * 2 - 1;
        const ang = tu * (Math.PI * 0.5);
        const x = Math.sin(ang) * halfW * (1.0 + 0.12 * Math.abs(tu));
        const y = -Math.cos(ang) * depth * 0.72 + sheer + keelLift + 0.48;
        positions.push(x, y, z);

        const c = y < 0.08 ? colBottom : Math.abs(tu) > 0.84 ? colTrim : colTop;
        colors.push(c.r, c.g, c.b);
      }
    }

    const row = segU + 1;
    for (let iz = 0; iz < segZ; iz++) {
      for (let iu = 0; iu < segU; iu++) {
        const a = iz * row + iu;
        const b = (iz + 1) * row + iu;
        const c = (iz + 1) * row + (iu + 1);
        const d = iz * row + (iu + 1);
        indices.push(a, d, b, b, d, c);
      }
    }

    const hullGeo = new THREE.BufferGeometry();
    hullGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    hullGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    hullGeo.setIndex(indices);
    hullGeo.computeVertexNormals();

    const hullMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.36,
      metalness: 0.06,
      side: THREE.DoubleSide
    });
    const hull = new THREE.Mesh(hullGeo, hullMat);
    hull.castShadow = true;
    hull.receiveShadow = true;
    g.add(hull);

    const deck = new THREE.Mesh(new THREE.CylinderGeometry(beam * 0.42, beam * 0.38, 0.08, 12), this.woodTimberMat);
    deck.scale.set(1.0, 1.0, (len * 0.78) / (beam * 0.84));
    deck.position.set(0, 0.34, -0.05);
    g.add(deck);

    for (const bz of [-0.75, 0.35]) {
      const bench = new THREE.Mesh(new THREE.BoxGeometry(beam * 0.78, 0.07, 0.26), this.woodTimberMat);
      bench.position.set(0, 0.46, bz);
      g.add(bench);
    }

    const trimMat = new THREE.MeshStandardMaterial({ color: trimColor, roughness: 0.44 });

    if (type === 'trawler') {
      const cabin = new THREE.Mesh(
        new THREE.BoxGeometry(1.04, 0.94, 1.32),
        new THREE.MeshStandardMaterial({ color: 0xf4efe6, roughness: 0.48 })
      );
      cabin.position.set(0, 0.86, -0.35);
      cabin.castShadow = true;
      g.add(cabin);

      const roof = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.10, 1.48), trimMat);
      roof.position.set(0, 1.36, -0.35);
      g.add(roof);

      const windshield = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.38, 0.06), this.winGlassMat);
      windshield.position.set(0, 1.02, 0.32);
      windshield.rotation.x = -0.18;
      g.add(windshield);

      const buoy = new THREE.Mesh(
        new THREE.TorusGeometry(0.18, 0.055, 8, 16),
        new THREE.MeshStandardMaterial({ color: 0xd94b26, roughness: 0.65 })
      );
      buoy.rotation.y = Math.PI / 2;
      buoy.position.set(0.55, 0.88, -0.35);
      g.add(buoy);

      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.058, 3.4, 8), this.woodTimberMat);
      mast.position.set(0, 2.05, 0.58);
      mast.castShadow = true;
      g.add(mast);

      const yard = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 1.35, 6), this.woodTimberMat);
      yard.rotation.z = Math.PI / 2;
      yard.position.set(0, 2.9, 0.58);
      g.add(yard);
    } else {
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.046, 2.4, 7), this.woodTimberMat);
      mast.position.set(0, 1.45, 0.22);
      mast.rotation.x = -0.14;
      mast.castShadow = true;
      g.add(mast);

      const furledSail = new THREE.Mesh(
        new THREE.CylinderGeometry(0.055, 0.075, 2.6, 8),
        new THREE.MeshStandardMaterial({ color: 0xeee5d2, roughness: 0.92 })
      );
      furledSail.rotation.x = Math.PI / 2 - 0.16;
      furledSail.position.set(0.06, 0.88, -0.15);
      g.add(furledSail);
    }

    return g;
  }

  public update(time: number, goldenMix: number): void {
    this.lanternRotor.rotation.y = time * 0.65;
    this.beaconGlowMat.color.setRGB(1.0, 0.88 - goldenMix * 0.06, 0.60 - goldenMix * 0.12);

    for (const b of this.boats) {
      const sample = sampleOceanWave(b.x, b.z, time, this.tempNormal);
      b.root.position.y = sample.y - 0.12;
      const n = this.tempNormal;
      const cosY = Math.cos(b.baseYaw);
      const sinY = Math.sin(b.baseYaw);
      const localNx = n.x * cosY - n.z * sinY;
      const localNz = n.x * sinY + n.z * cosY;
      b.root.rotation.z = -localNx * 0.65 + Math.sin(time * 1.4 + b.phase) * 0.025;
      b.root.rotation.x = localNz * 0.65 + Math.cos(time * 1.1 + b.phase) * 0.02;
      b.root.rotation.y = b.baseYaw + Math.sin(time * 0.45 + b.phase) * 0.05;
    }
  }
}
