import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const ROOT = process.cwd();
const CHROME_CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium'
];
const executablePath = CHROME_CANDIDATES.find((p) => fs.existsSync(p));
if (!executablePath) {
  console.error('Chrome binary not found');
  process.exit(1);
}

const PORT = 4181;
const URL_BASE = `http://127.0.0.1:${PORT}/`;

const SHOTS = [
  { id: '01-hero-cliffs', t: 1.0, label: '01 Hero Cliffs (1.0s)', ref: 'cliffs/01-algarve-in-portugal.jpg' },
  { id: '02-lighthouse', t: 12.4, label: '02 Lighthouse Headland (12.4s)', ref: 'village/01-beachy-head-and-lighthouse-east-sussex-england-a.jpg' },
  { id: '03-lighthouse-village', t: 20.0, label: '03 Harbour Village (20.0s)', ref: 'village/06-cassis-harbour.jpg' },
  { id: '04-golden-waves', t: 32.8, label: '04 Golden Waves (32.8s)', ref: 'waves/02-yellow-sea-light.jpg' },
  { id: '05-glass-crossing', t: 42.2, label: '05 Glass Crossing (42.2s)', ref: 'bottle/01-nelson-s-ship-in-a-bottle-03.jpg' },
  { id: '06-bottle-windowsill', t: 48.5, label: '06 Bottle Reveal (48.5s)', ref: 'bottle/02-d-lmen-alte-brennerei-l-hning-2015-8677-81.jpg' }
];

