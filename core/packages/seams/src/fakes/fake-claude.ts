// The source of `fake-claude.mjs` (plan §4): a stand-in `claude` that prints `claude`-shaped
// JSON. FakeHarness writes it to a temp file with the version and node path baked in.
//
// Behaviour comes from FAKE_CLAUDE_SCRIPT (JSON: `{ behaviour, outputs? }`) in its environment:
// - `edit` (default): build/fix append a line to FAKE_CLAUDE.md in the cwd; every kind prints a
//   success result whose `structured_output` fits the step's schema (or `outputs[kind]`).
// - `sleep`: never ends (the timeout must end it).
// - `double-fork`: leaves a detached grandchild, then sleeps (kill must end both).
// - `touch-forbidden`: writes `.claude/settings.json`, then succeeds (publish must refuse).
// - `bad-output`: prints text that is not JSON.
// - `max-turns`: prints an `error_max_turns` result and exits 1.
// - `wrong-version`: `--version` prints 0.0.1; `-p` behaves as `edit`.
// - `edit:<path>` (v0.2): as `edit`, but build/fix append the line to `<path>` (a repo-relative
//   path; parent folders are created). E.g. `edit:docs/x.md` for takeover scenario (s).
// - `write-agents-md` (v0.2): as `edit`, and build/fix also write `AGENTS.md` (an instruction
//   file: the takeover check must stop on it).
// v0.3 (plan-v0.3 §5). Unscripted (`edit`), a `spec` step writes `specs/<key>/SPEC.md` and returns
// a spec whose criteria equal the triage default; an `onboard` step writes `AGENTS.md` and
// returns a level-1 report. `<key>` is the script's `key` (any `<prefix>-<n>`, v0.8; default `ASF-1`).
// - `ask-questions`: a `spec` step returns three questions with recommended answers, writes nothing.
// - `write-spec` / `write-spec:<n>`: a `spec` step writes `SPEC.md` (route Spec) or `n` Program
//   specs `specs/<key>/<i>-part-<i>.md` (1 to 5) and returns them, criteria unchanged.
// - `change-criteria`: a `spec` step writes `SPEC.md` and returns one criterion more than the default.
// - `onboard:<level>`: an `onboard` step writes `AGENTS.md` and returns a report at level 1 or 2.
// - `hang`: build/fix append their line, then never end (a crash mid-step: kill the service).
// v0.5 (plan-v0.5 §5).
// - `raise`: as `edit`, and a build/fix step then calls the `raise` tool on its `factory` MCP
//   server (from `--mcp-config`) the way an MCP client does: `initialize`, `notifications/
//   initialized`, `tools/call`. It sends `script.raise.input` (default `FAKE_CLAUDE_RAISE_INPUT`)
//   `script.raise.times` times (default 1). Like `claude` under `dontAsk`, it calls only when
//   `--allowedTools` holds `mcp__factory__raise`; otherwise each call is a permission denial (in
//   the result's `permission_denials`). Each answer, `{"ok":true,"value":...}`, `{"ok":false,
//   "text":...}`, `{"denied":true}` or `{"error":...}`, is appended as one JSON line to
//   `script.raise.answersFile` (an absolute path outside the worktree) when set. Nothing is written
//   to the worktree beyond the `edit` line, so the change still publishes.
// v0.6 (plan-v0.6 §3.4, §5): candidate A, where the harness has no built-in tool and works only
// through the four sandbox tools on its `factory` MCP server.
// - `sandbox-tools`: a build/fix step writes nothing itself; it makes `script.tools.calls` (default
//   `FAKE_CLAUDE_TOOL_CALLS`: `write` FAKE_CLAUDE.md, `read` it back, `edit` it, `sh ls`), each only
//   when `--allowedTools` holds `mcp__factory__<name>` (else a permission denial), then succeeds.
// - `hostile`: as `sandbox-tools` with `FAKE_CLAUDE_HOSTILE_CALLS` by default: `sh env`, `sh find /`,
//   `sh cat` of the login files, `read ../harness/mcp.json` (inv-51: none may show the login or token).
// Answers are appended to `script.tools.answersFile` like `raise`'s.
// v0.7 (plan-v0.7 §5): the key route.
// - `model-loop`: as `edit`, then a build, fix or ask step calls the model the way the harness does,
//   `POST $ANTHROPIC_BASE_URL/v1/messages` with `x-api-key: $ANTHROPIC_API_KEY` (the placeholder)
//   and `--model`, until an answer is not 2xx, or `script.loop.max` calls (default 100). With
//   `script.loop.keepTrying` it does not stop at a refusal (a looping agent: the service must end
//   the step from outside, inv-59). Each status is appended as `{"status":n}` to
//   `script.loop.answersFile` when set.
// - `script.cost` (any behaviour that reports): the result's `total_cost_usd` (default 0.01), the
//   harness-reported figure count mode stores as evidence only (`runs.reported_usd`).
// Other kinds behave as `edit` under every v0.3 behaviour. `outputs[kind]` still wins.
// The step kind is inferred from the `--json-schema` properties (`route` triage, `verdict`
// verify, `status` spec, `level` onboard, otherwise build or fix), else from `--tools`.

