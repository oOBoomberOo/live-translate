/** Zips dist/ into release/live-translate.zip, ready to install or upload to the Chrome Web Store. */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { zipSync } from 'fflate';

const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const manifest = JSON.parse(readFileSync('dist/manifest.json', 'utf8'));
if (manifest.version !== version) throw new Error(`dist is ${manifest.version}, expected ${version}. Build first.`);

const files = {};
for (const entry of readdirSync('dist', { recursive: true, withFileTypes: true })) {
  if (!entry.isFile() || entry.name.endsWith('.map')) continue;
  const path = join(entry.parentPath, entry.name);
  files[relative('dist', path).split(sep).join('/')] = readFileSync(path);
}
mkdirSync('release', { recursive: true });
writeFileSync('release/live-translate.zip', zipSync(files, { level: 9, mtime: new Date(2020, 0, 1) }));
console.log(`release/live-translate.zip: version ${version}, ${Object.keys(files).length} files`);
