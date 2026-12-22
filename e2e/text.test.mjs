import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { setUp } from './support/fixture.mjs';

let env;
before(async () => (env = await setUp()));
after(() => env.tearDown());

const PAGE = `<h1 id="title">Bonjour le monde</h1>
<p id="mixed">Le renard brun <a href="#">saute par-dessus</a> <b>le chien paresseux.</b></p>
<code id="code">Bonjour le monde</code><p id="english">This is already in the target language.</p>`;

const text = (page, selector) => page.locator(selector).evaluate((el) => el.textContent);
const waitForText = (page, selector, wanted) =>
  page.waitForFunction(([s, w]) => document.querySelector(s)?.textContent === w, [selector, wanted], { timeout: 10_000 });

const toggle = (page, enabled) =>
  env.ext.inExtension(
    async ([url, on]) => {
      const [tab] = await chrome.tabs.query({ url: `${url}*` });
      await chrome.runtime.sendMessage({ type: 'SET_TAB_ENABLED', tabId: tab.id, enabled: on });
    },
    [page.url(), enabled],
  );

test('translates text in place, including around inline links, and restores it exactly', async () => {
  const { page } = await env.open(PAGE);
  await waitForText(page, '#title', 'Hello world');
  await waitForText(page, '#mixed', 'The brown fox jumps over the lazy dog.');
  assert.equal(await text(page, '#code'), 'Bonjour le monde');
  assert.equal(await text(page, '#english'), 'This is already in the target language.');

  await toggle(page, false);
  await waitForText(page, '#title', 'Bonjour le monde');
  const body = await page.evaluate(() => document.body.innerHTML);
  assert.equal(body.trim(), PAGE);

  await toggle(page, true);
  await waitForText(page, '#title', 'Hello world');
  await page.close();
});

test('follows text the page adds or changes later, also in shadow trees', async () => {
  const { page } = await env.open('<div id="app"></div><p id="live">Bonjour</p>');
  await waitForText(page, '#live', 'Good day');
  await page.evaluate(() => {
    document.querySelector('#live').firstChild.data = 'Texte remplacé';
    const host = document.createElement('div');
    host.id = 'host';
    host.attachShadow({ mode: 'open' }).innerHTML = '<p>Contenu nouveau</p>';
    document.querySelector('#app').append(host);
  });
  await waitForText(page, '#live', 'Replaced text');
  await page.waitForFunction(() => document.querySelector('#host').shadowRoot.textContent.startsWith('New content'));
  await page.close();
});

test('waits until text is near the screen, and never asks twice', async () => {
  const before = env.google.state.translateCalls.length;
  const { page } = await env.open('<p>Bonjour le monde</p><div style="height:6000px"></div><p id="far">Renard</p>');
  await page.waitForTimeout(500);
  assert.equal(await text(page, '#far'), 'Renard');
  assert.equal(env.google.state.translateCalls.length, before, 'cached text needs no request');
  await page.locator('#far').scrollIntoViewIfNeeded();
  await waitForText(page, '#far', 'Fox');
  await page.close();
});

test('leaves blocked sites alone', async () => {
  await env.configure({ siteBlocklist: ['127.0.0.1'] });
  const { page } = await env.open('<p id="p">Bonjour le monde</p>');
  await page.waitForTimeout(500);
  assert.equal(await text(page, '#p'), 'Bonjour le monde');
  await env.configure({ siteBlocklist: [] });
  await waitForText(page, '#p', 'Hello world');
  await page.close();
});
