import { crx } from '@crxjs/vite-plugin';
import { defineConfig } from 'vite';
import manifest from './manifest.config.ts';

export default defineConfig({
  base: './',
  build: { target: 'chrome125' },
  plugins: [crx({ manifest })],
});
