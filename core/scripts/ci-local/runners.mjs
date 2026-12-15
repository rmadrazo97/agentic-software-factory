#!/usr/bin/env node
// plan-ofs WP7d (§7.1 row 2, §7.7): reads core/scripts/ci-local/runners.yaml, renders what ci-local.sh
// applies (the base VM's size, one launchd agent per slot) and reports drift from it. No
// dependencies: the file is a strict subset of YAML (the keys below, one value per line), and
// anything else is refused. ci-local.sh is the only caller; it runs launchctl and limactl and passes
// their output here as files, so this script reads no live state itself.
//   runners.mjs env <runners.yaml>                          KEY=value lines for ci-local.sh
//   runners.mjs base-yaml <runners.yaml> <base.yaml>         base.yaml with cpus, memory and disk
//   runners.mjs plist <runners.yaml> <n> <script> <home> <node-dir>   the launchd agent of slot <n>
//   runners.mjs slot-labels <launchctl-list>                 the loaded com.asf.ci-slot-* labels
//   runners.mjs stray-vms <runners.yaml> <lima-list>         job VMs of slots runners.yaml does not have
//   runners.mjs check <runners.yaml> --launchctl-list <f> --lima-list <f> --agents-dir <d>
//                     --stamp <f> --script <path> --home <dir> --node-dir <dir>
// Exit 0: done (check: no drift). Exit 1: drift. Exit 2: usage, or runners.yaml refused.
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

