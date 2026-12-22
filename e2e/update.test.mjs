import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setUp } from './support/fixture.mjs';

test('switches to new files on disk once no tab is being translated', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'lt-extension-'));
  cpSync('dist', folder, { recursive: true });
  const env = await setUp({ extension: folder });
  try {
    // Chrome only restarts extensions loaded from a folder in developer mode, which loading one requires.
    const extensions = await env.ext.context.newPage();
    await extensions.goto('chrome://extensions');
    await extensions.evaluate(() => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }));
    await extensions.close();

    const { page } = await env.open('<p id="p">Bonjour le monde</p>');
    await page.waitForFunction(() => document.querySelector('#p').textContent === 'Hello world');

    const manifest = join(folder, 'manifest.json');
    writeFileSync(manifest, JSON.stringify({ ...JSON.parse(readFileSync(manifest, 'utf8')), version: '99.0.0' }));
    const check = () => env.ext.inExtension(() => chrome.alarms.create('apply-update', { when: Date.now() }));
    const running = () => env.ext.inExtension(() => chrome.runtime.getManifest().version);
    await check();
    await page.waitForTimeout(1500);
    assert.notEqual(await running(), '99.0.0', 'must not interrupt a reader');

    await page.close();
    await check();
    let version;
    for (let i = 0; i < 20 && version !== '99.0.0'; i++) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      version = await running().catch(() => undefined); // Unreachable while it restarts.
    }
    assert.equal(version, '99.0.0');
  } finally {
    await env.tearDown();
    rmSync(folder, { recursive: true, force: true });
  }
});

test('the popup mentions a newer release, and only a newer one', async () => {
  const env = await setUp();
  try {
    const popup = await env.ext.context.newPage();
    await popup.goto(`chrome-extension://${env.ext.extensionId}/src/popup/popup.html`);
    const publish = (version) => popup.evaluate((v) => chrome.storage.local.set({ availableVersion: v }), version);
    await publish('99.1.0');
    await popup.locator('#update', { hasText: 'Version 99.1.0 is available' }).waitFor();
    await publish('1.9.9');
    await popup.locator('#update').waitFor({ state: 'hidden' });
  } finally {
    await env.tearDown();
  }
});
