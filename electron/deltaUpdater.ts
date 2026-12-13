import { app } from 'electron';
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  DeltaBackupRecord,
  DeltaCheckResult,
  DeltaDiffItem,
  DeltaDownloadProgress,
  OfflineUpdateInspectResult,
  StartupVersionNotice,
} from './types';
import { decryptSecret, encryptSecret, maskSecret } from './vault';
import { extractZipSafely } from './zipSafe';

export const DEFAULT_UPDATE_REPO = 'mohamedhassaneg096-creator/shadow-';
export const DEFAULT_UPDATE_BRANCH = 'main';

const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const BRANCH_PATTERN = /^[A-Za-z0-9_.\-\/]+$/;
const MAX_BACKUPS = 5;
const FULL_INSTALLER_REF_BYTES = 134 * 1024 * 1024;

const MANAGED_DIR_PREFIXES = ['src/', 'electron/', 'assets/', 'scripts/'];
const MANAGED_ROOT_FILES = new Set([
  'package.json',
  'index.html',
  'vite.config.ts',
  'tsconfig.json',
  'tsconfig.electron.json',
  'metadata.json',
  'run.bat',
]);

const IGNORED_SEGMENTS = new Set([
  'node_modules',
  '.git',
  'release',
  'dist',
  'dist-electron',
  '.vite',
  '.cache',
]);

const PROTECTED_PREFIXES = [
  'userdata/',
  'projects/',
  'models/',
  'logs/',
  'backups/',
  'staging/',
  'updates/',
];

const PROTECTED_FILENAMES = new Set([
  'settings.json',
  'tools.json',
  'brains.json',
  'studio.json',
  'updater-secret.json',
  '.vault-key',
  '.mcp-auth',
]);

interface PendingUpdateState {
  updateId: string;
  fromVersion: string;
  toVersion: string;
  backupId: string;
  backupDir: string;
  status: 'applying' | 'verifying_boot';
  bootAttempts: number;
  startedAt: string;
}

interface BackupManifest {
  id: string;
  createdAt: string;
  fromVersion: string;
  toVersion: string;
  commitSha: string | null;
  source: DeltaBackupRecord['source'];
  addedFiles: string[];
  modifiedFiles: string[];
  removedFiles: string[];
}

interface ApplyManifest {
  updateId: string;
  fromVersion: string;
  toVersion: string;
  commitSha: string | null;
  source: DeltaBackupRecord['source'];
  parentPid: number;
  appRoot: string;
  payloadDir: string;
  stagingDir: string;
  backupDir: string;
  backupsRoot: string;
  maxBackups: number;
  pendingFile: string;
  healthyFile: string;
  rollbackNoticeFile: string;
  addedFiles: string[];
  modifiedFiles: string[];
  removedFiles: string[];
  needsRebuild: boolean;
  nodeExe: string | null;
  relaunchExe: string;
  relaunchArgs: string[];
  logFile: string;
}

interface StagedCacheMeta {
  stagingId: string;
  payloadDir: string;
  toVersion: string;
  commitSha: string | null;
  source: DeltaBackupRecord['source'];
  addedFiles: string[];
  modifiedFiles: string[];
  removedFiles: string[];
}

const stagedMetaMap = new Map<string, StagedCacheMeta>();

export function computeGitBlobSha1(content: Buffer): string {
  const header = Buffer.from(`blob ${content.length}\0`, 'utf8');
  return crypto.createHash('sha1').update(header).update(content).digest('hex');
}

export function getAppRootDir(): string {
  return path.resolve(app.getAppPath());
}

function getBackupsRootDir(): string {
  return path.resolve(app.getPath('userData'), 'backups');
}

function getStagingRootDir(): string {
  return path.resolve(app.getPath('userData'), 'staging');
}

function getPendingFilePath(): string {
  return path.resolve(app.getPath('userData'), 'delta-pending.json');
}

function getHealthyFilePath(): string {
  return path.resolve(app.getPath('userData'), 'delta-healthy.json');
}

function getRollbackNoticeFilePath(): string {
  return path.resolve(app.getPath('userData'), 'delta-rollback-notice.json');
}

function getSecretFilePath(): string {
  return path.resolve(app.getPath('userData'), 'updater-secret.json');
}

export function normalizeRepoName(rawRepo?: string | null): string {
  const cleaned = (rawRepo || '')
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/\/+$/, '');
  return cleaned || DEFAULT_UPDATE_REPO;
}

export function normalizeBranchName(rawBranch?: string | null): string {
  const b = (rawBranch || DEFAULT_UPDATE_BRANCH).trim();
  return b || DEFAULT_UPDATE_BRANCH;
}

export function isValidRepoAndBranch(repo: string, branch: string): boolean {
  if (!REPO_PATTERN.test(repo)) return false;
  if (!BRANCH_PATTERN.test(branch) || branch.includes('..') || branch.startsWith('/')) {
    return false;
  }
  return true;
}

export function normalizeManagedRelativePath(rawPath: string): string | null {
  if (!rawPath || rawPath.includes('\0')) return null;
  const forward = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!forward || /^[A-Za-z]:/.test(forward)) return null;
  const parts = forward.split('/').filter(Boolean);
  if (parts.length === 0 || parts.some((p) => p === '.' || p === '..')) return null;
  return parts.join('/');
}

export function isManagedPath(relPath: string): boolean {
  const norm = normalizeManagedRelativePath(relPath);
  if (!norm) return false;

  const lower = norm.toLowerCase();
  const segments = lower.split('/');
  if (segments.some((seg) => IGNORED_SEGMENTS.has(seg))) return false;
  if (PROTECTED_PREFIXES.some((prefix) => lower.startsWith(prefix))) return false;

  const fileName = segments[segments.length - 1];
  if (PROTECTED_FILENAMES.has(fileName) || fileName.startsWith('.env') || fileName.endsWith('.log')) {
    return false;
  }

  if (MANAGED_ROOT_FILES.has(norm)) {
    return true;
  }
  return MANAGED_DIR_PREFIXES.some((prefix) => norm.startsWith(prefix));
}

function resolveInsideDir(baseDir: string, relPath: string): string | null {
  const norm = normalizeManagedRelativePath(relPath);
  if (!norm) return null;
  const baseResolved = path.resolve(baseDir);
  const full = path.resolve(baseResolved, ...norm.split('/'));
  if (!full.startsWith(baseResolved + path.sep)) return null;
  return full;
}

function collectLocalManagedHashes(rootDir: string): Map<string, { sha: string; sizeBytes: number }> {
  const result = new Map<string, { sha: string; sizeBytes: number }>();
  const resolvedRoot = path.resolve(rootDir);

  for (const rootFile of MANAGED_ROOT_FILES) {
    if (!isManagedPath(rootFile)) continue;
    const full = path.join(resolvedRoot, rootFile);
    try {
      const stat = fs.lstatSync(full);
      if (stat.isFile() && !stat.isSymbolicLink()) {
        const content = fs.readFileSync(full);
        result.set(rootFile, { sha: computeGitBlobSha1(content), sizeBytes: content.length });
      }
    } catch {
      // Missing local root file
    }
  }

  const walkDir = (dirRel: string) => {
    const absDir = path.join(resolvedRoot, ...dirRel.split('/'));
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const rel = `${dirRel}/${entry.name}`;
      const lowerName = entry.name.toLowerCase();
      if (IGNORED_SEGMENTS.has(lowerName)) continue;

      if (entry.isDirectory()) {
        if (PROTECTED_PREFIXES.includes(`${lowerName}/`)) continue;
        walkDir(rel);
      } else if (entry.isFile() && isManagedPath(rel)) {
        const absFile = path.join(absDir, entry.name);
        try {
          const content = fs.readFileSync(absFile);
          result.set(rel, { sha: computeGitBlobSha1(content), sizeBytes: content.length });
        } catch {
          // Ignore unreadable file
        }
      }
    }
  };

  for (const prefix of MANAGED_DIR_PREFIXES) {
    walkDir(prefix.replace(/\/$/, ''));
  }

  return result;
}

