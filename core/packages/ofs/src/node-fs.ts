// A `ReadonlyTreeFs` over a folder on disk (lstat semantics: symbolic links are reported, never followed).
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { EntryKind, ReadonlyTreeFs } from './read.js';

export function nodeTreeFs(root: string): ReadonlyTreeFs {
  const full = (p: string) => (p === '' ? root : join(root, ...p.split('/')));
  return {
    list(dir) {
      let st: ReturnType<typeof lstatSync>;
      try {
        st = lstatSync(full(dir));
      } catch {
        return null;
      }
      if (!st.isDirectory()) return null;
      return readdirSync(full(dir), { withFileTypes: true })
        .filter((e) => e.name !== '.git')
        .map((e) => {
          const kind: EntryKind = e.isSymbolicLink()
            ? 'symlink'
            : e.isDirectory()
              ? 'dir'
              : e.isFile()
                ? 'file'
                : 'other';
          return { name: e.name, kind };
        });
    },
    read(file) {
      return readFileSync(full(file));
    },
  };
}
