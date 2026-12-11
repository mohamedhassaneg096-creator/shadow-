import { app, safeStorage } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const DPAPI_PREFIX = 'dpapi:';
const AES_PREFIX = 'aes256gcm:';

function getFallbackKeyPath(): string {
  return path.join(app.getPath('userData'), '.vault-key');
}

function getOrCreateFallbackKey(): Buffer {
  const keyPath = getFallbackKeyPath();
  if (fs.existsSync(keyPath)) {
    const hex = fs.readFileSync(keyPath, 'utf8').trim();
    const buf = Buffer.from(hex, 'hex');
    if (buf.length === 32) {
      return buf;
    }
  }
  const key = crypto.randomBytes(32);
  fs.mkdirSync(path.dirname(keyPath), { recursive: true });
  fs.writeFileSync(keyPath, key.toString('hex'), { encoding: 'utf8', mode: 0o600 });
  return key;
}

export function encryptSecret(plaintext: string): string {
  const trimmed = plaintext.trim();
  if (!trimmed) return '';

  try {
    if (safeStorage.isEncryptionAvailable()) {
      const encrypted = safeStorage.encryptString(trimmed);
      return `${DPAPI_PREFIX}${encrypted.toString('base64')}`;
    }
  } catch {
    // Fall back to AES-256-GCM if OS keyring is unavailable
  }

  const key = getOrCreateFallbackKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(trimmed, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${AES_PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptSecret(stored: string | null | undefined): string | null {
  if (!stored || !stored.trim()) return null;

  try {
    if (stored.startsWith(DPAPI_PREFIX)) {
      const buf = Buffer.from(stored.slice(DPAPI_PREFIX.length), 'base64');
      return safeStorage.decryptString(buf);
    }

    if (stored.startsWith(AES_PREFIX)) {
      const parts = stored.slice(AES_PREFIX.length).split(':');
      if (parts.length !== 3) return null;
      const [ivB64, tagB64, dataB64] = parts;
      const key = getOrCreateFallbackKey();
      const iv = Buffer.from(ivB64, 'base64');
      const tag = Buffer.from(tagB64, 'base64');
      const data = Buffer.from(dataB64, 'base64');
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
    }
  } catch {
    return null;
  }

  return null;
}

export function maskSecret(plaintext: string | null | undefined): string | null {
  if (!plaintext) return null;
  const trimmed = plaintext.trim();
  if (!trimmed) return null;
  if (trimmed.length <= 8) {
    return '••••••••';
  }
  return `${trimmed.slice(0, 4)}••••••${trimmed.slice(-4)}`;
}
