const fs = require('fs/promises');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { chromium } = require('playwright');

const execFileAsync = promisify(execFile);

let browserPromise = null;

async function getBrowser() {
  if (!browserPromise) {
    browserPromise = chromium.launch({
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--font-render-hinting=none'
      ]
    });
  }
  return browserPromise;
}

async function closeBrowser() {
  if (browserPromise) {
    const browser = await browserPromise;
    await browser.close();
    browserPromise = null;
  }
}

async function checkFfmpeg() {
  try {
    const { stdout } = await execFileAsync('ffmpeg', ['-version']);
    return stdout.split('\n')[0] || 'ffmpeg available';
  } catch {
    return null;
  }
}

/**
 * Jalankan daftar aksi opsional sebelum perekaman dimulai.
 * Format item:
 *  - { click: "#btn-id" }
 *  - { clickText: "Jalankan Job Archive DB" }
 *  - { wait: 500 }
 */
async function runActions(page, actions = []) {
  if (!Array.isArray(actions) || actions.length === 0) return;

  for (const action of actions) {
    if (!action || typeof action !== 'object') continue;

    if (typeof action.click === 'string' && action.click.trim()) {
      await page.locator(action.click.trim()).first().click({ timeout: 10000 });
    } else if (typeof action.clickText === 'string' && action.clickText.trim()) {
      await page.getByText(action.clickText.trim(), { exact: false }).first().click({ timeout: 10000 });
    }

    if (typeof action.wait === 'number' && action.wait > 0) {
      const clampedWait = Math.min(Math.max(action.wait, 0), 10000);
      await page.waitForTimeout(clampedWait);
    }
  }
}

/**
 * Mengonversi HTML animasi menjadi Buffer GIF menggunakan Playwright + FFmpeg (2-pass palette).
 */
