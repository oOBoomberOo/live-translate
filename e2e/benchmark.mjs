/**
 * Measures the delay a reader sees: from "image is painted in the viewport" to
 * "its translation is on screen", on a comic-reader page, under a simulated
 * network. Latencies are assumptions, not measurements of Google's servers.
 *
 * Usage: node e2e/benchmark.mjs [path-to-built-extension] [output.json]
 */
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { launchExtension, startFakeGoogle, startSite, visionResponse } from './support/harness.mjs';

const extensionPath = resolve(process.argv[2] ?? 'dist');
const NETWORK = { visionMs: 600, translateMs: 120, uploadMbps: 20, downloadMbps: 50, cdnLatencyMs: 40 };
const PAGES = 8;
const SIZE = { width: 1400, height: 2000 };
const DWELL_MS = 2500;

/** Comic-like pages: line art, screentone and lettering, so file sizes are realistic. */
async function drawPages() {
  const browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chromium' },
  );
  const page = await browser.newPage();
  const encoded = await page.evaluate(
    ({ count, width, height }) => {
      let seed = 7;
      const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      return Array.from({ length: count }, (_, n) => {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, width, height);
        ctx.fillStyle = '#777';
        for (let y = 0; y < height; y += 7) {
          for (let x = 0; x < width; x += 7) if ((x * y + n * 97) % 11 < 6) ctx.fillRect(x, y, 3, 3);
        }
        for (let i = 0; i < 900; i++) {
          ctx.strokeStyle = `rgba(0,0,0,${0.3 + random() * 0.7})`;
          ctx.lineWidth = 1 + random() * 4;
          ctx.beginPath();
          ctx.moveTo(random() * width, random() * height);
          ctx.quadraticCurveTo(random() * width, random() * height, random() * width, random() * height);
          ctx.stroke();
        }
        for (let i = 0; i < 6; i++) {
          ctx.fillStyle = '#fff';
          ctx.fillRect(100 + (i % 2) * 700, 100 + i * 300, 500, 180);
          ctx.fillStyle = '#000';
          ctx.font = '48px sans-serif';
          ctx.fillText(`Page ${n} bulle ${i}`, 130 + (i % 2) * 700, 200 + i * 300);
        }
        return canvas.toDataURL('image/jpeg', 0.85).split(',')[1];
      });
    },
    { count: PAGES, ...SIZE },
  );
  await browser.close();
  return encoded.map((data) => Buffer.from(data, 'base64'));
}

function imageWidth(bytes) {
  if (bytes[0] === 0x89) return bytes.readUInt32BE(16); // PNG
  let at = 2;
  while (bytes[at + 1] < 0xc0 || bytes[at + 1] > 0xc2) at += 2 + bytes.readUInt16BE(at + 2);
  return bytes.readUInt16BE(at + 7);
}

const images = await drawPages();
const google = await startFakeGoogle({
  ...NETWORK,
  ocr: (bytes) => {
    // Regions are reported in the pixels of the upload, which may be a reduced copy.
    const width = imageWidth(bytes);
    const scale = width / SIZE.width;
    return visionResponse(
      width,
      Math.round(SIZE.height * scale),
      Array.from({ length: 6 }, (_, i) => ({
        text: `Une bulle de texte ${i} ${Math.random().toString(36).slice(2, 8)}`,
        x: (125 + (i % 2) * 700) * scale,
        y: (130 + i * 300) * scale,
        w: 450 * scale,
        h: 120 * scale,
      })),
    );
  },
  translate: (text) => `[EN] ${text}`,
});
const cdn = await startSite(
  Object.fromEntries(
    images.map((body, i) => [`/${i}.jpg`, { body, type: 'image/jpeg', headers: { 'Cache-Control': 'max-age=86400' } }]),
  ),
  { mbps: NETWORK.downloadMbps, latencyMs: NETWORK.cdnLatencyMs, requireReferer: true },
);
const html = `<!doctype html><meta charset="utf-8"><title>Reader</title>
<style>body{margin:0;background:#222}img{display:block;width:700px;height:1000px;margin:0 auto 24px}</style>
${images.map((_, i) => `<img id="p${i}" src="${cdn.origin}/${i}.jpg">`).join('')}`;
const site = await startSite({ '/': { body: Buffer.from(html), type: 'text/html' } });

const ext = await launchExtension(extensionPath, google.port);
try {
  await ext.inExtension(async () => {
    const settings = {
      enabled: true,
      sourceLang: 'fr',
      targetLang: 'en',
      provider: 'google',
      apiKeys: { google: 'bench-key' },
      ocrMode: 'cloud',
      translateImages: true,
      siteBlocklist: [],
    };
    await chrome.storage.local.set({ googleApiKey: 'bench-key' });
    await chrome.storage.sync.set({ settings });
  });

  async function readThrough() {
    const page = await ext.context.newPage();
    await page.addInitScript(() => {
      window.__shown = {};
      window.__translated = {};
      const tick = () => {
        const overlays = [...document.querySelectorAll('.lt-overlay')]
          .filter((el) => el.textContent.includes('[EN]'))
          .map((el) => el.getBoundingClientRect());
        for (const img of document.images) {
          const r = img.getBoundingClientRect();
          const inView = r.bottom > 0 && r.top < innerHeight;
          if (inView && img.complete && img.naturalWidth) window.__shown[img.id] ??= performance.now();
          if (overlays.some((o) => o.top >= r.top - 1 && o.bottom <= r.bottom + 1)) {
            window.__translated[img.id] ??= performance.now();
          }
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await page.goto(site.origin);
    for (let i = 0; i < PAGES; i++) {
      if (i > 0) await page.evaluate((n) => scrollTo({ top: n * 1024, behavior: 'instant' }), i);
      await page.waitForTimeout(DWELL_MS);
    }
    const waits = await page.evaluate(() =>
      [...document.images].map((img) => {
        const done = window.__translated[img.id];
        return done === undefined ? null : Math.max(0, Math.round(done - window.__shown[img.id]));
      }),
    );
    await page.close();
    return waits;
  }

  const cold = await readThrough();
  const coldCalls = google.state.visionCalls.map((c) => c.bytes);
  const warm = await readThrough();
  const summary = {
    extension: extensionPath,
    network: NETWORK,
    imageKB: Math.round(images.reduce((sum, b) => sum + b.length, 0) / images.length / 1024),
    uploadKBPerImage: Math.round(coldCalls.reduce((a, b) => a + b, 0) / Math.max(1, coldCalls.length) / 1024),
    visionCalls: { cold: coldCalls.length, warm: google.state.visionCalls.length - coldCalls.length },
    waitMs: { firstVisit: cold, revisit: warm },
  };
  console.log(JSON.stringify(summary, null, 2));
  if (process.argv[3]) writeFileSync(process.argv[3], `${JSON.stringify(summary, null, 2)}\n`);
} finally {
  await ext.close();
  await Promise.all([google.close(), cdn.close(), site.close()]);
}
