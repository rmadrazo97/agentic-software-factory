#!/usr/bin/env node
// plan-ofs WP7d (§7.1 row 2, §7.7): reads core/scripts/ci-local/runners.yaml, renders what ci-local.sh
// applies (the base VM's size, one launchd agent per slot) and reports drift from it. No
// dependencies: the file is a strict subset of YAML (the keys below, one value per line), and
// anything else is refused. ci-local.sh is the only caller; it runs launchctl and limactl and passes
// their output here as files, so this script reads no live state itself. `ci-local.sh slot` (what the
// agents run) never calls it.
//   runners.mjs env <runners.yaml>                                KEY=value lines for ci-local.sh
//   runners.mjs stamp <runners.yaml>                              what the base VM was built from
//   runners.mjs base-yaml <runners.yaml> <base.yaml>              base.yaml with cpus, memory and disk
//   runners.mjs plist <runners.yaml> <n> <checkout> <home>        the launchd agent of slot <n>
//   runners.mjs same-agent <runners.yaml> <n> <plist> <checkout> <home>   exit 0 when it is that agent
//   runners.mjs slot-labels <launchctl-list>                      the loaded com.asf.ci-slot-* labels
//   runners.mjs extra-labels <runners.yaml> <launchctl-list>      loaded slot agents runners.yaml lacks
//   runners.mjs extra-plists <runners.yaml> <agents-dir>          agent files runners.yaml lacks
//   runners.mjs stray-vms <runners.yaml> <lima-list>              job VMs of slots runners.yaml lacks
//   runners.mjs check <runners.yaml> --launchctl-list <f> --lima-list <f> --agents-dir <d>
//                     --stamp <f> --checkout <dir> --home <dir>
// Exit 0: done (check: no drift; same-agent: the same). Exit 1: drift (or not the same). Exit 2:
// usage, or runners.yaml refused.
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

export const LABEL_PREFIX = 'com.asf.ci-slot-';
/** The PATH a slot agent runs with: Homebrew's (limactl, gh), then the system's. Not compared by check. */
export const AGENT_PATH = '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin';
/** Today's agents: launchd waits 60 s before starting a slot that exited. */
export const THROTTLE_SECONDS = 60;
/** The labels a slot registers when its agent names none (`ci-local.sh slot`'s default). */
export const DEFAULT_LABELS = 'asf-ci';
const MAX_SLOTS = 8;
/** A slot agent's label: `com.asf.ci-slot-<n>`, n written without leading zeros (01 is not 1). */
const SLOT_LABEL = /^com\.asf\.ci-slot-([0-9]+)$/;

class Refused extends Error {}

const SCALAR = /^[A-Za-z0-9._-]+$/;

