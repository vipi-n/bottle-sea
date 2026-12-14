import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(process.cwd());
const REFS_DIR = path.join(ROOT, 'refs');
fs.mkdirSync(REFS_DIR, { recursive: true });

const PLAN = {
  cliffs: {
    target: 5,
    queries: [
      'Algarve cliffs',
      'turquoise sea cliffs',
      'Cala Goloritze',
      'Navagio beach cliffs',
      'sea cliffs waves',
      'Etretat cliffs'
    ]
  },
  village: {
    target: 5,
    queries: [
      'Beachy Head lighthouse',
      'red white lighthouse',
      'Mediterranean fishing harbour',
      'Vernazza harbour',
      'Positano coast',
      'fishing boats harbour sunset'
    ]
  },
  waves: {
    target: 4,
    queries: [
      'ocean sunset waves',
      'golden hour sea',
      'breaking wave sunset',
      'sunlight water ripples',
      'sea waves sunlight'
    ]
  },
  bottle: {
    target: 4,
    queries: [
      'ship in a bottle',
      'glass bottle window',
      'glass bottle sunlight',
      'cork glass bottle',
      'bottle windowsill'
    ]
  }
};

const ALLOWED_LICENSES = [
  'cc0',
  'cc-zero',
  'public domain',
  'pd',
  'cc by',
  'cc-by'
];

function isAllowedLicense(lic) {
  const s = (lic || '').toLowerCase();
  if (!s) return false;
  if (s.includes('nc') || s.includes('nd')) return false;
  return ALLOWED_LICENSES.some((k) => s.includes(k));
}

function stripHtml(str) {
  return (str || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
}

function sanitizeName(str) {
  return str
    .replace(/^File:/i, '')
    .replace(/\.[^.]+$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

async function searchCommons(query, limit = 14) {
  const params = new URLSearchParams({
    action: 'query',
    generator: 'search',
    gsrsearch: `${query} filetype:bitmap`,
    gsrnamespace: '6',
    gsrlimit: String(limit),
    prop: 'imageinfo',
    iiprop: 'url|extmetadata|mime|size',
    iiurlwidth: '1280',
    format: 'json',
    origin: '*'
  });
  const url = `https://commons.wikimedia.org/w/api.php?${params}`;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'BottleSeaRefCollector/1.0 (https://localhost)' }
  });
  if (!res.ok) throw new Error(`Commons API HTTP ${res.status}`);
  const data = await res.json();
  const pages = Object.values(data?.query?.pages || {});
  return pages
    .map((p) => {
      const info = p.imageinfo?.[0];
      if (!info) return null;
      const meta = info.extmetadata || {};
      const license = stripHtml(meta.LicenseShortName?.value || meta.License?.value || '');
      const author = stripHtml(meta.Artist?.value || meta.Credit?.value || 'Unknown');
      const mime = info.mime || '';
      const width = info.width || 0;
      const height = info.height || 0;
      return {
        title: p.title,
        pageUrl: `https://commons.wikimedia.org/wiki/${encodeURIComponent(p.title.replace(/ /g, '_'))}`,
        thumbUrl: info.thumburl || info.url,
        mime,
        width,
        height,
        license,
        author
      };
    })
    .filter(Boolean)
    .filter((item) => {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(item.mime)) return false;
      if (item.width < 900 || item.height < 550) return false;
      if (item.width / item.height < 1.15 || item.width / item.height > 2.4) return false;
      if (!isAllowedLicense(item.license)) return false;
      const t = item.title.toLowerCase();
      if (/(map|logo|diagram|drawing|painting|stamp|poster|coat_of_arms|flag|chart|collage|svg|sketch|icon)/.test(t)) return false;
      return true;
    });
}

async function downloadFile(url, dest) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'BottleSeaRefCollector/1.0 (https://localhost)' }
  });
  if (!res.ok) throw new Error(`Download failed ${res.status} for ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 15000) throw new Error(`File too small (${buf.length} bytes)`);
  fs.writeFileSync(dest, buf);
}

async function main() {
  const credits = [];
  const usedTitles = new Set();

  for (const [shot, spec] of Object.entries(PLAN)) {
    const shotDir = path.join(REFS_DIR, shot);
    fs.mkdirSync(shotDir, { recursive: true });
    let saved = 0;

    for (const query of spec.queries) {
      if (saved >= spec.target) break;
      console.log(`[${shot}] Searching: "${query}"`);
      let results = [];
      try {
        results = await searchCommons(query, 15);
      } catch (err) {
        console.warn(`  Search failed: ${err.message}`);
        continue;
      }

      for (const item of results) {
        if (saved >= spec.target) break;
        if (usedTitles.has(item.title)) continue;
        usedTitles.add(item.title);

        const ext = item.mime === 'image/png' ? 'png' : item.mime === 'image/webp' ? 'webp' : 'jpg';
        const filename = `${String(saved + 1).padStart(2, '0')}-${sanitizeName(item.title)}.${ext}`;
        const dest = path.join(shotDir, filename);

        try {
          await downloadFile(item.thumbUrl, dest);
          saved++;
          credits.push({
            file: `${shot}/${filename}`,
            title: item.title.replace(/^File:/i, ''),
            author: item.author.slice(0, 80),
            license: item.license,
            source: item.pageUrl,
            search: query
          });
          console.log(`  Saved ${shot}/${filename} (${item.license})`);
        } catch (err) {
          console.warn(`  Skip ${item.title}: ${err.message}`);
        }
        await new Promise((r) => setTimeout(r, 300));
      }
    }
  }

  const lines = [
    '# Reference Photo Credits',
    '',
    'These photographs are used strictly as local visual references for lighting, color, proportion, and composition. They are never shipped in the build.',
    '',
    '| File | Title | Author | License | Source | Search |',
    '|---|---|---|---|---|---|',
    ...credits.map(
      (c) => `| ${c.file} | ${c.title.replace(/\|/g, '/')} | ${c.author.replace(/\|/g, '/')} | ${c.license} | ${c.source} | ${c.search} |`
    )
  ];
  fs.writeFileSync(path.join(REFS_DIR, 'CREDITS.md'), lines.join('\n') + '\n');
  console.log(`\nDone. Saved ${credits.length} references to refs/ and wrote refs/CREDITS.md.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
