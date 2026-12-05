#!/usr/bin/env node
// Renders an `explain.json` (the explain skill's output) into one self-contained HTML page with the
// trusted viewer beside this script (`explain.html`), for use outside a service: a reviewer runs
// it on a document an agent wrote, with the code read from a local checkout.
//
//   node render.mjs <explain.json> [--code-root <dir>] [--head <sha>] [--key <name>] > out.html
//
// The code shown is read here from `--code-root` (default: the current folder), never taken from
// the document: each ref's lines plus three lines of context, at most 64 KB in all, unsafe
// characters shown as \u{...}. A ref to a path that leaves the root, or to a file that is not
// there, is shown without code. The data is embedded as JSON with `<`, `>`, `&`, U+2028 and U+2029
// escaped, and the page inserts every string with textContent. The page's CSP (in a meta tag)
// allows only its own inline script and style, by hash.
//
// This script trusts nothing in the document for markup, but it does not apply every content rule
// a service applies (no HTML, links, mentions...): validate documents from an agent with the
// schema beside this script (`explain.schema.json`) before you share the page.
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const CONTEXT = 3;
const CODE_BYTES = 64 * 1024;
const MAX_REFS = 60;
const CSP_META = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'">`;
const DATA = '<script type="application/json" id="explain-data">null</script>';

function usage(msg) {
  process.stderr.write(`render.mjs: ${msg}\nusage: node render.mjs <explain.json> [--code-root <dir>] [--head <sha>] [--key <name>] > out.html\n`);
  process.exit(2);
}

function args(argv) {
  const o = { file: null, codeRoot: process.cwd(), head: null, key: 'explain', viewer: join(HERE, 'explain.html') };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) usage(`${a} needs a value`);
      return argv[++i];
    };
    if (a === '--code-root') o.codeRoot = next();
    else if (a === '--head') o.head = next();
    else if (a === '--key') o.key = next();
    else if (a === '--viewer') o.viewer = next();
    else if (a.startsWith('--')) usage(`unknown option ${a}`);
    else if (o.file === null) o.file = a;
    else usage('one document only');
  }
  if (o.file === null) usage('no document given');
  if (o.head !== null && !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(o.head)) usage('--head is a full commit SHA');
  return o;
}

/** Controls (but tab and newline), C1, soft hyphen, zero-width, bidi, line separators, BOM. */
function unsafe(cp) {
  if (cp < 0x20) return cp !== 0x09 && cp !== 0x0a;
  if (cp >= 0x7f && cp <= 0x9f) return true;
  if (cp === 0x00ad || cp === 0x061c || cp === 0x180e || cp === 0xfeff) return true;
  if ((cp >= 0x200b && cp <= 0x200f) || (cp >= 0x2028 && cp <= 0x202e) || (cp >= 0x2060 && cp <= 0x206f)) return true;
  return cp >= 0xfff9 && cp <= 0xfffb;
}
/** Each line with its hidden characters shown as \u{...} and listed after it (as the service marks them). */
function clean(text) {
  return text
    .split('\n')
    .map((line) => {
      let out = '';
      const hidden = new Set();
      for (const ch of line) {
        const cp = ch.codePointAt(0) ?? 0;
        if (unsafe(cp)) {
          out += `\\u{${cp.toString(16)}}`;
          hidden.add(`\\u{${cp.toString(16)}}`);
        } else out += ch;
      }
      return hidden.size > 0 ? `${out}  [hidden characters: ${[...hidden].join(' ')}]` : out;
    })
    .join('\n');
}

const pathOk = (p) =>
  typeof p === 'string' &&
  p.length > 0 &&
  p.length <= 200 &&
  p.split('/').every((s) => s !== '' && s !== '.' && s !== '..' && /^[A-Za-z0-9._@+-]+$/.test(s));

