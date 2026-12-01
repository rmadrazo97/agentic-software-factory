// Which rows of a lockfile come from their ecosystem's public registry (`DepRow.publicRegistry`;
// review A9: only those rows are ever sent to OSV). OSV-Scanner's JSON names a package, never where
// it came from, so this reads the lockfile text itself, as data: no regular expression here
// backtracks, nothing is evaluated, and the text is never copied out. The answer fails closed: a row
// this cannot place, a private registry, a path, a link, a workspace member or a git source is not
// public, and the watch then neither sends nor clears it (it counts as "not checked").
//
// Per row where the format names each package's source: `package-lock.json`, `npm-shrinkwrap.json`,
// `pnpm-lock.yaml`, `yarn.lock`, `Cargo.lock`, `uv.lock`, `poetry.lock`, `composer.lock`,
// `packages.lock.json`. Per file for the rest: every URL host in it must be the ecosystem's public
// registry, and no path or VCS source may appear, else no row of the file is public. Neither form
// can see a registry set outside the lockfile (an `.npmrc`, a Yarn 2 `npmRegistryServer`, a Go
// module proxy): `depWatch.privatePrefixes` covers those names.
import type { AdvisoryEcosystem, LockfileName } from '@asf/seams';

/** The public registry hosts per ecosystem *(ours)*: a URL to any other host marks a private source. */
export const PUBLIC_REGISTRY_HOSTS: Readonly<Record<AdvisoryEcosystem, readonly string[]>> = {
  actions: [],
  composer: ['packagist.org', 'repo.packagist.org'],
  erlang: ['hex.pm', 'repo.hex.pm'],
  go: ['proxy.golang.org', 'sum.golang.org'],
  maven: ['repo.maven.apache.org', 'repo1.maven.org'],
  npm: ['registry.npmjs.org', 'registry.npmjs.com', 'registry.yarnpkg.com'],
  nuget: ['api.nuget.org', 'www.nuget.org'],
  other: [],
  pip: ['pypi.org', 'files.pythonhosted.org', 'pypi.python.org'],
  pub: ['pub.dev', 'pub.dartlang.org'],
  rubygems: ['rubygems.org', 'index.rubygems.org'],
  rust: ['index.crates.io', 'static.crates.io', 'crates.io'],
  swift: [],
};

/** The one crates.io index URL a Cargo `registry+` source may name (the git form of the index). */
const CRATES_GIT_INDEX = 'registry+https://github.com/rust-lang/crates.io-index';

/** Answers whether `name@version` of this file is a public-registry row. */
export type PublicRowTest = (name: string, version: string) => boolean;

const NEVER: PublicRowTest = () => false;

/** `https://host[:port]/…` → `host`, lowercased; null for anything else (http, a path, `git+…`). */
export function httpsHost(url: string): string | null {
  if (!url.startsWith('https://')) return null;
  const rest = url.slice('https://'.length);
  let end = rest.length;
  for (let i = 0; i < rest.length; i += 1) {
    const c = rest[i];
    if (c === '/' || c === '?' || c === '#' || c === ':') {
      end = i;
      break;
    }
  }
  const host = rest.slice(0, end).toLowerCase();
  return /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/.test(host) && !host.includes('@') ? host : null;
}

function publicUrl(eco: AdvisoryEcosystem, url: string): boolean {
  const host = httpsHost(url);
  return host !== null && PUBLIC_REGISTRY_HOSTS[eco].includes(host);
}

/** A version a registry could have published: no path, URL, protocol or link form. */
function registryVersion(v: string): boolean {
  return v.length > 0 && !v.includes(':') && !v.includes('/');
}

/** PyPI compares names normalised (PEP 503). */
function pipName(n: string): string {
  return n.toLowerCase().replace(/[-_.]+/g, '-');
}

function rowKey(eco: AdvisoryEcosystem, name: string, version: string): string {
  return `${eco === 'pip' ? pipName(name) : name}@${version}`;
}

function fromSet(eco: AdvisoryEcosystem, publicRows: ReadonlySet<string>): PublicRowTest {
  return (name, version) => registryVersion(version) && publicRows.has(rowKey(eco, name, version));
}

