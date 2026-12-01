// One child process, captured. No shell: argv only.
import { execFile } from 'node:child_process';

export interface ProcResult {
  /** Exit code, or null when the process did not exit by itself. */
  code: number | null;
  signal: string | null;
  timedOut: boolean;
  /** The binary could not be started (not found, not executable). */
  notFound: boolean;
  stdout: string;
  stderr: string;
}

export interface ProcOptions {
  cwd: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
}

const MAX_BUFFER = 512 * 1024 * 1024;

export function runProc(file: string, args: readonly string[], o: ProcOptions): Promise<ProcResult> {
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      {
        cwd: o.cwd,
        env: o.env ?? process.env,
        timeout: o.timeoutMs ?? 0,
        killSignal: 'SIGKILL',
        maxBuffer: MAX_BUFFER,
        encoding: 'utf8',
        windowsHide: true,
      },
      (err, stdout, stderr) => {
        if (!err) {
          resolve({ code: 0, signal: null, timedOut: false, notFound: false, stdout, stderr });
          return;
        }
        const e = err as NodeJS.ErrnoException & { code?: number | string; killed?: boolean; signal?: string | null };
        const notFound = e.code === 'ENOENT' || e.code === 'EACCES';
        resolve({
          code: typeof e.code === 'number' ? e.code : null,
          signal: e.signal ?? null,
          timedOut: e.killed === true && (o.timeoutMs ?? 0) > 0,
          notFound,
          stdout: stdout ?? '',
          stderr: stderr ?? '',
        });
      },
    );
  });
}
