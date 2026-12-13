import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { detectToolById, runFullToolScan } from './detector';
import { createEmptyToolsStore, saveToolsStore, TOOL_DEFINITIONS } from './store';
import type {
  InstallProgressEvent,
  InstallQueueItem,
  ToolId,
  ToolRecord,
  ToolsStoreData,
} from './types';

export interface InstallSpecItem {
  toolId: ToolId;
  order: number;
  layerLabel: string;
}

export const ORDERED_INSTALL_SPEC: InstallSpecItem[] = [
  { toolId: 'nodejs', order: 1, layerLabel: 'الترتيب 1 · أساسي' },
  { toolId: 'python', order: 2, layerLabel: 'الترتيب 1 · أساسي' },
  { toolId: 'ffmpeg', order: 3, layerLabel: 'الترتيب 1 · أساسي' },
  { toolId: 'ffprobe', order: 4, layerLabel: 'الترتيب 1 · أساسي' },
  { toolId: 'faster_whisper', order: 5, layerLabel: 'الترتيب 2 · تفريغ ونماذج' },
  { toolId: 'whisperx', order: 6, layerLabel: 'الترتيب 2 · تفريغ ونماذج' },
  { toolId: 'whisper_models', order: 7, layerLabel: 'الترتيب 2 · تفريغ ونماذج' },
  { toolId: 'auto_editor', order: 8, layerLabel: 'الترتيب 3 · مونتاج وتصيير' },
  { toolId: 'manim', order: 9, layerLabel: 'الترتيب 3 · مونتاج وتصيير' },
  { toolId: 'hyperframes', order: 10, layerLabel: 'الترتيب 3 · مونتاج وتصيير' },
];

let installInFlight = false;

function quoteCmdArg(arg: string): string {
  if (arg === '') return '""';
  const escaped = arg.replace(/"/g, '""');
  if (/[\s"&|<>^()%!]/.test(escaped) || /[^\x20-\x7E]/.test(escaped)) {
    return `"${escaped}"`;
  }
  return escaped;
}

function runStreamingCommand(
  executablePath: string,
  args: string[],
  onLine: (line: string) => void,
  timeoutMs = 15 * 60 * 1000
): Promise<{ ok: boolean; exitCode: number | null; errorText: string | null }> {
  const isWin = process.platform === 'win32';
  const ext = path.extname(executablePath).toLowerCase();

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PYTHONIOENCODING: 'utf-8',
    PYTHONUTF8: '1',
    PYTHONUNBUFFERED: '1',
    PIP_DISABLE_PIP_VERSION_CHECK: '1',
    NO_COLOR: '1',
    FORCE_COLOR: '0',
  };

  const displayCmd = `${executablePath} ${args.join(' ')}`.trim();
  onLine(`$ ${displayCmd}`);

  return new Promise((resolve) => {
    let command = executablePath;
    let spawnArgs = args;
    let verbatim = false;

    if (isWin && (ext === '.cmd' || ext === '.bat')) {
      const quotedExe = `"${executablePath.replace(/"/g, '""')}"`;
      const quotedArgs = args.map(quoteCmdArg).join(' ');
      const innerCommand = quotedArgs
        ? `chcp 65001>nul & ${quotedExe} ${quotedArgs}`
        : `chcp 65001>nul & ${quotedExe}`;
      command = process.env.ComSpec || 'cmd.exe';
      spawnArgs = ['/d', '/s', '/c', `"${innerCommand}"`];
      verbatim = true;
    }

    const child = spawn(command, spawnArgs, {
      windowsHide: true,
      windowsVerbatimArguments: verbatim,
      env,
    });

    let lastNonEmptyLine = '';
    let settled = false;
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill();
      } catch {
        // Ignore kill error
      }
    }, timeoutMs);

    const flushChunk = (buf: Buffer) => {
      const text = buf.toString('utf8');
      for (const rawLine of text.split(/\r?\n|\r/)) {
        const clean = rawLine.trim();
        if (!clean) continue;
        lastNonEmptyLine = clean;
        onLine(clean);
      }
    };

    child.stdout?.on('data', flushChunk);
    child.stderr?.on('data', flushChunk);

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const msg = err.message || 'تعذر بدء تنفيذ الأمر';
      onLine(`خطأ: ${msg}`);
      resolve({ ok: false, exitCode: 1, errorText: msg });
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (timedOut) {
        const msg = `انتهت مهلة تنفيذ الأمر (${Math.round(timeoutMs / 60000)} دقيقة)`;
        onLine(`خطأ: ${msg}`);
        resolve({ ok: false, exitCode: code, errorText: msg });
        return;
      }
      resolve({
        ok: code === 0,
        exitCode: code,
        errorText: code === 0 ? null : lastNonEmptyLine || `انتهى الأمر برمز خطأ (${code})`,
      });
    });
  });
}

