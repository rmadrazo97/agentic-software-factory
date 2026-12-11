// O1 read (plan-ofs §6.1): walk the tree through a `ReadonlyTreeFs` only (git tree entries with modes,
// or disk via lstat), normalise every file to UTF-8 text (BOM stripped, CRLF/CR → LF), and match paths
// with exact case. Only the OFS layout (§2.1) is read; other paths are ignored here (profile layout
// rules are A3, in `@asf/factory`). `strictness: 'ofs'` warns where `'asf'` refuses (A0).
import { type Diagnostic, diag } from './diagnostics.js';

export type EntryKind = 'file' | 'dir' | 'symlink' | 'gitlink' | 'other';

export interface TreeEntry {
  readonly name: string;
  readonly kind: EntryKind;
}

/** The only way `@asf/ofs` reads a tree. Paths are relative to the root and `/`-separated; `''` is the root. */
export interface ReadonlyTreeFs {
  /** The entries of a folder, or null when there is no such folder. */
  list(dir: string): readonly TreeEntry[] | null;
  /** The bytes of a regular file. */
  read(file: string): Uint8Array;
}

export type Strictness = 'ofs' | 'asf';

export interface OfsLimits {
  readonly maxFiles: number;
  readonly maxTotalBytes: number;
  readonly maxFileBytes: number;
}

/** A0 (§6.1): ≤1000 files, ≤4 MiB total, ≤256 KiB per file. */
export const DEFAULT_LIMITS: OfsLimits = { maxFiles: 1000, maxTotalBytes: 4 * 1024 * 1024, maxFileBytes: 256 * 1024 };

/** The top-level entries of an OFS tree (§2.1). Anything else at the root is not read. */
export const LAYOUT_ROOTS = [
  'factory.yaml',
  'stages',
  'workers',
  'skills',
  'automations',
  'runners',
  'webhooks',
  'scorers',
  'benchmarks',
] as const;

const MAX_DEPTH = 16;

/** Zero-width, bidi-control and other invisible format characters (the BOM is stripped before). */
const HIDDEN = /[\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/;

export interface ReadTree {
  /** Normalised text of every file read, by path. */
  readonly files: ReadonlyMap<string, string>;
  /** Every folder seen (layout folders and below). */
  readonly dirs: ReadonlySet<string>;
  /** Symlinks seen and not followed. */
  readonly symlinks: ReadonlySet<string>;
  readonly diagnostics: readonly Diagnostic[];
  /** Reads one file anywhere under the root on demand (a `prompt.file` outside the layout). */
  readonly lookup: (path: string) => Lookup;
}

/**
 * A file read on demand: its normalised text, or why there is none. Each folder on the way is
 * listed with exact case, and a symbolic link anywhere on the path is reported, never followed.
 */
export type Lookup =
  | { readonly kind: 'file'; readonly text: string }
  | { readonly kind: 'symlink' | 'missing' | 'bad-encoding' | 'too-large' };

/** YAML and Markdown files are resources or prompts and must be UTF-8 text; other files are assets. */
function isTextResource(path: string): boolean {
  return /\.(?:ya?ml|md)$/i.test(path);
}

function decodeUtf8(bytes: Uint8Array): string | null {
  try {
    return normalise(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes));
  } catch {
    return null;
  }
}

/** BOM stripped, CRLF and lone CR → LF. */
export function normalise(text: string): string {
  return (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).replace(/\r\n?/g, '\n');
}

