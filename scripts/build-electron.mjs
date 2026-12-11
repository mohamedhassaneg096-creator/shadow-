import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

await Promise.all([
  build({
    entryPoints: [path.join(rootDir, 'electron', 'main.ts')],
    outfile: path.join(rootDir, 'dist-electron', 'main.cjs'),
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    external: ['electron'],
    sourcemap: false,
    minify: false,
  }),
  build({
    entryPoints: [path.join(rootDir, 'electron', 'preload.ts')],
    outfile: path.join(rootDir, 'dist-electron', 'preload.cjs'),
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    external: ['electron'],
    sourcemap: false,
    minify: false,
  }),
]);

console.log('Built Electron main and preload bundles into dist-electron/');
