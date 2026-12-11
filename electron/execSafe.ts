import { execFile, type ExecFileException } from 'node:child_process';
import path from 'node:path';

export interface ExecResult {
  ok: boolean;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  errorMessage: string | null;
  timedOut: boolean;
}

export interface ExecOptions {
  timeoutMs?: number;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
}

function quoteCmdArg(arg: string): string {
  if (arg === '') return '""';
  const escaped = arg.replace(/"/g, '""');
  if (/[\s"&|<>^()%!]/.test(escaped) || /[^\x20-\x7E]/.test(escaped)) {
    return `"${escaped}"`;
  }
  return escaped;
}

function formatError(
  err: ExecFileException | null,
  stdout: string,
  stderr: string,
  timedOut: boolean,
  timeoutMs: number
): string | null {
  if (!err && !timedOut) return null;
  if (timedOut) {
    return `انتهت مهلة تنفيذ الأداة (${Math.round(timeoutMs / 1000)} ثوانٍ)`;
  }
  const combined = [stderr.trim(), stdout.trim()].filter(Boolean).join('\n');
  if (combined) {
    return combined.slice(0, 1200);
  }
  if (err?.message) {
    return err.message.slice(0, 1200);
  }
  return 'فشل تشغيل الأداة لسبب غير معروف';
}

export function runExecutable(
  executablePath: string,
  args: string[] = [],
  options: ExecOptions = {}
): Promise<ExecResult> {
  const timeoutMs = options.timeoutMs ?? 10_000;
  const isWin = process.platform === 'win32';
  const ext = path.extname(executablePath).toLowerCase();

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PYTHONIOENCODING: 'utf-8',
    PYTHONUTF8: '1',
    NO_COLOR: '1',
    FORCE_COLOR: '0',
    ...options.env,
  };

  return new Promise((resolve) => {
    const execOptions = {
      timeout: timeoutMs,
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true,
      cwd: options.cwd,
      env,
    };

    if (isWin && (ext === '.cmd' || ext === '.bat')) {
      const quotedExe = `"${executablePath.replace(/"/g, '""')}"`;
      const quotedArgs = args.map(quoteCmdArg).join(' ');
      const innerCommand = quotedArgs
        ? `chcp 65001>nul & ${quotedExe} ${quotedArgs}`
        : `chcp 65001>nul & ${quotedExe}`;

      execFile(
        process.env.ComSpec || 'cmd.exe',
        ['/d', '/s', '/c', `"${innerCommand}"`],
        {
          ...execOptions,
          windowsVerbatimArguments: true,
        },
        (err, stdout, stderr) => {
          const out = (stdout ?? '').toString();
          const errOut = (stderr ?? '').toString();
          const timedOut = Boolean((err as NodeJS.ErrnoException & { killed?: boolean })?.killed && err?.signal);
          const exitCode = typeof err?.code === 'number' ? err.code : err ? 1 : 0;

          resolve({
            ok: !err,
            exitCode,
            stdout: out.trim(),
            stderr: errOut.trim(),
            errorMessage: formatError(err, out, errOut, timedOut, timeoutMs),
            timedOut,
          });
        }
      );
      return;
    }

    execFile(executablePath, args, execOptions, (err, stdout, stderr) => {
      const out = (stdout ?? '').toString();
      const errOut = (stderr ?? '').toString();
      const timedOut = Boolean((err as NodeJS.ErrnoException & { killed?: boolean })?.killed && err?.signal);
      const exitCode = typeof err?.code === 'number' ? err.code : err ? 1 : 0;

      resolve({
        ok: !err,
        exitCode,
        stdout: out.trim(),
        stderr: errOut.trim(),
        errorMessage: formatError(err, out, errOut, timedOut, timeoutMs),
        timedOut,
      });
    });
  });
}