/** The strict subset: `key: value`, `key:` opening a map of two-space `key: value` lines, `[a, b]`. */
export function parseRunnersYaml(text) {
  const out = {};
  let open = null;
  const lines = text.split('\n');
  for (const [i, raw] of lines.entries()) {
    const at = `runners.yaml:${i + 1}`;
    if (raw.includes('\t') || raw.includes('\r')) throw new Refused(`${at}: tabs and CR are refused`);
    const line = raw.replace(/\s+#.*$/, '').replace(/\s+$/, '');
    if (line === '' || line.startsWith('#')) continue;
    const m = /^( {0,2})([A-Za-z][A-Za-z0-9]*):(?: (.*))?$/.exec(line);
    if (!m) throw new Refused(`${at}: not a key: value line`);
    const [, indent, key, value] = m;
    const target = indent === '' ? out : open;
    if (indent !== '' && open === null) throw new Refused(`${at}: indented key outside a map`);
    if (Object.hasOwn(target, key)) throw new Refused(`${at}: ${key} is repeated`);
    if (value === undefined) {
      if (indent !== '') throw new Refused(`${at}: maps nest one level only`);
      open = {};
      out[key] = open;
      continue;
    }
    if (indent === '') open = null;
    target[key] = scalarOf(value, at);
  }
  return out;
}

function scalarOf(v, at) {
  const list = /^\[(.*)\]$/.exec(v);
  if (list) {
    const items = list[1].split(',').map((s) => s.trim());
    if (items.some((s) => !SCALAR.test(s))) throw new Refused(`${at}: a list holds plain words only`);
    return items;
  }
  if (!SCALAR.test(v)) throw new Refused(`${at}: a value is one plain word or number`);
  return /^[0-9]+$/.test(v) ? Number(v) : v;
}

function only(o, keys, where) {
  if (typeof o !== 'object' || o === null || Array.isArray(o)) throw new Refused(`${where} must be a map`);
  const extra = Object.keys(o).filter((k) => !keys.includes(k));
  const missing = keys.filter((k) => !Object.hasOwn(o, k));
  if (extra.length > 0) throw new Refused(`${where}: unknown key ${extra.join(', ')}`);
  if (missing.length > 0) throw new Refused(`${where}: missing ${missing.join(', ')}`);
}

function int(v, lo, hi, where) {
  if (!Number.isSafeInteger(v) || v < lo || v > hi) throw new Refused(`${where} must be a whole number ${lo}-${hi}`);
  return v;
}

function pin(o, where) {
  only(o, ['version', 'sha256'], where);
  if (typeof o.version !== 'string' || !/^[0-9]+\.[0-9]+\.[0-9]+$/.test(o.version)) {
    throw new Refused(`${where}.version must be x.y.z`);
  }
  if (typeof o.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(o.sha256)) {
    throw new Refused(`${where}.sha256 must be 64 lowercase hex digits`);
  }
  return { version: o.version, sha256: o.sha256 };
}

/** The validated settings of runners.yaml (throws `Refused`). */
export function readRunners(text) {
  const r = parseRunnersYaml(text);
  only(r, ['slots', 'labels', 'runner', 'node', 'base'], 'runners.yaml');
  if (!Array.isArray(r.slots) || r.slots.length === 0)
    throw new Refused('slots must be a non-empty list of slot numbers');
  if (r.slots.length > MAX_SLOTS) throw new Refused(`at most ${MAX_SLOTS} slots`);
  const slots = r.slots.map((n) => int(/^[1-9][0-9]*$/.test(n) ? Number(n) : Number.NaN, 1, 99, 'a slot number'));
  if (new Set(slots).size !== slots.length) throw new Refused('slot numbers are repeated');
  const labels = r.labels;
  if (!Array.isArray(labels) || labels.length === 0) throw new Refused('labels must be a non-empty list');
  for (const l of labels) {
    if (typeof l !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(l))
      throw new Refused(`label ${l} is not a runner label`);
  }
  if (new Set(labels).size !== labels.length) throw new Refused('labels are repeated');
  only(r.base, ['cpus', 'memoryGiB', 'diskGiB'], 'base');
  return {
    slots,
    labels,
    runner: pin(r.runner, 'runner'),
    node: pin(r.node, 'node'),
    base: {
      cpus: int(r.base.cpus, 1, 16, 'base.cpus'),
      memoryGiB: int(r.base.memoryGiB, 1, 64, 'base.memoryGiB'),
      diskGiB: int(r.base.diskGiB, 20, 1000, 'base.diskGiB'),
    },
  };
}

/** What the base VM was built from: written beside it by `ci-local.sh base` or `stamp-base`, compared by `check`. */
export function pinsStamp(r) {
  return (
    `runner=${r.runner.version}@${r.runner.sha256} node=${r.node.version}@${r.node.sha256} ` +
    `cpus=${r.base.cpus} memoryGiB=${r.base.memoryGiB} diskGiB=${r.base.diskGiB}\n`
  );
}

/** base.yaml with the size from runners.yaml; base.yaml itself must not set it. */
export function renderBaseYaml(r, base) {
  if (/^(cpus|memory|disk):/m.test(base)) throw new Refused('base.yaml sets cpus, memory or disk: runners.yaml does');
  const body = base.endsWith('\n') ? base : `${base}\n`;
  return `${body}# From runners.yaml base (ci-local.sh renders these).\ncpus: ${r.base.cpus}\nmemory: ${r.base.memoryGiB}GiB\ndisk: ${r.base.diskGiB}GiB\n`;
}

const xml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** What a slot agent must say (the fields check compares); everything else in the file is free. */
export function agentSpec(r, n, checkout, home) {
  return {
    label: `com.asf.ci-slot-${n}`,
    script: join(checkout, 'core', 'scripts', 'ci-local', 'ci-local.sh'),
    slot: String(n),
    log: join(home, '.local', 'share', 'asf-ci', `slot-${n}.log`),
    labels: r.labels.join(','),
  };
}

/** The launchd agent of slot `n`: `ci-local.sh slot <n>` of the checkout, kept alive, throttled 60 s. */
export function renderPlist(r, n, checkout, home) {
  const a = agentSpec(r, n, checkout, home);
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<!-- Rendered by core/scripts/ci-local/ci-local.sh apply from runners.yaml; ci-local.sh check compares it. -->
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${a.label}</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>${xml(a.script)}</string>
    <string>slot</string>
    <string>${a.slot}</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>${AGENT_PATH}</string>
    <key>ASF_CI_LABELS</key>
    <string>${xml(a.labels)}</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>${THROTTLE_SECONDS}</integer>
  <key>StandardOutPath</key>
  <string>${xml(a.log)}</string>
  <key>StandardErrorPath</key>
  <string>${xml(a.log)}</string>
</dict>
</plist>
`;
}

const unxml = (s) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');

/**
 * An XML property list (what launchd agents are written as): dict, array, string, integer, true,
 * false. Throws on anything else (a binary plist, real, data, date), so check reports it as unreadable.
 */
export function parsePlist(text) {
  const body = text
    .replace(/<\?xml[^>]*\?>/, '')
    .replace(/<!DOCTYPE[^>]*>/, '')
    .replace(/<!--[\s\S]*?-->/g, '');
  const tokens = body.match(/<[^>]+>|[^<]+/g) ?? [];
  let i = 0;
  const next = () => {
    while (i < tokens.length && /^\s*$/.test(tokens[i])) i++;
    return tokens[i++];
  };
  const text_ = (tag) => {
    let out = '';
    while (i < tokens.length && tokens[i] !== `</${tag}>`) out += tokens[i++];
    if (tokens[i++] !== `</${tag}>`) throw new Error(`unclosed <${tag}>`);
    return unxml(out);
  };
  const value = (t) => {
    if (t === '<true/>') return true;
    if (t === '<false/>') return false;
    if (t === '<string/>') return '';
    if (t === '<string>') return text_('string');
    if (t === '<integer>') {
      const v = text_('integer').trim();
      if (!/^-?[0-9]+$/.test(v)) throw new Error('bad integer');
      return Number(v);
    }
    if (t === '<array/>') return [];
    if (t === '<array>') {
      const out = [];
      for (let u = next(); u !== '</array>'; u = next()) {
        if (u === undefined) throw new Error('unclosed <array>');
        out.push(value(u));
      }
      return out;
    }
    if (t === '<dict/>') return {};
    if (t === '<dict>') {
      const out = {};
      for (let u = next(); u !== '</dict>'; u = next()) {
        if (u !== '<key>') throw new Error('a dict holds key and value pairs');
        out[text_('key')] = value(next());
      }
      return out;
    }
    throw new Error(`unsupported plist element ${t}`);
  };
  if (next() !== '<plist version="1.0">') throw new Error('not an XML property list');
  const v = value(next());
  if (next() !== '</plist>') throw new Error('trailing content');
  return v;
}

/**
 * How an agent file differs from what runners.yaml asks of slot `n`, as short reasons; empty: the
 * same agent. Compared: the label, the program (`ci-local.sh slot <n>` of the checkout, run directly
 * or through a bash), kept alive, throttled 60 s, the log path and the labels it registers (its
 * ASF_CI_LABELS, else asf-ci). Not compared: PATH and any other key.
 */
export function agentDifferences(r, n, text, checkout, home) {
  let p;
  try {
    p = parsePlist(text);
  } catch (e) {
    return [`it is not a readable XML property list (${e instanceof Error ? e.message : 'unreadable'})`];
  }
  if (typeof p !== 'object' || p === null || Array.isArray(p)) return ['it is not a property list dict'];
  const a = agentSpec(r, n, checkout, home);
  const out = [];
  if (p.Label !== a.label) out.push(`Label is not ${a.label}`);
  const args = Array.isArray(p.ProgramArguments) ? [...p.ProgramArguments] : [];
  if (args.length === 4 && typeof args[0] === 'string' && /(^|\/)bash$/.test(args[0])) args.shift();
  if (JSON.stringify(args) !== JSON.stringify([a.script, 'slot', a.slot])) {
    out.push(`ProgramArguments is not ${a.script} slot ${a.slot}`);
  }
  if (p.KeepAlive === undefined || p.KeepAlive === false) out.push('KeepAlive is off');
  if (p.ThrottleInterval !== THROTTLE_SECONDS) out.push(`ThrottleInterval is not ${THROTTLE_SECONDS}`);
  if (p.StandardOutPath !== a.log || p.StandardErrorPath !== a.log) out.push(`the log is not ${a.log}`);
  const env =
    typeof p.EnvironmentVariables === 'object' && p.EnvironmentVariables !== null ? p.EnvironmentVariables : {};
  const registers =
    typeof env.ASF_CI_LABELS === 'string' && env.ASF_CI_LABELS !== '' ? env.ASF_CI_LABELS : DEFAULT_LABELS;
  if (registers !== a.labels) out.push(`it registers labels ${registers}, not ${a.labels}`);
  return out;
}

/**
 * `launchctl list` output: a `PID Status Label` header, then one job per line, tab-separated (`-`
 * for a job that is not running). Returns the com.asf.ci-slot-<digits> jobs only, label matched
 * whole (`com.asf.ci-slot-1.old` is another job, never a slot's).
 */
export function parseLaunchctlList(text) {
  const jobs = [];
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, '');
    if (line.trim() === '') continue;
    const cols = line.includes('\t') ? line.split('\t') : line.trim().split(/\s+/);
    if (cols.length < 3) continue;
    const [pid, status, ...rest] = cols;
    const label = rest.join('\t').trim();
    const m = SLOT_LABEL.exec(label);
    if (!m) continue;
    jobs.push({ label, suffix: m[1], running: /^[0-9]+$/.test(pid), status: status.trim() });
  }
  return jobs;
}

const wanted = (r) => new Set(r.slots.map(String));

/** Loaded slot agents (`com.asf.ci-slot-<digits>`) whose number runners.yaml does not have (`01` is not `1`). */
export function extraLabels(r, launchctlList) {
  const w = wanted(r);
  return parseLaunchctlList(launchctlList)
    .filter((j) => !w.has(j.suffix))
    .map((j) => j.label);
}

/** Agent files `com.asf.ci-slot-<digits>.plist` whose number runners.yaml does not have; other files are left alone. */
export function extraPlists(r, agentsDir) {
  const w = wanted(r);
  const files = existsSync(agentsDir) ? readdirSync(agentsDir) : [];
  return files
    .filter((f) => {
      const m = /^com\.asf\.ci-slot-([0-9]+)\.plist$/.exec(f);
      return m !== null && !w.has(m[1]);
    })
    .sort();
}

/** Job VMs (`asf-ci-<n>-<time>`, cloned by `ci-local.sh slot <n>`) of slots runners.yaml does not have. */
export function strayVms(r, limaList) {
  const w = wanted(r);
  return limaList
    .split('\n')
    .map((s) => s.trim())
    .filter((vm) => {
      const m = /^asf-ci-([0-9]+)-[0-9]+$/.exec(vm);
      return m !== null && !w.has(m[1]);
    });
}

/** Every difference between runners.yaml and what the Mac has, one line each; empty: no drift. */
export function driftOf(r, live) {
  const out = [];
  const jobs = parseLaunchctlList(live.launchctlList);
  for (const n of r.slots) {
    const label = `com.asf.ci-slot-${n}`;
    const file = join(live.agentsDir, `${label}.plist`);
    if (!existsSync(file)) out.push(`slot ${n}: ${label}.plist is missing`);
    else {
      for (const d of agentDifferences(r, n, readFileSync(file, 'utf8'), live.checkout, live.home)) {
        out.push(`slot ${n}: ${label}.plist: ${d}`);
      }
    }
    const job = jobs.find((j) => j.label === label);
    if (!job) out.push(`slot ${n}: ${label} is not loaded`);
    else if (!job.running) out.push(`slot ${n}: ${label} is loaded but not running (last exit status ${job.status})`);
  }
  const has = `runners.yaml has slots ${r.slots.join(', ')}`;
  for (const l of extraLabels(r, live.launchctlList)) out.push(`${l} is loaded, but ${has}`);
  for (const f of extraPlists(r, live.agentsDir)) out.push(`${f} exists, but ${has}`);
  for (const vm of strayVms(r, live.limaList))
    out.push(`the job VM ${vm} belongs to a slot runners.yaml does not have`);
  const vms = live.limaList.split('\n').map((s) => s.trim());
  if (!vms.includes('asf-ci-base')) out.push('the base VM asf-ci-base is missing');
  else if (live.stamp === null) {
    out.push('asf-ci-base has no pin stamp (built before runners.yaml): ci-local.sh stamp-base, or apply to rebuild');
  } else if (live.stamp !== pinsStamp(r)) out.push('asf-ci-base was built from other pins or size: ci-local.sh apply');
  return out;
}

function main(argv) {
  const [cmd, ...rest] = argv;
  const read = (f) => readFileSync(f, 'utf8');
  const need = (n, what) => {
    if (rest.length < n || rest.slice(0, n).some((x) => !x)) throw new Refused(`${cmd} needs ${what}`);
  };
  const slotOf = (r, raw) => {
    const n = Number(raw);
    if (!r.slots.includes(n) || String(n) !== raw) throw new Refused(`slot ${raw} is not in runners.yaml`);
    return n;
  };
  switch (cmd) {
    case 'env': {
      need(1, '<runners.yaml>');
      const r = readRunners(read(rest[0]));
      process.stdout.write(
        [
          `SLOTS=${r.slots.join(' ')}`,
          `LABELS=${r.labels.join(',')}`,
          `RUNNER_VERSION=${r.runner.version}`,
          `RUNNER_SHA256=${r.runner.sha256}`,
          `NODE_VERSION=${r.node.version}`,
          `NODE_SHA256=${r.node.sha256}`,
          '',
        ].join('\n'),
      );
      return 0;
    }
    case 'stamp':
      need(1, '<runners.yaml>');
      process.stdout.write(pinsStamp(readRunners(read(rest[0]))));
      return 0;
    case 'base-yaml':
      need(2, '<runners.yaml> <base.yaml>');
      process.stdout.write(renderBaseYaml(readRunners(read(rest[0])), read(rest[1])));
      return 0;
    case 'plist': {
      need(4, '<runners.yaml> <n> <checkout> <home>');
      const r = readRunners(read(rest[0]));
      process.stdout.write(renderPlist(r, slotOf(r, rest[1]), rest[2], rest[3]));
      return 0;
    }
    case 'same-agent': {
      need(5, '<runners.yaml> <n> <plist> <checkout> <home>');
      const r = readRunners(read(rest[0]));
      return agentDifferences(r, slotOf(r, rest[1]), read(rest[2]), rest[3], rest[4]).length === 0 ? 0 : 1;
    }
    case 'slot-labels':
      need(1, '<launchctl-list>');
      for (const j of parseLaunchctlList(read(rest[0]))) process.stdout.write(`${j.label}\n`);
      return 0;
    case 'extra-labels':
      need(2, '<runners.yaml> <launchctl-list>');
      for (const l of extraLabels(readRunners(read(rest[0])), read(rest[1]))) process.stdout.write(`${l}\n`);
      return 0;
    case 'extra-plists':
      need(2, '<runners.yaml> <agents-dir>');
      for (const f of extraPlists(readRunners(read(rest[0])), rest[1])) process.stdout.write(`${f}\n`);
      return 0;
    case 'stray-vms':
      need(2, '<runners.yaml> <lima-list>');
      for (const vm of strayVms(readRunners(read(rest[0])), read(rest[1]))) process.stdout.write(`${vm}\n`);
      return 0;
    case 'check': {
      const { values, positionals } = parseArgs({
        args: rest,
        allowPositionals: true,
        options: {
          'launchctl-list': { type: 'string' },
          'lima-list': { type: 'string' },
          'agents-dir': { type: 'string' },
          stamp: { type: 'string' },
          checkout: { type: 'string' },
          home: { type: 'string' },
        },
      });
      for (const k of ['launchctl-list', 'lima-list', 'agents-dir', 'stamp', 'checkout', 'home']) {
        if (values[k] === undefined) throw new Refused(`check needs --${k}`);
      }
      const r = readRunners(read(positionals[0]));
      const drift = driftOf(r, {
        launchctlList: read(values['launchctl-list']),
        limaList: read(values['lima-list']),
        agentsDir: values['agents-dir'],
        stamp: existsSync(values.stamp) ? read(values.stamp) : null,
        checkout: values.checkout,
        home: values.home,
      });
      for (const d of drift) process.stdout.write(`drift: ${d}\n`);
      if (drift.length > 0) return 1;
      process.stdout.write(`ci-local: no drift (slots ${r.slots.join(', ')})\n`);
      return 0;
    }
    default:
      process.stderr.write(
        'usage: runners.mjs env|stamp|base-yaml|plist|same-agent|slot-labels|extra-labels|extra-plists|stray-vms|check ...\n',
      );
      return 2;
  }
}

// Run as a command (not imported). Through realpath: a temporary folder may be reached through a link.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(resolve(process.argv[1]))).href) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`runners.mjs: ${e instanceof Refused ? e.message : e instanceof Error ? e.message : e}\n`);
    process.exitCode = 2;
  }
}