function buildQueue(items: InstallSpecItem[]): InstallQueueItem[] {
  return items.map((item) => ({
    toolId: item.toolId,
    name: TOOL_DEFINITIONS[item.toolId].name,
    order: item.order,
    layerLabel: item.layerLabel,
    status: 'pending',
    detail: null,
  }));
}

function findNpmExecutable(nodeRecord: ToolRecord | undefined): string {
  if (nodeRecord?.path && fs.existsSync(nodeRecord.path)) {
    const dir = path.dirname(nodeRecord.path);
    const candidate = path.join(dir, process.platform === 'win32' ? 'npm.cmd' : 'npm');
    if (fs.existsSync(candidate)) return candidate;
  }
  return process.platform === 'win32' ? 'npm.cmd' : 'npm';
}

async function resolveWorkingPython(
  store: ToolsStoreData,
  emitLog: (line: string) => void
): Promise<string | null> {
  if (store.tools.python?.status === 'working' && store.tools.python.path && fs.existsSync(store.tools.python.path)) {
    return store.tools.python.path;
  }
  emitLog('البحث عن Python على الجهاز...');
  const detected = await detectToolById('python');
  store.tools.python = detected;
  if (detected.status === 'working' && detected.path) {
    return detected.path;
  }
  return null;
}

async function resolveWorkingNode(
  store: ToolsStoreData,
  emitLog: (line: string) => void
): Promise<ToolRecord | null> {
  if (store.tools.nodejs?.status === 'working' && store.tools.nodejs.path && fs.existsSync(store.tools.nodejs.path)) {
    return store.tools.nodejs;
  }
  emitLog('البحث عن Node.js على الجهاز...');
  const detected = await detectToolById('nodejs');
  store.tools.nodejs = detected;
  if (detected.status === 'working') {
    return detected;
  }
  return null;
}

