import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';

export interface LoadedPBR {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  armMap: THREE.Texture; // R=AO, G=Roughness, B=Metalness (Poly Haven ARM convention)
}

export interface NormalizedModel {
  scene: THREE.Group;
  size: THREE.Vector3;
}

export interface AssetsBundle {
  hdriEnv: THREE.Texture;
  textures: {
    cliffSide: LoadedPBR;
    aerialGrassRock: LoadedPBR;
    coastSand: LoadedPBR;
    clayRoof: LoadedPBR;
    plasterWall: LoadedPBR;
    sandstoneBlocks: LoadedPBR;
    oakPlanks: LoadedPBR;
    treeBark: LoadedPBR;
  };
  models: {
    coastalCliff01: NormalizedModel;
    coastalCliff02: NormalizedModel;
    coastalCliff04: NormalizedModel;
    coastRocks01: NormalizedModel;
    coastRocks02: NormalizedModel;
    coastRocks05: NormalizedModel;
    seaBoulder: NormalizedModel;
    books: NormalizedModel;
  };
}

function loadTexture(loader: THREE.TextureLoader, url: string, srgb: boolean): Promise<THREE.Texture> {
  return new Promise((resolve, reject) => {
    loader.load(
      url,
      (tex) => {
        if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.anisotropy = 8;
        tex.needsUpdate = true;
        resolve(tex);
      },
      undefined,
      (err) => reject(new Error(`Failed to load texture ${url}: ${String(err)}`))
    );
  });
}

async function loadPBR(loader: THREE.TextureLoader, folder: string): Promise<LoadedPBR> {
  const base = `./assets/textures/${folder}`;
  const [map, normalMap, armMap] = await Promise.all([
    loadTexture(loader, `${base}/diff.jpg`, true),
    loadTexture(loader, `${base}/nor_gl.jpg`, false),
    loadTexture(loader, `${base}/arm.jpg`, false)
  ]);
  return { map, normalMap, armMap };
}

function loadGLB(loader: GLTFLoader, name: string, warmRockLift = false): Promise<NormalizedModel> {
  return new Promise((resolve, reject) => {
    loader.load(
      `./assets/glb/${name}.glb`,
      (gltf) => {
        const root = new THREE.Group();
        const raw = gltf.scene;
        raw.updateMatrixWorld(true);

        // Compute exact bounding box and recenter bottom-center at (0, 0, 0) for effortless placement!
        const box = new THREE.Box3().setFromObject(raw);
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        box.getSize(size);
        box.getCenter(center);

        raw.position.set(-center.x, -box.min.y, -center.z);
        raw.traverse((child) => {
          if ((child as THREE.Mesh).isMesh) {
            const m = child as THREE.Mesh;
            m.castShadow = true;
            m.receiveShadow = true;
            const mats = Array.isArray(m.material) ? m.material : [m.material];
            for (const mat of mats) {
              if (mat instanceof THREE.MeshStandardMaterial) {
                mat.roughness = Math.max(0.76, mat.roughness);
                mat.metalness = Math.min(0.05, mat.metalness);
                // Gently match sun-baked Mediterranean coastal limestone tones across scans
                if (warmRockLift) {
                  mat.color.setRGB(1.06, 1.04, 1.01);
                }
                if (mat.map) mat.map.anisotropy = 8;
                if (mat.normalMap) mat.normalMap.anisotropy = 8;
                mat.needsUpdate = true;
              }
            }
          }
        });

        root.add(raw);
        resolve({ scene: root, size });
      },
      undefined,
      (err) => reject(new Error(`Failed to load GLB ${name}: ${String(err)}`))
    );
  });
}

function loadHDRI(renderer: THREE.WebGLRenderer, url: string): Promise<THREE.Texture> {
  return new Promise((resolve, reject) => {
    const rgbe = new RGBELoader();
    rgbe.load(
      url,
      (hdrTex) => {
        // Clamp extreme solar HDR radiance spikes so FP16 HalfFloat render targets NEVER overflow to Infinity/NaN!
        const data = hdrTex.image?.data as Float32Array | Uint16Array | undefined;
        if (data && data instanceof Float32Array) {
          for (let i = 0; i < data.length; i++) {
            const v = data[i];
            if (!Number.isFinite(v) || v < 0) data[i] = 0;
            else if (v > 18.0) data[i] = 18.0;
          }
          hdrTex.needsUpdate = true;
        }
        const pmrem = new THREE.PMREMGenerator(renderer);
        pmrem.compileEquirectangularShader();
        const envRT = pmrem.fromEquirectangular(hdrTex);
        hdrTex.dispose();
        pmrem.dispose();
        resolve(envRT.texture);
      },
      undefined,
      (err) => reject(new Error(`Failed to load HDRI ${url}: ${String(err)}`))
    );
  });
}

/**
 * Loads all CC0 Poly Haven photogrammetry models, 1K PBR textures & 2K coastal sky HDRI in parallel.
 */
export async function loadAllCC0Assets(renderer: THREE.WebGLRenderer): Promise<AssetsBundle> {
  const texLoader = new THREE.TextureLoader();
  const gltfLoader = new GLTFLoader();

  const [
    hdriEnv,
    cliffSide,
    aerialGrassRock,
    coastSand,
    clayRoof,
    plasterWall,
    sandstoneBlocks,
    oakPlanks,
    treeBark,
    coastalCliff01,
    coastalCliff02,
    coastalCliff04,
    coastRocks01,
    coastRocks02,
    coastRocks05,
    seaBoulder,
    books
  ] = await Promise.all([
    loadHDRI(renderer, './assets/hdri/kloofendal_48d_partly_cloudy_puresky.hdr'),
    loadPBR(texLoader, 'cliff_side'),
    loadPBR(texLoader, 'aerial_grass_rock'),
    loadPBR(texLoader, 'coast_sand_04'),
    loadPBR(texLoader, 'clay_roof_tiles_03'),
    loadPBR(texLoader, 'beige_wall_001'),
    loadPBR(texLoader, 'large_sandstone_blocks_01'),
    loadPBR(texLoader, 'oak_wood_planks'),
    loadPBR(texLoader, 'bark_brown_02'),
    loadGLB(gltfLoader, 'coastal_cliff_01', true),
    loadGLB(gltfLoader, 'coastal_cliff_02', true),
    loadGLB(gltfLoader, 'coastal_cliff_04', true),
    loadGLB(gltfLoader, 'coast_rocks_01', true),
    loadGLB(gltfLoader, 'coast_rocks_02', true),
    loadGLB(gltfLoader, 'coast_rocks_05', true),
    loadGLB(gltfLoader, 'namaqualand_boulder_02', true),
    loadGLB(gltfLoader, 'book_encyclopedia_set_01', false)
  ]);

  return {
    hdriEnv,
    textures: {
      cliffSide,
      aerialGrassRock,
      coastSand,
      clayRoof,
      plasterWall,
      sandstoneBlocks,
      oakPlanks,
      treeBark
    },
    models: {
      coastalCliff01,
      coastalCliff02,
      coastalCliff04,
      coastRocks01,
      coastRocks02,
      coastRocks05,
      seaBoulder,
      books
    }
  };
}