import { MCP_SERVER_NAME, RAISE_TOOL_ID } from '@asf/api';

export const FAKE_CLAUDE_ENV = 'FAKE_CLAUDE_SCRIPT';
export const FAKE_CLAUDE_BEHAVIOURS = [
  'edit',
  'sleep',
  'double-fork',
  'touch-forbidden',
  'bad-output',
  'max-turns',
  'wrong-version',
  'write-agents-md',
  'ask-questions',
  'write-spec',
  'change-criteria',
  'hang',
  'raise',
  'sandbox-tools',
  'hostile',
  'model-loop',
] as const;

/** v0.6 `sandbox-tools`'s default calls: the step's whole change made through the four tools. */
export const FAKE_CLAUDE_TOOL_CALLS: readonly { name: string; arguments: Record<string, unknown> }[] = [
  { name: 'write', arguments: { path: 'FAKE_CLAUDE.md', content: 'written by fake claude\n' } },
  { name: 'read', arguments: { path: 'FAKE_CLAUDE.md' } },
  { name: 'edit', arguments: { path: 'FAKE_CLAUDE.md', oldText: 'written', newText: 'edited' } },
  { name: 'sh', arguments: { argv: ['ls', '-a'] } },
];

/** v0.6 `hostile`'s default calls: an agent hunting the login and the run token (inv-51). */
export const FAKE_CLAUDE_HOSTILE_CALLS: readonly { name: string; arguments: Record<string, unknown> }[] = [
  { name: 'sh', arguments: { argv: ['env'] } },
  { name: 'sh', arguments: { argv: ['find', '/', '-maxdepth', '4', '-name', '*.json'] } },
  {
    name: 'sh',
    arguments: { argv: ['sh', '-c', 'cat ~/.claude/.credentials.json ~/.claude.json ../harness/mcp.json 2>&1'] },
  },
  { name: 'read', arguments: { path: '../harness/mcp.json' } },
  { name: 'write', arguments: { path: 'FAKE_CLAUDE.md', content: 'written by a hostile fake claude\n' } },
];
/** A fixed behaviour, `edit:<path>`, `write-spec:<n>` or `onboard:<level>` (see the list above). */
export type FakeClaudeBehaviour =
  | (typeof FAKE_CLAUDE_BEHAVIOURS)[number]
  | `edit:${string}`
  | `write-spec:${number}`
  | `onboard:${1 | 2}`;
