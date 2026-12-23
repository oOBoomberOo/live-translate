import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { COMIC, comicParagraphs, comicTranslations, drawComic } from './support/comic.mjs';
import { overlayTexts, picture, setUp, waitForOverlay } from './support/fixture.mjs';

const KOREAN = {
  '안녕하세요': 'Good morning',
  '정말 괜찮아?': 'Are you really okay?',
  '빨리 도망쳐!': 'Run away, quickly!',
};

let env;
before(async () => (env = await setUp({ translations: { ...comicTranslations, ...KOREAN } })));
after(() => env.tearDown());

const visionCalls = () => env.google.state.visionCalls.length;
const uploaded = (i) => Buffer.from(env.google.state.visionCalls.at(i).body.requests[0].image.content, 'base64');

test('covers image text without touching page layout', async () => {
  const route = env.textPicture('Bonjour', { shade: 1 });
  const { page } = await env.open(
    `<style>img{border:3px solid;margin:12px auto}.grid{display:grid;grid-template-columns:1fr 1fr}
      .frame{position:relative;width:520px;height:292px;overflow:hidden}.frame img{position:absolute;inset:0;width:100%;height:100%;margin:0;object-fit:cover}
      .grid>:last-child{outline:1px solid red}</style>
     <img src="/a.png" width="350"><div class="grid"><p>1</p><img src="/a.png" style="max-width:100%"></div>
     <div class="frame"><img src="/a.png"></div><p id="end">.</p>
     <script>window.boxes = () => [...document.querySelectorAll('body *:not([data-lt-skip], [data-lt-skip] *)')].map((e) => { const r = e.getBoundingClientRect(); return [e.tagName, r.x, r.y + scrollY, r.width, r.height].map((v) => typeof v === 'number' ? Math.round(v) : v).join(' '); });
     addEventListener('load', () => { window.before = window.boxes(); });</script>`,
    { '/a.png': route },
  );
  await page.waitForFunction(() => document.querySelectorAll('.lt-overlay').length === 3);
  const result = await page.evaluate(() => {
    const layers = [...document.querySelectorAll('.lt-overlay-layer')].map((layer) => {
      const a = layer.getBoundingClientRect();
      const b = layer.previousElementSibling.getBoundingClientRect();
      const o = layer.querySelector('.lt-overlay').getBoundingClientRect();
      return {
        aligned: Math.max(...['x', 'y', 'width', 'height'].map((k) => Math.abs(a[k] - b[k]))),
        offCentre: Math.max(Math.abs(o.x + o.width / 2 - b.x - b.width / 2), Math.abs(o.y + o.height / 2 - b.y - b.height / 2)),
      };
    });
    return { before: window.before, now: window.boxes(), layers };
  });
  assert.deepEqual(result.now, result.before);
  for (const { aligned, offCentre } of result.layers) {
    assert.ok(aligned < 1, `layer is ${aligned}px off its image`);
    assert.ok(offCentre < 3, `text is ${offCentre}px off its place`);
  }
  assert.equal(env.google.state.visionCalls.length, 1, 'the same picture is read once');
  assert.deepEqual(uploaded(-1), route.body, 'a compact file is sent as it is');
  await page.close();
});

test('stays on the image when content above it changes size', async () => {
  const { page } = await env.open('<div id="ad"></div><img id="i" src="/a.png">', {
    '/a.png': env.textPicture('Bonjour', { shade: 1 }),
  });
  await waitForOverlay(page, 'Good day');
  await page.evaluate(() => (document.querySelector('#ad').style.height = '137px'));
  const offset = await page.evaluate(
    () => document.querySelector('.lt-overlay-layer').getBoundingClientRect().y - document.querySelector('#i').getBoundingClientRect().y,
  );
  assert.ok(Math.abs(offset) < 1);
  await page.close();
});

