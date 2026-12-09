const path = require('path');
const express = require('express');
const { convertHtmlToGif, checkFfmpeg, closeBrowser } = require('./src/converter');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const MAX_CONCURRENT_JOBS = Math.max(1, Number(process.env.MAX_CONCURRENT_JOBS) || 2);

// Terima payload HTML berukuran besar (hingga 15 MB)
app.use(express.json({ limit: '15mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Antrean sederhana di memori agar Chromium + FFmpeg tidak membebani CPU/RAM bersamaan
let activeJobs = 0;
const jobQueue = [];

function enqueueJob(taskFn) {
  return new Promise((resolve, reject) => {
    const run = async () => {
      activeJobs += 1;
      try {
        const result = await taskFn();
        resolve(result);
      } catch (err) {
        reject(err);
      } finally {
        activeJobs -= 1;
        if (jobQueue.length > 0) {
          const next = jobQueue.shift();
          next();
        }
      }
    };

    if (activeJobs < MAX_CONCURRENT_JOBS) {
      run();
    } else {
      jobQueue.push(run);
    }
  });
}

app.get('/api/health', async (_req, res) => {
  const ffmpegVersion = await checkFfmpeg();
  res.json({
    status: ffmpegVersion ? 'ok' : 'degraded',
    ffmpeg: ffmpegVersion || 'not found',
    activeJobs,
    queuedJobs: jobQueue.length,
    maxConcurrentJobs: MAX_CONCURRENT_JOBS
  });
});

app.post('/api/convert', async (req, res) => {
  try {
    const {
      html,
      selector,
      clip,
      viewport,
      deviceScaleFactor,
      actions,
      duration,
      fps,
      outputWidth,
      waitBeforeRecord,
      backgroundColor
    } = req.body || {};

    if (!html || typeof html !== 'string' || !html.trim()) {
      return res.status(400).json({ error: 'Field "html" wajib diisi.' });
    }

    const { buffer, meta } = await enqueueJob(() =>
      convertHtmlToGif({
        html,
        selector,
        clip,
        viewport,
        deviceScaleFactor,
        actions,
        duration,
        fps,
        outputWidth,
        waitBeforeRecord,
        backgroundColor
      })
    );

    res.setHeader('Content-Type', 'image/gif');
    res.setHeader('Content-Disposition', 'inline; filename="animation.gif"');
    res.setHeader('X-Gif-Frames', String(meta.frames));
    res.setHeader('X-Gif-Fps', String(meta.fps));
    res.setHeader('X-Gif-Duration', String(meta.duration));
    res.setHeader('X-Gif-Size', String(meta.sizeBytes));
    return res.send(buffer);
  } catch (err) {
    console.error('[convert error]', err);
    return res.status(500).json({
      error: err.message || 'Gagal mengonversi HTML ke GIF.'
    });
  }
});

const server = app.listen(PORT, () => {
  console.log(`HTML-to-GIF App berjalan di http://localhost:${PORT}`);
});

async function shutdown() {
  console.log('Menutup server...');
  server.close(async () => {
    await closeBrowser();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