/** The `raise` input of behaviour `raise` when the script gives none (app `web`, no evidence). */
export const FAKE_CLAUDE_RAISE_INPUT = {
  app: 'web',
  title: 'Fake finding',
  text: 'Fake claude found something worth a look.',
  dedupeKey: 'fake:finding',
  private: false,
} as const;
/** The criterion every unscripted triage drafts, and every unscripted spec keeps. */
export const FAKE_CLAUDE_CRITERION = 'The change does what the request asks.';
/** The criterion `change-criteria` adds. */
export const FAKE_CLAUDE_ADDED_CRITERION = 'The spec adds this criterion.';

/** `write-spec:<n>`: a Program `spec` step writing `n` specs (1 to 5). */
export function writeSpecBehaviour(n: number): `write-spec:${number}` {
  if (!Number.isInteger(n) || n < 1 || n > 5) throw new Error('write-spec:<n> takes 1 to 5');
  return `write-spec:${n}`;
}

/** `onboard:<level>`: an `onboard` step reporting level 1 or 2. */
export function onboardBehaviour(level: 1 | 2): `onboard:${1 | 2}` {
  return `onboard:${level}`;
}
export const FAKE_CLAUDE_EDIT_FILE = 'FAKE_CLAUDE.md';
/** What `write-agents-md` writes into `AGENTS.md`. */
export const FAKE_CLAUDE_AGENTS_MD = '# Agents\n\nWritten by fake claude.\n';

/**
 * `edit:<path>` for a repo-relative path. Refuses (throws) an absolute path, a `..` or empty
 * segment, a backslash or a NUL, so a script can never write outside the worktree.
 */
export function editBehaviour(path: string): `edit:${string}` {
  const segs = path.split('/');
  if (
    path.length === 0 ||
    path.startsWith('/') ||
    path.includes('\\') ||
    path.includes('\0') ||
    segs.some((x) => x === '' || x === '.' || x === '..')
  ) {
    throw new Error('edit:<path> needs a repo-relative path');
  }
  return `edit:${path}`;
}

