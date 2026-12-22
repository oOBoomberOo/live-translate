import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { setUp, waitForOverlay } from './support/fixture.mjs';

let env;
before(async () => (env = await setUp({ apiKey: '' })));
after(() => env.tearDown());

const extensionPage = async (path) => {
  const page = await env.ext.context.newPage();
  await page.goto(`chrome-extension://${env.ext.extensionId}/${path}`);
  return page;
};
const openOptions = () => extensionPage('src/options/options.html');
const calls = () => env.google.state.visionCalls.length + env.google.state.translateCalls.length;
const BAD_KEY = {
  status: 400,
  body: { error: { message: 'API key not valid.', details: [{ reason: 'API_KEY_INVALID' }] } },
};

test('opens Settings after installing, and asks for a key when translating without one', async () => {
  assert.ok(env.ext.settingsOpened);
  const { page } = await env.open('<p id="p">Bonjour le monde</p>');
  await page.locator('.lt-toast', { hasText: 'Add your Google API key' }).waitFor();
  assert.equal(calls(), 0);

  await env.configure({}, 'good-key');
  await page.waitForFunction(() => document.querySelector('#p').textContent === 'Hello world');
  await page.close();
});

test('sends the key as a header only', async () => {
  for (const call of env.google.state.translateCalls) {
    assert.equal(call.headers['x-goog-api-key'], 'good-key');
    assert.ok(!call.url.includes('good-key'));
  }
});

test('a rejected key stops requests, and the popup says what to do', async () => {
  const start = calls();
  env.google.state.failNext.push(BAD_KEY);
  const { page } = await env.open('<p id="p">Renard</p><div style="height:4000px"></div><p>Texte remplacé</p>');
  await page.locator('.lt-toast', { hasText: 'rejected the API key' }).waitFor();
  await page.mouse.wheel(0, 4000);
  await page.waitForTimeout(500);
  assert.equal(calls() - start, 1);

  const popup = await extensionPage('src/popup/popup.html');
  await popup.locator('#problem', { hasText: 'rejected the API key' }).waitFor();
  await popup.close();
  await page.close();
});

test('recovers from a busy server without the reader noticing', async () => {
  await env.configure({}, 'good-key-2');
  env.google.state.failNext.push({ status: 503 }, { status: 429 });
  const { page } = await env.open('<img src="/a.png">', { '/a.png': env.textPicture('Bonjour', { shade: 1 }) });
  await waitForOverlay(page, 'Good day');
  assert.equal(await page.locator('.lt-toast').count(), 0);
  await page.close();
});

test('tests and saves a key from Settings', async () => {
  const options = await openOptions();
  await options.fill('#googleKey', ' new-key ');
  await options.click('#saveKey');
  await options.locator('#keyStatus.good').waitFor();
  assert.equal(await options.evaluate(async () => (await chrome.storage.local.get('googleApiKey')).googleApiKey), 'new-key');

  env.google.state.failNext.push(BAD_KEY, BAD_KEY);
  await options.click('#saveKey');
  await options.locator('#keyStatus.bad', { hasText: 'rejected the API key' }).waitFor();
  await options.close();
});

test('stops at the monthly image limit', async () => {
  await env.configure({ monthlyImageLimit: 1 }, 'new-key');
  const start = env.google.state.visionCalls.length;
  const { page } = await env.open('<img src="/b.png">', { '/b.png': env.textPicture('Renard', { shade: 2 }) });
  await page.locator('.lt-toast', { hasText: 'limit of 1 images' }).waitFor();
  assert.equal(env.google.state.visionCalls.length, start);
  await page.close();
});

test('moves a version 1 key out of synced storage', async () => {
  const stored = await env.ext.inExtension(async () => {
    await chrome.storage.local.remove('googleApiKey');
    await chrome.storage.sync.set({ settings: { enabled: true, targetLang: 'en', apiKeys: { google: 'old-key' } } });
    await chrome.runtime.sendMessage({ type: 'GET_CONTEXT' });
    return [await chrome.storage.local.get('googleApiKey'), JSON.stringify(await chrome.storage.sync.get())];
  });
  assert.equal(stored[0].googleApiKey, 'old-key');
  assert.ok(!stored[1].includes('old-key'));
});
