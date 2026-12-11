import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const svgPath = path.join(rootDir, 'assets', 'icon.svg');
const pngPath = path.join(rootDir, 'assets', 'icon.png');

if (!fs.existsSync(svgPath)) {
  throw new Error(`Missing SVG icon source at ${svgPath}`);
}

const svgContent = fs.readFileSync(svgPath, 'utf8');
const resvg = new Resvg(svgContent, {
  fitTo: {
    mode: 'width',
    value: 512,
  },
});

const rendered = resvg.render();
const pngBuffer = rendered.asPng();

if (rendered.width !== 512 || rendered.height !== 512) {
  throw new Error(`Expected 512x512 icon, got ${rendered.width}x${rendered.height}`);
}

fs.writeFileSync(pngPath, pngBuffer);
console.log(`Generated ${pngPath} (${rendered.width}x${rendered.height}, ${pngBuffer.length} bytes)`);