// --- Optional Encrypted GitHub Token Vault ---

export function saveGithubTokenSecret(rawToken: string): void {
  const secretPath = getSecretFilePath();
  const trimmed = rawToken.trim();
  if (!trimmed) {
    if (fs.existsSync(secretPath)) {
      fs.unlinkSync(secretPath);
    }
    return;
  }
  const encrypted = encryptSecret(trimmed);
  fs.mkdirSync(path.dirname(secretPath), { recursive: true });
  fs.writeFileSync(secretPath, JSON.stringify({ githubToken: encrypted }, null, 2), 'utf8');
}

function readGithubTokenInternal(): string | null {
  const secretPath = getSecretFilePath();
  if (!fs.existsSync(secretPath)) return null;
  try {
    const raw = fs.readFileSync(secretPath, 'utf8');
    const parsed = JSON.parse(raw) as { githubToken?: string };
    return decryptSecret(parsed.githubToken);
  } catch {
    return null;
  }
}

export function getGithubTokenPublicInfo(): { hasGithubToken: boolean; maskedGithubToken: string | null } {
  const plain = readGithubTokenInternal();
  if (!plain) {
    return { hasGithubToken: false, maskedGithubToken: null };
  }
  return { hasGithubToken: true, maskedGithubToken: maskSecret(plain) };
}

// --- GitHub REST API Helper ---

