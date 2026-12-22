/** Renders assets/icon.svg to the sizes Chrome needs. Run after changing the drawing. */
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';

const svg = readFileSync('assets/icon.svg', 'utf8');
const executablePath = process.env.CHROME_PATH || undefined;
const browser = await chromium.launch(executablePath ? { executablePath } : { channel: 'chromium' });
const page = await browser.newPage();
for (const size of [16, 48, 128]) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
  await page.screenshot({ path: `public/icons/icon${size}.png`, omitBackground: true });
}
await browser.close();
