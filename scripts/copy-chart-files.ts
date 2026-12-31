/** Put the chart renderer and its font next to the built API, where src/chart/png.ts looks for them. */
import { copyFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join } from 'node:path';

const require = createRequire(import.meta.url);
for (const from of [
  '@resvg/resvg-wasm/index_bg.wasm',
  'dejavu-fonts-ttf/ttf/DejaVuSans.ttf',
  'dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf',
  'dejavu-fonts-ttf/LICENSE',
]) {
  copyFileSync(require.resolve(from), join('dist/lambda', basename(from)));
}
