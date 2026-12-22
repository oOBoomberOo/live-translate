import { resolve } from 'node:path';
import { deflateSync } from 'node:zlib';
import { launchExtension, sha256, startFakeGoogle, startSite, visionResponse } from './harness.mjs';

const EXTENSION = resolve(import.meta.dirname, '../../dist');

const DICTIONARY = {
  'Bonjour le monde': 'Hello world',
  'Le renard brun': 'The brown fox',
  'saute par-dessus': 'jumps over',
  'le chien paresseux.': 'the lazy dog.',
  Bonjour: 'Good day',
  Renard: 'Fox',
  'Contenu nouveau': 'New content',
  'Texte remplacé': 'Replaced text',
};

/** A plain PNG with a darker bar where its text would be. `shade` makes each picture unique. */
export function picture(width, height, shade = 0) {
  const rows = [];
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width * 3, 250 - shade);
    row[0] = 0;
    if (y > height * 0.45 && y < height * 0.55) row.fill(40, 1 + Math.floor(width * 0.3) * 3, 1 + Math.floor(width * 0.7) * 3);
    rows.push(row);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function crc32(data) {
  let crc = ~0;
  for (const byte of data) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return ~crc >>> 0;
}

/**
 * A browser with the extension, a stand-in for Google, and helpers to serve pages.
 * `readings` maps image bytes to the paragraphs Vision should report for them.
 */
export async function setUp({ settings = {}, apiKey = 'test-key', translations = {}, visionMs = 30, extension = EXTENSION } = {}) {
  const readings = new Map();
  const dictionary = { ...DICTIONARY, ...translations };
  const google = await startFakeGoogle({
    visionMs,
    ocr: (_bytes, sha) => readings.get(sha) ?? {},
    translate: (text) => dictionary[text] ?? `?? ${text}`,
  });
  const ext = await launchExtension(extension, google.port);
  const sites = [];

  const configure = (changes, key) =>
    ext.inExtension(
      async ([next, nextKey]) => {
        const { settings: current } = await chrome.storage.sync.get('settings');
        await chrome.storage.sync.set({ settings: { ...current, ...next } });
        if (nextKey !== undefined) await chrome.storage.local.set({ googleApiKey: nextKey });
      },
      [changes, key],
    );
  await configure({ enabled: true, sourceLang: 'fr', targetLang: 'en', ...settings }, apiKey);

  return {
    google,
    ext,
    configure,
    /** Register an image and what OCR finds in it. */
    addPicture(bytes, width, height, paragraphs) {
      readings.set(sha256(bytes), visionResponse(width, height, paragraphs));
      return { body: bytes, type: 'image/png' };
    },
    textPicture(text, { width = 400, height = 400, shade = 0 } = {}) {
      const bar = { x: width * 0.3, y: height * 0.45, w: width * 0.4, h: height * 0.1 };
      return this.addPicture(picture(width, height, shade), width, height, [{ text, ...bar }]);
    },
    async serve(routes, options) {
      const site = await startSite(routes, options);
      sites.push(site);
      return site;
    },
    async open(html, routes = {}) {
      const body = Buffer.from(`<!doctype html><meta charset="utf-8"><title>Test</title>${html}`);
      const site = await this.serve({ '/': { body, type: 'text/html' }, ...routes });
      const page = await ext.context.newPage();
      await page.goto(site.origin);
      return { page, site };
    },
    async tearDown() {
      await ext.close();
      await Promise.all([google.close(), ...sites.map((site) => site.close())]);
    },
  };
}

export const overlayTexts = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('.lt-overlay')].filter((o) => o.style.display !== 'none').map((o) => o.textContent),
  );

export const waitForOverlay = (page, text) =>
  page.waitForFunction(
    (wanted) => [...document.querySelectorAll('.lt-overlay')].some((o) => o.textContent === wanted),
    text,
    { timeout: 10_000 },
  );