function obj(v: unknown): Record<string, unknown> | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function str(v: unknown): string | null {
  return typeof v === 'string' ? v : null;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** The row test for one lockfile. Never throws: a file it cannot read has no public row. */
export function publicRowsOf(eco: AdvisoryEcosystem, base: LockfileName, text: string): PublicRowTest {
  try {
    switch (base) {
      case 'package-lock.json':
      case 'npm-shrinkwrap.json':
        return npmLock(text);
      case 'pnpm-lock.yaml':
        return pnpmLock(text);
      case 'yarn.lock':
        return yarnLock(text);
      case 'Cargo.lock':
      case 'uv.lock':
      case 'poetry.lock':
        return tomlPackages(eco, base, text);
      case 'composer.lock':
        return composerLock(text);
      case 'packages.lock.json':
        return nugetLock(text);
      default:
        return wholeFile(eco, base, text);
    }
  } catch {
    return NEVER;
  }
}

// ---- npm: package-lock.json v1 to v3 ----

function npmLock(text: string): PublicRowTest {
  const root = obj(parseJson(text));
  if (!root) return NEVER;
  const rows = new Set<string>();
  const add = (name: string, e: Record<string, unknown>): void => {
    const version = str(e.version);
    const resolved = str(e.resolved);
    if (e.link === true || version === null || resolved === null) return;
    if (publicUrl('npm', resolved)) rows.add(rowKey('npm', name, version));
  };
  const packages = obj(root.packages);
  if (packages) {
    for (const [path, v] of Object.entries(packages)) {
      const e = obj(v);
      const at = path.lastIndexOf('node_modules/');
      if (!e || at < 0) continue;
      add(str(e.name) ?? path.slice(at + 'node_modules/'.length), e);
    }
  }
  // v1 (and v2's copy): nested `dependencies`.
  const walk = (deps: unknown, depth: number): void => {
    const d = obj(deps);
    if (!d || depth > 64) return;
    for (const [name, v] of Object.entries(d)) {
      const e = obj(v);
      if (!e) continue;
      add(name, e);
      walk(e.dependencies, depth + 1);
    }
  };
  if (!packages) walk(root.dependencies, 0);
  return fromSet('npm', rows);
}

// ---- pnpm-lock.yaml (v5 to v9): the `packages:` section ----

function pnpmKey(raw: string): { name: string; version: string } | null {
  let k = raw.trim();
  if ((k.startsWith("'") && k.endsWith("'")) || (k.startsWith('"') && k.endsWith('"'))) k = k.slice(1, -1);
  const paren = k.indexOf('(');
  if (paren >= 0) k = k.slice(0, paren);
  if (k.startsWith('/')) {
    // v5/v6: `/name/1.2.3` or `/@scope/name@1.2.3`.
    k = k.slice(1);
    const at = k.lastIndexOf('@');
    const slash = k.lastIndexOf('/');
    const cut = at > 0 && at > slash ? at : slash;
    if (cut <= 0) return null;
    const sep = k.slice(0, cut);
    return { name: sep, version: k.slice(cut + 1).split('_')[0] as string };
  }
  const at = k.lastIndexOf('@');
  if (at <= 0) return null;
  return { name: k.slice(0, at), version: k.slice(at + 1) };
}

function pnpmLock(text: string): PublicRowTest {
  const rows = new Set<string>();
  const lines = text.split('\n');
  let inPackages = false;
  let current: { name: string; version: string } | null = null;
  let resolution = '';
  const flush = (): void => {
    if (!current) return;
    // A registry package has an `integrity` resolution and no tarball, directory or repo of its own.
    const r = resolution;
    const tarball = /tarball: *'?"?([^,}'"\s]+)/.exec(r)?.[1];
    const ok =
      r.includes('integrity:') &&
      !r.includes('directory:') &&
      !r.includes('repo:') &&
      !r.includes('type: git') &&
      (tarball === undefined || publicUrl('npm', tarball));
    if (ok) rows.add(rowKey('npm', current.name, current.version));
    current = null;
    resolution = '';
  };
  for (const line of lines) {
    if (/^\S/.test(line)) {
      flush();
      inPackages = line.trimEnd() === 'packages:';
      continue;
    }
    if (!inPackages) continue;
    if (/^ {2}\S/.test(line) && line.trimEnd().endsWith(':')) {
      flush();
      current = pnpmKey(line.trimEnd().slice(0, -1));
      continue;
    }
    if (current && /^ {4}resolution:/.test(line)) resolution = line;
  }
  flush();
  return fromSet('npm', rows);
}

// ---- yarn.lock (v1 and berry) ----

function yarnLock(text: string): PublicRowTest {
  const rows = new Set<string>();
  for (const block of text.split(/\n[ \t]*\n/)) {
    const lines = block.split('\n').filter((l) => !l.startsWith('#') && l.trim() !== '');
    const head = lines[0];
    if (!head || /^\s/.test(head) || !head.trimEnd().endsWith(':')) continue;
    const first = (head.split(',')[0] as string).trim().replace(/:$/, '').replace(/^"|"$/g, '');
    const at = first.lastIndexOf('@');
    if (at <= 0) continue;
    const name = first.slice(0, at);
    let version: string | null = null;
    let publicSource = false;
    for (const l of lines.slice(1)) {
      const t = l.trim();
      const v = /^version:? +"?([^"\s]+)"?$/.exec(t);
      if (v) version = v[1] as string;
      const res = /^resolved:? +"?([^"\s#]+)/.exec(t);
      if (res) publicSource = publicUrl('npm', res[1] as string);
      // Berry: `resolution: "name@npm:1.2.3"`, from the configured registry (see the header).
      const berry = /^resolution: +"?(.+)@npm:([^"\s]+)"?$/.exec(t);
      if (berry && berry[1] === name) publicSource = true;
    }
    if (version !== null && publicSource) rows.add(rowKey('npm', name, version));
  }
  return fromSet('npm', rows);
}

