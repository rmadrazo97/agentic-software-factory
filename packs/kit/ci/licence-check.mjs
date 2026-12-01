#!/usr/bin/env node
// licence-check: applies `.github/licence-policy.yml` to a ScanCode package scan (compliance
// "Licence and snippet checks"; plan-v0.8 3.7). Client-owned; the workflow reads this file and the
// policy from the pull request's base, so a pull request cannot change its own judge.
//
//   node licence-check.mjs <policy.yml> <scancode.json>
//
// Red when any scanned package declares a licence outside `allow`, declares none, or the policy or
// the scan cannot be read, or the scan found no package at all (a wrong scan path is not green).
// A package listed under `exceptions` by its purl passes: a person decided it. Results go to the
// job summary only; the job's token is read-only. No dependency but Node.
//
// Licence expressions are ScanCode keys (`mit`, `apache-2.0`, `bsd-new`, ...). `a OR b` passes
// when one side passes, `a AND b` when both do; `a WITH b` passes only when the policy lists that
// exact pair.

import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export class PolicyError extends Error {}

const KEY_RE = /^[a-z0-9][a-z0-9.+_-]*(?: with [a-z0-9][a-z0-9.+_-]*)?$/;
const PURL_RE = /^pkg:[a-z0-9.+-]+\/[^\s]+$/;

/** The policy, from a strict subset of YAML: two lists of plain or quoted strings. */
export function parsePolicy(text) {
  const policy = { allow: new Set(), exceptions: new Set() };
  let list = null;
  for (const [i, raw] of text.replace(/\r\n/g, '\n').split('\n').entries()) {
    const line = raw.replace(/\s+$/, '');
    if (line === '' || /^\s*#/.test(line)) continue;
    const top = /^(allow|exceptions):(?: \[\])?$/.exec(line);
    if (top) {
      list = top[1];
      continue;
    }
    const item = /^ {2}- (?:"([^"]*)"|'([^']*)'|([^\s"'#][^#]*?))$/.exec(line);
    if (!item || list === null) throw new PolicyError(`line ${i + 1} is not part of the policy format`);
    const value = (item[1] ?? item[2] ?? item[3]).trim();
    if (list === 'allow') {
      const key = value.toLowerCase().replace(/\s+/g, ' ');
      if (!KEY_RE.test(key)) throw new PolicyError(`line ${i + 1}: not a licence key`);
      policy.allow.add(key);
    } else {
      if (!PURL_RE.test(value)) throw new PolicyError(`line ${i + 1}: an exception is a package URL`);
      policy.exceptions.add(value);
    }
  }
  if (policy.allow.size === 0) throw new PolicyError('the policy allows no licence');
  return policy;
}

function tokenize(expr) {
  return expr
    .replace(/\(/g, ' ( ')
    .replace(/\)/g, ' ) ')
    .trim()
    .split(/\s+/)
    .filter((t) => t !== '');
}

/** True when the expression passes the allow list; false for anything unparsable. */
export function allowed(expression, allow) {
  if (typeof expression !== 'string' || expression.trim() === '') return false;
  const toks = tokenize(expression.toLowerCase());
  let pos = 0;
  const peek = () => toks[pos];
  const fail = () => {
    throw new PolicyError('expression');
  };
  const primary = () => {
    const t = toks[pos++];
    if (t === undefined || t === ')' || t === 'and' || t === 'or' || t === 'with') fail();
    if (t === '(') {
      const v = or();
      if (toks[pos++] !== ')') fail();
      return v;
    }
    if (peek() === 'with') {
      pos++;
      const ex = toks[pos++];
      if (ex === undefined || ['(', ')', 'and', 'or', 'with'].includes(ex)) fail();
      return allow.has(`${t} with ${ex}`);
    }
    return allow.has(t);
  };
  const and = () => {
    let v = primary();
    while (peek() === 'and') {
      pos++;
      v = primary() && v;
    }
    return v;
  };
  const or = () => {
    let v = and();
    while (peek() === 'or') {
      pos++;
      v = and() || v;
    }
    return v;
  };
  try {
    const v = or();
    return pos === toks.length && v;
  } catch (e) {
    if (e instanceof PolicyError) return false;
    throw e;
  }
}

/** The verdict over a ScanCode JSON scan (`--package`): `{ok, checked, failures: [{id, expression}]}`. */
export function judge(scan, policy) {
  if (!scan || typeof scan !== 'object' || !Array.isArray(scan.packages))
    throw new PolicyError('the scan has no packages list');
  if (scan.packages.length === 0) throw new PolicyError('the scan found no package: check the scan path');
  const failures = [];
  for (const p of scan.packages) {
    const purl = typeof p?.purl === 'string' ? p.purl : null;
    const id = purl ?? (Array.isArray(p?.datafile_paths) ? String(p.datafile_paths[0]) : 'a package with no purl');
    if (purl !== null && policy.exceptions.has(purl)) continue;
    const expression = typeof p?.declared_license_expression === 'string' ? p.declared_license_expression : null;
    if (expression === null || !allowed(expression, policy.allow)) failures.push({ id, expression });
  }
  failures.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { ok: failures.length === 0, checked: scan.packages.length, failures };
}

const cell = (s) =>
  `\`${String(s)
    .replace(/[`|\n\r]/g, '?')
    .slice(0, 200)}\``;

function main() {
  const [policyPath, scanPath] = process.argv.slice(2);
  let lines;
  let ok = false;
  try {
    const verdict = judge(JSON.parse(readFileSync(scanPath, 'utf8')), parsePolicy(readFileSync(policyPath, 'utf8')));
    ok = verdict.ok;
    lines = [
      `${verdict.checked} packages checked; ${verdict.failures.length} outside the policy.`,
      ...(verdict.failures.length === 0
        ? []
        : [
            '',
            '| Package | Declared licence |',
            '|---|---|',
            ...verdict.failures.map(
              (f) => `| ${cell(f.id)} | ${f.expression === null ? 'none' : cell(f.expression)} |`,
            ),
          ]),
    ];
  } catch (e) {
    lines = [`licence-check could not decide: ${e instanceof PolicyError ? e.message : 'unreadable input'}`];
  }
  for (const l of lines) console.log(l);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## licence-check\n\n${lines.join('\n')}\n`);
  if (!ok) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