async function installSingleToolInternal(
  toolId: ToolId,
  store: ToolsStoreData,
  emitLog: (line: string) => void
): Promise<{ ok: boolean; updatedTools: ToolId[]; error?: string }> {
  const isWin = process.platform === 'win32';
  const updatedTools: ToolId[] = [toolId];

  if (toolId === 'nodejs') {
    if (!isWin) {
      return { ok: false, updatedTools, error: 'التثبيت التلقائي مدعوم على نظام Windows فقط' };
    }
    const res = await runStreamingCommand(
      'winget',
      [
        'install',
        '-e',
        '--id',
        'OpenJS.NodeJS.LTS',
        '--accept-package-agreements',
        '--accept-source-agreements',
        '--silent',
      ],
      emitLog
    );
    const verified = await detectToolById('nodejs');
    store.tools.nodejs = verified;
    if (verified.status === 'working') {
      return { ok: true, updatedTools };
    }
    return {
      ok: false,
      updatedTools,
      error: res.errorText || verified.error || 'فشل تثبيت Node.js عبر winget',
    };
  }

  if (toolId === 'python') {
    if (!isWin) {
      return { ok: false, updatedTools, error: 'التثبيت التلقائي مدعوم على نظام Windows فقط' };
    }
    const res = await runStreamingCommand(
      'winget',
      [
        'install',
        '-e',
        '--id',
        'Python.Python.3.11',
        '--accept-package-agreements',
        '--accept-source-agreements',
        '--silent',
      ],
      emitLog
    );
    const verified = await detectToolById('python');
    store.tools.python = verified;
    if (verified.status === 'working') {
      return { ok: true, updatedTools };
    }
    return {
      ok: false,
      updatedTools,
      error: res.errorText || verified.error || 'فشل تثبيت Python عبر winget',
    };
  }

  if (toolId === 'ffmpeg' || toolId === 'ffprobe') {
    if (!isWin) {
      return { ok: false, updatedTools, error: 'التثبيت التلقائي مدعوم على نظام Windows فقط' };
    }
    const res = await runStreamingCommand(
      'winget',
      [
        'install',
        '-e',
        '--id',
        'Gyan.FFmpeg',
        '--accept-package-agreements',
        '--accept-source-agreements',
        '--silent',
      ],
      emitLog
    );
    const [ffmpegRec, ffprobeRec] = await Promise.all([
      detectToolById('ffmpeg'),
      detectToolById('ffprobe'),
    ]);
    store.tools.ffmpeg = ffmpegRec;
    store.tools.ffprobe = ffprobeRec;
    updatedTools.push('ffmpeg', 'ffprobe');
    const targetRec = store.tools[toolId];
    if (targetRec.status === 'working') {
      return { ok: true, updatedTools };
    }
    return {
      ok: false,
      updatedTools,
      error: res.errorText || targetRec.error || `تعذر تفعيل ${TOOL_DEFINITIONS[toolId].name}`,
    };
  }

  if (toolId === 'hyperframes') {
    let nodeRec = await resolveWorkingNode(store, emitLog);
    if (!nodeRec && isWin) {
      emitLog('Node.js غير مثبت — سيتم تثبيت Node.js LTS أولاً...');
      const nodeRes = await installSingleToolInternal('nodejs', store, emitLog);
      updatedTools.push(...nodeRes.updatedTools);
      nodeRec = store.tools.nodejs;
      if (!nodeRes.ok || nodeRec.status !== 'working') {
        return {
          ok: false,
          updatedTools,
          error: nodeRes.error || 'Node.js مطلوب لتثبيت HyperFrames',
        };
      }
    }

    const npmExe = findNpmExecutable(nodeRec ?? undefined);
    const res = await runStreamingCommand(npmExe, ['install', '-g', 'hyperframes'], emitLog);
    const verified = await detectToolById('hyperframes');
    store.tools.hyperframes = verified;
    if (verified.status === 'working') {
      return { ok: true, updatedTools };
    }
    return {
      ok: false,
      updatedTools,
      error: res.errorText || verified.error || 'فشل تثبيت HyperFrames عبر npm',
    };
  }

  // Remaining tools require Python
  let pyExe = await resolveWorkingPython(store, emitLog);
  if (!pyExe && isWin) {
    emitLog('Python غير مثبت — سيتم تثبيت Python 3.11 أولاً...');
    const pyInstall = await installSingleToolInternal('python', store, emitLog);
    updatedTools.push(...pyInstall.updatedTools);
    pyExe = store.tools.python.status === 'working' ? store.tools.python.path : null;
    if (!pyInstall.ok || !pyExe) {
      return {
        ok: false,
        updatedTools,
        error: pyInstall.error || 'Python مطلوب لتثبيت هذه الأداة',
      };
    }
  }

  if (!pyExe) {
    return { ok: false, updatedTools, error: 'تعذر العثور على مفسر Python شغال على الجهاز' };
  }

  if (toolId === 'whisper_models') {
    emitLog('التأكد من توفر huggingface_hub لتنزيل نموذج faster-whisper-small...');
    await runStreamingCommand(pyExe, ['-m', 'pip', 'install', '-U', 'huggingface_hub'], emitLog);

    emitLog('تنزيل نموذج Systran/faster-whisper-small إلى الذاكرة المحلية...');
    const dlRes = await runStreamingCommand(
      pyExe,
      [
        '-c',
        "from huggingface_hub import snapshot_download; path = snapshot_download('Systran/faster-whisper-small'); print('DOWNLOADED_TO:', path)",
      ],
      emitLog
    );

    const verified = await detectToolById('whisper_models');
    store.tools.whisper_models = verified;
    if (verified.status === 'working' && (verified.models?.length ?? 0) > 0) {
      return { ok: true, updatedTools };
    }
    return {
      ok: false,
      updatedTools,
      error: dlRes.errorText || verified.error || 'تعذر تنزيل أو التحقق من نموذج Whisper',
    };
  }

  const pipPkgMap: Record<'whisperx' | 'faster_whisper' | 'auto_editor' | 'manim', string> = {
    whisperx: 'whisperx',
    faster_whisper: 'faster-whisper',
    auto_editor: 'auto-editor',
    manim: 'manim',
  };

  const pkgName = pipPkgMap[toolId];
  const pipRes = await runStreamingCommand(
    pyExe,
    ['-m', 'pip', 'install', '-U', pkgName],
    emitLog
  );

  const verified = await detectToolById(toolId);
  store.tools[toolId] = verified;
  if (verified.status === 'working') {
    return { ok: true, updatedTools };
  }

  return {
    ok: false,
    updatedTools,
    error: pipRes.errorText || verified.error || `تعذر تفعيل ${TOOL_DEFINITIONS[toolId].name}`,
  };
}

