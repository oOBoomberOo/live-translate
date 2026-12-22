import type { PageMessage } from '../shared/messages';
import { isSiteBlocked } from '../shared/settings';
import type { Settings } from '../shared/types';
import { request } from './messaging';
import { PageTranslator } from './page-translator';

let translator: PageTranslator | null = null;
let activeSettings = '';

/** Bring the page in line with the current settings and this tab's switch. */
async function sync(options: { restart: boolean }): Promise<void> {
  let context: { enabled: boolean; settings: Settings };
  try {
    context = await request({ type: 'GET_CONTEXT' });
  } catch {
    stop();
    return;
  }
  const { enabled, settings } = context;
  if (!enabled || isSiteBlocked(location.hostname, settings.siteBlocklist)) {
    stop();
    return;
  }
  const relevant = JSON.stringify([
    settings.sourceLang,
    settings.targetLang,
    settings.translateImages,
    settings.readAhead,
  ]);
  if (translator && !options.restart && relevant === activeSettings) return;
  stop();
  activeSettings = relevant;
  translator = new PageTranslator(settings);
}

function stop(): void {
  translator?.stop();
  translator = null;
}

chrome.runtime.onMessage.addListener((message: PageMessage) => {
  if (message.type === 'ENABLED_CHANGED') void sync({ restart: false });
  // A new key or limit may clear an earlier error, so always start over.
  if (message.type === 'SETTINGS_CHANGED') void sync({ restart: true });
});

if (document instanceof HTMLDocument) void sync({ restart: false });
