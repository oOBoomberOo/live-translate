import { defineManifest } from '@crxjs/vite-plugin';
import pkg from './package.json' with { type: 'json' };

const icons = {
  '16': 'icons/icon16.png',
  '48': 'icons/icon48.png',
  '128': 'icons/icon128.png',
};

export default defineManifest({
  manifest_version: 3,
  name: 'Live Translate',
  version: pkg.version,
  description: 'Translates web pages as you scroll, including the text inside images and comics.',
  // CSS anchor positioning, which keeps overlays attached to images.
  minimum_chrome_version: '125',
  icons,
  action: { default_popup: 'src/popup/popup.html', default_icon: icons },
  options_page: 'src/options/options.html',
  background: { service_worker: 'src/background/service-worker.ts', type: 'module' },
  content_scripts: [
    {
      matches: ['<all_urls>'],
      js: ['src/content/index.ts'],
      // Early, so image work overlaps with page loading. The page itself is only changed once it is ready.
      run_at: 'document_start',
      all_frames: true,
    },
  ],
  permissions: ['alarms', 'storage', 'declarativeNetRequestWithHostAccess'],
  host_permissions: ['<all_urls>'],
});