/** Every ref in tree order, duplicates removed (as the service does). */
function refsOf(root) {
  const out = [];
  const seen = new Set();
  const visit = (n) => {
    for (const r of Array.isArray(n?.refs) ? n.refs : []) {
      const k = `${r.file}#${r.start}-${r.end}`;
      if (!seen.has(k)) {
        seen.add(k);
        out.push({ file: r.file, start: r.start, end: r.end });
      }
    }
    for (const c of Array.isArray(n?.children) ? n.children : []) visit(c);
  };
  visit(root);
  return out.slice(0, MAX_REFS);
}

function readInside(root, file) {
  if (!pathOk(file)) return null;
  try {
    const base = realpathSync(root);
    const real = realpathSync(resolve(base, file));
    const rel = relative(base, real);
    if (rel === '' || rel.startsWith('..') || isAbsolute(rel) || !statSync(real).isFile()) return null;
    return readFileSync(real, 'utf8').replace(/\r\n?/g, '\n').split('\n');
  } catch {
    return null;
  }
}

function codeOf(refs, root) {
  const files = new Map();
  const out = [];
  let bytes = 0;
  for (const r of refs) {
    if (!files.has(r.file)) files.set(r.file, readInside(root, r.file));
    const lines = files.get(r.file);
    const ok = Number.isInteger(r.start) && Number.isInteger(r.end) && r.start >= 1 && r.end >= r.start;
    if (!lines || !ok || r.start > lines.length) {
      out.push({ file: r.file, start: r.start, end: r.end, firstLine: Math.max(1, r.start | 0), text: null });
      continue;
    }
    const firstLine = Math.max(1, r.start - CONTEXT);
    const text = clean(lines.slice(firstLine - 1, Math.min(lines.length, r.end + CONTEXT)).join('\n'));
    const size = Buffer.byteLength(text, 'utf8');
    if (bytes + size > CODE_BYTES) {
      out.push({ file: r.file, start: r.start, end: r.end, firstLine, text: null });
      continue;
    }
    bytes += size;
    out.push({ file: r.file, start: r.start, end: r.end, firstLine, text });
  }
  return out;
}

/** JSON for a `<script type="application/json">` block (nothing in it can end the block). */
const embed = (v) =>
  JSON.stringify(v).replace(/[<>&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
const sha256 = (s) => `'sha256-${createHash('sha256').update(s, 'utf8').digest('base64')}'`;

/** The page for `view`, from the viewer template (the same steps as the service's renderer). */
export function renderPage(template, view) {
  const scripts = [...template.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  const styles = [...template.matchAll(/<style>([\s\S]*?)<\/style>/g)];
  if (scripts.length !== 1 || styles.length !== 1) throw new Error('viewer: one inline script and style');
  const csp = [
    "default-src 'none'",
    `script-src ${sha256(scripts[0][1])}`,
    `style-src ${sha256(styles[0][1])}`,
    'img-src data:',
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
  return template
    .replace(CSP_META, () => `<meta http-equiv="Content-Security-Policy" content="${csp}">`)
    .replace(DATA, () => `<script type="application/json" id="explain-data">${embed(view)}</script>`);
}

/** The view for a document: the doc, the code read from `codeRoot`, and the facts. */
export function viewOf(doc, o) {
  if (typeof doc !== 'object' || doc === null || doc.version !== 1 || typeof doc.root !== 'object') {
    throw new Error('not an explain.json (version 1 with a root)');
  }
  const refs = refsOf(doc.root);
  return {
    key: o.key,
    stepKind: refs.length > 0 ? 'verify' : 'spec',
    head: o.head,
    createdAt: '1970-01-01T00:00:00.000Z',
    doc,
    code: codeOf(refs, o.codeRoot),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const o = args(process.argv.slice(2));
  let doc;
  try {
    doc = JSON.parse(readFileSync(o.file, 'utf8'));
  } catch (e) {
    usage(`cannot read ${o.file}: ${e instanceof Error ? e.message : 'unknown'}`);
  }
  try {
    process.stdout.write(renderPage(readFileSync(o.viewer, 'utf8'), viewOf(doc, o)));
  } catch (e) {
    usage(e instanceof Error ? e.message : 'failed');
  }
}