async function startServer() {
  const viteBin = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  const proc = spawn(process.execPath, [viteBin, 'preview', '--port', String(PORT), '--host', '127.0.0.1', '--strictPort'], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  for (let i = 0; i < 45; i++) {
    try {
      const res = await fetch(URL_BASE);
      if (res.ok) return proc;
    } catch {
      // booting
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Vite preview failed to start');
}

async function run() {
  const runId = `run-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}`;
  const outDir = path.join(ROOT, '.world-check', runId);
  fs.mkdirSync(outDir, { recursive: true });

  const server = await startServer();
  const consoleErrors = [];
  const pageErrors = [];
  let browser;

  try {
    browser = await chromium.launch({
      executablePath,
      headless: true,
      args: [
        '--use-gl=angle',
        '--use-angle=metal',
        '--enable-webgl',
        '--ignore-gpu-blocklist',
        '--window-size=1920,1080'
      ]
    });

    const context = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      deviceScaleFactor: 1
    });
    const page = await context.newPage();
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(m.text());
    });
    page.on('pageerror', (e) => pageErrors.push(String(e)));

    await page.goto(`${URL_BASE}?hud=0&paused=1`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.__BOTTLE_SEA__?.ready), { timeout: 15000 });

    const shotResults = [];
    for (const s of SHOTS) {
      await page.evaluate((t) => window.__BOTTLE_SEA__.seek(t), s.t);
      await page.waitForTimeout(80);
      const metrics = await page.evaluate(() => window.__BOTTLE_SEA__.getMetrics());
      const shotPath = path.join(outDir, `${s.id}.png`);
      await page.screenshot({ path: shotPath });

      // Pixel histogram analysis inside browser canvas
      const imgStats = await page.evaluate(async (dataUrl) => {
        const img = new Image();
        img.src = dataUrl;
        await img.decode();
        const c = document.createElement('canvas');
        c.width = 320;
        c.height = 180;
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0, 320, 180);
        const d = ctx.getImageData(0, 0, 320, 180).data;
        let lumSum = 0;
        let blacks = 0;
        let whites = 0;
        let satSum = 0;
        const total = d.length / 4;
        for (let i = 0; i < d.length; i += 4) {
          const r = d[i] / 255;
          const g = d[i + 1] / 255;
          const b = d[i + 2] / 255;
          const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          lumSum += lum;
          if (lum < 0.025) blacks++;
          if (r > 0.985 && g > 0.985 && b > 0.985) whites++;
          const mx = Math.max(r, g, b);
          const mn = Math.min(r, g, b);
          satSum += mx > 0.001 ? (mx - mn) / mx : 0;
        }
        return {
          avgLum: +(lumSum / total).toFixed(3),
          pureBlackPct: +((blacks / total) * 100).toFixed(2),
          pureWhitePct: +((whites / total) * 100).toFixed(2),
          avgSat: +(satSum / total).toFixed(3)
        };
      }, `data:image/png;base64,${fs.readFileSync(shotPath).toString('base64')}`);

      shotResults.push({ ...s, metrics, imgStats, shotPath });
      console.log(`Captured ${s.id}: lum=${imgStats.avgLum} black=${imgStats.pureBlackPct}% white=${imgStats.pureWhitePct}% calls=${metrics.calls}`);
    }

    // Extra village close-up at t=21.5s to verify terracotta village & boats up close
    await page.evaluate(() => window.__BOTTLE_SEA__.seek(21.5));
    await page.waitForTimeout(80);
    await page.screenshot({ path: path.join(outDir, '03b-harbour-boats.png') });

    // Slow-motion strip (0.25x motion check over 4 steps across sea-arch gulls & breaking waves!)
    const slowStrip = [];
    for (let i = 0; i < 4; i++) {
      const t = 4.2 + i * 0.28;
      await page.evaluate((tv) => window.__BOTTLE_SEA__.seek(tv), t);
      await page.waitForTimeout(50);
      const sp = path.join(outDir, `slow-${i}.png`);
      await page.screenshot({ path: sp });
      slowStrip.push({ t, path: sp });
    }

    // Live FPS + interactive HUD verification
    const hudPage = await context.newPage();
    hudPage.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(m.text());
    });
    hudPage.on('pageerror', (e) => pageErrors.push(String(e)));
    await hudPage.goto(URL_BASE, { waitUntil: 'networkidle' });
    await hudPage.waitForFunction(() => Boolean(window.__BOTTLE_SEA__?.ready));
    await hudPage.waitForTimeout(300);
    await hudPage.screenshot({ path: path.join(outDir, '00-opening-with-ui.png') });
    await hudPage.click('#btn-start-film');
    await hudPage.waitForTimeout(1800);
    const livePerf = await hudPage.evaluate(() => window.__BOTTLE_SEA__.getMetrics());
    await hudPage.click('#btn-view-toggle'); // Test pull back to windowsill!
    await hudPage.waitForTimeout(1000);
    const toggleMetrics = await hudPage.evaluate(() => window.__BOTTLE_SEA__.getMetrics());
    await hudPage.close();

    // Stitch contact-sheet.png using HTML5 canvas inside Playwright (3 rows: shots, refs, slow-mo strip!)
    const sheetPage = await browser.newPage({ viewport: { width: 1920, height: 1180 } });
    const toDataUrl = (filePath) => {
      if (!fs.existsSync(filePath)) return '';
      const ext = path.extname(filePath).toLowerCase() === '.png' ? 'image/png' : 'image/jpeg';
      return `data:${ext};base64,${fs.readFileSync(filePath).toString('base64')}`;
    };

    const payload = {
      shots: shotResults.map((s) => ({
        label: s.label,
        stats: `lum ${s.imgStats.avgLum} | blk ${s.imgStats.pureBlackPct}% | wht ${s.imgStats.pureWhitePct}%`,
        src: toDataUrl(s.shotPath),
        refSrc: toDataUrl(path.join(ROOT, 'refs', s.ref)),
        refName: s.ref
      })),
      slow: slowStrip.map((s) => ({
        label: `0.25x motion t=${s.t.toFixed(2)}s`,
        src: toDataUrl(s.path)
      }))
    };

    const sheetB64 = await sheetPage.evaluate(async (data) => {
      const W = 1920;
      const H = 1080;
      const c = document.createElement('canvas');
      c.width = W;
      c.height = H;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#12151a';
      ctx.fillRect(0, 0, W, H);

      const loadImg = (src) =>
        new Promise((res) => {
          if (!src) return res(null);
          const im = new Image();
          im.onload = () => res(im);
          im.onerror = () => res(null);
          im.src = src;
        });

      const pad = 12;
      const cols = 6;
      const cellW = Math.floor((W - pad * (cols + 1)) / cols);
      const cellH = Math.floor(cellW * 0.58);

      ctx.font = 'bold 15px -apple-system, sans-serif';
      ctx.fillStyle = '#e8edf2';
      ctx.fillText('BOTTLE SEA — WORLD CHECK (TOP: RENDERS · MIDDLE: REAL REFERENCES · BOTTOM: 0.25x MOTION STRIP)', pad, 24);

      for (let i = 0; i < data.shots.length; i++) {
        const s = data.shots[i];
        const x = pad + i * (cellW + pad);

        // Row 1: Render
        const rY = 40;
        const rImg = await loadImg(s.src);
        if (rImg) ctx.drawImage(rImg, x, rY, cellW, cellH);
        ctx.fillStyle = '#fff';
        ctx.font = 'bold 12px -apple-system, sans-serif';
        ctx.fillText(s.label, x, rY + cellH + 16);
        ctx.fillStyle = '#9db4c8';
        ctx.font = '11px monospace';
        ctx.fillText(s.stats, x, rY + cellH + 31);

        // Row 2: Closest real reference photo
        const refY = rY + cellH + 50;
        const refImg = await loadImg(s.refSrc);
        if (refImg) ctx.drawImage(refImg, x, refY, cellW, cellH);
        ctx.fillStyle = '#d4c3a3';
        ctx.font = '11px -apple-system, sans-serif';
        ctx.fillText(`REF: ${s.refName.slice(0, 34)}`, x, refY + cellH + 15);
      }

      // Row 3: Slow-motion 0.25x strip (4 frames across bottom)
      const sCols = 4;
      const sW = Math.floor((W - pad * (sCols + 1)) / sCols);
      const sH = Math.floor(sW * 0.56);
      const sY = 40 + (cellH + 50) * 2 + 24;
      for (let i = 0; i < data.slow.length; i++) {
        const x = pad + i * (sW + pad);
        const im = await loadImg(data.slow[i].src);
        if (im) ctx.drawImage(im, x, sY, sW, sH);
        ctx.fillStyle = '#a8d6cf';
        ctx.font = '12px monospace';
        ctx.fillText(data.slow[i].label, x, sY + sH + 16);
      }

      return c.toDataURL('image/png').split(',')[1];
    }, payload);

    fs.writeFileSync(path.join(outDir, 'contact-sheet.png'), Buffer.from(sheetB64, 'base64'));
    await sheetPage.close();

    // Must-fix gate checks
    const mustFix = [];
    if (consoleErrors.length) mustFix.push(`Console errors: ${consoleErrors.join('; ')}`);
    if (pageErrors.length) mustFix.push(`Page errors: ${pageErrors.join('; ')}`);
    for (const s of shotResults) {
      if (s.imgStats.avgLum < 0.24) mustFix.push(`${s.id} is too dark/moody (avgLum=${s.imgStats.avgLum})`);
      if (s.imgStats.pureBlackPct > 6.0) mustFix.push(`${s.id} has crushed blacks (${s.imgStats.pureBlackPct}%)`);
      if (s.imgStats.pureWhitePct > 18.0) mustFix.push(`${s.id} has excessive blown highlights (${s.imgStats.pureWhitePct}%)`);
    }

    const reportLines = [
      `# Bottle Sea — World Check Report (${runId})`,
      '',
      `- **Live FPS (1280x720 real Chrome GPU):** ${livePerf.fps} fps (draw calls: ${livePerf.calls}, triangles: ${livePerf.triangles})`,
      `- **Live playback advanced cleanly:** ${livePerf.time > 0.5}`,
      `- **Windowsill pull-back button transitioned cleanly:** mode=${toggleMetrics.mode}, reveal=${toggleMetrics.reveal.toFixed(2)}`,
      `- **Console / Page Errors:** ${consoleErrors.length} / ${pageErrors.length}`,
      '',
      '## Must Fix',
      mustFix.length === 0 ? '- None! All quantitative checks passed.' : mustFix.map((m) => `- ${m}`).join('\n'),
      '',
      '## Shot Metrics',
      '| Shot | Avg Lum | Pure Black % | Pure White % | Avg Sat | Calls |',
      '|---|---|---|---|---|---|',
      ...shotResults.map(
        (s) => `| ${s.label} | ${s.imgStats.avgLum} | ${s.imgStats.pureBlackPct}% | ${s.imgStats.pureWhitePct}% | ${s.imgStats.avgSat} | ${s.metrics.calls} |`
      )
    ];

    const reportPath = path.join(outDir, 'report.md');
    fs.writeFileSync(reportPath, reportLines.join('\n') + '\n');
    console.log(`\nReport written: ${reportPath}`);
    console.log(`Contact sheet:  ${path.join(outDir, 'contact-sheet.png')}`);
    console.log(`Must fix count: ${mustFix.length}`);
    if (mustFix.length) console.log(mustFix.join('\n'));
  } finally {
    if (browser) await browser.close();
    server.kill('SIGTERM');
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
