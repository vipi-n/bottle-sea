import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const OUT_MODELS = path.join(ROOT, 'public', 'assets', 'models');
const OUT_TEX = path.join(ROOT, 'public', 'assets', 'textures');
const OUT_HDRI = path.join(ROOT, 'public', 'assets', 'hdri');
fs.mkdirSync(OUT_MODELS, { recursive: true });
fs.mkdirSync(OUT_TEX, { recursive: true });
fs.mkdirSync(OUT_HDRI, { recursive: true });

// 100% CC0 Public Domain Photogrammetry Models from Poly Haven (https://polyhaven.com/license)
const MODELS = [
  'coastal_cliff_01',
  'coastal_cliff_02',
  'coastal_cliff_04',
  'coast_rocks_01',
  'coast_rocks_02',
  'coast_rocks_05',
  'namaqualand_boulder_02',
  'book_encyclopedia_set_01'
];

// 100% CC0 Public Domain Photoscanned 1K PBR Texture Sets from Poly Haven
const TEXTURES = [
  'cliff_side',
  'aerial_grass_rock',
  'coast_sand_04',
  'clay_roof_tiles_03',
  'beige_wall_001',
  'large_sandstone_blocks_01',
  'oak_wood_planks',
  'bark_brown_02'
];

// 100% CC0 Public Domain 2K HDRI Sky from Poly Haven
const HDRIS = [
  'kloofendal_48d_partly_cloudy_puresky'
];

async function download(url, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  if (fs.existsSync(dest) && fs.statSync(dest).size > 2000) return;
  const res = await fetch(url, { headers: { 'User-Agent': 'BottleSeaCC0Fetcher/1.0' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(dest, buf);
}

async function fetchModel(id) {
  const f = await fetch(`https://api.polyhaven.com/files/${id}`).then((r) => r.json());
  const gltfSpec = f?.gltf?.['1k']?.gltf;
  if (!gltfSpec?.url) throw new Error(`No 1k gltf for ${id}`);

  const modelDir = path.join(OUT_MODELS, id);
  fs.mkdirSync(modelDir, { recursive: true });

  await download(gltfSpec.url, path.join(modelDir, `${id}.gltf`));
  for (const [relPath, info] of Object.entries(gltfSpec.include || {})) {
    await download(info.url, path.join(modelDir, relPath));
  }
  console.log(`  [model] ${id} (CC0)`);
}

async function fetchTexture(id) {
  const f = await fetch(`https://api.polyhaven.com/files/${id}`).then((r) => r.json());
  const texDir = path.join(OUT_TEX, id);
  fs.mkdirSync(texDir, { recursive: true });

  const diffUrl = f?.Diffuse?.['1k']?.jpg?.url;
  const norUrl = f?.nor_gl?.['1k']?.jpg?.url;
  const armUrl = f?.arm?.['1k']?.jpg?.url;
  const rghUrl = f?.Rough?.['1k']?.jpg?.url;

  if (diffUrl) await download(diffUrl, path.join(texDir, 'diff.jpg'));
  if (norUrl) await download(norUrl, path.join(texDir, 'nor_gl.jpg'));
  if (armUrl) await download(armUrl, path.join(texDir, 'arm.jpg'));
  else if (rghUrl) await download(rghUrl, path.join(texDir, 'rough.jpg'));

  console.log(`  [texture] ${id} (CC0)`);
}

async function fetchHdri(id) {
  const f = await fetch(`https://api.polyhaven.com/files/${id}`).then((r) => r.json());
  const hdrUrl = f?.hdri?.['2k']?.hdr?.url || f?.hdri?.['1k']?.hdr?.url;
  if (!hdrUrl) throw new Error(`No HDR for ${id}`);
  await download(hdrUrl, path.join(OUT_HDRI, `${id}.hdr`));
  console.log(`  [hdri] ${id} (CC0)`);
}

async function main() {
  console.log('Downloading CC0 Poly Haven photogrammetry models...');
  for (const id of MODELS) await fetchModel(id);
  console.log('Downloading CC0 Poly Haven 1K PBR textures...');
  for (const id of TEXTURES) await fetchTexture(id);
  console.log('Downloading CC0 Poly Haven 2K HDRI sky...');
  for (const id of HDRIS) await fetchHdri(id);
  console.log('\nAll CC0 Poly Haven assets downloaded cleanly to public/assets/.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