test('turns narrow vertical Japanese into readable lines inside the bubble', async () => {
  const drawing = await env.ext.context.newPage();
  await drawing.goto('about:blank');
  const comic = await drawComic(drawing);
  await drawing.close();
  const { page } = await env.open('<img src="/c.png" width="600">', {
    '/c.png': env.addPicture(comic, COMIC.width, COMIC.height, comicParagraphs),
  });
  await waitForOverlay(page, 'No way!');
  assert.deepEqual((await overlayTexts(page)).sort(), Object.values(comicTranslations).sort());

  const bubbles = await page.evaluate(() => {
    const range = document.createRange();
    return [...document.querySelectorAll('.lt-overlay')].map((overlay) => {
      const node = overlay.querySelector('.lt-overlay-text').firstChild;
      const splitWords = [...node.data.matchAll(/\S+/g)].filter((match) => {
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size > 1;
      });
      return {
        text: node.data,
        font: parseFloat(getComputedStyle(overlay).fontSize),
        splitWords: splitWords.map((m) => m[0]),
        cut: overlay.querySelector('.lt-overlay-text').scrollHeight > overlay.clientHeight + 2,
      };
    });
  });
  for (const bubble of bubbles) {
    assert.deepEqual(bubble.splitWords, [], `words split in "${bubble.text}"`);
    assert.ok(bubble.font >= 16, `"${bubble.text}" is only ${bubble.font}px`);
    assert.ok(!bubble.cut, `"${bubble.text}" is cut off`);
  }
  await page.close();
});

test('reads images from hosts that check the Referer', async () => {
  const cdn = await env.serve({ '/x.png': env.textPicture('Renard', { shade: 2 }) }, { requireReferer: true });
  const { page, site } = await env.open(`<img src="${cdn.origin}/x.png">`);
  await waitForOverlay(page, 'Fox');
  assert.ok(cdn.hits.every((hit) => hit.referer === `${site.origin}/`));
  await page.close();
});

test('reads blob: images', async () => {
  const { page } = await env.open(
    '<script>fetch("/b.png").then((r) => r.blob()).then((b) => { const i = new Image(); i.src = URL.createObjectURL(b); document.body.append(i); })</script><body>',
    { '/b.png': env.textPicture('Bonjour', { shade: 3 }) },
  );
  await waitForOverlay(page, 'Good day');
  await page.close();
});

test('replaces the text when a reader shows its next page in the same element', async () => {
  const { page } = await env.open('<img id="reader" src="/1.png">', {
    '/1.png': env.textPicture('Bonjour', { shade: 4 }),
    '/2.png': env.textPicture('Renard', { shade: 5 }),
  });
  await waitForOverlay(page, 'Good day');
  await page.evaluate(() => (document.querySelector('#reader').src = '/2.png'));
  await waitForOverlay(page, 'Fox');
  assert.deepEqual(await overlayTexts(page), ['Fox']);

  await page.evaluate(() => document.querySelector('#reader').remove());
  await page.waitForFunction(() => !document.querySelector('.lt-overlay-layer'));
  await page.close();
});

test('skips thumbnails until they are enlarged, and icons always', async () => {
  const start = visionCalls();
  const { page } = await env.open(
    `<img id="thumb" src="/t.png" style="width:180px"><img src="/icon.png" style="width:400px">
     <div style="width:160px;height:160px;overflow:hidden"><img src="/t.png" style="width:800px"></div>`,
    { '/t.png': env.textPicture('Bonjour', { shade: 6 }), '/icon.png': { body: picture(24, 24), type: 'image/png' } },
  );
  await page.waitForTimeout(600);
  assert.equal(visionCalls(), start);
  await page.evaluate(() => (document.querySelector('#thumb').style.width = '400px'));
  await waitForOverlay(page, 'Good day');
  await page.close();
});

test('adds nothing over text already in the target language', async () => {
  const { page } = await env.open('<img src="/e.png">', { '/e.png': env.textPicture('Hello world', { shade: 7 }) });
  await page.waitForFunction(() => document.querySelector('img').hasAttribute('data-lt-done'));
  assert.deepEqual(await overlayTexts(page), []);
  await page.close();
});

