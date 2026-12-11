import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runExecutable } from './execSafe';
import { createEmptyToolsStore, ORDERED_TOOL_IDS, TOOL_DEFINITIONS } from './store';
import type {
  AppSettings,
  DetectedWhisperModel,
  HardwareInfo,
  ScanProgressEvent,
  ToolId,
  ToolRecord,
  ToolsStoreData,
} from './types';

interface DiscoveryContext {
  searchDirs: string[];
  nodeExe: string | null;
  ffmpegDir: string | null;
  pythonExes: string[];
  globalNpmRoots: string[];
}

function isWindows(): boolean {
  return process.platform === 'win32';
}

function normalizePathKey(p: string): string {
  const resolved = path.resolve(p);
  return isWindows() ? resolved.toLowerCase() : resolved;
}

function dedupePaths(paths: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of paths) {
    if (!p || !p.trim()) continue;
    const trimmed = p.trim();
    const key = normalizePathKey(trimmed);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(trimmed);
    }
  }
  return out;
}

function safeReadDir(dirPath: string): fs.Dirent[] {
  try {
    return fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return [];
  }
}

function existsFile(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function existsDir(dirPath: string): boolean {
  try {
    return fs.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

function expandShallowDirs(baseDir: string, maxDepth: number): string[] {
  const results: string[] = [];
  if (!existsDir(baseDir)) return results;

  const queue: Array<{ dir: string; depth: number }> = [{ dir: baseDir, depth: 0 }];
  while (queue.length > 0) {
    const current = queue.shift()!;
    results.push(current.dir);
    if (current.depth >= maxDepth) continue;
    for (const entry of safeReadDir(current.dir)) {
      if (entry.isDirectory()) {
        queue.push({ dir: path.join(current.dir, entry.name), depth: current.depth + 1 });
      }
    }
  }
  return results;
}

function collectSearchDirs(): string[] {
  const dirs: string[] = [];
  const pathEnv = process.env.PATH || process.env.Path || '';
  const delimiter = isWindows() ? ';' : ':';

  for (const entry of pathEnv.split(delimiter)) {
    const cleaned = entry.trim().replace(/^"|"$/g, '');
    if (cleaned && existsDir(cleaned)) {
      dirs.push(cleaned);
    }
  }

  if (isWindows()) {
    const home = os.homedir();
    const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
    const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const programData = process.env.ProgramData || 'C:\\ProgramData';

    const staticCandidates = [
      path.join(programFiles, 'nodejs'),
      path.join(programFilesX86, 'nodejs'),
      path.join(localAppData, 'Programs', 'nodejs'),
      path.join(appData, 'npm'),
      path.join(localAppData, 'pnpm'),
      path.join(localAppData, 'Yarn', 'bin'),
      path.join(localAppData, 'Volta', 'bin'),
      path.join(home, '.volta', 'bin'),
      'C:\\ffmpeg\\bin',
      'C:\\ffmpeg',
      path.join(programFiles, 'ffmpeg', 'bin'),
      path.join(programFilesX86, 'ffmpeg', 'bin'),
      path.join(localAppData, 'ffmpeg', 'bin'),
      path.join(home, 'ffmpeg', 'bin'),
      path.join(programData, 'chocolatey', 'bin'),
      path.join(home, 'scoop', 'shims'),
      path.join(localAppData, 'Microsoft', 'WinGet', 'Links'),
      path.join(home, '.local', 'bin'),
      path.join(home, '.cargo', 'bin'),
    ];

    for (const candidate of staticCandidates) {
      if (existsDir(candidate)) dirs.push(candidate);
    }

    // NVM for Windows
    const nvmHome = process.env.NVM_HOME || path.join(appData, 'nvm');
    if (existsDir(nvmHome)) {
      for (const entry of safeReadDir(nvmHome)) {
        if (entry.isDirectory() && /^v?\d+/i.test(entry.name)) {
          dirs.push(path.join(nvmHome, entry.name));
        }
      }
    }

    // Scoop apps bin directories
    const scoopApps = path.join(home, 'scoop', 'apps');
    if (existsDir(scoopApps)) {
      for (const entry of safeReadDir(scoopApps)) {
        if (!entry.isDirectory()) continue;
        const currentBin = path.join(scoopApps, entry.name, 'current', 'bin');
        const currentDir = path.join(scoopApps, entry.name, 'current');
        if (existsDir(currentBin)) dirs.push(currentBin);
        else if (existsDir(currentDir)) dirs.push(currentDir);
      }
    }

    // WinGet packages (shallow search for ffmpeg/node/python/tools)
    const wingetPackages = path.join(localAppData, 'Microsoft', 'WinGet', 'Packages');
    if (existsDir(wingetPackages)) {
      for (const pkgEntry of safeReadDir(wingetPackages)) {
        if (!pkgEntry.isDirectory()) continue;
        const pkgDir = path.join(wingetPackages, pkgEntry.name);
        dirs.push(...expandShallowDirs(pkgDir, 2));
      }
    }
  } else {
    const commonUnix = ['/usr/local/bin', '/usr/bin', '/bin', path.join(os.homedir(), '.local', 'bin')];
    for (const d of commonUnix) {
      if (existsDir(d)) dirs.push(d);
    }
  }

  return dedupePaths(dirs);
}

function findExecutablesInDirs(names: string[], dirs: string[]): string[] {
  const candidates: string[] = [];
  const exts = isWindows() ? ['.exe', '.cmd', '.bat'] : [''];

  for (const dir of dirs) {
    for (const baseName of names) {
      const hasExt = Boolean(path.extname(baseName));
      if (hasExt) {
        const full = path.join(dir, baseName);
        if (existsFile(full)) candidates.push(full);
      } else {
        for (const ext of exts) {
          const full = path.join(dir, baseName + ext);
          if (existsFile(full)) candidates.push(full);
        }
      }
    }
  }

  return dedupePaths(candidates);
}

async function discoverPythonExecutables(searchDirs: string[]): Promise<string[]> {
  const candidates: string[] = [];

  if (isWindows()) {
    // 1. Windows Python Launcher (py -0p)
    const pyLauncher = await runExecutable('py', ['-0p'], { timeoutMs: 5000 });
    if (pyLauncher.ok && pyLauncher.stdout) {
      for (const line of pyLauncher.stdout.split(/\r?\n/)) {
        const match = line.match(/([A-Za-z]:\\[^\r\n]+?python[^\r\n]*\.exe)/i);
        if (match && existsFile(match[1].trim())) {
          candidates.push(match[1].trim());
        }
      }
    }

    // 2. where.exe python / python3
    for (const cmd of ['python', 'python3']) {
      const whereRes = await runExecutable('where.exe', [cmd], { timeoutMs: 4000 });
      if (whereRes.ok && whereRes.stdout) {
        for (const line of whereRes.stdout.split(/\r?\n/)) {
          const trimmed = line.trim();
          // Skip Windows Store alias stub that opens Microsoft Store instead of Python
          if (
            trimmed &&
            !trimmed.toLowerCase().includes('windowsapps\\python') &&
            existsFile(trimmed)
          ) {
            candidates.push(trimmed);
          }
        }
      }
    }

    // 3. Common Python / Conda / uv / pipx install roots
    const home = os.homedir();
    const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
    const programData = process.env.ProgramData || 'C:\\ProgramData';

    const pythonRoots = [
      path.join(localAppData, 'Programs', 'Python'),
      path.join(programFiles),
      'C:\\',
      path.join(home, 'anaconda3'),
      path.join(home, 'miniconda3'),
      path.join(home, 'miniforge3'),
      path.join(home, 'mambaforge'),
      path.join(localAppData, 'anaconda3'),
      path.join(localAppData, 'miniconda3'),
      path.join(programData, 'anaconda3'),
      path.join(programData, 'miniconda3'),
      path.join(appData, 'uv', 'python'),
      path.join(localAppData, 'uv', 'python'),
    ];

    for (const root of pythonRoots) {
      if (!existsDir(root)) continue;
      // Direct python.exe inside conda root
      const directPy = path.join(root, 'python.exe');
      if (existsFile(directPy)) candidates.push(directPy);

      // Subdirectories like Python311, Python312, etc.
      for (const entry of safeReadDir(root)) {
        if (!entry.isDirectory()) continue;
        if (root === 'C:\\' && !/^python/i.test(entry.name)) continue;
        if (root === programFiles && !/^python/i.test(entry.name)) continue;
        const subPy = path.join(root, entry.name, 'python.exe');
        if (existsFile(subPy)) candidates.push(subPy);
        const binPy = path.join(root, entry.name, 'bin', 'python.exe');
        if (existsFile(binPy)) candidates.push(binPy);
      }

      // Conda envs inside root/envs/*
      const envsDir = path.join(root, 'envs');
      if (existsDir(envsDir)) {
        for (const envEntry of safeReadDir(envsDir)) {
          if (!envEntry.isDirectory()) continue;
          const envPy = path.join(envsDir, envEntry.name, 'python.exe');
          if (existsFile(envPy)) candidates.push(envPy);
        }
      }
    }

    // Conda user envs (~/.conda/envs)
    const userCondaEnvs = path.join(home, '.conda', 'envs');
    if (existsDir(userCondaEnvs)) {
      for (const envEntry of safeReadDir(userCondaEnvs)) {
        if (!envEntry.isDirectory()) continue;
        const envPy = path.join(userCondaEnvs, envEntry.name, 'python.exe');
        if (existsFile(envPy)) candidates.push(envPy);
      }
    }

    // pipx venvs
    const pipxDirs = [
      path.join(home, 'pipx', 'venvs'),
      path.join(localAppData, 'pipx', 'pipx', 'venvs'),
      path.join(home, '.local', 'pipx', 'venvs'),
    ];
    for (const pipxRoot of pipxDirs) {
      if (!existsDir(pipxRoot)) continue;
      for (const venv of safeReadDir(pipxRoot)) {
        if (!venv.isDirectory()) continue;
        const venvPy = path.join(pipxRoot, venv.name, 'Scripts', 'python.exe');
        if (existsFile(venvPy)) candidates.push(venvPy);
      }
    }
  } else {
    candidates.push(...findExecutablesInDirs(['python3', 'python'], searchDirs));
  }

  for (const dir of searchDirs) {
    if (isWindows() && dir.toLowerCase().includes('windowsapps')) continue;
    const pyExe = path.join(dir, isWindows() ? 'python.exe' : 'python3');
    if (existsFile(pyExe)) candidates.push(pyExe);
  }

  return dedupePaths(candidates);
}

async function discoverGlobalNpmRoots(searchDirs: string[], nodeExe: string | null): Promise<string[]> {
  const roots: string[] = [];

  if (isWindows()) {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    roots.push(
      path.join(appData, 'npm', 'node_modules'),
      path.join(localAppData, 'pnpm', 'global', '5', 'node_modules'),
      path.join(localAppData, 'Yarn', 'Data', 'global', 'node_modules')
    );
  } else {
    roots.push('/usr/local/lib/node_modules', '/usr/lib/node_modules');
  }

  if (nodeExe) {
    roots.push(path.join(path.dirname(nodeExe), 'node_modules'));
  }

  const npmCandidates = findExecutablesInDirs(['npm'], searchDirs);
  if (npmCandidates.length > 0) {
    const res = await runExecutable(npmCandidates[0], ['root', '-g'], { timeoutMs: 6000 });
    if (res.ok && res.stdout) {
      roots.unshift(res.stdout.split(/\r?\n/)[0].trim());
    }
  }

  return dedupePaths(roots.filter((r) => existsDir(r)));
}

function getPythonScriptsDirs(pythonExes: string[]): string[] {
  const dirs: string[] = [];
  for (const pyExe of pythonExes) {
    const pyDir = path.dirname(pyExe);
    const scripts = path.join(pyDir, isWindows() ? 'Scripts' : 'bin');
    if (existsDir(scripts)) dirs.push(scripts);
    dirs.push(pyDir);
  }
  return dedupePaths(dirs);
}

function extractVersionLine(text: string): string | null {
  const firstLine = text.split(/\r?\n/).find((l) => l.trim().length > 0)?.trim();
  if (!firstLine) return null;
  const verMatch = firstLine.match(/v?(\d+\.\d+(?:\.\d+)*(?:-[\w.]+)?)/i);
  return verMatch ? verMatch[0] : firstLine.slice(0, 60);
}

async function detectNodeJs(ctx: DiscoveryContext): Promise<ToolRecord> {
  const def = TOOL_DEFINITIONS.nodejs;
  const candidates = findExecutablesInDirs(['node'], ctx.searchDirs);
  let lastBroken: { path: string; error: string } | null = null;

  for (const candidate of candidates) {
    const res = await runExecutable(candidate, ['--version'], { timeoutMs: 8000 });
    if (res.ok && /^v?\d+\.\d+/i.test(res.stdout)) {
      ctx.nodeExe = candidate;
      return {
        id: 'nodejs',
        name: def.name,
        purpose: def.purpose,
        status: 'working',
        path: candidate,
        version: res.stdout.split(/\r?\n/)[0].trim(),
        error: null,
        checkedAt: new Date().toISOString(),
        source: 'auto',
      };
    }
    lastBroken = {
      path: candidate,
      error: res.errorMessage || 'تعذر تشغيل Node.js بنجاح',
    };
  }

  if (lastBroken) {
    return {
      id: 'nodejs',
      name: def.name,
      purpose: def.purpose,
      status: 'broken',
      path: lastBroken.path,
      version: null,
      error: lastBroken.error,
      checkedAt: new Date().toISOString(),
      source: 'auto',
    };
  }

  return {
    id: 'nodejs',
    name: def.name,
    purpose: def.purpose,
    status: 'missing',
    path: null,
    version: null,
    error: null,
    checkedAt: new Date().toISOString(),
    source: 'auto',
  };
}

async function detectFfmpegOrFfprobe(
  toolId: 'ffmpeg' | 'ffprobe',
  ctx: DiscoveryContext
): Promise<ToolRecord> {
  const def = TOOL_DEFINITIONS[toolId];
  const dirs = ctx.ffmpegDir ? dedupePaths([ctx.ffmpegDir, ...ctx.searchDirs]) : ctx.searchDirs;
  const candidates = findExecutablesInDirs([toolId], dirs);
  let lastBroken: { path: string; error: string } | null = null;

  for (const candidate of candidates) {
    const res = await runExecutable(candidate, ['-version'], { timeoutMs: 8000 });
    if (res.ok && res.stdout.toLowerCase().includes(toolId)) {
      if (toolId === 'ffmpeg') {
        ctx.ffmpegDir = path.dirname(candidate);
      }
      return {
        id: toolId,
        name: def.name,
        purpose: def.purpose,
        status: 'working',
        path: candidate,
        version: extractVersionLine(res.stdout),
        error: null,
        checkedAt: new Date().toISOString(),
        source: 'auto',
      };
    }
    lastBroken = {
      path: candidate,
      error: res.errorMessage || `تعذر تشغيل ${def.name} بنجاح`,
    };
  }

  if (lastBroken) {
    return {
      id: toolId,
      name: def.name,
      purpose: def.purpose,
      status: 'broken',
      path: lastBroken.path,
      version: null,
      error: lastBroken.error,
      checkedAt: new Date().toISOString(),
      source: 'auto',
    };
  }

  return {
    id: toolId,
    name: def.name,
    purpose: def.purpose,
    status: 'missing',
    path: null,
    version: null,
    error: null,
    checkedAt: new Date().toISOString(),
    source: 'auto',
  };
}

async function detectPython(ctx: DiscoveryContext): Promise<ToolRecord> {
  const def = TOOL_DEFINITIONS.python;
  const rawCandidates = await discoverPythonExecutables(ctx.searchDirs);
  const workingPythons: string[] = [];
  let primaryRecord: ToolRecord | null = null;
  let lastBroken: { path: string; error: string } | null = null;

  for (const candidate of rawCandidates) {
    const res = await runExecutable(
      candidate,
      ['-c', 'import sys; print(sys.version.split()[0])'],
      { timeoutMs: 8000 }
    );
    if (res.ok && /^\d+\.\d+/.test(res.stdout)) {
      workingPythons.push(candidate);
      if (!primaryRecord) {
        primaryRecord = {
          id: 'python',
          name: def.name,
          purpose: def.purpose,
          status: 'working',
          path: candidate,
          version: res.stdout.split(/\r?\n/)[0].trim(),
          error: null,
          checkedAt: new Date().toISOString(),
          source: 'auto',
        };
      }
    } else if (!lastBroken) {
      lastBroken = {
        path: candidate,
        error: res.errorMessage || 'تعذر تشغيل مفسر Python بنجاح',
      };
    }
  }

  ctx.pythonExes = dedupePaths(workingPythons);
  if (primaryRecord) return primaryRecord;

  if (lastBroken) {
    return {
      id: 'python',
      name: def.name,
      purpose: def.purpose,
      status: 'broken',
      path: lastBroken.path,
      version: null,
      error: lastBroken.error,
      checkedAt: new Date().toISOString(),
      source: 'auto',
    };
  }

  return {
    id: 'python',
    name: def.name,
    purpose: def.purpose,
    status: 'missing',
    path: null,
    version: null,
    error: null,
    checkedAt: new Date().toISOString(),
    source: 'auto',
  };
}

async function detectHyperFrames(ctx: DiscoveryContext): Promise<ToolRecord> {
  const def = TOOL_DEFINITIONS.hyperframes;
  const binCandidates = findExecutablesInDirs(['hyperframes'], ctx.searchDirs);
  let lastBroken: { path: string; error: string } | null = null;

  for (const bin of binCandidates) {
    let res = await runExecutable(bin, ['--version'], { timeoutMs: 10_000 });
    if (!res.ok) {
      const helpRes = await runExecutable(bin, ['--help'], { timeoutMs: 10_000 });
      if (helpRes.ok) res = helpRes;
    }
    if (res.ok) {
      return {
        id: 'hyperframes',
        name: def.name,
        purpose: def.purpose,
        status: 'working',
        path: bin,
        version: extractVersionLine(res.stdout) || 'متاح',
        error: null,
        checkedAt: new Date().toISOString(),
        source: 'auto',
      };
    }
    lastBroken = {
      path: bin,
      error: res.errorMessage || 'تعذر تشغيل HyperFrames',
    };
  }

  // Search global npm packages (hyperframes or @hyperframes/cli)
  const npmRoots = await discoverGlobalNpmRoots(ctx.searchDirs, ctx.nodeExe);
  ctx.globalNpmRoots = npmRoots;

  const pkgCandidates = ['hyperframes', path.join('@hyperframes', 'cli'), path.join('@hyperframes', 'core')];
  for (const root of npmRoots) {
    for (const pkgRel of pkgCandidates) {
      const pkgDir = path.join(root, pkgRel);
      const pkgJsonPath = path.join(pkgDir, 'package.json');
      if (!existsFile(pkgJsonPath)) continue;

      try {
        const pkgJson = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8')) as {
          version?: string;
          bin?: string | Record<string, string>;
        };
        const version = pkgJson.version || null;
        let binScript: string | null = null;
        if (typeof pkgJson.bin === 'string') {
          binScript = path.resolve(pkgDir, pkgJson.bin);
        } else if (pkgJson.bin && typeof pkgJson.bin === 'object') {
          const firstBin = pkgJson.bin.hyperframes || Object.values(pkgJson.bin)[0];
          if (firstBin) binScript = path.resolve(pkgDir, firstBin);
        }

        if (binScript && existsFile(binScript) && ctx.nodeExe) {
          let res = await runExecutable(ctx.nodeExe, [binScript, '--version'], { timeoutMs: 10_000 });
          if (!res.ok) {
            const helpRes = await runExecutable(ctx.nodeExe, [binScript, '--help'], { timeoutMs: 10_000 });
            if (helpRes.ok) res = helpRes;
          }
          if (res.ok) {
            return {
              id: 'hyperframes',
              name: def.name,
              purpose: def.purpose,
              status: 'working',
              path: binScript,
              version: version || extractVersionLine(res.stdout),
              error: null,
              checkedAt: new Date().toISOString(),
              source: 'auto',
            };
          }
          lastBroken = {
            path: binScript,
            error: res.errorMessage || 'تعذر تشغيل حزمة HyperFrames',
          };
        } else if (ctx.nodeExe) {
          const importRes = await runExecutable(
            ctx.nodeExe,
            ['-e', `import(${JSON.stringify(pkgDir)}).then(() => console.log('ok')).catch(() => { require(${JSON.stringify(pkgDir)}); console.log('ok'); })`],
            { timeoutMs: 10_000 }
          );
          if (importRes.ok) {
            return {
              id: 'hyperframes',
              name: def.name,
              purpose: def.purpose,
              status: 'working',
              path: pkgDir,
              version,
              error: null,
              checkedAt: new Date().toISOString(),
              source: 'auto',
            };
          }
          lastBroken = {
            path: pkgDir,
            error: importRes.errorMessage || 'تم العثور على حزمة HyperFrames لكنها لا تعمل',
          };
        } else {
          lastBroken = {
            path: pkgDir,
            error: 'Node.js مطلوب لتشغيل حزمة HyperFrames',
          };
        }
      } catch (err) {
        lastBroken = {
          path: pkgDir,
          error: err instanceof Error ? err.message : 'ملف package.json غير صالح في HyperFrames',
        };
      }
    }
  }

  if (lastBroken) {
    return {
      id: 'hyperframes',
      name: def.name,
      purpose: def.purpose,
      status: 'broken',
      path: lastBroken.path,
      version: null,
      error: lastBroken.error,
      checkedAt: new Date().toISOString(),
      source: 'auto',
    };
  }

  return {
    id: 'hyperframes',
    name: def.name,
    purpose: def.purpose,
    status: 'missing',
    path: null,
    version: null,
    error: null,
    checkedAt: new Date().toISOString(),
    source: 'auto',
  };
}

async function detectPythonOrCliTool(
  toolId: 'whisperx' | 'faster_whisper' | 'auto_editor' | 'manim',
  cliNames: string[],
  pythonModule: string,
  verifyArgs: string[],
  ctx: DiscoveryContext
): Promise<ToolRecord> {
  const def = TOOL_DEFINITIONS[toolId];
  const allDirs = dedupePaths([...ctx.searchDirs, ...getPythonScriptsDirs(ctx.pythonExes)]);
  const cliCandidates = cliNames.length > 0 ? findExecutablesInDirs(cliNames, allDirs) : [];
  let lastBroken: { path: string; error: string } | null = null;

  // 1. Check direct CLI executables (PATH, Scripts/, pipx, conda)
  for (const exe of cliCandidates) {
    const res = await runExecutable(exe, verifyArgs, { timeoutMs: 15_000 });
    if (res.ok) {
      return {
        id: toolId,
        name: def.name,
        purpose: def.purpose,
        status: 'working',
        path: exe,
        version: extractVersionLine(res.stdout) || 'متاح',
        error: null,
        checkedAt: new Date().toISOString(),
        source: 'auto',
      };
    }
    lastBroken = {
      path: exe,
      error: res.errorMessage || `تعذر تشغيل ${def.name}`,
    };
  }

  // 2. Check across all discovered Python installations
  for (const pyExe of ctx.pythonExes) {
    // First quickly test if the module spec exists in this Python environment
    const specCheck = await runExecutable(
      pyExe,
      ['-c', `import importlib.util, sys; sys.exit(0 if importlib.util.find_spec(${JSON.stringify(pythonModule)}) else 1)`],
      { timeoutMs: 8000 }
    );
    if (!specCheck.ok) continue;

    // Actually import/execute the package to confirm all native DLLs and dependencies work
    const importSnippet =
      toolId === 'faster_whisper'
        ? `import ${pythonModule}; print(getattr(${pythonModule}, '__version__', 'installed'))`
        : `import ${pythonModule}; print(getattr(${pythonModule}, '__version__', 'installed'))`;

    let runRes = await runExecutable(pyExe, ['-c', importSnippet], { timeoutMs: 15_000 });
    if (runRes.ok && toolId !== 'faster_whisper') {
      const modCliRes = await runExecutable(pyExe, ['-m', pythonModule, ...verifyArgs], {
        timeoutMs: 15_000,
      });
      if (modCliRes.ok) {
        const version =
          extractVersionLine(modCliRes.stdout) ||
          extractVersionLine(runRes.stdout) ||
          'متاح';
        return {
          id: toolId,
          name: def.name,
          purpose: def.purpose,
          status: 'working',
          path: pyExe,
          version,
          error: null,
          checkedAt: new Date().toISOString(),
          source: 'auto',
        };
      }
      runRes = modCliRes;
    }

    if (runRes.ok) {
      return {
        id: toolId,
        name: def.name,
        purpose: def.purpose,
        status: 'working',
        path: pyExe,
        version: extractVersionLine(runRes.stdout) || 'متاح',
        error: null,
        checkedAt: new Date().toISOString(),
        source: 'auto',
      };
    }

    lastBroken = {
      path: pyExe,
      error: runRes.errorMessage || `الحزمة ${pythonModule} موجودة في Python لكنها لا تعمل`,
    };
  }

  if (lastBroken) {
    return {
      id: toolId,
      name: def.name,
      purpose: def.purpose,
      status: 'broken',
      path: lastBroken.path,
      version: null,
      error: lastBroken.error,
      checkedAt: new Date().toISOString(),
      source: 'auto',
    };
  }

  return {
    id: toolId,
    name: def.name,
    purpose: def.purpose,
    status: 'missing',
    path: null,
    version: null,
    error: null,
    checkedAt: new Date().toISOString(),
    source: 'auto',
  };
}

function getDirSize(dirPath: string): number {
  let total = 0;
  for (const entry of safeReadDir(dirPath)) {
    const full = path.join(dirPath, entry.name);
    try {
      if (entry.isFile()) {
        total += fs.statSync(full).size;
      } else if (entry.isDirectory()) {
        total += getDirSize(full);
      }
    } catch {
      // Ignore unreadable entries
    }
  }
  return total;
}

function inspectModelSnapshotDir(snapshotDir: string): { valid: boolean; sizeBytes: number } {
  const entries = safeReadDir(snapshotDir);
  let hasWeights = false;
  let sizeBytes = 0;

  for (const entry of entries) {
    const full = path.join(snapshotDir, entry.name);
    try {
      const stat = fs.statSync(full);
      if (stat.isFile()) {
        sizeBytes += stat.size;
        const lower = entry.name.toLowerCase();
        if (
          (lower === 'model.bin' ||
            lower === 'model.safetensors' ||
            lower === 'pytorch_model.bin' ||
            lower.endsWith('.safetensors') ||
            lower.endsWith('.pt')) &&
          stat.size > 512 * 1024
        ) {
          hasWeights = true;
        }
      }
    } catch {
      // Ignore broken symlinks or permission issues
    }
  }

  return { valid: hasWeights && sizeBytes > 512 * 1024, sizeBytes };
}

function normalizeModelId(rawName: string): string {
  return rawName
    .replace(/^models--/i, '')
    .replace(/^Systran--faster-whisper-/i, '')
    .replace(/^guillaumekln--faster-whisper-/i, '')
    .replace(/^openai--whisper-/i, '')
    .replace(/^mobiuslabsgmbh--faster-whisper-/i, '')
    .replace(/--/g, '/')
    .replace(/\.pt$/i, '');
}

function scanWhisperModelsInFolder(
  folder: string,
  models: DetectedWhisperModel[],
  brokenNotes: string[],
  isCustom = false
): void {
  if (!existsDir(folder)) return;

  // Check if folder itself is a direct CTranslate2 / Whisper model directory
  if (isCustom) {
    const directCheck = inspectModelSnapshotDir(folder);
    if (directCheck.valid) {
      const name = path.basename(folder);
      models.push({
        id: normalizeModelId(name),
        displayName: name,
        source: 'custom',
        path: folder,
        sizeBytes: directCheck.sizeBytes,
      });
    }
  }

  for (const entry of safeReadDir(folder)) {
    const full = path.join(folder, entry.name);
    if (entry.isFile() && entry.name.toLowerCase().endsWith('.pt')) {
      try {
        const stat = fs.statSync(full);
        if (stat.size > 512 * 1024) {
          const modelId = normalizeModelId(entry.name);
          models.push({
            id: modelId,
            displayName: entry.name,
            source: isCustom ? 'custom' : 'whisper',
            path: full,
            sizeBytes: stat.size,
          });
        } else {
          brokenNotes.push(`ملف النموذج ${entry.name} غير مكتمل (${stat.size} بايت)`);
        }
      } catch {
        brokenNotes.push(`تعذر قراءة ملف النموذج ${entry.name}`);
      }
      continue;
    }

    if (entry.isDirectory() && entry.name.startsWith('models--')) {
      if (!/whisper/i.test(entry.name)) continue;
      const snapshotsDir = path.join(full, 'snapshots');
      const snapshotEntries = safeReadDir(snapshotsDir).filter((d) => d.isDirectory());
      let foundValidSnapshot = false;

      for (const snap of snapshotEntries) {
        const snapPath = path.join(snapshotsDir, snap.name);
        const check = inspectModelSnapshotDir(snapPath);
        if (check.valid) {
          foundValidSnapshot = true;
          const cleanName = entry.name.replace(/^models--/, '').replace(/--/g, '/');
          models.push({
            id: normalizeModelId(entry.name),
            displayName: cleanName,
            source: isCustom ? 'custom' : 'huggingface',
            path: snapPath,
            sizeBytes: check.sizeBytes || getDirSize(snapPath),
          });
          break;
        }
      }

      if (!foundValidSnapshot) {
        brokenNotes.push(`المجلد ${entry.name} لا يحتوي على ملفات أوزان مكتملة`);
      }
      continue;
    }

    if (isCustom && entry.isDirectory()) {
      const subCheck = inspectModelSnapshotDir(full);
      if (subCheck.valid) {
        models.push({
          id: normalizeModelId(entry.name),
          displayName: entry.name,
          source: 'custom',
          path: full,
          sizeBytes: subCheck.sizeBytes,
        });
      }
    }
  }
}

export async function detectWhisperModels(customFolder?: string | null): Promise<ToolRecord> {
  const def = TOOL_DEFINITIONS.whisper_models;
  const home = os.homedir();
  const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');

  const hfDirs = dedupePaths([
    process.env.HUGGINGFACE_HUB_CACHE || '',
    process.env.HF_HOME ? path.join(process.env.HF_HOME, 'hub') : '',
    path.join(home, '.cache', 'huggingface', 'hub'),
    path.join(localAppData, 'huggingface', 'hub'),
  ]);

  const whisperDirs = dedupePaths([
    process.env.XDG_CACHE_HOME ? path.join(process.env.XDG_CACHE_HOME, 'whisper') : '',
    path.join(home, '.cache', 'whisper'),
    path.join(localAppData, 'whisper'),
  ]);

  const models: DetectedWhisperModel[] = [];
  const brokenNotes: string[] = [];

  for (const dir of hfDirs) {
    scanWhisperModelsInFolder(dir, models, brokenNotes, false);
  }
  for (const dir of whisperDirs) {
    scanWhisperModelsInFolder(dir, models, brokenNotes, false);
  }
  if (customFolder) {
    scanWhisperModelsInFolder(customFolder, models, brokenNotes, true);
  }

  // Deduplicate by resolved model path
  const seen = new Set<string>();
  const uniqueModels = models.filter((m) => {
    const key = normalizePathKey(m.path);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  if (uniqueModels.length > 0) {
    const primaryPath = customFolder || path.dirname(uniqueModels[0].path);
    return {
      id: 'whisper_models',
      name: def.name,
      purpose: def.purpose,
      status: 'working',
      path: primaryPath,
      version: `${uniqueModels.length} ${uniqueModels.length === 1 ? 'نموذج' : 'نماذج'}`,
      error: null,
      checkedAt: new Date().toISOString(),
      source: customFolder ? 'manual' : 'auto',
      models: uniqueModels,
    };
  }

  if (brokenNotes.length > 0) {
    return {
      id: 'whisper_models',
      name: def.name,
      purpose: def.purpose,
      status: 'broken',
      path: customFolder || hfDirs.find(existsDir) || whisperDirs.find(existsDir) || null,
      version: null,
      error: brokenNotes.join(' | '),
      checkedAt: new Date().toISOString(),
      source: customFolder ? 'manual' : 'auto',
      models: [],
    };
  }

  return {
    id: 'whisper_models',
    name: def.name,
    purpose: def.purpose,
    status: 'missing',
    path: null,
    version: null,
    error: null,
    checkedAt: new Date().toISOString(),
    source: customFolder ? 'manual' : 'auto',
    models: [],
  };
}

async function detectSingleTool(toolId: ToolId, ctx: DiscoveryContext): Promise<ToolRecord> {
  switch (toolId) {
    case 'nodejs':
      return detectNodeJs(ctx);
    case 'ffmpeg':
      return detectFfmpegOrFfprobe('ffmpeg', ctx);
    case 'ffprobe':
      return detectFfmpegOrFfprobe('ffprobe', ctx);
    case 'python':
      return detectPython(ctx);
    case 'hyperframes':
      return detectHyperFrames(ctx);
    case 'whisperx':
      return detectPythonOrCliTool('whisperx', ['whisperx'], 'whisperx', ['--help'], ctx);
    case 'faster_whisper':
      return detectPythonOrCliTool('faster_whisper', [], 'faster_whisper', [], ctx);
    case 'auto_editor':
      return detectPythonOrCliTool('auto_editor', ['auto-editor'], 'auto_editor', ['--version'], ctx);
    case 'manim':
      return detectPythonOrCliTool('manim', ['manim'], 'manim', ['--version'], ctx);
    case 'whisper_models':
      return detectWhisperModels(null);
  }
}

export async function verifyManualPath(toolId: ToolId, selectedPath: string): Promise<ToolRecord> {
  const def = TOOL_DEFINITIONS[toolId];
  const checkedAt = new Date().toISOString();

  if (toolId === 'whisper_models') {
    const result = await detectWhisperModels(selectedPath);
    if (result.status === 'missing') {
      return {
        ...result,
        status: 'broken',
        path: selectedPath,
        error: 'لم يتم العثور على نماذج Whisper مكتملة داخل المجلد المختار',
        source: 'manual',
      };
    }
    return { ...result, source: 'manual' };
  }

  if (!existsFile(selectedPath)) {
    return {
      id: toolId,
      name: def.name,
      purpose: def.purpose,
      status: 'broken',
      path: selectedPath,
      version: null,
      error: 'الملف المحدد غير موجود على القرص',
      checkedAt,
      source: 'manual',
    };
  }

  const fileName = path.basename(selectedPath).toLowerCase();
  const isPythonBinary = /^python(\d+(\.\d+)*)?(\.exe)?$/i.test(fileName);

  if (toolId === 'nodejs') {
    const res = await runExecutable(selectedPath, ['--version'], { timeoutMs: 8000 });
    return {
      id: toolId,
      name: def.name,
      purpose: def.purpose,
      status: res.ok ? 'working' : 'broken',
      path: selectedPath,
      version: res.ok ? res.stdout.split(/\r?\n/)[0].trim() : null,
      error: res.ok ? null : res.errorMessage || 'تعذر تشغيل Node.js من هذا المسار',
      checkedAt,
      source: 'manual',
    };
  }

  if (toolId === 'ffmpeg' || toolId === 'ffprobe') {
    const res = await runExecutable(selectedPath, ['-version'], { timeoutMs: 8000 });
    return {
      id: toolId,
      name: def.name,
      purpose: def.purpose,
      status: res.ok ? 'working' : 'broken',
      path: selectedPath,
      version: res.ok ? extractVersionLine(res.stdout) : null,
      error: res.ok ? null : res.errorMessage || `تعذر تشغيل ${def.name} من هذا المسار`,
      checkedAt,
      source: 'manual',
    };
  }

  if (toolId === 'python') {
    const res = await runExecutable(
      selectedPath,
      ['-c', 'import sys; print(sys.version.split()[0])'],
      { timeoutMs: 8000 }
    );
    return {
      id: toolId,
      name: def.name,
      purpose: def.purpose,
      status: res.ok ? 'working' : 'broken',
      path: selectedPath,
      version: res.ok ? res.stdout.split(/\r?\n/)[0].trim() : null,
      error: res.ok ? null : res.errorMessage || 'تعذر تشغيل Python من هذا المسار',
      checkedAt,
      source: 'manual',
    };
  }

  if (toolId === 'hyperframes') {
    const ext = path.extname(selectedPath).toLowerCase();
    let res;
    if (ext === '.js' || ext === '.mjs' || ext === '.cjs') {
      const searchDirs = collectSearchDirs();
      const nodeCandidates = findExecutablesInDirs(['node'], searchDirs);
      if (nodeCandidates.length === 0) {
        return {
          id: toolId,
          name: def.name,
          purpose: def.purpose,
          status: 'broken',
          path: selectedPath,
          version: null,
          error: 'Node.js غير متوفر لتشغيل ملف HyperFrames المحدد',
          checkedAt,
          source: 'manual',
        };
      }
      res = await runExecutable(nodeCandidates[0], [selectedPath, '--version'], { timeoutMs: 10_000 });
      if (!res.ok) {
        const helpRes = await runExecutable(nodeCandidates[0], [selectedPath, '--help'], { timeoutMs: 10_000 });
        if (helpRes.ok) res = helpRes;
      }
    } else {
      res = await runExecutable(selectedPath, ['--version'], { timeoutMs: 10_000 });
      if (!res.ok) {
        const helpRes = await runExecutable(selectedPath, ['--help'], { timeoutMs: 10_000 });
        if (helpRes.ok) res = helpRes;
      }
    }
    return {
      id: toolId,
      name: def.name,
      purpose: def.purpose,
      status: res.ok ? 'working' : 'broken',
      path: selectedPath,
      version: res.ok ? extractVersionLine(res.stdout) || 'متاح' : null,
      error: res.ok ? null : res.errorMessage || 'تعذر تشغيل HyperFrames من هذا المسار',
      checkedAt,
      source: 'manual',
    };
  }

  // Python-backed tools: whisperx, faster_whisper, auto_editor, manim
  const moduleMap: Record<'whisperx' | 'faster_whisper' | 'auto_editor' | 'manim', { mod: string; args: string[] }> = {
    whisperx: { mod: 'whisperx', args: ['--help'] },
    faster_whisper: { mod: 'faster_whisper', args: [] },
    auto_editor: { mod: 'auto_editor', args: ['--version'] },
    manim: { mod: 'manim', args: ['--version'] },
  };
  const cfg = moduleMap[toolId];

  if (isPythonBinary) {
    const importRes = await runExecutable(
      selectedPath,
      ['-c', `import ${cfg.mod}; print(getattr(${cfg.mod}, '__version__', 'installed'))`],
      { timeoutMs: 15_000 }
    );
    if (!importRes.ok) {
      return {
        id: toolId,
        name: def.name,
        purpose: def.purpose,
        status: 'broken',
        path: selectedPath,
        version: null,
        error: importRes.errorMessage || `تعذر استيراد ${cfg.mod} عبر Python المحدد`,
        checkedAt,
        source: 'manual',
      };
    }
    if (cfg.args.length > 0) {
      const cliRes = await runExecutable(selectedPath, ['-m', cfg.mod, ...cfg.args], {
        timeoutMs: 15_000,
      });
      if (!cliRes.ok) {
        return {
          id: toolId,
          name: def.name,
          purpose: def.purpose,
          status: 'broken',
          path: selectedPath,
          version: null,
          error: cliRes.errorMessage || `تعذر تشغيل ${def.name}`,
          checkedAt,
          source: 'manual',
        };
      }
      return {
        id: toolId,
        name: def.name,
        purpose: def.purpose,
        status: 'working',
        path: selectedPath,
        version: extractVersionLine(cliRes.stdout) || extractVersionLine(importRes.stdout) || 'متاح',
        error: null,
        checkedAt,
        source: 'manual',
      };
    }
    return {
      id: toolId,
      name: def.name,
      purpose: def.purpose,
      status: 'working',
      path: selectedPath,
      version: extractVersionLine(importRes.stdout) || 'متاح',
      error: null,
      checkedAt,
      source: 'manual',
    };
  }

  const args = cfg.args.length > 0 ? cfg.args : ['--help'];
  const res = await runExecutable(selectedPath, args, { timeoutMs: 15_000 });
  return {
    id: toolId,
    name: def.name,
    purpose: def.purpose,
    status: res.ok ? 'working' : 'broken',
    path: selectedPath,
    version: res.ok ? extractVersionLine(res.stdout) || 'متاح' : null,
    error: res.ok ? null : res.errorMessage || `تعذر تشغيل ${def.name} من هذا المسار`,
    checkedAt,
    source: 'manual',
  };
}

export async function runFullToolScan(
  onProgress?: (event: ScanProgressEvent) => void
): Promise<ToolsStoreData> {
  const store = createEmptyToolsStore();
  const ctx: DiscoveryContext = {
    searchDirs: collectSearchDirs(),
    nodeExe: null,
    ffmpegDir: null,
    pythonExes: [],
    globalNpmRoots: [],
  };

  const total = ORDERED_TOOL_IDS.length;
  for (let i = 0; i < total; i++) {
    const toolId = ORDERED_TOOL_IDS[i];
    onProgress?.({
      inProgress: true,
      currentToolId: toolId,
      currentToolName: TOOL_DEFINITIONS[toolId].name,
      completed: i,
      total,
    });

    store.tools[toolId] = await detectSingleTool(toolId, ctx);
  }

  store.lastFullScanAt = new Date().toISOString();
  onProgress?.({
    inProgress: false,
    currentToolId: null,
    currentToolName: null,
    completed: total,
    total,
  });

  return store;
}

export async function runIncrementalToolScan(
  cachedStore: ToolsStoreData,
  onProgress?: (event: ScanProgressEvent) => void
): Promise<ToolsStoreData> {
  const nextStore: ToolsStoreData = {
    version: 1,
    lastFullScanAt: cachedStore.lastFullScanAt,
    tools: { ...cachedStore.tools },
  };

  const toolsToRecheck: ToolId[] = [];
  for (const id of ORDERED_TOOL_IDS) {
    const existing = cachedStore.tools[id];
    if (!existing || existing.status !== 'working') {
      toolsToRecheck.push(id);
      continue;
    }

    if (id === 'whisper_models') {
      const hasValidCachedModels =
        Array.isArray(existing.models) &&
        existing.models.length > 0 &&
        existing.models.every((m) => fs.existsSync(m.path));
      if (!hasValidCachedModels) {
        toolsToRecheck.push(id);
      } else {
        nextStore.tools[id] = { ...existing, source: 'cached' };
      }
      continue;
    }

    if (!existing.path || !fs.existsSync(existing.path)) {
      toolsToRecheck.push(id);
    } else {
      nextStore.tools[id] = { ...existing, source: 'cached' };
    }
  }

  if (toolsToRecheck.length === 0) {
    return nextStore;
  }

  const ctx: DiscoveryContext = {
    searchDirs: collectSearchDirs(),
    nodeExe:
      nextStore.tools.nodejs?.status === 'working' ? nextStore.tools.nodejs.path : null,
    ffmpegDir:
      nextStore.tools.ffmpeg?.status === 'working' && nextStore.tools.ffmpeg.path
        ? path.dirname(nextStore.tools.ffmpeg.path)
        : null,
    pythonExes: [],
    globalNpmRoots: [],
  };

  const needsPythonDiscovery = toolsToRecheck.some((id) =>
    ['python', 'whisperx', 'faster_whisper', 'auto_editor', 'manim'].includes(id)
  );
  if (needsPythonDiscovery) {
    const pyRecord = await detectPython(ctx);
    if (toolsToRecheck.includes('python')) {
      nextStore.tools.python = pyRecord;
    } else if (
      nextStore.tools.python?.status === 'working' &&
      nextStore.tools.python.path &&
      !ctx.pythonExes.some((p) => normalizePathKey(p) === normalizePathKey(nextStore.tools.python.path!))
    ) {
      ctx.pythonExes.unshift(nextStore.tools.python.path);
    }
  }

  const total = toolsToRecheck.length;
  for (let i = 0; i < total; i++) {
    const toolId = toolsToRecheck[i];
    onProgress?.({
      inProgress: true,
      currentToolId: toolId,
      currentToolName: TOOL_DEFINITIONS[toolId].name,
      completed: i,
      total,
    });

    if (toolId === 'python' && needsPythonDiscovery) {
      continue;
    }

    const previous = cachedStore.tools[toolId];
    if (previous?.source === 'manual' && previous.path) {
      nextStore.tools[toolId] = await verifyManualPath(toolId, previous.path);
    } else {
      nextStore.tools[toolId] = await detectSingleTool(toolId, ctx);
    }
  }

  onProgress?.({
    inProgress: false,
    currentToolId: null,
    currentToolName: null,
    completed: total,
    total,
  });

  return nextStore;
}

export function buildDiagnosticReport(
  toolsData: ToolsStoreData,
  hardware: HardwareInfo,
  settings: AppSettings
): string {
  const lines: string[] = [];
  const statusLabel = (s: ToolRecord['status']) =>
    s === 'working' ? 'شغالة' : s === 'broken' ? 'موجودة ولا تعمل' : 'ناقصة';

  const ramGB = (hardware.totalRamBytes / 1024 ** 3).toFixed(1);
  const gpusText =
    hardware.gpus.length > 0
      ? hardware.gpus
          .map((g) => (g.vramMB ? `${g.name} (${g.vramMB} MB)` : g.name))
          .join(' | ')
      : 'غير متوفر';

  lines.push('=== تقرير فحص البيئة - VideoStudio (المرحلة 0) ===');
  lines.push(`تاريخ التقرير: ${new Date().toISOString()}`);
  lines.push(`النظام: ${hardware.platform} ${hardware.osRelease} (${hardware.arch})`);
  lines.push(`المعالج: ${hardware.cpuModel} (${hardware.logicalCores} خيوط)`);
  lines.push(`الذاكرة العشوائية (RAM): ${ramGB} GB`);
  lines.push(`بطاقة الرسوميات (GPU): ${gpusText}`);
  lines.push(
    `وضع الأداء المحفوظ: ${settings.performanceMode} | الخيوط: ${settings.cpuThreads} | حد الرامات: ${settings.ramLimitPercent}% | المهام المتوازية: ${settings.parallelJobs} | تسريع GPU: ${settings.useGpu ? `مفعل (${settings.gpuLimitPercent}%)` : 'معطل'}`
  );
  lines.push(`نموذج التفريغ المحدد: ${settings.selectedWhisperModel || 'غير محدد'}`);
  lines.push('');
  lines.push('--- حالة الأدوات ---');

  for (const id of ORDERED_TOOL_IDS) {
    const tool = toolsData.tools[id];
    if (!tool) continue;
    lines.push(`• ${tool.name}: ${statusLabel(tool.status)}`);
    if (tool.status === 'missing') {
      lines.push(`  الوظيفة: ${tool.purpose}`);
      continue;
    }
    if (tool.version) lines.push(`  الإصدار/الكمية: ${tool.version}`);
    if (tool.path) lines.push(`  المسار: ${tool.path}`);
    if (tool.error) lines.push(`  الخطأ الفعلي: ${tool.error.replace(/\r?\n/g, ' | ')}`);
    if (id === 'whisper_models' && tool.models && tool.models.length > 0) {
      lines.push(
        `  النماذج المكتشفة: ${tool.models
          .map((m) => `${m.displayName} (${(m.sizeBytes / 1024 ** 2).toFixed(0)} MB)`)
          .join(', ')}`
      );
    }
  }

  return lines.join('\n');
}
