/**
 * Shared test harness: loads a built extension in Chromium and points the real
 * Google hostnames at a local stand-in, so tests exercise the shipping network
 * code without an API key, a bill, or any test-only code in the extension.
 */
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { createServer as createTlsServer } from 'node:https';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A shared pipe: concurrent transfers queue behind each other like on a real link. */
function createLink(mbps) {
  let freeAt = 0;
  return async (bytes) => {
    if (!mbps) return;
    const now = Date.now();
    freeAt = Math.max(now, freeAt) + (bytes * 8) / (mbps * 1000);
    await sleep(freeAt - now);
  };
}

function selfSignedCert(dir) {
  const key = join(dir, 'key.pem');
  const cert = join(dir, 'cert.pem');
  execFileSync(
    'openssl',
    ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost', '-keyout', key, '-out', cert],
    { stdio: 'ignore' },
  );
  return { key: readFileSync(key), cert: readFileSync(cert) };
}

const listen = (server, port = 0) =>
  new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server.address().port));
  });

const close = (server) =>
  new Promise((resolve) => {
    server.closeAllConnections?.();
    server.close(() => resolve());
  });

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

/**
 * Stand-in for vision.googleapis.com and translation.googleapis.com.
 * @param ocr       (imageBytes: Buffer, sha: string) => Vision `responses[0]`
 * @param translate (text: string, target: string) => string
 */
export async function startFakeGoogle({ ocr, translate, visionMs = 0, translateMs = 0, uploadMbps = 0 }) {
  const dir = mkdtempSync(join(tmpdir(), 'lt-cert-'));
  const upload = createLink(uploadMbps);
  const state = { visionCalls: [], translateCalls: [], failNext: [] };

  const server = createTlsServer(selfSignedCert(dir), async (req, res) => {
    const reply = (status, body, headers = {}) => {
      res.writeHead(status, {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': '*',
        ...headers,
      });
      res.end(JSON.stringify(body));
    };
    try {
      if (req.method !== 'POST') return reply(200, {});
      const raw = await readBody(req);
      const body = JSON.parse(raw.toString('utf8'));
      const isVision = req.headers.host.startsWith('vision.');
      const call = { at: Date.now(), bytes: raw.length, headers: req.headers, url: req.url, body };
      (isVision ? state.visionCalls : state.translateCalls).push(call);

      const failure = state.failNext.shift();
      if (failure) return reply(failure.status, failure.body ?? {}, failure.headers);

      await upload(raw.length);
      if (isVision) {
        await sleep(visionMs);
        const image = Buffer.from(body.requests[0].image.content, 'base64');
        return reply(200, { responses: [ocr(image, sha256(image))] });
      }
      await sleep(translateMs);
      const query = new URL(req.url, 'https://x').searchParams;
      const target = body.target ?? query.get('target');
      return reply(200, {
        data: { translations: body.q.map((text) => ({ translatedText: translate(text, target) })) },
      });
    } catch (err) {
      reply(500, { error: { message: String(err) } });
    }
  });
  const port = await listen(server);
  return {
    port,
    state,
    close: async () => {
      await close(server);
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** Static server over an in-memory route table: path -> { body, type, headers }. */
export async function startSite(routes, { mbps = 0, latencyMs = 0, requireReferer = false } = {}) {
  const link = createLink(mbps);
  const hits = [];
  const server = createServer(async (req, res) => {
    const path = decodeURIComponent((req.url ?? '/').split('?')[0]);
    hits.push({ path, referer: req.headers.referer ?? '', cookie: req.headers.cookie ?? '' });
    if (requireReferer && !/127\.0\.0\.1|localhost/.test(req.headers.referer ?? '')) {
      res.writeHead(403).end('Referer required');
      return;
    }
    const route = routes[path];
    if (!route) {
      res.writeHead(404).end('Not found');
      return;
    }
    await sleep(latencyMs);
    await link(route.body.length);
    res.writeHead(200, { 'Content-Type': route.type, ...route.headers });
    res.end(route.body);
  });
  const port = await listen(server);
  return { origin: `http://127.0.0.1:${port}`, hits, close: () => close(server) };
}

export async function launchExtension(extensionPath, googlePort) {
  const profile = mkdtempSync(join(tmpdir(), 'lt-profile-'));
  const executablePath = process.env.CHROME_PATH || undefined;
  if (executablePath && !existsSync(executablePath)) throw new Error(`CHROME_PATH not found: ${executablePath}`);
  const context = await chromium.launchPersistentContext(profile, {
    ...(executablePath ? { executablePath } : { channel: 'chromium' }),
    headless: process.env.HEADED !== '1',
    ignoreHTTPSErrors: true,
    viewport: { width: 1000, height: 800 },
    args: [
      `--disable-extensions-except=${extensionPath}`,
      `--load-extension=${extensionPath}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--ignore-certificate-errors',
      '--no-proxy-server',
      `--host-resolver-rules=MAP *.googleapis.com 127.0.0.1:${googlePort}, MAP api.github.com ~NOTFOUND`,
    ],
  });
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker', { timeout: 30_000 }));
  const extensionId = new URL(worker.url()).host;
  // A fresh install opens Settings, reusing whichever blank tab is around. Let that settle first.
  const isSettings = (page) => page.url().includes('/options.html');
  for (let i = 0; i < 20 && !context.pages().some(isSettings); i++) await sleep(100);
  const settingsOpened = context.pages().some(isSettings);
  return {
    settingsOpened,
    context,
    extensionId,
    /** Run a function inside an extension page (full chrome.* access). */
    async inExtension(fn, arg) {
      const page = await context.newPage();
      try {
        await page.goto(`chrome-extension://${extensionId}/src/popup/popup.html`);
        return await page.evaluate(fn, arg);
      } finally {
        await page.close();
      }
    },
    close: async () => {
      await context.close().catch(() => {});
      rmSync(profile, { recursive: true, force: true });
    },
  };
}

/** Vision `responses[0]` for a list of paragraphs: { text, x, y, w, h }. */
export function visionResponse(width, height, paragraphs) {
  return {
    fullTextAnnotation: {
      pages: [
        {
          width,
          height,
          blocks: paragraphs.map((p) => ({
            paragraphs: [
              {
                confidence: 0.98,
                boundingBox: {
                  vertices: [
                    { x: p.x, y: p.y },
                    { x: p.x + p.w, y: p.y },
                    { x: p.x + p.w, y: p.y + p.h },
                    { x: p.x, y: p.y + p.h },
                  ],
                },
                words: p.text.split(' ').map((word, i, all) => ({
                  symbols: [...word].map((ch, j, chars) => ({
                    text: ch,
                    ...(j === chars.length - 1
                      ? { property: { detectedBreak: { type: i === all.length - 1 ? 'LINE_BREAK' : 'SPACE' } } }
                      : {}),
                  })),
                })),
              },
            ],
          })),
        },
      ],
    },
  };
}