// ---- TOML `[[package]]` blocks: Cargo.lock, uv.lock, poetry.lock ----

function tomlString(line: string, key: string): string | null {
  const m = new RegExp(`^${key} *= *"([^"]*)"\\s*$`).exec(line.trim());
  return m ? (m[1] as string) : null;
}

function tomlPackages(eco: AdvisoryEcosystem, base: LockfileName, text: string): PublicRowTest {
  const rows = new Set<string>();
  const blocks = text.split(/^\[\[package\]\][ \t]*$/m).slice(1);
  for (const block of blocks) {
    // A block ends at the next top-level table that is not one of its own sub-tables.
    const lines = block.split('\n');
    let name: string | null = null;
    let version: string | null = null;
    let source: string | null = null;
    let subTable: string | null = null;
    let subSource = '';
    for (const raw of lines) {
      const line = raw.trim();
      if (line.startsWith('[')) {
        subTable = line;
        continue;
      }
      if (subTable === null) {
        name ??= tomlString(line, 'name');
        version ??= tomlString(line, 'version');
        if (line.startsWith('source')) source = line;
      } else if (subTable === '[package.source]') subSource += `${line}\n`;
    }
    if (name === null || version === null) continue;
    let ok = false;
    if (base === 'Cargo.lock') {
      const s = source === null ? null : tomlString(source, 'source');
      ok = s === CRATES_GIT_INDEX || (s !== null && s.startsWith('sparse+') && publicUrl('rust', s.slice(7)));
    } else if (base === 'uv.lock') {
      const m = source === null ? null : /^source *= *\{ *registry *= *"([^"]+)" *\}$/.exec(source);
      ok = m !== null && publicUrl('pip', m[1] as string);
    } else {
      // poetry.lock: no `[package.source]` is PyPI; a `legacy` source must be PyPI's own host.
      if (subSource === '') ok = true;
      else {
        const type = /^type *= *"([^"]+)"/m.exec(subSource)?.[1];
        const url = /^url *= *"([^"]+)"/m.exec(subSource)?.[1];
        ok = type === 'legacy' && url !== undefined && publicUrl('pip', url);
      }
    }
    if (ok) rows.add(rowKey(eco, name, version));
  }
  return fromSet(eco, rows);
}

// ---- composer.lock: Packagist rows carry Packagist's notification URL ----

function composerLock(text: string): PublicRowTest {
  const root = obj(parseJson(text));
  if (!root) return NEVER;
  const rows = new Set<string>();
  for (const list of [root.packages, root['packages-dev']]) {
    if (!Array.isArray(list)) continue;
    for (const v of list) {
      const e = obj(v);
      const name = str(e?.name);
      const version = str(e?.version);
      const note = str(e?.['notification-url']);
      if (name && version && note && publicUrl('composer', note)) rows.add(rowKey('composer', name, version));
    }
  }
  return fromSet('composer', rows);
}

// ---- NuGet packages.lock.json: `Project` rows are the solution's own projects ----

function nugetLock(text: string): PublicRowTest {
  const root = obj(parseJson(text));
  const deps = obj(root?.dependencies);
  if (!deps) return NEVER;
  const rows = new Set<string>();
  for (const fw of Object.values(deps)) {
    const pkgs = obj(fw);
    if (!pkgs) continue;
    for (const [name, v] of Object.entries(pkgs)) {
      const e = obj(v);
      const version = str(e?.resolved);
      const type = str(e?.type);
      if (version && type !== null && type !== 'Project') rows.add(rowKey('nuget', name, version));
    }
  }
  return fromSet('nuget', rows);
}

// ---- the rest, per file ----

/** Text that names a path, VCS or local source in the per-file formats. */
const LOCAL_SOURCE_MARKERS: Partial<Record<LockfileName, readonly RegExp[]>> = {
  'Gemfile.lock': [/^GIT$/m, /^PATH$/m],
  'pubspec.lock': [/^\s*source: *"?(path|git)"?\s*$/m],
  'mix.lock': [/\{:git,/, /\{:path,/],
  'go.mod': [/=>\s*\.{0,2}\//],
  'requirements.txt': [/^\s*-e\s/m, /^\s*--editable/m, /git\+/, /\sfile:/, /^\s*\.{0,2}\//m],
  'Pipfile.lock': [/"git":/, /"path":/, /"editable":/, /"file":/],
};

function wholeFile(eco: AdvisoryEcosystem, base: LockfileName, text: string): PublicRowTest {
  for (const m of LOCAL_SOURCE_MARKERS[base] ?? []) if (m.test(text)) return NEVER;
  // Every URL in the file must point at the ecosystem's public registry.
  const urls = text.match(/[a-z][a-z0-9+.-]{0,15}:\/\/[^\s"'<>,;)]+/gi) ?? [];
  for (const u of urls) if (!publicUrl(eco, u)) return NEVER;
  return (_name, version) => registryVersion(version);
}