function lineOfIndex(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

export function readTree(fs: ReadonlyTreeFs, strictness: Strictness, limits: OfsLimits): ReadTree {
  const files = new Map<string, string>();
  const dirs = new Set<string>();
  const symlinks = new Set<string>();
  const diagnostics: Diagnostic[] = [];
  const level = strictness === 'asf' ? 'error' : 'warning';
  let count = 0;
  let total = 0;
  let tooLarge = false;

  const readFile = (path: string): void => {
    if (tooLarge && strictness === 'asf') return;
    count++;
    if (count > limits.maxFiles && !tooLarge) {
      tooLarge = true;
      diagnostics.push(
        diag(
          'tree-too-large',
          level,
          'parse',
          path,
          null,
          `the tree has more than ${limits.maxFiles} files`,
          'Remove files.',
        ),
      );
      if (strictness === 'asf') return;
    }
    const bytes = fs.read(path);
    total += bytes.length;
    if (total > limits.maxTotalBytes && !tooLarge) {
      tooLarge = true;
      diagnostics.push(
        diag(
          'tree-too-large',
          level,
          'parse',
          path,
          null,
          `the tree is larger than ${limits.maxTotalBytes} bytes`,
          'Remove files.',
        ),
      );
      if (strictness === 'asf') return;
    }
    if (bytes.length > limits.maxFileBytes) {
      diagnostics.push(
        diag(
          'file-too-large',
          level,
          'parse',
          path,
          null,
          `file is ${bytes.length} bytes; the limit is ${limits.maxFileBytes}`,
          'Make it smaller.',
        ),
      );
      if (strictness === 'asf') return;
    }
    const text = decodeUtf8(bytes);
    if (text === null) {
      // A YAML or Markdown file must be UTF-8 text. In 'ofs', any other file (a PNG beside a skill)
      // is an asset this validator does not read: skipped with a warning. 'asf' refuses it (A0).
      const refused = strictness === 'asf' || isTextResource(path);
      diagnostics.push(
        refused
          ? diag('bad-encoding', 'error', 'parse', path, null, 'file is not valid UTF-8', 'Save it as UTF-8.')
          : diag('bad-encoding', 'warning', 'parse', path, null, 'file is not UTF-8 text; not read', ''),
      );
      return;
    }
    const hidden = HIDDEN.exec(text);
    if (hidden) {
      const cp = hidden[0].codePointAt(0)?.toString(16).toUpperCase().padStart(4, '0');
      diagnostics.push(
        diag(
          'hidden-character',
          level,
          'parse',
          path,
          lineOfIndex(text, hidden.index),
          `file holds the invisible character U+${cp}`,
          'Remove it.',
        ),
      );
    }
    files.set(path, text);
  };

  const visit = (path: string, kind: EntryKind, depth: number): void => {
    if (kind === 'symlink') {
      symlinks.add(path);
      diagnostics.push(
        strictness === 'asf'
          ? diag('symlink-refused', 'error', 'parse', path, null, 'symbolic links are refused', 'Remove it.')
          : diag('symlink-skipped', 'warning', 'parse', path, null, 'symbolic link not followed', ''),
      );
      return;
    }
    if (kind === 'gitlink') {
      diagnostics.push(
        diag('gitlink-refused', level, 'parse', path, null, 'submodules (gitlinks) are not read', 'Remove it.'),
      );
      return;
    }
    if (kind === 'file') {
      readFile(path);
      return;
    }
    if (kind !== 'dir' || depth > MAX_DEPTH) return;
    dirs.add(path);
    const entries = [...(fs.list(path) ?? [])].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of entries) visit(`${path}/${e.name}`, e.kind, depth + 1);
  };

  const root = fs.list('') ?? [];
  for (const name of LAYOUT_ROOTS) {
    // Exact case: `Workers/` or `Factory.yaml` is not the layout entry.
    const entry = root.find((e) => e.name === name);
    if (!entry) continue;
    if (name === 'factory.yaml' && entry.kind === 'dir') continue;
    visit(name, entry.kind, 1);
  }

  const lookup = (path: string): Lookup => {
    const parts = path.split('/');
    for (let i = 0; i < parts.length; i++) {
      const entry = fs.list(parts.slice(0, i).join('/'))?.find((e) => e.name === parts[i]);
      if (entry?.kind === 'symlink') return { kind: 'symlink' };
      if (entry?.kind !== (i < parts.length - 1 ? 'dir' : 'file')) return { kind: 'missing' };
    }
    const bytes = fs.read(path);
    if (bytes.length > limits.maxFileBytes) return { kind: 'too-large' };
    const text = decodeUtf8(bytes);
    return text === null ? { kind: 'bad-encoding' } : { kind: 'file', text };
  };
  return { files, dirs, symlinks, diagnostics, lookup };
}

/** An in-memory tree, for tests and callers that already hold the files. */
export type MemoryEntry = string | Uint8Array | { readonly symlink: string } | { readonly gitlink: true };

export function memoryTreeFs(entries: Readonly<Record<string, MemoryEntry>>): ReadonlyTreeFs {
  const kinds = new Map<string, EntryKind>();
  const children = new Map<string, Map<string, EntryKind>>([['', new Map()]]);
  for (const [path, value] of Object.entries(entries)) {
    const parts = path.split('/');
    for (let i = 0; i < parts.length; i++) {
      const dir = parts.slice(0, i).join('/');
      const here = parts.slice(0, i + 1).join('/');
      const kind: EntryKind =
        i < parts.length - 1
          ? 'dir'
          : typeof value === 'string' || value instanceof Uint8Array
            ? 'file'
            : 'symlink' in value
              ? 'symlink'
              : 'gitlink';
      if (!children.has(dir)) children.set(dir, new Map());
      children.get(dir)?.set(parts[i] ?? '', kind);
      kinds.set(here, kind);
      if (kind === 'dir' && !children.has(here)) children.set(here, new Map());
    }
  }
  return {
    list(dir) {
      const c = children.get(dir);
      return c ? [...c].map(([name, kind]) => ({ name, kind })) : null;
    },
    read(file) {
      const v = entries[file];
      if (typeof v === 'string') return new TextEncoder().encode(v);
      if (v instanceof Uint8Array) return v;
      throw new Error(`not a file: ${file}`);
    },
  };
}