export const LABEL_PREFIX = 'com.asf.ci-slot-';
/** The PATH a slot agent runs with, after the folder of the node that ran apply: Homebrew (limactl, gh), the system's. */
export const AGENT_PATH = '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin';
const MAX_SLOTS = 8;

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
  const labels = r.labels;
  if (!Array.isArray(labels) || labels.length === 0) throw new Refused('labels must be a non-empty list');
  for (const l of labels) {
    if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(l)) throw new Refused(`label ${l} is not a runner label`);
  }
  if (new Set(labels).size !== labels.length) throw new Refused('labels are repeated');
  only(r.base, ['cpus', 'memoryGiB', 'diskGiB'], 'base');
  return {
    slots: int(r.slots, 1, MAX_SLOTS, 'slots'),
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

/** What the base VM was built from: written beside it by `ci-local.sh base`, compared by `check`. */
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

/** The launchd agent of slot `n`: `ci-local.sh slot <n>`, kept alive, with the labels it registers. */
export function renderPlist(r, n, script, home, nodeDir) {
  const label = `${LABEL_PREFIX}${n}`;
  const log = join(home, 'Library', 'Logs', `asf-ci-slot-${n}.log`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<!-- Rendered by core/scripts/ci-local/ci-local.sh apply from runners.yaml; ci-local.sh check compares it. -->
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${label}</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>${xml(script)}</string>
    <string>slot</string>
    <string>${n}</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>${xml(`${nodeDir}:${AGENT_PATH}`)}</string>
    <key>ASF_CI_LABELS</key>
    <string>${r.labels.join(',')}</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${xml(log)}</string>
  <key>StandardErrorPath</key>
  <string>${xml(log)}</string>
</dict>
</plist>
`;
}

/**
 * `launchctl list` output: a `PID Status Label` header, then one job per line, tab-separated (`-`
 * for a job that is not running). Returns the com.asf.ci-slot-* jobs only, label matched whole.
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
    if (pid === 'PID' && label === 'Label') continue;
    if (!label.startsWith(LABEL_PREFIX)) continue;
    jobs.push({
      label,
      slot: /^[1-9][0-9]*$/.test(label.slice(LABEL_PREFIX.length)) ? Number(label.slice(LABEL_PREFIX.length)) : null,
      running: /^[0-9]+$/.test(pid),
      status: status.trim(),
    });
  }
  return jobs;
}

/** Job VMs (`asf-ci-<n>-<time>`, cloned by `ci-local.sh slot <n>`) of slots runners.yaml does not have. */
export function strayVms(r, limaList) {
  return limaList
    .split('\n')
    .map((s) => s.trim())
    .filter((vm) => {
      const m = /^asf-ci-([0-9]+)-[0-9]+$/.exec(vm);
      return m !== null && !(Number(m[1]) >= 1 && Number(m[1]) <= r.slots);
    });
}

/** Every difference between runners.yaml and what the Mac has, one line each; empty: no drift. */
export function driftOf(r, live) {
  const out = [];
  const jobs = parseLaunchctlList(live.launchctlList);
  const want = new Set(Array.from({ length: r.slots }, (_, i) => i + 1));
  for (const n of want) {
    const label = `${LABEL_PREFIX}${n}`;
    const file = join(live.agentsDir, `${label}.plist`);
    if (!existsSync(file)) out.push(`slot ${n}: ${label}.plist is missing`);
    else if (readFileSync(file, 'utf8') !== renderPlist(r, n, live.script, live.home, live.nodeDir)) {
      out.push(`slot ${n}: ${label}.plist differs from runners.yaml`);
    }
    const job = jobs.find((j) => j.label === label);
    if (!job) out.push(`slot ${n}: ${label} is not loaded`);
    else if (!job.running) out.push(`slot ${n}: ${label} is loaded but not running (last exit status ${job.status})`);
  }
  for (const j of jobs) {
    if (j.slot === null || !want.has(j.slot)) out.push(`${j.label} is loaded, but runners.yaml has ${r.slots} slot(s)`);
  }
  const files = existsSync(live.agentsDir) ? readdirSync(live.agentsDir) : [];
  for (const f of files.sort()) {
    const m = /^com\.asf\.ci-slot-(.+)\.plist$/.exec(f);
    if (!m) continue;
    const n = /^[1-9][0-9]*$/.test(m[1]) ? Number(m[1]) : null;
    if (n === null || !want.has(n)) out.push(`${f} exists, but runners.yaml has ${r.slots} slot(s)`);
  }
  for (const vm of strayVms(r, live.limaList))
    out.push(`the job VM ${vm} belongs to a slot runners.yaml does not have`);
  const vms = live.limaList.split('\n').map((s) => s.trim());
  if (!vms.includes('asf-ci-base')) out.push('the base VM asf-ci-base is missing');
  else if (live.stamp === null) out.push('asf-ci-base has no pin stamp (built before runners.yaml): ci-local.sh apply');
  else if (live.stamp !== pinsStamp(r)) out.push('asf-ci-base was built from other pins or size: ci-local.sh apply');
  return out;
}

function main(argv) {
  const [cmd, ...rest] = argv;
  const read = (f) => readFileSync(f, 'utf8');
  switch (cmd) {
    case 'env': {
      const r = readRunners(read(rest[0]));
      process.stdout.write(
        [
          `SLOTS=${r.slots}`,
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
      process.stdout.write(pinsStamp(readRunners(read(rest[0]))));
      return 0;
    case 'base-yaml':
      process.stdout.write(renderBaseYaml(readRunners(read(rest[0])), read(rest[1])));
      return 0;
    case 'plist': {
      const r = readRunners(read(rest[0]));
      const n = Number(rest[1]);
      if (!Number.isSafeInteger(n) || n < 1 || n > r.slots) throw new Refused(`slot ${rest[1]} is not in runners.yaml`);
      if (!rest[2] || !rest[3] || !rest[4]) throw new Refused('plist needs <script> <home> <node-dir>');
      process.stdout.write(renderPlist(r, n, rest[2], rest[3], rest[4]));
      return 0;
    }
    case 'stray-vms':
      for (const vm of strayVms(readRunners(read(rest[0])), read(rest[1]))) process.stdout.write(`${vm}\n`);
      return 0;
    case 'slot-labels':
      for (const j of parseLaunchctlList(read(rest[0]))) process.stdout.write(`${j.label}\n`);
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
          script: { type: 'string' },
          home: { type: 'string' },
          'node-dir': { type: 'string' },
        },
      });
      for (const k of ['launchctl-list', 'lima-list', 'agents-dir', 'stamp', 'script', 'home', 'node-dir']) {
        if (values[k] === undefined) throw new Refused(`check needs --${k}`);
      }
      const r = readRunners(read(positionals[0]));
      const drift = driftOf(r, {
        launchctlList: read(values['launchctl-list']),
        limaList: read(values['lima-list']),
        agentsDir: values['agents-dir'],
        stamp: existsSync(values.stamp) ? read(values.stamp) : null,
        script: values.script,
        home: values.home,
        nodeDir: values['node-dir'],
      });
      for (const d of drift) process.stdout.write(`drift: ${d}\n`);
      if (drift.length > 0) return 1;
      process.stdout.write(`ci-local: no drift (${r.slots} slot(s))\n`);
      return 0;
    }
    default:
      process.stderr.write('usage: runners.mjs env|stamp|base-yaml|plist|slot-labels|stray-vms|check ...\n');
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
