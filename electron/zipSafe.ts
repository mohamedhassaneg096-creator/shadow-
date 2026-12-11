import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const EOCD_SIGNATURE = 0x06054b50;
const CD_SIGNATURE = 0x02014b50;
const LFH_SIGNATURE = 0x04034b50;

const MAX_ENTRIES = 5000;
const MAX_SINGLE_FILE_BYTES = 25 * 1024 * 1024;
const MAX_TOTAL_BYTES = 150 * 1024 * 1024;

interface ParsedZipEntry {
  rawName: string;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
  isDirectory: boolean;
  isSymlink: boolean;
}

function findEocdOffset(buf: Buffer): number {
  const minOffset = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === EOCD_SIGNATURE) {
      return i;
    }
  }
  throw new Error('ملف ZIP غير صالح أو تالف (لم يتم العثور على فهرس الأرشيف)');
}

function normalizeEntryPath(raw: string): string | null {
  if (!raw || raw.includes('\0')) return null;
  const forward = raw.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!forward || /^[A-Za-z]:/.test(forward)) return null;
  const parts = forward.split('/').filter(Boolean);
  if (parts.length === 0) return null;
  if (parts.some((p) => p === '.' || p === '..')) return null;
  return parts.join('/');
}

export function extractZipSafely(zipFilePath: string, targetDir: string): string[] {
  const stat = fs.statSync(zipFilePath);
  if (!stat.isFile()) {
    throw new Error('المسار المحدد ليس ملف ZIP صالحاً');
  }
  if (stat.size > MAX_TOTAL_BYTES) {
    throw new Error('حجم ملف ZIP يتجاوز الحد الأقصى المسموح للتحديث الجزئي (150 ميجابايت)');
  }

  const buf = fs.readFileSync(zipFilePath);
  const eocdOffset = findEocdOffset(buf);

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);

  if (totalEntries === 0 || totalEntries > MAX_ENTRIES) {
    throw new Error('عدد الملفات داخل الأرشيف غير صالح');
  }
  if (cdOffset + cdSize > buf.length) {
    throw new Error('بنية ملف ZIP تالفة');
  }

  const entries: ParsedZipEntry[] = [];
  let cursor = cdOffset;

  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > buf.length || buf.readUInt32LE(cursor) !== CD_SIGNATURE) {
      throw new Error('فهرس ملفات ZIP غير متناسق');
    }
    const compressionMethod = buf.readUInt16LE(cursor + 10);
    const compressedSize = buf.readUInt32LE(cursor + 20);
    const uncompressedSize = buf.readUInt32LE(cursor + 24);
    const fileNameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const externalAttrs = buf.readUInt32LE(cursor + 38);
    const localHeaderOffset = buf.readUInt32LE(cursor + 42);

    const rawName = buf.toString('utf8', cursor + 46, cursor + 46 + fileNameLen);
    const isDirectory = rawName.endsWith('/') || rawName.endsWith('\\');
    const unixMode = (externalAttrs >>> 16) & 0o170000;
    const isSymlink = unixMode === 0o120000;

    entries.push({
      rawName,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
      isDirectory,
      isSymlink,
    });

    cursor += 46 + fileNameLen + extraLen + commentLen;
  }

  // Detect uniform root wrapper folder (e.g. "shadow--main/src/..." -> "src/...")
  const fileNormalizedPaths: string[] = [];
  for (const entry of entries) {
    if (entry.isDirectory || entry.isSymlink) continue;
    const norm = normalizeEntryPath(entry.rawName);
    if (!norm) {
      throw new Error(`مسار غير آمن داخل الأرشيف: ${entry.rawName}`);
    }
    fileNormalizedPaths.push(norm);
  }

  let commonPrefix: string | null = null;
  if (fileNormalizedPaths.length > 0 && fileNormalizedPaths.every((p) => p.includes('/'))) {
    const firstTop = fileNormalizedPaths[0].split('/')[0];
    const hasRootPackageAtTop = fileNormalizedPaths.some(
      (p) => p === 'package.json' || p === 'src' || p.startsWith('src/')
    );
    if (!hasRootPackageAtTop && fileNormalizedPaths.every((p) => p.startsWith(`${firstTop}/`))) {
      commonPrefix = `${firstTop}/`;
    }
  }

  const resolvedTarget = path.resolve(targetDir);
  fs.mkdirSync(resolvedTarget, { recursive: true });

  const extractedFiles: string[] = [];
  let totalUncompressed = 0;

  for (const entry of entries) {
    if (entry.isDirectory || entry.isSymlink) continue;

    if (entry.uncompressedSize > MAX_SINGLE_FILE_BYTES) {
      throw new Error(`الملف ${entry.rawName} يتجاوز الحد الأقصى لحجم الملف الواحد (25 ميجابايت)`);
    }
    totalUncompressed += entry.uncompressedSize;
    if (totalUncompressed > MAX_TOTAL_BYTES) {
      throw new Error('الحجم الإجمالي لفك الضغط يتجاوز 150 ميجابايت');
    }

    let relPath = normalizeEntryPath(entry.rawName);
    if (!relPath) {
      throw new Error(`تم رفض مسار غير صالح داخل الأرشيف: ${entry.rawName}`);
    }
    if (commonPrefix && relPath.startsWith(commonPrefix)) {
      relPath = relPath.slice(commonPrefix.length);
    }
    if (!relPath) continue;

    const lfh = entry.localHeaderOffset;
    if (lfh + 30 > buf.length || buf.readUInt32LE(lfh) !== LFH_SIGNATURE) {
      throw new Error(`رأس الملف غير صالح داخل ZIP: ${relPath}`);
    }
    const lfhNameLen = buf.readUInt16LE(lfh + 26);
    const lfhExtraLen = buf.readUInt16LE(lfh + 28);
    const dataStart = lfh + 30 + lfhNameLen + lfhExtraLen;
    const dataEnd = dataStart + entry.compressedSize;
    if (dataEnd > buf.length) {
      throw new Error(`بيانات الملف مبتورة داخل ZIP: ${relPath}`);
    }

    const compressedSlice = buf.subarray(dataStart, dataEnd);
    let content: Buffer;
    if (entry.compressionMethod === 0) {
      content = Buffer.from(compressedSlice);
    } else if (entry.compressionMethod === 8) {
      content = zlib.inflateRawSync(compressedSlice, { maxOutputLength: MAX_SINGLE_FILE_BYTES });
    } else {
      throw new Error(`طريقة ضغط غير مدعومة (${entry.compressionMethod}) للملف: ${relPath}`);
    }

    const destPath = path.resolve(resolvedTarget, ...relPath.split('/'));
    if (!destPath.startsWith(resolvedTarget + path.sep)) {
      throw new Error(`تم منع كتابة ملف خارج مجلد التجهيز: ${relPath}`);
    }

    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.writeFileSync(destPath, content);
    extractedFiles.push(relPath);
  }

  return extractedFiles;
}
