import { app, shell } from 'electron';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { UpdateCheckResult, UpdateDownloadProgress } from './types';

const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

function normalizeVersion(v: string): number[] {
  return v
    .trim()
    .replace(/^v/i, '')
    .split('-')[0]
    .split('.')
    .map((part) => Number.parseInt(part, 10))
    .map((n) => (Number.isFinite(n) ? n : 0));
}

function compareSemver(a: string, b: string): number {
  const pa = normalizeVersion(a);
  const pb = normalizeVersion(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const va = pa[i] ?? 0;
    const vb = pb[i] ?? 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

function isAllowedGitHubUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'github.com' ||
      host.endsWith('.github.com') ||
      host === 'githubusercontent.com' ||
      host.endsWith('.githubusercontent.com')
    );
  } catch {
    return false;
  }
}

export function getUpdatesDir(): string {
  return path.join(app.getPath('userData'), 'updates');
}

export async function checkGitHubUpdate(githubRepo: string): Promise<UpdateCheckResult> {
  const currentVersion = app.getVersion();
  const checkedAt = new Date().toISOString();
  const repo = githubRepo.trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/\/+$/, '');

  if (!REPO_PATTERN.test(repo)) {
    return {
      checkedAt,
      currentVersion,
      latestVersion: null,
      hasUpdate: false,
      releaseName: null,
      releaseNotes: null,
      publishedAt: null,
      releaseUrl: null,
      assetName: null,
      assetSizeBytes: null,
      downloadUrl: null,
      error: 'يرجى إدخال اسم المستودع بصيغة صحيحة مثل: owner/VideoStudio',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);

  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'VideoStudio-Updater',
      },
    });

    if (res.status === 404) {
      return {
        checkedAt,
        currentVersion,
        latestVersion: null,
        hasUpdate: false,
        releaseName: null,
        releaseNotes: null,
        publishedAt: null,
        releaseUrl: null,
        assetName: null,
        assetSizeBytes: null,
        downloadUrl: null,
        error: 'لم يتم العثور على إصدارات منشورة (Releases) في هذا المستودع بعد',
      };
    }

    if (res.status === 403 || res.status === 429) {
      return {
        checkedAt,
        currentVersion,
        latestVersion: null,
        hasUpdate: false,
        releaseName: null,
        releaseNotes: null,
        publishedAt: null,
        releaseUrl: null,
        assetName: null,
        assetSizeBytes: null,
        downloadUrl: null,
        error: 'تم تجاوز حد طلبات GitHub مؤقتاً، يرجى المحاولة بعد قليل',
      };
    }

    if (!res.ok) {
      return {
        checkedAt,
        currentVersion,
        latestVersion: null,
        hasUpdate: false,
        releaseName: null,
        releaseNotes: null,
        publishedAt: null,
        releaseUrl: null,
        assetName: null,
        assetSizeBytes: null,
        downloadUrl: null,
        error: `استجاب GitHub برمز خطأ: HTTP ${res.status}`,
      };
    }

    const data = (await res.json()) as {
      tag_name?: string;
      name?: string;
      body?: string;
      published_at?: string;
      html_url?: string;
      assets?: Array<{
        name?: string;
        size?: number;
        browser_download_url?: string;
      }>;
    };

    const rawTag = (data.tag_name || data.name || '').trim();
    const latestVersion = rawTag.replace(/^v/i, '') || null;
    const hasUpdate = latestVersion ? compareSemver(latestVersion, currentVersion) > 0 : false;

    const assets = Array.isArray(data.assets) ? data.assets : [];
    const validExeAssets = assets.filter(
      (a) =>
        typeof a.name === 'string' &&
        a.name.toLowerCase().endsWith('.exe') &&
        !a.name.toLowerCase().includes('uninstall') &&
        typeof a.browser_download_url === 'string' &&
        isAllowedGitHubUrl(a.browser_download_url)
    );
    const exeAsset =
      validExeAssets.find((a) => /win-x64\.exe$/i.test(a.name || '')) ||
      validExeAssets.find((a) => /x64\.exe$/i.test(a.name || '')) ||
      validExeAssets[0] ||
      null;

    return {
      checkedAt,
      currentVersion,
      latestVersion,
      hasUpdate,
      releaseName: data.name || rawTag || null,
      releaseNotes: typeof data.body === 'string' ? data.body.slice(0, 2000) : null,
      publishedAt: data.published_at || null,
      releaseUrl:
        data.html_url && isAllowedGitHubUrl(data.html_url) ? data.html_url : null,
      assetName: exeAsset?.name || null,
      assetSizeBytes: typeof exeAsset?.size === 'number' ? exeAsset.size : null,
      downloadUrl: exeAsset?.browser_download_url || null,
      error: null,
    };
  } catch (err) {
    const msg =
      err instanceof Error
        ? err.name === 'AbortError'
          ? 'انتهت مهلة الاتصال بـ GitHub (15 ثانية)'
          : err.message
        : 'تعذر الاتصال بـ GitHub للتحقق من التحديثات';
    return {
      checkedAt,
      currentVersion,
      latestVersion: null,
      hasUpdate: false,
      releaseName: null,
      releaseNotes: null,
      publishedAt: null,
      releaseUrl: null,
      assetName: null,
      assetSizeBytes: null,
      downloadUrl: null,
      error: msg,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function downloadGitHubUpdate(
  downloadUrl: string,
  assetName: string,
  onProgress: (progress: UpdateDownloadProgress) => void
): Promise<{ ok: boolean; filePath?: string; error?: string }> {
  if (!isAllowedGitHubUrl(downloadUrl)) {
    return { ok: false, error: 'رابط التنزيل غير مصرح به (يجب أن يكون عبر HTTPS من GitHub)' };
  }

  const safeName = path.basename(assetName || 'VideoStudio-Update.exe').replace(/[^\w.\- ]/g, '_');
  if (!safeName.toLowerCase().endsWith('.exe')) {
    return { ok: false, error: 'صيغة ملف التحديث غير صالحة (مطلوب .exe)' };
  }

  const updatesDir = path.resolve(getUpdatesDir());
  fs.mkdirSync(updatesDir, { recursive: true });
  const finalPath = path.resolve(updatesDir, safeName);
  if (!finalPath.startsWith(updatesDir + path.sep)) {
    return { ok: false, error: 'مسار حفظ التحديث غير صالح' };
  }

  const tempPath = `${finalPath}.part`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120_000);

  try {
    onProgress({
      downloading: true,
      downloadedBytes: 0,
      totalBytes: null,
      percent: 0,
      filePath: null,
      error: null,
    });

    const res = await fetch(downloadUrl, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'VideoStudio-Updater',
      },
    });

    if (!res.ok || !res.body) {
      const errMsg = `فشل تنزيل التحديث: HTTP ${res.status}`;
      onProgress({
        downloading: false,
        downloadedBytes: 0,
        totalBytes: null,
        percent: null,
        filePath: null,
        error: errMsg,
      });
      return { ok: false, error: errMsg };
    }

    if (res.url && !isAllowedGitHubUrl(res.url)) {
      return { ok: false, error: 'تمت إعادة توجيه التنزيل إلى نطاق غير موثوق' };
    }

    const totalHeader = res.headers.get('content-length');
    const totalBytes = totalHeader ? Number.parseInt(totalHeader, 10) : null;
    let downloadedBytes = 0;

    const writeStream = fs.createWriteStream(tempPath);
    const reader = res.body.getReader();

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          downloadedBytes += value.byteLength;
          writeStream.write(Buffer.from(value));
          const percent =
            totalBytes && totalBytes > 0
              ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 100))
              : null;
          onProgress({
            downloading: true,
            downloadedBytes,
            totalBytes,
            percent,
            filePath: null,
            error: null,
          });
        }
      }
      await new Promise<void>((resolve, reject) => {
        writeStream.end(() => resolve());
        writeStream.on('error', reject);
      });
    } catch (streamErr) {
      writeStream.destroy();
      if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
      throw streamErr;
    }

    if (downloadedBytes < 100 * 1024) {
      if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
      const errMsg = 'الملف المنزّل صغير جداً أو غير مكتمل';
      onProgress({
        downloading: false,
        downloadedBytes,
        totalBytes,
        percent: null,
        filePath: null,
        error: errMsg,
      });
      return { ok: false, error: errMsg };
    }

    fs.renameSync(tempPath, finalPath);
    onProgress({
      downloading: false,
      downloadedBytes,
      totalBytes: totalBytes ?? downloadedBytes,
      percent: 100,
      filePath: finalPath,
      error: null,
    });

    return { ok: true, filePath: finalPath };
  } catch (err) {
    if (fs.existsSync(tempPath)) {
      try {
        fs.unlinkSync(tempPath);
      } catch {
        // ignore
      }
    }
    const msg =
      err instanceof Error
        ? err.name === 'AbortError'
          ? 'انتهت مهلة تنزيل التحديث'
          : err.message
        : 'فشل تنزيل التحديث';
    onProgress({
      downloading: false,
      downloadedBytes: 0,
      totalBytes: null,
      percent: null,
      filePath: null,
      error: msg,
    });
    return { ok: false, error: msg };
  } finally {
    clearTimeout(timer);
  }
}

export function launchDownloadedInstaller(
  filePath: string,
  onBeforeQuit: () => void
): { ok: boolean; error?: string } {
  const updatesDir = path.resolve(getUpdatesDir());
  const resolved = path.resolve(filePath);
  if (!resolved.startsWith(updatesDir + path.sep) || !resolved.toLowerCase().endsWith('.exe')) {
    return { ok: false, error: 'مسار مثبت التحديث غير صالح' };
  }
  if (!fs.existsSync(resolved)) {
    return { ok: false, error: 'ملف التحديث غير موجود على القرص' };
  }

  try {
    const child = spawn(resolved, [], {
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });
    child.unref();
    onBeforeQuit();
    app.quit();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'تعذر تشغيل مثبت التحديث',
    };
  }
}

export async function openSafeReleaseUrl(releaseUrl: string): Promise<boolean> {
  if (!isAllowedGitHubUrl(releaseUrl)) {
    return false;
  }
  await shell.openExternal(releaseUrl);
  return true;
}
