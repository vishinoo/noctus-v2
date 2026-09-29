// Renders noctus_demo.html to MP4, frame by frame (every frame is render(t)).
//   node render.mjs                 → noctus_demo.mp4 (1920×1080, 30 fps)
//   node render.mjs --stills 3,14   → stills at those seconds (for checking)
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { createRequire } from 'node:module';
const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT || 'playwright');

const FPS = 30;
const args = process.argv.slice(2);
const stills = args[0] === '--stills' ? args[1].split(',').map(Number) : null;

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
await page.goto(pathToFileURL(path.join(here, 'noctus_demo.html')).href + '?capture=1', { waitUntil: 'networkidle' });
await page.evaluate(() => document.fonts.ready);
const END = await page.evaluate(() => window.END);

if (stills) {
  for (const s of stills) {
    await page.evaluate(t => window.render(t), s);
    await page.screenshot({ path: path.join(here, `still-${String(s).replace('.', '_')}.png`) });
  }
  console.log('stills:', stills.join(', '));
} else {
  const out = path.join(here, 'noctus_demo.mp4');
  const ff = spawn('ffmpeg', ['-y', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'slow', '-crf', '17', '-movflags', '+faststart', out], { stdio: ['pipe', 'inherit', 'inherit'] });
  const frames = Math.round(END * FPS);
  const t0 = Date.now();
  for (let f = 0; f < frames; f++) {
    await page.evaluate(t => window.render(t), f / FPS);
    const buf = await page.screenshot({ type: 'jpeg', quality: 94 });
    if (!ff.stdin.write(buf)) await new Promise(r => ff.stdin.once('drain', r));
    if (f % 150 === 0) console.log(`frame ${f}/${frames} · ${Math.round((Date.now() - t0) / 1000)}s`);
  }
  ff.stdin.end();
  await new Promise(r => ff.on('close', r));
  console.log('wrote', out);
}
await browser.close();