async function convertHtmlToGif(options) {
  const {
    html,
    selector = '',
    clip = null,
    viewport = { width: 1280, height: 900 },
    deviceScaleFactor = 2,
    actions = [],
    duration = 5,
    fps = 15,
    outputWidth = null,
    waitBeforeRecord = 300,
    backgroundColor = '#ffffff'
  } = options;

  if (!html || typeof html !== 'string') {
    throw new Error('Field "html" wajib diisi berupa string HTML.');
  }

  const safeDuration = Math.min(Math.max(Number(duration) || 5, 1), 20);
  const safeFps = Math.min(Math.max(Math.round(Number(fps) || 15), 5), 30);
  const safeWidth = Math.min(Math.max(Math.round(Number(viewport?.width) || 1280), 200), 2560);
  const safeHeight = Math.min(Math.max(Math.round(Number(viewport?.height) || 900), 200), 2560);
  const safeScale = Math.min(Math.max(Number(deviceScaleFactor) || 1, 1), 2);
  const safeWait = Math.min(Math.max(Number(waitBeforeRecord) || 0, 0), 10000);

  const jobId = crypto.randomBytes(8).toString('hex');
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), `html2gif-${jobId}-`));
  const framesDir = path.join(tmpDir, 'frames');
  await fs.mkdir(framesDir, { recursive: true });

  const palettePath = path.join(tmpDir, 'palette.png');
  const outputPath = path.join(tmpDir, 'output.gif');

  const browser = await getBrowser();
  const context = await browser.newContext({
    viewport: { width: safeWidth, height: safeHeight },
    deviceScaleFactor: safeScale
  });

  const page = await context.newPage();

  try {
    // Set konten HTML dan tunggu aset selesai dimuat
    await page.setContent(html, { waitUntil: 'networkidle', timeout: 30000 });

    // Pastikan background halaman tidak transparan jika tidak ditentukan oleh HTML
    if (backgroundColor) {
      await page.evaluate((bg) => {
        if (!document.body.style.background && !document.body.style.backgroundColor) {
          document.body.style.backgroundColor = bg;
        }
      }, backgroundColor);
    }

    // Jalankan aksi interaktif opsional (klik tab / tombol pemicu animasi)
    await runActions(page, actions);

    if (safeWait > 0) {
      await page.waitForTimeout(safeWait);
    }

    // Tentukan target tangkapan: selector elemen tertentu, clip manual, atau full viewport
    let captureBox = { x: 0, y: 0, width: safeWidth, height: safeHeight };

    if (selector && typeof selector === 'string' && selector.trim()) {
      const targetLocator = page.locator(selector.trim()).first();
      await targetLocator.waitFor({ state: 'visible', timeout: 10000 });
      await targetLocator.scrollIntoViewIfNeeded();
      const box = await targetLocator.boundingBox();
      if (!box || box.width < 2 || box.height < 2) {
        throw new Error(`Elemen "${selector}" ditemukan tetapi ukurannya tidak valid.`);
      }
      captureBox = {
        x: Math.max(0, box.x),
        y: Math.max(0, box.y),
        width: Math.max(10, box.width),
        height: Math.max(10, box.height)
      };
    } else if (clip && typeof clip === 'object') {
      captureBox = {
        x: Math.max(0, Number(clip.x) || 0),
        y: Math.max(0, Number(clip.y) || 0),
        width: Math.max(10, Number(clip.width) || safeWidth),
        height: Math.max(10, Number(clip.height) || safeHeight)
      };
    }

    // Rekam frame via CDP Page.captureScreenshot (JPEG q95) + tulis file asinkron agar FPS tinggi & mulus
    const cdp = await context.newCDPSession(page);
    const frameIntervalMs = 1000 / safeFps;
    const targetDurationMs = safeDuration * 1000;
    const maxFrames = Math.max(2, Math.round(safeDuration * safeFps));
    const startTime = Date.now();
    const frameEntries = [];
    const writePromises = [];

    const cdpClip = {
      x: captureBox.x,
      y: captureBox.y,
      width: captureBox.width,
      height: captureBox.height,
      scale: safeScale
    };

    for (let i = 0; i < maxFrames; i++) {
      const targetTime = startTime + i * frameIntervalMs;
      const now = Date.now();
      if (i >= 2 && now - startTime >= targetDurationMs) {
        break;
      }

      const delay = targetTime - now;
      if (delay > 2) {
        await page.waitForTimeout(delay);
      }

      const captureStart = Date.now() - startTime;
      const { data } = await cdp.send('Page.captureScreenshot', {
        format: 'jpeg',
        quality: 95,
        clip: cdpClip,
        fromSurface: true
      });

      const frameName = `frame_${String(i).padStart(5, '0')}.jpg`;
      const frameFile = path.join(framesDir, frameName);
      writePromises.push(fs.writeFile(frameFile, Buffer.from(data, 'base64')));
      frameEntries.push({ name: frameName, timeMs: captureStart });
    }

    await Promise.all(writePromises);
    await cdp.detach().catch(() => {});

    const totalElapsedMs = Math.max(100, Date.now() - startTime);
    const totalFrames = frameEntries.length;
    const avgFrameSec = Math.max(0.02, (totalElapsedMs / 1000) / totalFrames);

    // Tulis file concat FFmpeg dengan durasi aktual tiap frame agar tidak fast-forward
    const concatLines = [];
    for (let i = 0; i < totalFrames; i++) {
      const durSec =
        i < totalFrames - 1
          ? Math.max(0.02, (frameEntries[i + 1].timeMs - frameEntries[i].timeMs) / 1000)
          : avgFrameSec;
      concatLines.push(`file '${frameEntries[i].name}'`);
      concatLines.push(`duration ${durSec.toFixed(4)}`);
    }
    // FFmpeg concat demuxer membutuhkan pengulangan frame terakhir agar durasinya diterapkan
    concatLines.push(`file '${frameEntries[totalFrames - 1].name}'`);

    const concatPath = path.join(framesDir, 'frames.txt');
    await fs.writeFile(concatPath, concatLines.join('\n') + '\n', 'utf8');

    // Susun filter FFmpeg: opsional resize agar ukuran file terkendali + 2-pass palette
    const scaleFilter =
      outputWidth && Number(outputWidth) >= 100 && Number(outputWidth) <= 2560
        ? `scale=${Math.round(Number(outputWidth))}:-1:flags=lanczos,`
        : '';

    // Pass 1: Buat palet warna optimal (stats_mode=full agar teks statis & garis diagram tetap tajam)
    await execFileAsync('ffmpeg', [
      '-y',
      '-f', 'concat',
      '-safe', '0',
      '-i', concatPath,
      '-vf', `${scaleFilter}palettegen=stats_mode=full:max_colors=256:reserve_transparent=0`,
      palettePath
    ]);

    // Pass 2: Render GIF dengan palet warna optimal & durasi aktual tiap frame
    await execFileAsync('ffmpeg', [
      '-y',
      '-f', 'concat',
      '-safe', '0',
      '-i', concatPath,
      '-i', palettePath,
      '-lavfi', `${scaleFilter}paletteuse=dither=bayer:bayer_scale=2:diff_mode=rectangle`,
      '-loop', '0',
      outputPath
    ]);

    const actualDurationSec = Number((totalElapsedMs / 1000).toFixed(2));
    const actualFps = Number((totalFrames / actualDurationSec).toFixed(1));
    const gifBuffer = await fs.readFile(outputPath);
    return {
      buffer: gifBuffer,
      meta: {
        frames: totalFrames,
        fps: actualFps,
        duration: actualDurationSec,
        sizeBytes: gifBuffer.length
      }
    };
  } finally {
    await context.close().catch(() => {});
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

module.exports = {
  convertHtmlToGif,
  checkFfmpeg,
  closeBrowser
};
