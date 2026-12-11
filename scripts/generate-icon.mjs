import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const svgPath = path.join(rootDir, 'assets', 'icon.svg');
const pngPath = path.join(rootDir, 'assets', 'icon.png');
const icoPath = path.join(rootDir, 'assets', 'icon.ico');

if (!fs.existsSync(svgPath)) {
  throw new Error(`Missing SVG icon source at ${svgPath}`);
}

const svgContent = fs.readFileSync(svgPath, 'utf8');

function renderPng(size) {
  const resvg = new Resvg(svgContent, {
    fitTo: {
      mode: 'width',
      value: size,
    },
  });
  const rendered = resvg.render();
  if (rendered.width !== size || rendered.height !== size) {
    throw new Error(`Expected ${size}x${size} icon, got ${rendered.width}x${rendered.height}`);
  }
  return rendered.asPng();
}

function buildIcoFromPngs(entries) {
  const count = entries.length;
  const headerSize = 6;
  const dirEntrySize = 16;
  let offset = headerSize + count * dirEntrySize;

  const header = Buffer.alloc(headerSize);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type = 1 (icon)
  header.writeUInt16LE(count, 4);

  const dirBuffers = [];
  const dataBuffers = [];

  for (const { size, buffer } of entries) {
    const dir = Buffer.alloc(dirEntrySize);
    dir[0] = size >= 256 ? 0 : size;
    dir[1] = size >= 256 ? 0 : size;
    dir[2] = 0; // palette colors
    dir[3] = 0; // reserved
    dir.writeUInt16LE(1, 4); // color planes
    dir.writeUInt16LE(32, 6); // bits per pixel
    dir.writeUInt32LE(buffer.length, 8);
    dir.writeUInt32LE(offset, 12);

    dirBuffers.push(dir);
    dataBuffers.push(buffer);
    offset += buffer.length;
  }

  return Buffer.concat([header, ...dirBuffers, ...dataBuffers]);
}

// 1. 512x512 PNG for Electron Tray, electron-builder, and Linux/macOS fallback
const png512 = renderPng(512);
fs.writeFileSync(pngPath, png512);

// 2. Multi-resolution Windows .ico (16, 24, 32, 48, 64, 128, 256)
const icoSizes = [16, 24, 32, 48, 64, 128, 256];
const icoEntries = icoSizes.map((size) => ({
  size,
  buffer: renderPng(size),
}));
const icoBuffer = buildIcoFromPngs(icoEntries);
fs.writeFileSync(icoPath, icoBuffer);

console.log(
  `Generated ${pngPath} (512x512, ${png512.length} bytes) and ${icoPath} (${icoSizes.join(',')}px, ${icoBuffer.length} bytes)`
);
