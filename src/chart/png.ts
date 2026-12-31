/**
 * Draws an SVG as a PNG. The renderer and the font are files that travel with the Lambda bundle
 * (scripts/copy-chart-files.ts); run from the source tree they come from node_modules.
 */
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { initWasm, Resvg } from '@resvg/resvg-wasm';

const require = createRequire(import.meta.url);

function file(name: string, from: string): Buffer {
  const bundled = fileURLToPath(new URL(`./${name}`, import.meta.url));
  return readFileSync(existsSync(bundled) ? bundled : require.resolve(from));
}

let ready: Promise<Buffer[]> | undefined;

async function load(): Promise<Buffer[]> {
  await initWasm(file('index_bg.wasm', '@resvg/resvg-wasm/index_bg.wasm'));
  return ['DejaVuSans.ttf', 'DejaVuSans-Bold.ttf'].map((f) => file(f, `dejavu-fonts-ttf/ttf/${f}`));
}

export async function svgToPng(svg: string): Promise<Buffer> {
  ready ??= load();
  const fontBuffers = await ready;
  const renderer = new Resvg(svg, { font: { fontBuffers, defaultFontFamily: 'DejaVu Sans' } });
  return Buffer.from(renderer.render().asPng());
}
