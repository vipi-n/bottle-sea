import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(process.cwd());
const REFS_DIR = path.join(ROOT, 'refs');

// Remove weak matches from pass 1
const REMOVE = [
  'cliffs/02-portugal-algarve-cliffs-on-a-dull-day-2512014434.jpg',
  'village/02-belle-tout-lighthouse-march-2017.jpg',
  'village/03-beachy-head-march-2017-01.jpg',
  'village/05-rubh-a-mhail-lighthouse-7816663444.jpg',
  'waves/01-sunset-surfew-waves.jpg',
  'waves/02-nr-vorupoer-2013-12-29-1-cropped.jpg',
  'waves/03-breaking-wave-at-pier-at-sunset-n-rre-vorup-r-de.jpg',
  'waves/04-cascading-waves-at-kallbadhuset-lysekil.jpg',
  'bottle/02-impossible-bottle-6760956587.jpg',
  'bottle/03-ship-in-a-bottle-fourth-plinth-trafalgar-square-.jpg',
  'bottle/04-ship-in-a-bottle-fourth-plinth-trafalgar-square-.jpg'
];

for (const rel of REMOVE) {
  const full = path.join(REFS_DIR, rel);
  if (fs.existsSync(full)) fs.unlinkSync(full);
}

const TARGETS = {
  cliffs: {
    startIdx: 6,
    need: 1,
    queries: ['Ponta da Piedade', 'Cala Macarella', 'Praia da Marinha']
  },
  village: {
    startIdx: 6,
    need: 3,
    queries: ['Cassis harbour', 'Vernazza harbour', 'Symi harbour', 'Rovinj harbour']
  },
  waves: {
    startIdx: 1,
    need: 4,
    queries: ['sun glitter sea', 'sun path ocean', 'golden sea sunset', 'Mediterranean sea sunset waves', 'sparkling sea sunlight']
  },
  bottle: {
    startIdx: 2,
    need: 3,
    queries: ['bottles on windowsill', 'glass bottle sunlight window', 'wine bottle cork wooden', 'clear glass bottle light']
  }
};

const ALLOWED = ['cc0', 'cc-zero', 'public domain', 'pd', 'cc by', 'cc-by'];
const stripHtml = (s) => (s || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
const sanitize = (s) =>
  s.replace(/^File:/i, '').replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 44);

async function search(query) {
  const params = new URLSearchParams({
    action: 'query',
    generator: 'search',
    gsrsearch: `${query} filetype:bitmap`,
    gsrnamespace: '6',
    gsrlimit: '15',
    prop: 'imageinfo',
    iiprop: 'url|extmetadata|mime|size',
    iiurlwidth: '1280',
    format: 'json',
    origin: '*'
  });
  const res = await fetch(`https://commons.wikimedia.org/w/api.php?${params}`, {
    headers: { 'User-Agent': 'BottleSeaRefCollector/1.0' }
  });
  const data = await res.json();
  return Object.values(data?.query?.pages || [])
    .map((p) => {
      const info = p.imageinfo?.[0];
      if (!info) return null;
      const meta = info.extmetadata || {};
      const license = stripHtml(meta.LicenseShortName?.value || meta.License?.value || '');
      const author = stripHtml(meta.Artist?.value || meta.Credit?.value || 'Unknown');
      return {
        title: p.title,
        pageUrl: `https://commons.wikimedia.org/wiki/${encodeURIComponent(p.title.replace(/ /g, '_'))}`,
        thumbUrl: info.thumburl || info.url,
        mime: info.mime || '',
        width: info.width || 0,
        height: info.height || 0,
        license,
        author
      };
    })
    .filter(Boolean)
    .filter((x) => {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(x.mime)) return false;
      if (x.width < 900 || x.height < 550) return false;
      const r = x.width / x.height;
      if (r < 1.15 || r > 2.35) return false;
      const l = x.license.toLowerCase();
      if (!l || l.includes('nc') || l.includes('nd')) return false;
      if (!ALLOWED.some((k) => l.includes(k))) return false;
      const t = x.title.toLowerCase();
      if (/(map|logo|diagram|drawing|painting|stamp|poster|flag|chart|svg|sketch|night|bw|black_and_white|person|portrait|trafalgar)/.test(t)) return false;
      return true;
    });
}

async function run() {
  const existingCreditsMd = fs.existsSync(path.join(REFS_DIR, 'CREDITS.md'))
    ? fs.readFileSync(path.join(REFS_DIR, 'CREDITS.md'), 'utf8')
    : '';
  const keptRows = existingCreditsMd
    .split('\n')
    .filter((l) => l.startsWith('| ') && !l.startsWith('| File') && !l.startsWith('|---'))
    .filter((l) => {
      const file = l.split('|')[1].trim();
      return fs.existsSync(path.join(REFS_DIR, file));
    });

  const newRows = [];
  const used = new Set();

  for (const [shot, spec] of Object.entries(TARGETS)) {
    const dir = path.join(REFS_DIR, shot);
    fs.mkdirSync(dir, { recursive: true });
    let count = 0;
    for (const q of spec.queries) {
      if (count >= spec.need) break;
      console.log(`[${shot}] Searching: "${q}"`);
      const items = await search(q).catch(() => []);
      for (const item of items) {
        if (count >= spec.need) break;
        if (used.has(item.title)) continue;
        used.add(item.title);
        const ext = item.mime === 'image/png' ? 'png' : item.mime === 'image/webp' ? 'webp' : 'jpg';
        const fname = `${String(spec.startIdx + count).padStart(2, '0')}-${sanitize(item.title)}.${ext}`;
        const dest = path.join(dir, fname);
        try {
          const res = await fetch(item.thumbUrl, { headers: { 'User-Agent': 'BottleSeaRefCollector/1.0' } });
          if (!res.ok) continue;
          const buf = Buffer.from(await res.arrayBuffer());
          if (buf.length < 20000) continue;
          fs.writeFileSync(dest, buf);
          count++;
          newRows.push(
            `| ${shot}/${fname} | ${item.title.replace(/^File:/i, '').replace(/\|/g, '/')} | ${item.author.slice(0, 75).replace(/\|/g, '/')} | ${item.license} | ${item.pageUrl} | ${q} |`
          );
          console.log(`  Saved ${shot}/${fname} (${item.license})`);
        } catch {
          // skip
        }
        await new Promise((r) => setTimeout(r, 250));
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
    ...keptRows,
    ...newRows
  ];
  fs.writeFileSync(path.join(REFS_DIR, 'CREDITS.md'), lines.join('\n') + '\n');
  console.log(`\nTotal curated references: ${keptRows.length + newRows.length}`);
}

run();
