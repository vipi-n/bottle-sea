import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const ROOT = process.cwd();
const MEDIA_DIR = path.join(ROOT, 'media');
fs.mkdirSync(MEDIA_DIR, { recursive: true });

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

const PORT = 4183;
const URL_BASE = `http://127.0.0.1:${PORT}/`;
const FPS = 60;
const DURATION = 50.0;
const TOTAL_FRAMES = Math.round(DURATION * FPS); // 3000 frames @ 1920x1080 60fps
const SUBSAMPLES = 2; // 2-tap cinema shutter motion blur on ultra settings

const HERO_STILLS = [
  { t: 1.0,  file: '01-hero-cliffs.png' },
  { t: 12.4, file: '02-lighthouse-headland.png' },
  { t: 20.0, file: '03-fishing-village.png' },
  { t: 32.8, file: '04-golden-waves.png' },
  { t: 48.5, file: '05-bottle-reveal.png' }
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
      // starting
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Preview server failed to start');
}

async function run() {
  const server = await startServer();
  let browser;
  const wavPath = path.join(MEDIA_DIR, '.tmp-audio.wav');
  const outMp4 = path.join(MEDIA_DIR, 'bottle-sea-film.mp4');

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
      viewport: { width: 1920, height: 1080 },
      deviceScaleFactor: 1
    });
    const page = await context.newPage();

    console.log('Opening ultra recording page (?hud=0&record=1) at 1920x1080...');
    await page.goto(`${URL_BASE}?hud=0&record=1`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.__BOTTLE_SEA__?.ready), { timeout: 20000 });

    // 1. Capture 5 ultra-quality 1920x1080 hero PNG stills
    console.log('Rendering 5 hero stills (1920x1080 PNG)...');
    for (const s of HERO_STILLS) {
      await page.evaluate((t) => window.__BOTTLE_SEA__.seek(t), s.t);
      await page.waitForTimeout(40);
      const dest = path.join(MEDIA_DIR, s.file);
      await page.screenshot({ path: dest });
      console.log(`  Saved media/${s.file}`);
    }

    // 2. Render exact 50-second synthesized stereo WAV audio from the page's own Web Audio engine
    console.log('Synthesizing 50s stereo procedural soundtrack via OfflineAudioContext...');
    const wavB64 = await page.evaluate(() => window.__BOTTLE_SEA__.renderAudioWavBase64());
    fs.writeFileSync(wavPath, Buffer.from(wavB64, 'base64'));
    console.log(`  Audio synthesized (${(fs.statSync(wavPath).size / 1024 / 1024).toFixed(2)} MB WAV)`);

    // 3. Stream 3000 motion-blurred 1920x1080 frames directly into ffmpeg H.264 + AAC muxer!
    console.log(`Rendering ${TOTAL_FRAMES} frames (1920x1080 @ ${FPS}fps, ${SUBSAMPLES}x shutter motion blur)...`);
    const ffmpeg = spawn('ffmpeg', [
      '-y',
      '-f', 'image2pipe',
      '-vcodec', 'mjpeg',
      '-framerate', String(FPS),
      '-i', '-',
      '-i', wavPath,
      '-c:v', 'libx264',
      '-pix_fmt', 'yuv420p',
      '-preset', 'medium',
      '-crf', '17',
      '-movflags', '+faststart',
      '-c:a', 'aac',
      '-b:a', '192k',
      '-shortest',
      outMp4
    ], { stdio: ['pipe', 'ignore', 'pipe'] });

    let ffStderr = '';
    ffmpeg.stderr.on('data', (d) => {
      ffStderr += d.toString();
    });

    const t0 = Date.now();
    const dt = 1 / FPS;

    for (let f = 0; f < TOTAL_FRAMES; f++) {
      const t = f * dt;
      const dataUrl = await page.evaluate(
        ({ time, frameDt, subs }) => window.__BOTTLE_SEA__.renderFrameWithMotionBlur(time, frameDt, subs),
        { time: t, frameDt: dt, subs: SUBSAMPLES }
      );
      const jpgBuf = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');

      if (!ffmpeg.stdin.write(jpgBuf)) {
        await new Promise((resolve) => ffmpeg.stdin.once('drain', resolve));
      }

      if ((f + 1) % 300 === 0 || f === TOTAL_FRAMES - 1) {
        const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
        const pct = (((f + 1) / TOTAL_FRAMES) * 100).toFixed(0);
        console.log(`  [${pct}%] Frame ${f + 1}/${TOTAL_FRAMES} (t=${t.toFixed(1)}s) — ${elapsed}s elapsed`);
      }
    }

    ffmpeg.stdin.end();
    const exitCode = await new Promise((resolve) => ffmpeg.on('close', resolve));
    if (exitCode !== 0) {
      throw new Error(`ffmpeg failed (${exitCode}):\n${ffStderr.slice(-1200)}`);
    }

    if (fs.existsSync(wavPath)) fs.unlinkSync(wavPath);
    const sizeMb = (fs.statSync(outMp4).size / 1024 / 1024).toFixed(2);
    console.log(`\nFilm rendered successfully: media/bottle-sea-film.mp4 (${sizeMb} MB, 1920x1080 60fps + procedural stereo audio)`);
  } finally {
    if (fs.existsSync(wavPath)) fs.unlinkSync(wavPath);
    if (browser) await browser.close();
    server.kill('SIGTERM');
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