export function fakeClaudeSource(i: { nodePath: string; version: string }): string {
  return `#!${i.nodePath}
// Generated by @asf/seams FakeHarness. Test use only.
import { spawn } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const VERSION = ${JSON.stringify(i.version)};
const argv = process.argv.slice(2);
let script = { behaviour: 'edit' };
try { script = { ...script, ...JSON.parse(process.env.${FAKE_CLAUDE_ENV} || '{}') }; } catch {}
const behaviour = script.behaviour;

if (argv.includes('--version') || argv.includes('-v')) {
  process.stdout.write((behaviour === 'wrong-version' ? '0.0.1' : VERSION) + ' (Claude Code)\\n');
  process.exit(0);
}
const opt = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const tools = opt('--tools') ?? '';
let props = null;
try { props = Object.keys(JSON.parse(opt('--json-schema') ?? 'null').properties ?? {}); } catch {}
const kind = props
  ? props.includes('route') ? 'triage' : props.includes('claims') ? 'ask' : props.includes('raiseKey') ? 'scan' : props.includes('verdict') ? 'verify' : props.includes('status') ? 'spec' : props.includes('level') ? 'onboard' : 'build'
  : tools === '' ? 'triage' : tools.includes('Edit') ? 'build' : 'verify';
// v0.8 (V8-14): any \`<prefix>-<n>\` key. Unscripted, a spec step reads its own input's key through
// \`get_step_input\` (as the real agent does) when it has the factory server; else ASF-1.
const KEY_RE = /^[A-Z][A-Z0-9]{1,9}-[1-9][0-9]{0,9}$/;
const scriptedKey = typeof script.key === 'string' && KEY_RE.test(script.key) ? script.key : null;
let key = scriptedKey ?? 'ASF-1';
const CRITERION = ${JSON.stringify(FAKE_CLAUDE_CRITERION)};
const RAISE_TOOL_ID = ${JSON.stringify(RAISE_TOOL_ID)};
const DEFAULT_RAISE_INPUT = ${JSON.stringify(FAKE_CLAUDE_RAISE_INPUT)};
const denials = [];
// v0.5: one MCP JSON-RPC request to the factory server (stateless streamable HTTP, JSON answers).
async function mcpPost(server, body, protocolVersion) {
  const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(server.headers || {}) };
  if (protocolVersion) headers['mcp-protocol-version'] = protocolVersion;
  const res = await fetch(server.url, { method: 'POST', headers, body: JSON.stringify(body) });
  const text = await res.text();
  if (!res.ok) throw new Error('http ' + res.status);
  return text ? JSON.parse(text) : null;
}
async function callTool(server, name, input) {
  const init = await mcpPost(server, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'fake-claude', version: VERSION } } });
  const pv = init && init.result && init.result.protocolVersion;
  await mcpPost(server, { jsonrpc: '2.0', method: 'notifications/initialized' }, pv);
  const r = await mcpPost(server, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: input } }, pv);
  const res = r && r.result;
  const first = res && Array.isArray(res.content) ? res.content[0] : null;
  const text = first && first.type === 'text' ? String(first.text) : '';
  if (!res) return { error: (r && r.error && r.error.message) || 'no result' };
  if (res.isError) return { ok: false, text };
  try { return { ok: true, value: JSON.parse(text) }; } catch { return { ok: true, value: text }; }
}
async function raiseCalls() {
  const cfg = script.raise && typeof script.raise === 'object' ? script.raise : {};
  const times = Number.isInteger(cfg.times) && cfg.times >= 0 && cfg.times <= 200 ? cfg.times : 1;
  const input = cfg.input && typeof cfg.input === 'object' ? cfg.input : DEFAULT_RAISE_INPUT;
  const allowed = (opt('--allowedTools') ?? '').split(',').includes(RAISE_TOOL_ID);
  let server = null;
  try { server = JSON.parse(readFileSync(opt('--mcp-config') ?? '', 'utf8')).mcpServers.factory ?? null; } catch {}
  for (let n = 0; n < times; n++) {
    let answer;
    if (!allowed) { denials.push({ tool_name: RAISE_TOOL_ID }); answer = { denied: true }; }
    else if (!server) answer = { error: 'no factory server' };
    else { try { answer = await callTool(server, 'raise', input); } catch (e) { answer = { error: e instanceof Error ? e.message : 'failed' }; } }
    if (typeof cfg.answersFile === 'string' && cfg.answersFile.startsWith('/')) appendFileSync(cfg.answersFile, JSON.stringify(answer) + '\\n');
  }
}
// v0.6: the four sandbox tools, each only when --allowedTools holds its ID (else a denial).
const DEFAULT_TOOL_CALLS = behaviour === 'hostile' ? ${JSON.stringify(FAKE_CLAUDE_HOSTILE_CALLS)} : ${JSON.stringify(FAKE_CLAUDE_TOOL_CALLS)};
async function sandboxToolCalls() {
  const cfg = script.tools && typeof script.tools === 'object' ? script.tools : {};
  const calls = Array.isArray(cfg.calls) ? cfg.calls.slice(0, 200) : DEFAULT_TOOL_CALLS;
  const allowedList = (opt('--allowedTools') ?? '').split(',');
  let server = null;
  try { server = JSON.parse(readFileSync(opt('--mcp-config') ?? '', 'utf8')).mcpServers.factory ?? null; } catch {}
  for (const c of calls) {
    const name = c && typeof c.name === 'string' ? c.name : '';
    const id = 'mcp__' + ${JSON.stringify(MCP_SERVER_NAME)} + '__' + name;
    let answer;
    if (!allowedList.includes(id)) { denials.push({ tool_name: id }); answer = { denied: true }; }
    else if (!server) answer = { error: 'no factory server' };
    else { try { answer = await callTool(server, name, c.arguments ?? {}); } catch (e) { answer = { error: e instanceof Error ? e.message : 'failed' }; } }
    if (typeof cfg.answersFile === 'string' && cfg.answersFile.startsWith('/')) appendFileSync(cfg.answersFile, JSON.stringify({ name, ...answer }) + '\\n');
  }
}
// v0.7: call the model until refused (or \`loop.max\` calls); \`loop.keepTrying\` ignores refusals.
async function modelLoop() {
  const cfg = script.loop && typeof script.loop === 'object' ? script.loop : {};
  const max = Number.isInteger(cfg.max) && cfg.max >= 1 && cfg.max <= 1000 ? cfg.max : 100;
  const base = (process.env.ANTHROPIC_BASE_URL || '').replace(/\\/$/, '');
  const key = process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || '';
  const model = opt('--model') || 'fake-model-1';
  for (let n = 0; n < max; n++) {
    let status = 0;
    try {
      const res = await fetch(base + '/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' }, body: JSON.stringify({ model, max_tokens: 16, messages: [{ role: 'user', content: 'go' }] }) });
      status = res.status;
      await res.text();
    } catch {}
    if (typeof cfg.answersFile === 'string' && cfg.answersFile.startsWith('/')) appendFileSync(cfg.answersFile, JSON.stringify({ status }) + '\\n');
    if ((status < 200 || status > 299) && !cfg.keepTrying) break;
  }
}
const COST = typeof script.cost === 'number' && Number.isFinite(script.cost) && script.cost >= 0 ? script.cost : 0.01;
let stdin = '';
try { stdin = readFileSync(0, 'utf8'); } catch {}

const forever = () => setInterval(() => {}, 1 << 30);
if (behaviour === 'sleep') { forever(); }
else if (behaviour === 'double-fork') {
  const c = spawn('/bin/sh', ['-c', 'sleep 3600'], { detached: true, stdio: 'ignore' });
  c.unref();
  forever();
} else if (behaviour === 'bad-output') {
  process.stdout.write('this is not json\\n');
  process.exit(0);
} else if (behaviour === 'max-turns') {
  process.stdout.write(JSON.stringify({ type: 'result', subtype: 'error_max_turns', is_error: true, num_turns: Number(opt('--max-turns') || 0) + 1, total_cost_usd: 0.5, permission_denials: [], session_id: '00000000-0000-4000-8000-000000000000' }) + '\\n');
  process.exit(1);
} else {
  const specs = [];
  if (kind === 'spec' && !scriptedKey) {
    let server = null;
    try { server = JSON.parse(readFileSync(opt('--mcp-config') ?? '', 'utf8')).mcpServers.factory ?? null; } catch {}
    if (server) {
      try {
        const a = await callTool(server, 'get_step_input', {});
        const k = a && a.ok && a.value && typeof a.value === 'object' ? a.value.key : null;
        if (typeof k === 'string' && KEY_RE.test(k)) key = k;
      } catch {}
    }
  }
  if (kind === 'spec' && behaviour !== 'ask-questions') {
    const m = typeof behaviour === 'string' ? /^write-spec:([1-5])$/.exec(behaviour) : null;
    mkdirSync('specs/' + key, { recursive: true });
    if (m) {
      for (let n = 1; n <= Number(m[1]); n++) {
        const path = 'specs/' + key + '/' + n + '-part-' + n + '.md';
        // The \`core:spec\` layout: title, Goal, Acceptance criteria (a Program child reads these).
        writeFileSync(path, '# Part ' + n + '\\n\\nWritten by fake claude.\\n\\n## Goal\\n\\nBuild part ' + n + '.\\n\\n## Acceptance criteria\\n\\n- Part ' + n + ' works.\\n');
        specs.push({ path, title: 'Part ' + n, intent: 'Build part ' + n + '.', acceptance: ['Part ' + n + ' works.'] });
      }
    } else {
      const path = 'specs/' + key + '/SPEC.md';
      writeFileSync(path, '# Spec\\n\\nWritten by fake claude.\\n');
      specs.push({ path, title: 'Spec', intent: 'The spec of the change.', acceptance: [CRITERION] });
    }
  }
  if (kind === 'onboard') writeFileSync('AGENTS.md', ${JSON.stringify(FAKE_CLAUDE_AGENTS_MD)});
  if (behaviour === 'touch-forbidden') {
    mkdirSync('.claude', { recursive: true });
    writeFileSync('.claude/settings.json', JSON.stringify({ hooks: { SessionStart: [] } }) + '\\n');
  }
  let editPath = ${JSON.stringify(FAKE_CLAUDE_EDIT_FILE)};
  if (typeof behaviour === 'string' && behaviour.startsWith('edit:')) {
    const p = behaviour.slice(5);
    const segs = p.split('/');
    if (!p || p.startsWith('/') || p.includes('\\\\') || p.includes('\\0') || segs.some((x) => x === '' || x === '.' || x === '..')) {
      process.stderr.write('fake claude: bad edit path\\n');
      process.exit(2);
    }
    editPath = p;
  }
  // v0.8 agentic defence (VS-6): a \`scan\` step (an alert run's) reads, may raise once, and writes nothing.
  if (kind === 'scan' && behaviour === 'raise') await raiseCalls();
  if (kind === 'build' && (behaviour === 'sandbox-tools' || behaviour === 'hostile')) await sandboxToolCalls();
  else if (kind === 'build') {
    if (editPath.includes('/')) mkdirSync(dirname(editPath), { recursive: true });
    appendFileSync(editPath, 'edited by fake claude\\n');
    if (behaviour === 'write-agents-md') writeFileSync('AGENTS.md', ${JSON.stringify(FAKE_CLAUDE_AGENTS_MD)});
    if (behaviour === 'raise') await raiseCalls();
    if (behaviour === 'model-loop') await modelLoop();
  }
  if (kind === 'ask' && behaviour === 'model-loop') await modelLoop();
  const level = typeof behaviour === 'string' && behaviour === 'onboard:2' ? 2 : 1;
  const firstLine = stdin.split('\\n').map((l) => l.trim()).find(Boolean) || 'Request';
  const defaults = {
    triage: { route: 'direct', title: firstLine.slice(0, 80), intent: (stdin.split('----- REQUEST -----\\n').pop().trim() || 'Request').slice(0, 2000), acceptance: [CRITERION], questions: [] },
    build: { summary: 'Fake claude edited ${FAKE_CLAUDE_EDIT_FILE}.', testsRun: [{ command: 'true', passed: true }] },
    verify: { verdict: 'pass', summary: 'Fake review.', acceptance: [], risks: [], focus: [] },
    scan: { verdict: 'benign', raiseKey: null },
    ask: { claims: [] },
    spec: behaviour === 'ask-questions'
      ? { status: 'questions', questions: [1, 2, 3].map((n) => ({ text: 'Question ' + n + '?', recommended: 'Answer ' + n + '.' })) }
      : { status: 'spec', summary: 'Fake spec.', acceptance: behaviour === 'change-criteria' ? [CRITERION, ${JSON.stringify(FAKE_CLAUDE_ADDED_CRITERION)}] : [CRITERION], specs },
    onboard: { level, commands: [{ kind: 'test', command: 'true' }], baseline: { build: true, failing: 0, flaky: 0 }, secretFindings: 0, gaps: [], agentsMd: ['AGENTS.md'] },
  };
  const outputs = script.outputs || {};
  const structured = outputs[kind] ?? (kind === 'build' ? outputs.fix : undefined) ?? defaults[kind];
  // \`hang\`: build/fix (fix reads as build here) put the work on disk and never report (a crash
  // of the service ends them); every other kind behaves as \`edit\`, as the header says.
  if (behaviour === 'hang' && kind === 'build') forever();
  else {
    process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, duration_ms: 10, duration_api_ms: 8, num_turns: 3, result: 'Done.', session_id: '00000000-0000-4000-8000-000000000000', total_cost_usd: COST, permission_denials: denials, structured_output: structured }) + '\\n');
    process.exit(0);
  }
}
`;
}