export async function runInstallSingleTool(
  toolId: ToolId,
  currentStore: ToolsStoreData,
  emitProgress: (event: InstallProgressEvent) => void,
  onStoreChange: (nextStore: ToolsStoreData) => void
): Promise<{ ok: boolean; toolsData: ToolsStoreData; error?: string }> {
  if (installInFlight) {
    return {
      ok: false,
      toolsData: currentStore,
      error: 'يوجد تثبيت أو تجهيز قيد التنفيذ بالفعل',
    };
  }

  installInFlight = true;
  const spec = ORDERED_INSTALL_SPEC.find((s) => s.toolId === toolId) || ORDERED_INSTALL_SPEC[0];
  const queue = buildQueue([spec]);
  const workingStore: ToolsStoreData = {
    ...(currentStore || createEmptyToolsStore()),
    tools: { ...(currentStore || createEmptyToolsStore()).tools },
  };

  const pushState = (active: boolean, logLine: string | null, finishedOk?: boolean, error?: string | null) => {
    emitProgress({
      active,
      mode: 'single',
      currentToolId: active ? toolId : null,
      currentToolName: active ? TOOL_DEFINITIONS[toolId].name : null,
      queue: queue.map((q) => ({ ...q })),
      logLine,
      finishedOk,
      error,
    });
  };

  try {
    queue[0].status = 'running';
    queue[0].detail = 'جاري التنزيل والتثبيت والتحقق من التشغيل...';
    pushState(true, `=== بدء تثبيت وتشغيل ${TOOL_DEFINITIONS[toolId].name} ===`);

    const result = await installSingleToolInternal(toolId, workingStore, (line) => {
      pushState(true, line);
    });

    saveToolsStore(workingStore);
    onStoreChange(workingStore);

    if (result.ok) {
      const rec = workingStore.tools[toolId];
      queue[0].status = 'done';
      queue[0].detail = rec.version ? `يعمل بنجاح (${rec.version})` : 'تم التثبيت والتحقق بنجاح';
      pushState(false, `✓ اكتمل تشغيل ${TOOL_DEFINITIONS[toolId].name} بنجاح`, true, null);
      return { ok: true, toolsData: workingStore };
    }

    queue[0].status = 'failed';
    queue[0].detail = result.error || 'فشل التثبيت أو التشغيل';
    pushState(
      false,
      `✗ تعذر إكمال ${TOOL_DEFINITIONS[toolId].name}: ${result.error || 'خطأ غير معروف'}`,
      false,
      result.error
    );
    return { ok: false, toolsData: workingStore, error: result.error };
  } finally {
    installInFlight = false;
  }
}

