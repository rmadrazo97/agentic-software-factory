import { execFile } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';

/** Command lines of every process this user can see (Linux `/proc`, else `ps`). */
export async function listLocalProcesses(): Promise<string[]> {
  try {
    const pids = (await readdir('/proc')).filter((d) => /^\d+$/.test(d));
    const out: string[] = [];
    for (const pid of pids) {
      try {
        out.push((await readFile(`/proc/${pid}/cmdline`, 'utf8')).replace(/\0/g, ' ').trim());
      } catch {
        // gone or unreadable
      }
    }
    return out;
  } catch {
    return new Promise((resolve, reject) =>
      execFile('ps', ['-axo', 'command='], (err, stdout) => (err ? reject(err) : resolve(stdout.split('\n')))),
    );
  }
}
