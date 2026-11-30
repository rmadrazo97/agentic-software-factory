// The unified diff verify reads (plan §6: at most 200 KB, `diffTruncated` when cut). Read from
// the service's bare mirror with plumbing only; no working tree, no external diff or textconv
// driver (repository config cannot run code: seams' `git` turns hooks and fsmonitor off).
import { STEP_LIMITS } from '@asf/api';
import { git } from '@asf/seams';

const SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/;

export async function readDiff(
  gitDir: string,
  baseSha: string,
  headSha: string,
  maxBytes: number = STEP_LIMITS.diffBytes,
): Promise<{ diff: string; truncated: boolean }> {
  if (!SHA.test(baseSha) || !SHA.test(headSha)) throw new Error('diff: bad sha');
  const r = await git(
    ['diff', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', baseSha, headSha, '--'],
    { gitDir },
  );
  return cutUtf8(r.stdoutBuffer, maxBytes);
}

/** Cuts at `maxBytes` UTF-8 bytes on a line end (else a character boundary), never inside a character. */
export function cutUtf8(buf: Buffer, maxBytes: number): { diff: string; truncated: boolean } {
  if (buf.length <= maxBytes) return { diff: buf.toString('utf8'), truncated: false };
  let end = buf.lastIndexOf(0x0a, maxBytes - 1) + 1;
  if (end <= 0) {
    end = maxBytes;
    // Step back over continuation bytes (10xxxxxx) to the start of a character.
    while (end > 0 && ((buf[end] ?? 0) & 0xc0) === 0x80) end -= 1;
  }
  return { diff: buf.subarray(0, end).toString('utf8'), truncated: true };
}
