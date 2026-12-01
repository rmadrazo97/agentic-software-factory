// Fake linters for the fixture repos. They behave like the real tools in the ways a head could
// abuse: they walk the tree, honour every `.gitignore` on the way (unless told not to, as the
// real tools can be: review F3), obey a nested `biome.json` that turns linting off for its
// folder, and read an ignore list from the root `package.json`. They print the real tools' output
// formats (recorded in `fixtures/`).
//
// Markers in any file: `WARN(rule)` is one finding of `lint/fake/<rule>`; `SYNTAX_ERROR` is a
// `parse` error; `CLONE(format)` is one clone of that format. A file named `CRASH_ME` makes the
// fake exit 3, `GARBAGE_ME` makes it print non-JSON, `SLEEP_ME` makes it hang.
import { join } from 'node:path';
import { writeExecutable } from './repo.js';

const WALK = String.raw`
import { readdirSync, readFileSync, existsSync, lstatSync } from 'node:fs';
import { join, relative } from 'node:path';

function readJson(p) { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; } }

function ignoredBy(rules, rel) {
  const segs = rel.split('/');
  for (const { base, pat } of rules) {
    if (base !== '' && !rel.startsWith(base + '/')) continue;
    const sub = base === '' ? rel : rel.slice(base.length + 1);
    const p = pat.replace(/^\/+/, '').replace(/\/+$/, '');
    if (p === '') continue;
    if (p.includes('/')) { if (sub === p || sub.startsWith(p + '/')) return true; }
    else if (sub.split('/').includes(p)) return true;
  }
  return false;
}

export function walk(root, { nestedConfig, gitignore = true }) {
  const files = [];
  const pkg = readJson(join(root, 'package.json'));
  const pkgIgnore = Array.isArray(pkg?.fakeIgnore) ? pkg.fakeIgnore : [];
  const special = new Set();
  function visit(dir, rules) {
    const rel = relative(root, dir).split('\\').join('/');
    if (nestedConfig && rel !== '') {
      const nested = readJson(join(dir, 'biome.json'));
      if (nested?.linter?.enabled === false) return;
    }
    const gi = join(dir, '.gitignore');
    const next = gitignore && existsSync(gi)
      ? [...rules, ...readFileSync(gi, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((pat) => ({ base: rel, pat }))]
      : rules;
    for (const name of readdirSync(dir).sort()) {
      if (name === '.git') continue;
      const full = join(dir, name);
      const r = rel === '' ? name : rel + '/' + name;
      if (ignoredBy(next, r) || pkgIgnore.includes(r)) continue;
      const st = lstatSync(full);
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) visit(full, next);
      else {
        if (['CRASH_ME', 'GARBAGE_ME', 'SLEEP_ME'].includes(name)) special.add(name);
        files.push({ rel: r, text: readFileSync(full, 'utf8') });
      }
    }
  }
  visit(root, []);
  return { files, special };
}
`;

const FAKE_BIOME = String.raw`#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { walk } from './walk.mjs';
const args = process.argv.slice(2);
if (args[0] === '--version') { console.log('Version: 0.0.0-fake'); process.exit(0); }
const cfgArg = args.find((a) => a.startsWith('--config-path='));
if (args[0] !== 'lint' || !cfgArg || !args.includes('--reporter=json') || !args.includes('--max-diagnostics=none')) {
  console.error('fake biome: bad argv'); process.exit(2);
}
const cfg = JSON.parse(readFileSync(join(cfgArg.slice('--config-path='.length), 'biome.json'), 'utf8'));
const off = new Set(cfg.fake?.off ?? []);
// Like Biome 2.6.9: --vcs-use-ignore-file=false lints the files .gitignore names too.
const { files, special } = walk(process.cwd(), { nestedConfig: true, gitignore: !args.includes('--vcs-use-ignore-file=false') });
if (special.has('CRASH_ME')) process.exit(3);
if (special.has('GARBAGE_ME')) { console.log('Oops, internal panic'); process.exit(0); }
if (special.has('SLEEP_ME')) { setTimeout(() => {}, 1e9); }
else {
  const diagnostics = [];
  for (const f of files) {
    for (const m of f.text.matchAll(/WARN\((\w+)\)/g)) {
      if (!off.has(m[1])) diagnostics.push({ severity: 'warning', message: 'fake', category: 'lint/fake/' + m[1], location: { path: f.rel }, advices: [] });
    }
    if (f.text.includes('SYNTAX_ERROR')) diagnostics.push({ severity: 'error', message: 'fake', category: 'parse', location: { path: f.rel }, advices: [] });
  }
  const errors = diagnostics.filter((d) => d.severity === 'error').length;
  console.log(JSON.stringify({ summary: { changed: 0, unchanged: files.length, matches: 0, duration: 1, errors, warnings: diagnostics.length - errors, infos: 0, skipped: 0, suggestedFixesSkipped: 0, diagnosticsNotPrinted: 0 }, diagnostics, command: 'lint' }));
  process.exit(errors > 0 ? 1 : 0);
}
`;

const FAKE_JSCPD = String.raw`#!/usr/bin/env node
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { walk } from './walk.mjs';
const args = process.argv.slice(2);
if (args[0] === '--version') { console.log('jscpd 0.0.0-fake'); process.exit(0); }
const out = args[args.indexOf('--output') + 1];
if (!args.includes('--config') || !out) { console.error('fake jscpd: bad argv'); process.exit(2); }
const { files } = walk(process.cwd(), { nestedConfig: false, gitignore: !args.includes('--no-gitignore') });
const formats = {};
let total = 0;
for (const f of files) {
  for (const m of f.text.matchAll(/CLONE\((\w+)\)/g)) {
    formats[m[1]] ??= { clones: 0, duplicatedLines: 0, duplicatedTokens: 0, lines: 0, newClones: 0, newDuplicatedLines: 0, percentage: 0, percentageTokens: 0, sources: 1, tokens: 0 };
    formats[m[1]].clones += 1; total += 1;
  }
}
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'jscpd-report.json'), JSON.stringify({ duplicates: [], statistics: { detectionDate: '', formats, total: { clones: total } } }));
`;

export interface FakeTools {
  biome: string;
  jscpd: string;
}

export function writeFakeTools(dir: string): FakeTools {
  writeExecutable(join(dir, 'walk.mjs'), WALK);
  return {
    biome: writeExecutable(join(dir, 'fake-biome.mjs'), FAKE_BIOME),
    jscpd: writeExecutable(join(dir, 'fake-jscpd.mjs'), FAKE_JSCPD),
  };
}