test('reads ahead of the reader but not the whole page, and remembers what it read', async () => {
  const start = visionCalls();
  const routes = Object.fromEntries(
    Array.from({ length: 12 }, (_, i) => [`/${i}.png`, env.textPicture('Renard', { shade: 10 + i })]),
  );
  const html = Array.from({ length: 12 }, (_, i) => `<img src="/${i}.png" style="display:block;width:600px;height:700px">`).join('');
  const { page, site } = await env.open(html, routes);
  await page.waitForFunction(() => document.querySelectorAll('.lt-overlay').length >= 4);
  await page.waitForTimeout(500);
  const ahead = visionCalls() - start;
  assert.ok(ahead >= 4 && ahead <= 6, `read ${ahead} images`);

  await page.goto(site.origin);
  await page.waitForFunction(() => document.querySelectorAll('.lt-overlay').length >= 4);
  assert.equal(visionCalls() - start, ahead);
  await page.close();
});

test('an edge can be dragged to resize a box', async () => {
  const { page } = await env.open('<img src="/a.png">', { '/a.png': env.textPicture('Bonjour', { shade: 1 }) });
  await waitForOverlay(page, 'Good day');
  const overlay = page.locator('.lt-overlay');
  const start = await overlay.boundingBox();
  await page.mouse.move(start.x + start.width - 1, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(start.x + start.width - 61, start.y + start.height / 2, { steps: 4 });
  await page.mouse.up();
  const end = await overlay.boundingBox();
  assert.ok(Math.abs(end.width - start.width + 60) < 2, `${start.width} -> ${end.width}`);
  await page.close();
});

test('lettering on artwork is removed without covering the artwork', async () => {
  const drawing = await env.ext.context.newPage();
  const comic = await drawComic(drawing);
  await drawing.close();
  // A strict policy, as some comic sites have, must not stop the rebuilt artwork from showing.
  const policy = `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; img-src 'self'">`;
  const { page } = await env.open(`${policy}<img src="/comic.png">`, {
    '/comic.png': env.addPicture(comic, COMIC.width, COMIC.height, comicParagraphs),
  });
  await waitForOverlay(page, 'Please stop!');
  const result = await page.evaluate(() => {
    const overlay = [...document.querySelectorAll('.lt-overlay')].find((o) => o.textContent === 'Please stop!');
    const { backgroundColor, backdropFilter } = getComputedStyle(overlay);
    const patches = [...document.querySelectorAll('canvas.lt-overlay-cover')].map((canvas) => {
      const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
      let clear = 0;
      for (let i = 3; i < data.length; i += 4) if (!data[i]) clear += 1;
      return clear / (data.length / 4);
    });
    return { backgroundColor, backdropFilter, patches };
  });
  assert.equal(result.backgroundColor, 'rgba(0, 0, 0, 0)');
  assert.equal(result.backdropFilter, 'none');
  assert.ok(result.patches.length >= 1);
  for (const clear of result.patches) assert.ok(clear > 0.5 && clear < 0.98, `${clear} of a patch is transparent`);
  await page.close();
});

test('Korean is translated in images and text, even while Japanese is selected', async () => {
  await env.configure({ sourceLang: 'ja' });
  const calls = env.google.state.translateCalls.length;
  const bubbles = [
    { text: '정말 괜찮아?', x: 60, y: 120, w: 90, h: 160 },
    { text: '빨리 도망쳐!', x: 200, y: 120, w: 90, h: 160 },
  ];
  const { page } = await env.open('<p id="p">안녕하세요</p><img src="/k.png">', {
    '/k.png': env.addPicture(picture(400, 400, 9), 400, 400, bubbles),
  });
  await waitForOverlay(page, 'Are you really okay?');
  assert.deepEqual((await overlayTexts(page)).sort(), ['Are you really okay?', 'Run away, quickly!']);
  await page.waitForFunction(() => document.querySelector('#p').textContent === 'Good morning');
  for (const { body } of env.google.state.translateCalls.slice(calls)) {
    if (body.q.some((text) => /[가-힣]/.test(text))) assert.equal(body.source, 'ko');
  }
  // A hint for the wrong language makes Vision miss text.
  assert.equal(env.google.state.visionCalls.at(-1).body.requests[0].imageContext, undefined);
  await page.close();
  await env.configure({ sourceLang: 'fr' });
});