async function fetchGitHubJson<T>(apiPath: string, timeoutMs = 15_000): Promise<T> {
  const url = `https://api.github.com${apiPath.startsWith('/') ? apiPath : `/${apiPath}`}`;
  const token = readGithubTokenInternal();
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'VideoStudio-DeltaUpdater',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, { method: 'GET', headers, signal: controller.signal });
    if (res.status === 401) {
      throw new Error('رمز GitHub غير صالح أو منتهي الصلاحية (HTTP 401)');
    }
    if (res.status === 403 || res.status === 429) {
      const remaining = res.headers.get('x-ratelimit-remaining');
      if (remaining === '0') {
        throw new Error(
          'تم تجاوز حد طلبات GitHub المجاني؛ أضف رمز GitHub الاختياري (Token) أو انتظر قليلاً'
        );
      }
      throw new Error(`تم رفض الوصول إلى المستودع (HTTP ${res.status})`);
    }
    if (res.status === 404) {
      throw new Error('المستودع أو الفرع غير موجود، أو المستودع خاص ويحتاج رمز GitHub Token');
    }
    if (!res.ok) {
      throw new Error(`فشل طلب GitHub برمز خطأ HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('انتهت مهلة الاتصال بـ GitHub API');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function compareVersions(a: string, b: string): number {
  const parse = (v: string) =>
    v
      .trim()
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => Number.parseInt(n, 10) || 0);
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

function inspectPackageJsonChanges(
  localPkgRaw: string | null,
  remotePkgRaw: string | null
): { requiresFullInstaller: boolean; reasons: string[]; remoteVersion: string | null } {
  const reasons: string[] = [];
  let remoteVersion: string | null = null;

  if (!remotePkgRaw) {
    return { requiresFullInstaller: false, reasons, remoteVersion: null };
  }

  try {
    const remotePkg = JSON.parse(remotePkgRaw) as {
      version?: string;
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    remoteVersion = typeof remotePkg.version === 'string' ? remotePkg.version.trim() : null;

    if (!localPkgRaw) {
      return { requiresFullInstaller: false, reasons, remoteVersion };
    }

    const localPkg = JSON.parse(localPkgRaw) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };

    const localElectron = localPkg.devDependencies?.electron || localPkg.dependencies?.electron || '';
    const remoteElectron =
      remotePkg.devDependencies?.electron || remotePkg.dependencies?.electron || '';

    if (localElectron && remoteElectron && localElectron !== remoteElectron) {
      reasons.push(
        `تغيّر إصدار Electron (${localElectron} ← ${remoteElectron}): يتطلب تثبيت المثبت الكامل (.exe).`
      );
    }

    const localDeps = JSON.stringify(localPkg.dependencies || {});
    const remoteDeps = JSON.stringify(remotePkg.dependencies || {});
    if (localDeps !== remoteDeps) {
      reasons.push(
        'تغيّرت حزم dependencies في package.json: التحديث الجزئي لا يحدّث node_modules المبنية أو الحزم الأصلية (Native)، لذا يُنصح بتنزيل المثبت الكامل (.exe).'
      );
    }

    const nativeBuildKeys = ['@resvg/resvg-js', 'electron-builder', 'esbuild', 'vite'];
    for (const key of nativeBuildKeys) {
      const l = localPkg.devDependencies?.[key] || '';
      const r = remotePkg.devDependencies?.[key] || '';
      if (l !== r) {
        reasons.push(`تغيّرت أداة البناء/الحزمة الأصلية ${key} (${l || 'غير موجود'} ← ${r || 'غير موجود'}).`);
      }
    }
  } catch {
    // Ignore malformed package.json
  }

  return { requiresFullInstaller: reasons.length > 0, reasons, remoteVersion };
}

function readLocalPackageJsonRaw(rootDir: string): string | null {
  try {
    const p = path.join(rootDir, 'package.json');
    return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null;
  } catch {
    return null;
  }
}

function buildDiffAgainstSourceMap(
  localMap: Map<string, { sha: string; sizeBytes: number }>,
  remoteMap: Map<string, { sha: string; sizeBytes: number }>
): {
  items: DeltaDiffItem[];
  addedCount: number;
  modifiedCount: number;
  removedCount: number;
  estimatedDownloadBytes: number;
} {
  const items: DeltaDiffItem[] = [];
  let addedCount = 0;
  let modifiedCount = 0;
  let removedCount = 0;
  let estimatedDownloadBytes = 0;

  for (const [relPath, remoteInfo] of remoteMap.entries()) {
    const localInfo = localMap.get(relPath);
    if (!localInfo) {
      addedCount++;
      estimatedDownloadBytes += remoteInfo.sizeBytes;
      items.push({
        path: relPath,
        action: 'added',
        remoteSha: remoteInfo.sha,
        localSha: null,
        sizeBytes: remoteInfo.sizeBytes,
      });
    } else if (localInfo.sha !== remoteInfo.sha) {
      modifiedCount++;
      estimatedDownloadBytes += remoteInfo.sizeBytes;
      items.push({
        path: relPath,
        action: 'modified',
        remoteSha: remoteInfo.sha,
        localSha: localInfo.sha,
        sizeBytes: remoteInfo.sizeBytes,
      });
    }
  }

  for (const [relPath, localInfo] of localMap.entries()) {
    if (!remoteMap.has(relPath)) {
      removedCount++;
      items.push({
        path: relPath,
        action: 'removed',
        remoteSha: null,
        localSha: localInfo.sha,
        sizeBytes: localInfo.sizeBytes,
      });
    }
  }

  items.sort((a, b) => a.path.localeCompare(b.path));
  return { items, addedCount, modifiedCount, removedCount, estimatedDownloadBytes };
}

// --- 1 & 9. Quick Startup Version Check (No Download) ---

export async function runQuickStartupVersionCheck(
  rawRepo: string,
  rawBranch: string,
  autoRolledBackMessage: string | null
): Promise<StartupVersionNotice> {
  const checkedAt = new Date().toISOString();
  const currentVersion = app.getVersion();
  const repo = normalizeRepoName(rawRepo);
  const branch = normalizeBranchName(rawBranch);

  if (!isValidRepoAndBranch(repo, branch)) {
    return {
      checkedAt,
      currentVersion,
      remoteVersion: null,
      hasNewVersion: false,
      commitSha: null,
      autoRolledBackMessage,
      error: null,
    };
  }

  try {
    const pkgResp = await fetchGitHubJson<{ content?: string; encoding?: string }>(
      `/repos/${repo}/contents/package.json?ref=${encodeURIComponent(branch)}`,
      10_000
    );
    let remoteVersion: string | null = null;
    if (pkgResp.content) {
      const decoded = Buffer.from(pkgResp.content.replace(/\s+/g, ''), 'base64').toString('utf8');
      const parsed = JSON.parse(decoded) as { version?: string };
      remoteVersion = typeof parsed.version === 'string' ? parsed.version.trim() : null;
    }

    const branchResp = await fetchGitHubJson<{ commit?: { sha?: string } }>(
      `/repos/${repo}/branches/${encodeURIComponent(branch)}`,
      8000
    );

    const hasNewVersion = Boolean(remoteVersion && compareVersions(remoteVersion, currentVersion) > 0);
    return {
      checkedAt,
      currentVersion,
      remoteVersion,
      hasNewVersion,
      commitSha: branchResp.commit?.sha || null,
      autoRolledBackMessage,
      error: null,
    };
  } catch (err) {
    return {
      checkedAt,
      currentVersion,
      remoteVersion: null,
      hasNewVersion: false,
      commitSha: null,
      autoRolledBackMessage,
      error: err instanceof Error ? err.message : null,
    };
  }
}

// --- 1 & 2. GitHub Delta Tree Comparison ---

export async function checkGitHubDeltaUpdate(
  rawRepo: string,
  rawBranch?: string
): Promise<DeltaCheckResult> {
  const checkedAt = new Date().toISOString();
  const currentVersion = app.getVersion();
  const repo = normalizeRepoName(rawRepo);
  const branch = normalizeBranchName(rawBranch);

  const emptyError = (error: string): DeltaCheckResult => ({
    checkedAt,
    repo,
    branch,
    currentVersion,
    remoteVersion: null,
    commitSha: null,
    treeSha: null,
    hasChanges: false,
    addedCount: 0,
    modifiedCount: 0,
    removedCount: 0,
    estimatedDownloadBytes: 0,
    items: [],
    requiresFullInstaller: false,
    fullInstallerReasons: [],
    truncatedTree: false,
    error,
  });

  if (!isValidRepoAndBranch(repo, branch)) {
    return emptyError('صيغة اسم المستودع أو الفرع غير صالحة (مثال: owner/repo)');
  }

  try {
    // Step 1: GET /repos/{repo}/branches/{branch}
    const branchData = await fetchGitHubJson<{
      commit?: { sha?: string; commit?: { tree?: { sha?: string } } };
    }>(`/repos/${repo}/branches/${encodeURIComponent(branch)}`);

    const commitSha = branchData.commit?.sha || null;
    const treeSha = branchData.commit?.commit?.tree?.sha || commitSha;
    if (!commitSha || !treeSha) {
      return emptyError('لم يتم العثور على شجرة Commit في استجابة GitHub');
    }

    // Step 2: GET /repos/{repo}/git/trees/{sha}?recursive=1
    const treeData = await fetchGitHubJson<{
      truncated?: boolean;
      tree?: Array<{ path?: string; type?: string; sha?: string; size?: number }>;
    }>(`/repos/${repo}/git/trees/${encodeURIComponent(treeSha)}?recursive=1`);

    const remoteMap = new Map<string, { sha: string; sizeBytes: number }>();
    for (const node of treeData.tree || []) {
      if (node.type !== 'blob' || !node.path || !node.sha) continue;
      const norm = normalizeManagedRelativePath(node.path);
      if (!norm || !isManagedPath(norm)) continue;
      remoteMap.set(norm, { sha: node.sha, sizeBytes: typeof node.size === 'number' ? node.size : 0 });
    }

    const appRoot = getAppRootDir();
    const localMap = collectLocalManagedHashes(appRoot);
    const diff = buildDiffAgainstSourceMap(localMap, remoteMap);

    // Inspect remote package.json if present (even if sha differs, fetch its blob metadata cleanly)
    let remotePkgRaw: string | null = null;
    const remotePkgInfo = remoteMap.get('package.json');
    if (remotePkgInfo) {
      try {
        const blob = await fetchGitHubJson<{ content?: string }>(
          `/repos/${repo}/git/blobs/${encodeURIComponent(remotePkgInfo.sha)}`,
          10_000
        );
        if (blob.content) {
          remotePkgRaw = Buffer.from(blob.content.replace(/\s+/g, ''), 'base64').toString('utf8');
        }
      } catch {
        // Non-fatal
      }
    }

    const pkgCheck = inspectPackageJsonChanges(readLocalPackageJsonRaw(appRoot), remotePkgRaw);
    const hasCodeChanges = diff.items.some(
      (item) =>
        item.path.startsWith('src/') ||
        item.path.startsWith('electron/') ||
        item.path === 'index.html' ||
        item.path === 'vite.config.ts'
    );
    const missingBuilderInPackaged =
      app.isPackaged &&
      (!fs.existsSync(path.join(appRoot, 'node_modules', 'vite', 'bin', 'vite.js')) ||
        !fs.existsSync(path.join(appRoot, 'scripts', 'build-electron.mjs')));
    const extraReasons = [...pkgCheck.reasons];
    if (missingBuilderInPackaged && hasCodeChanges) {
      extraReasons.push(
        'النسخة المثبتة (EXE) لا تحتوي أدوات إعادة البناء المحلية (vite/esbuild) لتحديث الواجهة بعد تنزيل ملفات src/electron — حمّل المثبت الكامل أو شغّل التطبيق عبر run.bat من مجلد المصدر.'
      );
    }

    return {
      checkedAt,
      repo,
      branch,
      currentVersion,
      remoteVersion: pkgCheck.remoteVersion,
      commitSha,
      treeSha,
      hasChanges: diff.items.length > 0,
      addedCount: diff.addedCount,
      modifiedCount: diff.modifiedCount,
      removedCount: diff.removedCount,
      estimatedDownloadBytes: diff.estimatedDownloadBytes,
      items: diff.items,
      requiresFullInstaller: pkgCheck.requiresFullInstaller || (missingBuilderInPackaged && hasCodeChanges),
      fullInstallerReasons: extraReasons,
      truncatedTree: Boolean(treeData.truncated),
      error: null,
    };
  } catch (err) {
    return emptyError(err instanceof Error ? err.message : 'تعذر فحص التحديثات الجزئية');
  }
}

// --- 4. Staging + Per-File SHA-1 Verification ---

export async function downloadAndStageGitHubDelta(
  rawRepo: string,
  rawBranch: string,
  checkResult: DeltaCheckResult,
  onProgress: (progress: DeltaDownloadProgress) => void
): Promise<{ ok: boolean; stagingId?: string; error?: string }> {
  const repo = normalizeRepoName(rawRepo);
  const branch = normalizeBranchName(rawBranch);
  if (!isValidRepoAndBranch(repo, branch)) {
    return { ok: false, error: 'اسم المستودع أو الفرع غير صالح' };
  }

  const downloadItems = checkResult.items.filter(
    (item) => (item.action === 'added' || item.action === 'modified') && item.remoteSha
  );
  const removedFiles = checkResult.items
    .filter((item) => item.action === 'removed')
    .map((item) => item.path);
  const addedFiles = checkResult.items
    .filter((item) => item.action === 'added')
    .map((item) => item.path);
  const modifiedFiles = checkResult.items
    .filter((item) => item.action === 'modified')
    .map((item) => item.path);

  if (downloadItems.length === 0 && removedFiles.length === 0) {
    return { ok: false, error: 'لا توجد تغييرات لتطبيقها' };
  }

  const stagingId = `delta-${Date.now()}`;
  const stagingDir = path.resolve(getStagingRootDir(), stagingId);
  const payloadDir = path.resolve(stagingDir, 'payload');

  const cleanupStaging = () => {
    try {
      fs.rmSync(stagingDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  };

  try {
    fs.mkdirSync(payloadDir, { recursive: true });
    const totalBytes = downloadItems.reduce((acc, item) => acc + item.sizeBytes, 0);
    let downloadedBytes = 0;

    for (let i = 0; i < downloadItems.length; i++) {
      const item = downloadItems[i];
      if (!isManagedPath(item.path)) {
        throw new Error(`تم حظر مسار غير مصرح بتعديله: ${item.path}`);
      }

      onProgress({
        active: true,
        phase: 'downloading',
        completedFiles: i,
        totalFiles: downloadItems.length,
        currentFile: item.path,
        downloadedBytes,
        totalBytes,
        stagingId,
        error: null,
      });

      // Step 3: GET /repos/{repo}/git/blobs/{sha}
      const blob = await fetchGitHubJson<{ content?: string; encoding?: string }>(
        `/repos/${repo}/git/blobs/${encodeURIComponent(item.remoteSha!)}`,
        30_000
      );

      if (blob.encoding !== 'base64' || typeof blob.content !== 'string') {
        throw new Error(`استجابة GitHub Blob غير متوقعة للملف: ${item.path}`);
      }

      const fileBuf = Buffer.from(blob.content.replace(/\s+/g, ''), 'base64');
      const destFile = resolveInsideDir(payloadDir, item.path);
      if (!destFile) {
        throw new Error(`مسار ملف التجهيز غير آمن: ${item.path}`);
      }

      fs.mkdirSync(path.dirname(destFile), { recursive: true });
      fs.writeFileSync(destFile, fileBuf);
      downloadedBytes += fileBuf.length;

      // Strict hash verification from disk immediately after writing
      const verifiedBuf = fs.readFileSync(destFile);
      const actualSha = computeGitBlobSha1(verifiedBuf);
      if (actualSha !== item.remoteSha) {
        throw new Error(
          `فشل التحقق من بصمة SHA-1 للملف ${item.path} (المتوقع ${item.remoteSha?.slice(0, 8)}، الفعلي ${actualSha.slice(0, 8)}) — تم إلغاء التحديث دون لمس الملفات الشغالة`
        );
      }
    }

    onProgress({
      active: true,
      phase: 'verifying',
      completedFiles: downloadItems.length,
      totalFiles: downloadItems.length,
      currentFile: null,
      downloadedBytes,
      totalBytes,
      stagingId,
      error: null,
    });

    stagedMetaMap.set(stagingId, {
      stagingId,
      payloadDir,
      toVersion: checkResult.remoteVersion || checkResult.currentVersion,
      commitSha: checkResult.commitSha,
      source: 'github',
      addedFiles,
      modifiedFiles,
      removedFiles,
    });

    onProgress({
      active: false,
      phase: 'ready',
      completedFiles: downloadItems.length,
      totalFiles: downloadItems.length,
      currentFile: null,
      downloadedBytes,
      totalBytes,
      stagingId,
      error: null,
    });

    return { ok: true, stagingId };
  } catch (err) {
    cleanupStaging();
    const message = err instanceof Error ? err.message : 'فشل تنزيل أو التحقق من التحديث الجزئي';
    onProgress({
      active: false,
      phase: 'error',
      completedFiles: 0,
      totalFiles: downloadItems.length,
      currentFile: null,
      downloadedBytes: 0,
      totalBytes: 0,
      stagingId: null,
      error: message,
    });
    return { ok: false, error: message };
  }
}

// --- 8. Offline Zip or Folder Inspection & Staging ---

export function inspectAndStageOfflineUpdate(
  sourcePath: string,
  mode: 'zip' | 'folder'
): OfflineUpdateInspectResult {
  const currentVersion = app.getVersion();
  const appRoot = getAppRootDir();
  const stagingId = `offline-${Date.now()}`;
  const stagingDir = path.resolve(getStagingRootDir(), stagingId);
  const rawExtractDir = path.resolve(stagingDir, 'extracted');
  const payloadDir = path.resolve(stagingDir, 'payload');

  const emptyError = (error: string): OfflineUpdateInspectResult => {
    try {
      fs.rmSync(stagingDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
    return {
      sourcePath,
      sourceType: mode,
      currentVersion,
      incomingVersion: null,
      addedCount: 0,
      modifiedCount: 0,
      removedCount: 0,
      items: [],
      requiresFullInstaller: false,
      fullInstallerReasons: [],
      stagingId: null,
      error,
    };
  };

  try {
    let inspectRoot = sourcePath;
    if (mode === 'zip') {
      extractZipSafely(sourcePath, rawExtractDir);
      inspectRoot = rawExtractDir;
    } else {
      if (!fs.existsSync(sourcePath) || !fs.statSync(sourcePath).isDirectory()) {
        return emptyError('المسار المختار ليس مجلداً صالحاً');
      }
    }

    const incomingMap = collectLocalManagedHashes(inspectRoot);
    if (incomingMap.size === 0) {
      return emptyError(
        'لم يتم العثور على ملفات تطبيق مدارة (مثل src أو electron أو package.json) داخل المصدر المحدد'
      );
    }

    const localMap = collectLocalManagedHashes(appRoot);
    const diff = buildDiffAgainstSourceMap(localMap, incomingMap);

    // Stage only added & modified managed files into payloadDir and verify SHA-1
    fs.mkdirSync(payloadDir, { recursive: true });
    for (const item of diff.items) {
      if (item.action === 'removed') continue;
      if (!isManagedPath(item.path)) {
        return emptyError(`مسار غير مصرح به: ${item.path}`);
      }
      const srcFile = resolveInsideDir(inspectRoot, item.path);
      const dstFile = resolveInsideDir(payloadDir, item.path);
      if (!srcFile || !dstFile) {
        return emptyError(`مسار غير آمن: ${item.path}`);
      }
      const data = fs.readFileSync(srcFile);
      fs.mkdirSync(path.dirname(dstFile), { recursive: true });
      fs.writeFileSync(dstFile, data);

      const verifySha = computeGitBlobSha1(fs.readFileSync(dstFile));
      if (verifySha !== item.remoteSha) {
        return emptyError(`عدم تطابق البصمة أثناء تجهيز الملف: ${item.path}`);
      }
    }

    // Remove raw extracted folder to keep staging lean
    if (mode === 'zip' && fs.existsSync(rawExtractDir)) {
      fs.rmSync(rawExtractDir, { recursive: true, force: true });
    }

    const incomingPkgRaw = readLocalPackageJsonRaw(inspectRoot);
    const pkgCheck = inspectPackageJsonChanges(readLocalPackageJsonRaw(appRoot), incomingPkgRaw);

    stagedMetaMap.set(stagingId, {
      stagingId,
      payloadDir,
      toVersion: pkgCheck.remoteVersion || currentVersion,
      commitSha: null,
      source: mode,
      addedFiles: diff.items.filter((i) => i.action === 'added').map((i) => i.path),
      modifiedFiles: diff.items.filter((i) => i.action === 'modified').map((i) => i.path),
      removedFiles: diff.items.filter((i) => i.action === 'removed').map((i) => i.path),
    });

    return {
      sourcePath,
      sourceType: mode,
      currentVersion,
      incomingVersion: pkgCheck.remoteVersion,
      addedCount: diff.addedCount,
      modifiedCount: diff.modifiedCount,
      removedCount: diff.removedCount,
      items: diff.items,
      requiresFullInstaller: pkgCheck.requiresFullInstaller,
      fullInstallerReasons: pkgCheck.reasons,
      stagingId,
      error: null,
    };
  } catch (err) {
    return emptyError(err instanceof Error ? err.message : 'تعذر فحص التحديث من الملف');
  }
}

// --- 5, 6, 7. Detached Apply Helper, Incremental Backup (Keep 5) & Auto-Rollback ---

function getPowerShellHelperScript(): string {
  return `param([Parameter(Mandatory=$true)][string]$ManifestPath)
$ErrorActionPreference = 'Stop'
$m = Get-Content -LiteralPath $ManifestPath -Raw -Encoding UTF8 | ConvertFrom-Json

# 1. Wait for VideoStudio parent process to exit cleanly
for ($i = 0; $i -lt 100; $i++) {
  $p = Get-Process -Id ([int]$m.parentPid) -ErrorAction SilentlyContinue
  if (-not $p) { break }
  Start-Sleep -Milliseconds 250
}

function Copy-FileSafe([string]$src, [string]$dst) {
  $dir = Split-Path -Parent $dst
  if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
  Copy-Item -LiteralPath $src -Destination $dst -Force
}

function Restore-FromBackup([string]$backupFilesDir, [string]$appRootDir, [string[]]$addedList, [string[]]$modifiedList, [string[]]$removedList) {
  foreach ($rel in $addedList) {
    $target = Join-Path $appRootDir ($rel -replace '/', '\\')
    if (Test-Path -LiteralPath $target) { Remove-Item -LiteralPath $target -Force -ErrorAction SilentlyContinue }
  }
  foreach ($rel in ($modifiedList + $removedList)) {
    $bakSrc = Join-Path $backupFilesDir ($rel -replace '/', '\\')
    $target = Join-Path $appRootDir ($rel -replace '/', '\\')
    if (Test-Path -LiteralPath $bakSrc) { Copy-FileSafe $bakSrc $target }
  }
}

# 2. Create incremental backup if requested (normal update)
$backupFilesDir = Join-Path $m.backupDir 'files'
if ($m.source -ne 'auto_rollback' -and $m.source -ne 'manual_rollback') {
  New-Item -ItemType Directory -Path $backupFilesDir -Force | Out-Null
  foreach ($rel in ($m.modifiedFiles + $m.removedFiles)) {
    $liveFile = Join-Path $m.appRoot ($rel -replace '/', '\\')
    if (Test-Path -LiteralPath $liveFile) {
      Copy-FileSafe $liveFile (Join-Path $backupFilesDir ($rel -replace '/', '\\'))
    }
  }
  $meta = @{
    id = [System.IO.Path]::GetFileName($m.backupDir)
    createdAt = (Get-Date).ToUniversalTime().ToString('o')
    fromVersion = $m.fromVersion
    toVersion = $m.toVersion
    commitSha = $m.commitSha
    source = $m.source
    addedFiles = @($m.addedFiles)
    modifiedFiles = @($m.modifiedFiles)
    removedFiles = @($m.removedFiles)
  } | ConvertTo-Json -Depth 5
  Set-Content -LiteralPath (Join-Path $m.backupDir 'manifest.json') -Value $meta -Encoding UTF8

  # Prune old backups (keep latest 5)
  $existing = Get-ChildItem -LiteralPath $m.backupsRoot -Directory -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending
  if ($existing.Count -gt [int]$m.maxBackups) {
    $existing | Select-Object -Skip ([int]$m.maxBackups) | ForEach-Object {
      Remove-Item -LiteralPath $_.FullName -Recurse -Force -ErrorAction SilentlyContinue
    }
  }
}

# 3. Apply staged files or restore backup
if (Test-Path -LiteralPath $m.healthyFile) { Remove-Item -LiteralPath $m.healthyFile -Force -ErrorAction SilentlyContinue }

if ($m.source -eq 'manual_rollback' -or $m.source -eq 'auto_rollback') {
  Restore-FromBackup $backupFilesDir $m.appRoot @($m.addedFiles) @($m.modifiedFiles) @($m.removedFiles)
} else {
  foreach ($rel in ($m.addedFiles + $m.modifiedFiles)) {
    $src = Join-Path $m.payloadDir ($rel -replace '/', '\\')
    $dst = Join-Path $m.appRoot ($rel -replace '/', '\\')
    if (Test-Path -LiteralPath $src) { Copy-FileSafe $src $dst }
  }
  foreach ($rel in $m.removedFiles) {
    $dst = Join-Path $m.appRoot ($rel -replace '/', '\\')
    if (Test-Path -LiteralPath $dst) { Remove-Item -LiteralPath $dst -Force -ErrorAction SilentlyContinue }
  }
}

function Write-UpdateLog([string]$msg) {
  try {
    if ($m.logFile) {
      $logDir = Split-Path -Parent $m.logFile
      if (-not (Test-Path -LiteralPath $logDir)) { New-Item -ItemType Directory -Path $logDir -Force | Out-Null }
      Add-Content -LiteralPath $m.logFile -Value ("[" + (Get-Date -Format 'o') + "] " + $msg) -Encoding UTF8
    }
  } catch {}
}

$env:ELECTRON_RUN_AS_NODE = ''
Write-UpdateLog ("Starting update " + $m.fromVersion + " -> " + $m.toVersion + " | appRoot=" + $m.appRoot)

function Relaunch-App([string]$exe, $argsList, [switch]$PassThru) {
  $arr = @($argsList | Where-Object { $_ -ne $null -and $_ -ne '' })
  Write-UpdateLog ("Relaunching: " + $exe + " args=" + ($arr -join ' ') + " cwd=" + $m.appRoot)
  if ($arr.Count -gt 0) {
    if ($PassThru) { return Start-Process -FilePath $exe -ArgumentList $arr -WorkingDirectory $m.appRoot -PassThru }
    Start-Process -FilePath $exe -ArgumentList $arr -WorkingDirectory $m.appRoot | Out-Null
  } else {
    if ($PassThru) { return Start-Process -FilePath $exe -WorkingDirectory $m.appRoot -PassThru }
    Start-Process -FilePath $exe -WorkingDirectory $m.appRoot | Out-Null
  }
}

# 4. Local rebuild if Electron/Vite sources changed and tooling exists locally
$rebuildFailed = $false
if ($m.needsRebuild -eq $true) {
  $viteBin = Join-Path $m.appRoot 'node_modules\\vite\\bin\\vite.js'
  $buildElectron = Join-Path $m.appRoot 'scripts\\build-electron.mjs'
  if ($m.nodeExe -and (Test-Path -LiteralPath $m.nodeExe) -and (Test-Path -LiteralPath $viteBin) -and (Test-Path -LiteralPath $buildElectron)) {
    Push-Location $m.appRoot
    try {
      Write-UpdateLog ("Running vite build with " + $m.nodeExe)
      $pVite = Start-Process -FilePath $m.nodeExe -ArgumentList @(('"' + $viteBin + '"'), 'build') -WorkingDirectory $m.appRoot -NoNewWindow -Wait -PassThru
      Write-UpdateLog ("vite build exit=" + $pVite.ExitCode)
      $pElec = Start-Process -FilePath $m.nodeExe -ArgumentList @(('"' + $buildElectron + '"')) -WorkingDirectory $m.appRoot -NoNewWindow -Wait -PassThru
      Write-UpdateLog ("build-electron exit=" + $pElec.ExitCode)
      if ($pVite.ExitCode -ne 0 -or $pElec.ExitCode -ne 0) { $rebuildFailed = $true }
    } catch {
      Write-UpdateLog ("Rebuild exception: " + $_.Exception.Message)
      $rebuildFailed = $true
    } finally {
      Pop-Location
    }
  } else {
    Write-UpdateLog "Rebuild skipped: node/vite/build-electron not found"
    $rebuildFailed = $true
  }
}

if ($rebuildFailed) {
  Write-UpdateLog "Rebuild failed — restoring backup"
  Restore-FromBackup $backupFilesDir $m.appRoot @($m.addedFiles) @($m.modifiedFiles) @($m.removedFiles)
  $notice = @{ message = 'فشل إعادة بناء ملفات التحديث — تم التراجع تلقائياً للإصدار السابق. راجع delta-update.log' } | ConvertTo-Json
  Set-Content -LiteralPath $m.rollbackNoticeFile -Value $notice -Encoding UTF8
  if (Test-Path -LiteralPath $m.pendingFile) { Remove-Item -LiteralPath $m.pendingFile -Force -ErrorAction SilentlyContinue }
  if (Test-Path -LiteralPath $m.stagingDir) { Remove-Item -LiteralPath $m.stagingDir -Recurse -Force -ErrorAction SilentlyContinue }
  Relaunch-App $m.relaunchExe $m.relaunchArgs
  exit 0
}

if (Test-Path -LiteralPath $m.stagingDir) {
  Remove-Item -LiteralPath $m.stagingDir -Recurse -Force -ErrorAction SilentlyContinue
}

# Update pending marker for boot verification
if ($m.source -ne 'manual_rollback' -and $m.source -ne 'auto_rollback') {
  $pend = @{
    updateId = $m.updateId
    fromVersion = $m.fromVersion
    toVersion = $m.toVersion
    backupId = [System.IO.Path]::GetFileName($m.backupDir)
    backupDir = $m.backupDir
    status = 'verifying_boot'
    bootAttempts = 0
    startedAt = (Get-Date).ToUniversalTime().ToString('o')
  } | ConvertTo-Json -Depth 4
  Set-Content -LiteralPath $m.pendingFile -Value $pend -Encoding UTF8
} else {
  if (Test-Path -LiteralPath $m.pendingFile) { Remove-Item -LiteralPath $m.pendingFile -Force -ErrorAction SilentlyContinue }
}

# 5. Relaunch app and verify clean boot (auto-rollback only if app crashes with non-zero exit)
$child = Relaunch-App $m.relaunchExe $m.relaunchArgs -PassThru
if ($m.source -ne 'manual_rollback' -and $m.source -ne 'auto_rollback') {
  $healthy = $false
  for ($w = 0; $w -lt 120; $w++) {
    Start-Sleep -Milliseconds 500
    if (Test-Path -LiteralPath $m.healthyFile) {
      $healthy = $true
      Write-UpdateLog "Healthy boot confirmed!"
      break
    }
    if ($child -and $child.HasExited -and $child.ExitCode -ne 0) {
      Write-UpdateLog ("Child exited early with code=" + $child.ExitCode)
      break
    }
  }
  if (-not $healthy -and $child -and $child.HasExited -and $child.ExitCode -ne 0) {
    Write-UpdateLog "Auto-rollback triggered after early crash"
    Restore-FromBackup $backupFilesDir $m.appRoot @($m.addedFiles) @($m.modifiedFiles) @($m.removedFiles)
    $notice = @{ message = 'تعذر إقلاع التحديث الجديد — تم التراجع تلقائياً إلى الإصدار السابق.' } | ConvertTo-Json
    Set-Content -LiteralPath $m.rollbackNoticeFile -Value $notice -Encoding UTF8
    if (Test-Path -LiteralPath $m.pendingFile) { Remove-Item -LiteralPath $m.pendingFile -Force -ErrorAction SilentlyContinue }
    Relaunch-App $m.relaunchExe $m.relaunchArgs
  }
}
`;
}

function getNodeHelperScript(): string {
  return `import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';

const idx = process.argv.indexOf('--manifest');
const manifestPath = idx >= 0 ? process.argv[idx + 1] : null;
if (!manifestPath) process.exit(1);

const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function copySafe(src, dst) {
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
}

function restoreBackup(backupFilesDir) {
  for (const rel of m.addedFiles || []) {
    const target = path.join(m.appRoot, ...rel.split('/'));
    if (fs.existsSync(target)) fs.rmSync(target, { force: true });
  }
  for (const rel of [...(m.modifiedFiles || []), ...(m.removedFiles || [])]) {
    const src = path.join(backupFilesDir, ...rel.split('/'));
    const target = path.join(m.appRoot, ...rel.split('/'));
    if (fs.existsSync(src)) copySafe(src, target);
  }
}

async function run() {
  for (let i = 0; i < 80; i++) {
    if (!isAlive(m.parentPid)) break;
    await sleep(250);
  }

  const backupFilesDir = path.join(m.backupDir, 'files');
  if (m.source !== 'manual_rollback' && m.source !== 'auto_rollback') {
    fs.mkdirSync(backupFilesDir, { recursive: true });
    for (const rel of [...m.modifiedFiles, ...m.removedFiles]) {
      const live = path.join(m.appRoot, ...rel.split('/'));
      if (fs.existsSync(live)) {
        copySafe(live, path.join(backupFilesDir, ...rel.split('/')));
      }
    }
    const meta = {
      id: path.basename(m.backupDir),
      createdAt: new Date().toISOString(),
      fromVersion: m.fromVersion,
      toVersion: m.toVersion,
      commitSha: m.commitSha,
      source: m.source,
      addedFiles: m.addedFiles,
      modifiedFiles: m.modifiedFiles,
      removedFiles: m.removedFiles,
    };
    fs.writeFileSync(path.join(m.backupDir, 'manifest.json'), JSON.stringify(meta, null, 2), 'utf8');

    if (fs.existsSync(m.backupsRoot)) {
      const dirs = fs.readdirSync(m.backupsRoot, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => ({
          name: d.name,
          full: path.join(m.backupsRoot, d.name),
          mtime: fs.statSync(path.join(m.backupsRoot, d.name)).mtimeMs,
        }))
        .sort((a, b) => b.mtime - a.mtime);
      for (const old of dirs.slice(m.maxBackups)) {
        fs.rmSync(old.full, { recursive: true, force: true });
      }
    }
  }

  if (fs.existsSync(m.healthyFile)) fs.rmSync(m.healthyFile, { force: true });

  if (m.source === 'manual_rollback' || m.source === 'auto_rollback') {
    restoreBackup(backupFilesDir);
  } else {
    for (const rel of [...m.addedFiles, ...m.modifiedFiles]) {
      const src = path.join(m.payloadDir, ...rel.split('/'));
      const dst = path.join(m.appRoot, ...rel.split('/'));
      if (fs.existsSync(src)) copySafe(src, dst);
    }
    for (const rel of m.removedFiles) {
      const dst = path.join(m.appRoot, ...rel.split('/'));
      if (fs.existsSync(dst)) fs.rmSync(dst, { force: true });
    }
  }

  if (m.needsRebuild && m.nodeExe && fs.existsSync(m.nodeExe)) {
    const viteBin = path.join(m.appRoot, 'node_modules', 'vite', 'bin', 'vite.js');
    const buildElec = path.join(m.appRoot, 'scripts', 'build-electron.mjs');
    if (fs.existsSync(viteBin) && fs.existsSync(buildElec)) {
      try {
        execFileSync(m.nodeExe, [viteBin, 'build'], { cwd: m.appRoot, stdio: 'ignore' });
        execFileSync(m.nodeExe, [buildElec], { cwd: m.appRoot, stdio: 'ignore' });
      } catch {
        restoreBackup(backupFilesDir);
        fs.writeFileSync(
          m.rollbackNoticeFile,
          JSON.stringify({ message: 'فشل إعادة بناء ملفات التحديث — تم التراجع تلقائياً للإصدار السابق.' }),
          'utf8'
        );
        if (fs.existsSync(m.pendingFile)) fs.rmSync(m.pendingFile, { force: true });
        fs.rmSync(m.stagingDir, { recursive: true, force: true });
        spawn(m.relaunchExe, m.relaunchArgs, { detached: true, stdio: 'ignore' }).unref();
        return;
      }
    }
  }

  if (fs.existsSync(m.stagingDir)) fs.rmSync(m.stagingDir, { recursive: true, force: true });
  if (m.source === 'manual_rollback' || m.source === 'auto_rollback') {
    if (fs.existsSync(m.pendingFile)) fs.rmSync(m.pendingFile, { force: true });
  } else {
    fs.writeFileSync(
      m.pendingFile,
      JSON.stringify({
        updateId: m.updateId,
        fromVersion: m.fromVersion,
        toVersion: m.toVersion,
        backupId: path.basename(m.backupDir),
        backupDir: m.backupDir,
        status: 'verifying_boot',
        bootAttempts: 0,
        startedAt: new Date().toISOString(),
      }, null, 2),
      'utf8'
    );
  }

  const child = spawn(m.relaunchExe, m.relaunchArgs, { detached: true, stdio: 'ignore' });
  child.unref();
}

run();
`;
}

function findLocalNodeExe(): string | null {
  try {
    const cmd = process.platform === 'win32' ? 'where.exe' : 'which';
    const out = execFileSync(cmd, ['node'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000,
    });
    const first = out
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l && fs.existsSync(l));
    if (first) return first;
  } catch {
    // fallback to known paths
  }
  const localAppData = process.env.LOCALAPPDATA || '';
  const candidates =
    process.platform === 'win32'
      ? [
          'C:\\Program Files\\nodejs\\node.exe',
          'C:\\Program Files (x86)\\nodejs\\node.exe',
          localAppData ? path.join(localAppData, 'Programs', 'nodejs', 'node.exe') : '',
        ]
      : [
          '/usr/local/bin/node',
          '/usr/bin/node',
          process.execPath.endsWith('node') ? process.execPath : '',
        ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return null;
}

function getUpdateLogFilePath(): string {
  return path.resolve(app.getPath('userData'), 'logs', 'delta-update.log');
}

function spawnDetachedHelper(manifest: ApplyManifest): { ok: boolean; error?: string } {
  const helperRoot = path.resolve(app.getPath('userData'), 'helper');
  fs.mkdirSync(helperRoot, { recursive: true });
  const manifestPath = path.join(helperRoot, 'apply-manifest.json');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');

  try {
    if (process.platform === 'win32') {
      const psScriptPath = path.join(helperRoot, 'apply-update.ps1');
      fs.writeFileSync(psScriptPath, getPowerShellHelperScript(), 'utf8');
      const child = spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', psScriptPath, '-ManifestPath', manifestPath],
        { detached: true, stdio: 'ignore', windowsHide: true }
      );
      child.unref();
      return { ok: true };
    }

    const nodeHelperPath = path.join(helperRoot, 'apply-update.mjs');
    fs.writeFileSync(nodeHelperPath, getNodeHelperScript(), 'utf8');
    const nodeExe = findLocalNodeExe() || 'node';
    const child = spawn(nodeExe, [nodeHelperPath, '--manifest', manifestPath], {
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'تعذر تشغيل عملية تطبيق التحديث المنفصلة',
    };
  }
}

export function applyStagedUpdateAndRestart(
  stagingId: string,
  onBeforeQuit: () => void
): { ok: boolean; error?: string } {
  const meta = stagedMetaMap.get(stagingId);
  if (!meta) {
    return { ok: false, error: 'بيانات التحديث المجهز غير موجودة أو انتهت صلاحيتها' };
  }

  const appRoot = getAppRootDir();
  if (/\.asar(?:[\\/]|$)/i.test(appRoot)) {
    return {
      ok: false,
      error:
        'لا يمكن تطبيق تحديث ملفات جزئي داخل أرشيف app.asar للقراءة فقط (خطأ EEXIST). استخدم المثبّت الكامل أو شغّل التطبيق من مجلد المصدر عبر run.bat.',
    };
  }

  const backupsRoot = getBackupsRootDir();
  const stagingDir = path.resolve(getStagingRootDir(), stagingId);
  if (!fs.existsSync(meta.payloadDir)) {
    return { ok: false, error: 'مجلد التجهيز المؤقت غير موجود' };
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupId = `backup-${stamp}-v${app.getVersion()}`;
  const backupDir = path.resolve(backupsRoot, backupId);

  const changedAll = [...meta.addedFiles, ...meta.modifiedFiles, ...meta.removedFiles];
  const needsRebuild = changedAll.some(
    (p) =>
      p.startsWith('src/') ||
      p.startsWith('electron/') ||
      p === 'index.html' ||
      p === 'vite.config.ts'
  );

  const viteBin = path.join(appRoot, 'node_modules', 'vite', 'bin', 'vite.js');
  const buildElec = path.join(appRoot, 'scripts', 'build-electron.mjs');
  const nodeExe = findLocalNodeExe();
  if (needsRebuild && (!nodeExe || !fs.existsSync(viteBin) || !fs.existsSync(buildElec))) {
    return {
      ok: false,
      error:
        'لا يمكن تطبيق التحديث الجزئي وإعادة البناء داخل هذه النسخة لأن أدوات البناء (Node.js / vite / build-electron.mjs) غير متوفرة في مجلد التطبيق. حمّل المثبت الكامل أو شغّل التطبيق عبر run.bat من مجلد المصدر.',
    };
  }

  const relaunchArgs = app.isPackaged ? [] : ['.'];
  const manifest: ApplyManifest = {
    updateId: stagingId,
    fromVersion: app.getVersion(),
    toVersion: meta.toVersion,
    commitSha: meta.commitSha,
    source: meta.source,
    parentPid: process.pid,
    appRoot,
    payloadDir: meta.payloadDir,
    stagingDir,
    backupDir,
    backupsRoot,
    maxBackups: MAX_BACKUPS,
    pendingFile: getPendingFilePath(),
    healthyFile: getHealthyFilePath(),
    rollbackNoticeFile: getRollbackNoticeFilePath(),
    addedFiles: meta.addedFiles,
    modifiedFiles: meta.modifiedFiles,
    removedFiles: meta.removedFiles,
    needsRebuild,
    nodeExe,
    relaunchExe: process.execPath,
    relaunchArgs,
    logFile: getUpdateLogFilePath(),
  };

  const spawned = spawnDetachedHelper(manifest);
  if (!spawned.ok) {
    return spawned;
  }

  stagedMetaMap.delete(stagingId);
  onBeforeQuit();
  app.quit();
  return { ok: true };
}

function getDirTotalSize(dirPath: string): number {
  if (!fs.existsSync(dirPath)) return 0;
  let total = 0;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) total += getDirTotalSize(full);
    else if (entry.isFile()) total += fs.statSync(full).size;
  }
  return total;
}

export function listDeltaBackups(): DeltaBackupRecord[] {
  const backupsRoot = getBackupsRootDir();
  if (!fs.existsSync(backupsRoot)) return [];

  const records: DeltaBackupRecord[] = [];
  for (const entry of fs.readdirSync(backupsRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const backupDir = path.join(backupsRoot, entry.name);
    const manifestFile = path.join(backupDir, 'manifest.json');
    if (!fs.existsSync(manifestFile)) continue;

    try {
      const meta = JSON.parse(fs.readFileSync(manifestFile, 'utf8')) as BackupManifest;
      records.push({
        id: meta.id || entry.name,
        createdAt: meta.createdAt || new Date().toISOString(),
        fromVersion: meta.fromVersion || '1.0.0',
        toVersion: meta.toVersion || '1.0.0',
        commitSha: meta.commitSha || null,
        source: meta.source || 'github',
        modifiedCount: Array.isArray(meta.modifiedFiles) ? meta.modifiedFiles.length : 0,
        addedCount: Array.isArray(meta.addedFiles) ? meta.addedFiles.length : 0,
        removedCount: Array.isArray(meta.removedFiles) ? meta.removedFiles.length : 0,
        sizeBytes: getDirTotalSize(path.join(backupDir, 'files')),
      });
    } catch {
      // Skip malformed backup
    }
  }

  records.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return records.slice(0, MAX_BACKUPS);
}

export function rollbackToBackupAndRestart(
  backupId: string,
  mode: 'manual_rollback' | 'auto_rollback',
  onBeforeQuit: () => void
): { ok: boolean; error?: string } {
  const backupsRoot = getBackupsRootDir();
  const resolvedBackup = path.resolve(backupsRoot, path.basename(backupId));
  if (!resolvedBackup.startsWith(backupsRoot + path.sep) || !fs.existsSync(resolvedBackup)) {
    return { ok: false, error: 'النسخة الاحتياطية المطلوبة غير موجودة' };
  }

  const manifestFile = path.join(resolvedBackup, 'manifest.json');
  if (!fs.existsSync(manifestFile)) {
    return { ok: false, error: 'بيانات النسخة الاحتياطية غير مكتملة' };
  }

  const meta = JSON.parse(fs.readFileSync(manifestFile, 'utf8')) as BackupManifest;
  const appRoot = getAppRootDir();
  if (/\.asar(?:[\\/]|$)/i.test(appRoot)) {
    return {
      ok: false,
      error:
        'لا يمكن تنفيذ الاسترجاع الجزئي داخل أرشيف app.asar للقراءة فقط. استخدم المثبّت الكامل.',
    };
  }
  const stagingDir = path.resolve(getStagingRootDir(), `rollback-${Date.now()}`);
  fs.mkdirSync(stagingDir, { recursive: true });

  const all = [...(meta.addedFiles || []), ...(meta.modifiedFiles || []), ...(meta.removedFiles || [])];
  const needsRebuild = all.some(
    (p) =>
      p.startsWith('src/') ||
      p.startsWith('electron/') ||
      p === 'index.html' ||
      p === 'vite.config.ts'
  );

  if (mode === 'auto_rollback') {
    fs.writeFileSync(
      getRollbackNoticeFilePath(),
      JSON.stringify({
        message: 'تم اكتشاف تعذر إقلاع التحديث الجديد — تم التراجع تلقائياً للإصدار السابق.',
      }),
      'utf8'
    );
  }

  const applyManifest: ApplyManifest = {
    updateId: `rollback-${meta.id}`,
    fromVersion: app.getVersion(),
    toVersion: meta.fromVersion,
    commitSha: meta.commitSha,
    source: mode,
    parentPid: process.pid,
    appRoot,
    payloadDir: path.join(resolvedBackup, 'files'),
    stagingDir,
    backupDir: resolvedBackup,
    backupsRoot,
    maxBackups: MAX_BACKUPS,
    pendingFile: getPendingFilePath(),
    healthyFile: getHealthyFilePath(),
    rollbackNoticeFile: getRollbackNoticeFilePath(),
    addedFiles: meta.addedFiles || [],
    modifiedFiles: meta.modifiedFiles || [],
    removedFiles: meta.removedFiles || [],
    needsRebuild,
    nodeExe: findLocalNodeExe(),
    relaunchExe: process.execPath,
    relaunchArgs: app.isPackaged ? [] : ['.'],
    logFile: getUpdateLogFilePath(),
  };

  const spawned = spawnDetachedHelper(applyManifest);
  if (!spawned.ok) {
    return spawned;
  }

  onBeforeQuit();
  app.quit();
  return { ok: true };
}

export function checkPendingBootRecovery(onBeforeQuit: () => void): {
  triggeredAutoRollback: boolean;
  rollbackNotice: string | null;
} {
  const pendingPath = getPendingFilePath();
  if (fs.existsSync(pendingPath)) {
    try {
      const pend = JSON.parse(fs.readFileSync(pendingPath, 'utf8')) as PendingUpdateState;
      if (pend.status === 'verifying_boot') {
        if (pend.bootAttempts >= 2 && pend.backupId) {
          const res = rollbackToBackupAndRestart(pend.backupId, 'auto_rollback', onBeforeQuit);
          if (res.ok) {
            return { triggeredAutoRollback: true, rollbackNotice: null };
          }
        } else {
          pend.bootAttempts = (pend.bootAttempts || 0) + 1;
          fs.writeFileSync(pendingPath, JSON.stringify(pend, null, 2), 'utf8');
        }
      }
    } catch {
      try {
        fs.unlinkSync(pendingPath);
      } catch {
        // ignore
      }
    }
  }

  const noticePath = getRollbackNoticeFilePath();
  if (fs.existsSync(noticePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(noticePath, 'utf8')) as { message?: string };
      fs.unlinkSync(noticePath);
      return {
        triggeredAutoRollback: false,
        rollbackNotice: parsed.message || 'تم التراجع تلقائياً للإصدار السابق.',
      };
    } catch {
      return { triggeredAutoRollback: false, rollbackNotice: null };
    }
  }

  return { triggeredAutoRollback: false, rollbackNotice: null };
}

export function markBootHealthy(): void {
  const pendingPath = getPendingFilePath();
  const healthyPath = getHealthyFilePath();
  try {
    if (fs.existsSync(pendingPath)) {
      const pend = JSON.parse(fs.readFileSync(pendingPath, 'utf8')) as PendingUpdateState;
      fs.mkdirSync(path.dirname(healthyPath), { recursive: true });
      fs.writeFileSync(
        healthyPath,
        JSON.stringify({ updateId: pend.updateId, healthyAt: new Date().toISOString() }),
        'utf8'
      );
      fs.unlinkSync(pendingPath);
    }
  } catch {
    // ignore
  }
}

export function getFullInstallerReferenceMB(): number {
  return Math.round(FULL_INSTALLER_REF_BYTES / (1024 * 1024));
}