export async function runOrderedAutoSetupAll(
  currentStore: ToolsStoreData,
  emitProgress: (event: InstallProgressEvent) => void,
  onStoreChange: (nextStore: ToolsStoreData) => void
): Promise<{ ok: boolean; toolsData: ToolsStoreData; error?: string }> {
  if (installInFlight) {
    return {
      ok: false,
      toolsData: currentStore,
      error: 'يوجد تثبيت أو تجهيز قيد التنفيذ بالفعل',
    };
  }

  installInFlight = true;
  const queue = buildQueue(ORDERED_INSTALL_SPEC);
  const workingStore: ToolsStoreData = {
    ...(currentStore || createEmptyToolsStore()),
    tools: { ...(currentStore || createEmptyToolsStore()).tools },
  };

  const pushState = (
    active: boolean,
    currentToolId: ToolId | null,
    logLine: string | null,
    finishedOk?: boolean,
    error?: string | null
  ) => {
    emitProgress({
      active,
      mode: 'ordered_all',
      currentToolId,
      currentToolName: currentToolId ? TOOL_DEFINITIONS[currentToolId].name : null,
      queue: queue.map((q) => ({ ...q })),
      logLine,
      finishedOk,
      error,
    });
  };

  let failureCount = 0;
  const failedSummaries: string[] = [];

  try {
    pushState(true, null, '=== بدء التجهيز التلقائي للبيئة وفق ترتيب الطبقات المحدد ===');

    for (let i = 0; i < ORDERED_INSTALL_SPEC.length; i++) {
      const spec = ORDERED_INSTALL_SPEC[i];
      const toolId = spec.toolId;
      const item = queue[i];
      const currentRecord = workingStore.tools[toolId];

      // Refresh check first for tools broken/missing in case an earlier dependency (e.g. Gyan.FFmpeg or Python) already fixed them
      if (currentRecord?.status === 'working') {
        item.status = 'skipped';
        item.detail = currentRecord.version
          ? `شغالة مسبقاً (${currentRecord.version})`
          : 'شغالة مسبقاً';
        pushState(true, toolId, `[تخطي] ${item.name} تعمل بالفعل على الجهاز`);
        continue;
      }

      const recheckBeforeInstall = await detectToolById(toolId);
      workingStore.tools[toolId] = recheckBeforeInstall;
      if (recheckBeforeInstall.status === 'working') {
        item.status = 'skipped';
        item.detail = recheckBeforeInstall.version
          ? `تم رصدها وتعمل (${recheckBeforeInstall.version})`
          : 'تم رصدها وتعمل';
        saveToolsStore(workingStore);
        onStoreChange(workingStore);
        pushState(true, toolId, `[رصد] ${item.name} موجودة وتعمل — لا حاجة لإعادة التثبيت`);
        continue;
      }

      item.status = 'running';
      item.detail = 'جاري التنزيل والتثبيت والتحقق...';
      pushState(true, toolId, `\n--- [${spec.order}/10] ${spec.layerLabel}: ${item.name} ---`);

      const res = await installSingleToolInternal(toolId, workingStore, (line) => {
        pushState(true, toolId, line);
      });

      saveToolsStore(workingStore);
      onStoreChange(workingStore);

      if (res.ok) {
        const rec = workingStore.tools[toolId];
        item.status = 'done';
        item.detail = rec.version ? `يعمل بنجاح (${rec.version})` : 'تم التثبيت والتحقق';
        pushState(true, toolId, `✓ اكتمل تفعيل ${item.name}`);
      } else {
        failureCount++;
        const reason = res.error || 'تعذر التثبيت';
        failedSummaries.push(`${item.name}: ${reason}`);
        item.status = 'failed';
        item.detail = reason;
        pushState(true, toolId, `✗ فشل ${item.name}: ${reason}`);
      }
    }

    pushState(true, null, '\n=== إعادة التحقق النهائي من جميع الأدوات ===');
    const finalScan = await runFullToolScan();
    saveToolsStore(finalScan);
    onStoreChange(finalScan);

    const allOk = failureCount === 0;
    const summaryText = failedSummaries.join(' | ');
    pushState(
      false,
      null,
      allOk
        ? '✓ انتهى التجهيز التلقائي المرتب بنجاح لجميع الأدوات.'
        : `انتهى التجهيز مع ${failureCount} خطوات تعذر إكمالها (${summaryText}). راجع السجل أعلاه.`,
      allOk,
      allOk ? null : `تعذر إكمال ${summaryText}`
    );

    return {
      ok: allOk,
      toolsData: finalScan,
      error: allOk ? undefined : `تعذر إكمال ${failureCount} أدوات أثناء التجهيز — ${summaryText}`,
    };
  } finally {
    installInFlight = false;
  }
}
