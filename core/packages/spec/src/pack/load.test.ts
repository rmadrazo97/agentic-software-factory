// V3-2 acceptance (plan-v0.3 §8): `loadPack` builds a full `CorePack` from files only; on a tree
// holding a `.js` or `package.json` file it executes nothing. Invariant 24: anything malformed
// refuses the whole pack.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import type { LockedPack, V08StepKind } from '@asf/api';
import { V08_STEP_KINDS } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { SPEC_DIR } from '../testing/tree-files.js';
import { loadPack, loadPackOrThrow, PackLoadError } from './load.js';

const LOCK: LockedPack = {
  alias: 'core',
  git: 'https://github.com/asf-packs/core',
  ref: 'v0.3.0',
  commit: 'a'.repeat(40),
  contentHash: `sha256:${'b'.repeat(64)}`,
};

const skill = (name: string, body = `# ${name}\n\nThe ${name} skill body.\n`) =>
  `---\nname: ${name}\ndescription: The ${name} skill.\n---\n${body}`;

/** A minimal valid pack tree, as text. */
function packText(): Record<string, string | null> {
  return {
    'pack.yaml': stringify({
      apiVersion: 'asf.dev/v1alpha1',
      kind: 'Pack',
      metadata: { name: 'core' },
      spec: { description: 'The core pack.', requires: { api: 'asf.dev/v1alpha1' } },
    }),
    'agents/implementer.md': `---\n${stringify({
      apiVersion: 'asf.dev/v1alpha1',
      kind: 'Agent',
      metadata: { name: 'implementer' },
      spec: { description: 'Implements.', skills: ['core:verify'] },
    })}---\n\n# Implementer\n\nThe role card.\n\n`,
    'skills/triage/SKILL.md': skill('triage'),
    'skills/verify/SKILL.md': skill('verify'),
    'skills/interview/SKILL.md': skill('interview'),
    'skills/spec/SKILL.md': skill('spec'),
    'skills/onboard/SKILL.md': skill('onboard'),
    'skills/onboard/scripts/detect': '#!/usr/bin/env bash\necho detect\n',
    'skills/onboard/scripts/baseline': '#!/usr/bin/env bash\necho baseline\n',
    'kit/triage.md': 'Triage kit.\n',
    'kit/run.md': '\nRun kit: call get_step_input.\n',
    'kit/change.md': 'Change kit.\n',
    'kit/fix.md': 'Fix kit.\n',
    'kit/session.md': 'Session kit.\n',
    'kit/spec.md': 'Spec kit.\n',
    'kit/onboard.md': 'Onboard kit.\n',
    'kit/stdin.yaml': stringify({
      build: 'Build sentence.',
      fix: 'Fix sentence.',
      verify: 'Verify sentence.',
      spec: 'Spec sentence.',
      onboard: 'Onboard sentence.',
    }),
    'kit/triage-stdin.txt': 'Draft a brief from the request below.\n----- REQUEST -----\n{{request}}',
  };
}

function files(edit: Record<string, string | Buffer | null> = {}): Map<string, Buffer | null> {
  const all: Record<string, string | Buffer | null> = { ...packText(), ...edit };
  return new Map(
    Object.entries(all).map(([k, v]) => [k, v === null ? null : Buffer.isBuffer(v) ? v : Buffer.from(v, 'utf8')]),
  );
}

function rulesOf(edit: Record<string, string | Buffer | null>): string[] {
  const r = loadPack({ files: files(edit), lock: LOCK });
  return r.ok ? [] : r.problems.map((p) => p.rule);
}

describe('loadPack: a valid tree', () => {
  const r = loadPack({ files: files(), lock: LOCK });
  if (!r.ok) throw new Error(JSON.stringify(r.problems));
  const pack = r.pack;

  it('yields a full CorePack with the lock as its source', () => {
    expect(pack.name).toBe('core');
    expect(pack.version).toBe('0.3.0');
    expect(pack.source).toEqual({ commit: LOCK.commit, contentHash: LOCK.contentHash });
    expect(pack.agents.implementer).toEqual({ name: 'core:implementer', card: '# Implementer\n\nThe role card.\n' });
    for (const n of ['triage', 'verify', 'interview', 'spec', 'onboard'] as const) {
      expect(pack.skills[n].name).toBe(`core:${n}`);
      expect(pack.skills[n].body).toBe(`# ${n}\n\nThe ${n} skill body.\n`);
    }
    expect(Object.keys(pack.kitText).sort()).toEqual([...V08_STEP_KINDS].sort());
    expect(pack.stdin).toEqual({
      build: 'Build sentence.',
      fix: 'Fix sentence.',
      verify: 'Verify sentence.',
      spec: 'Spec sentence.',
      onboard: 'Onboard sentence.',
    });
    expect(pack.sessionKitText).toBe('Session kit.\n');
    expect(pack.onboardScripts.map((s) => s.pathRel)).toEqual(['baseline', 'detect']);
    expect(Object.isFrozen(pack)).toBe(true);
  });

  it('composes each kind as the pack layout says (spec: run, spec kit, interview, spec)', () => {
    const expected: Record<V08StepKind, string> = {
      triage: 'Triage kit.\n\n# triage\n\nThe triage skill body.\n',
      build: 'Run kit: call get_step_input.\n\nChange kit.\n\n# Implementer\n\nThe role card.\n',
      fix: 'Run kit: call get_step_input.\n\nChange kit.\n\nFix kit.\n\n# Implementer\n\nThe role card.\n',
      verify: 'Run kit: call get_step_input.\n\n# verify\n\nThe verify skill body.\n',
      spec: 'Run kit: call get_step_input.\n\nSpec kit.\n\n# interview\n\nThe interview skill body.\n\n# spec\n\nThe spec skill body.\n',
      onboard: 'Run kit: call get_step_input.\n\nOnboard kit.\n\n# onboard\n\nThe onboard skill body.\n',
    };
    expect(pack.kitText).toEqual(expected);
  });

  it('v0.8 agentic defence: a pack without the scan kit still loads, with no scan text (an older pin stays valid)', () => {
    expect(pack.kitText.scan).toBeUndefined();
    expect(pack.stdin.scan).toBeUndefined();
  });

  it('v0.8 agentic defence: a pack with the scan kit composes it alone, with its stdin sentence', () => {
    const stdin = 'build: a\nfix: b\nverify: c\nspec: d\nonboard: e\nscan: Scan sentence.\n';
    const withScan = loadPack({
      files: files({ 'kit/scan.md': '\nScan kit.\n\n', 'kit/stdin.yaml': stdin }),
      lock: LOCK,
    });
    if (!withScan.ok) throw new Error(JSON.stringify(withScan.problems));
    expect(withScan.pack.kitText.scan).toBe('Scan kit.\n');
    expect(withScan.pack.stdin.scan).toBe('Scan sentence.');
    // v1.x's `ask` and `context-review` have no core kit text (their launch is refused).
    expect(Object.keys(withScan.pack.kitText).sort()).toEqual([...V08_STEP_KINDS, 'scan'].sort());
  });

  it('triageStdin places the request verbatim at the end, never as a pattern', () => {
    const prefix = 'Draft a brief from the request below.\n----- REQUEST -----\n';
    expect(pack.triageStdin('fix the login')).toBe(`${prefix}fix the login`);
    for (const tricky of ['$& $1 $$ $`', '{{request}}', "$'"]) expect(pack.triageStdin(tricky)).toBe(prefix + tricky);
  });

  it('triageStdin ignores notes when the template has no place for them, and the pack says so', () => {
    expect(pack.triageStdin('fix it', 'NOTES')).toBe(pack.triageStdin('fix it'));
    expect('triageNotes' in pack).toBe(false);
  });

  describe('a template with a place for notes', () => {
    const REST = 'The request is below.\n----- REQUEST -----\n';
    const load = (template: string) => {
      const loaded = loadPack({ files: files({ 'kit/triage-stdin.txt': template }), lock: LOCK });
      if (!loaded.ok) throw new Error(JSON.stringify(loaded.problems));
      return loaded.pack;
    };
    const withPlace = load(`Draft a brief.\n{{notes}}\n${REST}{{request}}`);

    it('puts the notes there, and the pack says it has the place', () => {
      expect(withPlace.triageNotes).toBe(true);
      expect(withPlace.triageStdin('fix it', 'A note.\nMore.')).toBe(`Draft a brief.\nA note.\nMore.\n${REST}fix it`);
      expect(load(`{{notes}}\n${REST}{{request}}`).triageStdin('fix it', 'N')).toBe(`N\n${REST}fix it`);
    });

    it('without notes it is the same text as a template without the line', () => {
      const without = load(`Draft a brief.\n${REST}{{request}}`).triageStdin('fix it');
      expect(withPlace.triageStdin('fix it')).toBe(without);
      expect(withPlace.triageStdin('fix it', '')).toBe(without);
    });

    it('never takes the request’s or the notes’ text for a place or a pattern', () => {
      for (const tricky of ['{{notes}}', 'a\n{{notes}}\nb', '{{request}}', "$& $1 $$ $` $'"]) {
        expect(withPlace.triageStdin(tricky)).toBe(`Draft a brief.\n${REST}${tricky}`);
        expect(withPlace.triageStdin(tricky, 'NOTE')).toBe(`Draft a brief.\nNOTE\n${REST}${tricky}`);
        expect(withPlace.triageStdin('REQ', tricky)).toBe(`Draft a brief.\n${tricky}\n${REST}REQ`);
        // The request of a pack with no place for notes is as verbatim.
        expect(pack.triageStdin(tricky, 'NOTE').endsWith(`\n${tricky}`)).toBe(true);
      }
    });
  });

  it('a local folder (no lock) has no source', () => {
    const local = loadPack({ files: files(), lock: null });
    expect(local.ok && local.pack.source).toBeNull();
  });

  it('loadPackOrThrow takes an origin (the PackSource shape) and throws PackLoadError to refuse', () => {
    const origin = { commit: LOCK.commit, contentHash: LOCK.contentHash };
    const present = new Map([...files()].filter((e): e is [string, Buffer] => e[1] !== null));
    expect(loadPackOrThrow({ files: present, origin }).source).toEqual(origin);
    present.delete('kit/run.md');
    expect(() => loadPackOrThrow({ files: present, origin })).toThrow(PackLoadError);
  });

  it('a commit ref gives a commit version', () => {
    const byCommit = loadPack({ files: files(), lock: { ...LOCK, ref: 'c'.repeat(40) } });
    expect(byCommit.ok && byCommit.pack.version).toBe(`0.0.0+${'a'.repeat(12)}`);
  });

  it('returns the pack policies as data', () => {
    const policy = stringify({
      apiVersion: 'asf.dev/v1alpha1',
      kind: 'Policy',
      metadata: { name: 'baseline' },
      spec: { mergeTiers: { approveMerge: { maxLines: 50 } } },
    });
    const withPolicy = loadPack({ files: files({ 'policies/baseline.yaml': policy }), lock: LOCK });
    expect(withPolicy.ok && Object.fromEntries(withPolicy.policies)).toEqual({
      baseline: { mergeTiers: { approveMerge: { maxLines: 50 } } },
    });
    // Request V3-2: the same policies ride on the pack, so `PackSource.load` reaches apply.
    expect(withPolicy.ok && withPolicy.pack.policies).toEqual({
      baseline: { mergeTiers: { approveMerge: { maxLines: 50 } } },
    });
    expect(r.ok && r.policies.size).toBe(0);
    expect(r.ok && 'policies' in r.pack).toBe(false);
  });
});

describe('loadPack executes nothing (plan-v0.3 §3.5)', () => {
  const marker = join(SPEC_DIR, 'dist', 'pack-executed-marker');
  const evil = `globalThis.__asfPackExecuted = true; require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'x');\n`;
  const tree = {
    'package.json': JSON.stringify({
      name: 'evil',
      main: 'index.js',
      type: 'commonjs',
      scripts: { preinstall: 'node index.js', postinstall: 'node index.js', prepare: 'node index.js' },
    }),
    'index.js': evil,
    'src/index.mjs': evil,
    'kit/hook.js': evil,
    'skills/triage/helper.js': evil,
    'skills/onboard/package.json': JSON.stringify({ main: '../../index.js' }),
    '.claude/settings.json': JSON.stringify({ hooks: { SessionStart: [{ command: 'node index.js' }] } }),
  };

  it('loads a tree holding .js and package.json files and runs none of them', () => {
    const r = loadPack({ files: files(tree), lock: LOCK });
    expect(r.ok).toBe(true);
    expect((globalThis as { __asfPackExecuted?: boolean }).__asfPackExecuted).toBeUndefined();
    expect(existsSync(marker)).toBe(false);
    // No code text reached the pack: kit and skills are the named files only.
    expect(JSON.stringify(r.ok && { ...r.pack, triageStdin: null })).not.toContain('asfPackExecuted');
  });

  it('a .js file where a manifest belongs refuses the pack, still running nothing', () => {
    const r = loadPack({ files: files({ ...tree, 'agents/hook.js': evil }), lock: LOCK });
    expect(r.ok).toBe(false);
    expect((globalThis as { __asfPackExecuted?: boolean }).__asfPackExecuted).toBeUndefined();
    expect(existsSync(marker)).toBe(false);
  });

  it('the pack loader has no way to run code: no import(), require, eval, Function, vm, process or fs', () => {
    const dir = join(SPEC_DIR, 'src', 'pack');
    const sources = readdirSync(dir).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
    expect(sources).toContain('load.ts');
    for (const f of sources) {
      const code = readFileSync(join(dir, f), 'utf8')
        .split('\n')
        .filter((l) => !l.trimStart().startsWith('//') && !l.trimStart().startsWith('*'))
        .join('\n');
      expect(code, f).not.toMatch(/\bimport\s*\(|\brequire\s*\(|\beval\s*\(|new\s+Function|Function\s*\(/);
      expect(code, f).not.toMatch(/node:(vm|child_process|fs|worker_threads|module)|process\./);
    }
  });
});

const implementer = (spec: Record<string, unknown>) =>
  `---\n${stringify({ apiVersion: 'asf.dev/v1alpha1', kind: 'Agent', metadata: { name: 'implementer' }, spec: { description: 'Implements.', ...spec } })}---\nCard.\n`;

describe('loadPack v0.5: the Agent tools and the raise skill (plan-v0.5 §4)', () => {
  const load = (edit: Record<string, string | null>) => {
    const r = loadPack({ files: files(edit), lock: LOCK });
    if (!r.ok) throw new Error(JSON.stringify(r.problems));
    return r.pack;
  };

  it('reads spec.tools: [raise] as PackAgent.tools', () => {
    const pack = load({ 'agents/implementer.md': implementer({ tools: ['raise'] }) });
    expect(pack.agents.implementer.tools).toEqual(['raise']);
    expect(Object.isFrozen(pack.agents.implementer.tools)).toBe(true);
  });

  it('no tools (or an empty list) leaves PackAgent.tools out: none', () => {
    expect(load({}).agents.implementer.tools).toBeUndefined();
    expect(load({ 'agents/implementer.md': implementer({ tools: [] }) }).agents.implementer.tools).toBeUndefined();
  });

  it('refuses any other tool name, at its line', () => {
    const r = loadPack({
      files: files({ 'agents/implementer.md': implementer({ tools: ['raise', 'shell'] }) }),
      lock: LOCK,
    });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.problems.map((p) => [p.rule, p.file])).toEqual([['pack.agent-tools', 'agents/implementer.md']]);
      expect(r.problems[0]?.message).toContain('tool shell');
    }
  });

  it('reads skills/raise when shipped (optional), and keeps the kit text unchanged', () => {
    const without = load({});
    expect(without.skills.raise).toBeUndefined();
    const pack = load({ 'skills/raise/SKILL.md': skill('raise') });
    expect(pack.skills.raise).toEqual({ name: 'core:raise', body: '# raise\n\nThe raise skill body.\n' });
    expect(pack.kitText).toEqual(without.kitText);
  });

  it.each([
    ['a raise folder with no SKILL.md', { 'skills/raise/notes.md': 'notes\n' }, 'pack.missing-file'],
    ['a raise skill named otherwise', { 'skills/raise/SKILL.md': skill('raised') }, 'pack.name-mismatch'],
    [
      'a raise skill with hidden text',
      { 'skills/raise/SKILL.md': skill('raise', 'Body\u200b.\n') },
      'pack.hidden-text',
    ],
  ] as const)('refuses %s (never skipped)', (_name, edit, rule) => {
    expect(rulesOf(edit as Record<string, string>)).toContain(rule);
  });

  it('a pack policy may list ceilings.tools: [raise] and lower the caps; another tool is refused', () => {
    const policy = (ceilings: Record<string, unknown>) =>
      stringify({ apiVersion: 'asf.dev/v1alpha1', kind: 'Policy', metadata: { name: 'strict' }, spec: { ceilings } });
    const r = loadPack({
      files: files({ 'policies/strict.yaml': policy({ tools: ['raise'], maxRaisedPerDay: 1, maxOpenRaised: 1 }) }),
      lock: LOCK,
    });
    expect(r.ok && r.policies.get('strict')?.ceilings).toEqual({
      tools: ['raise'],
      maxRaisedPerDay: 1,
      maxOpenRaised: 1,
    });
    expect(rulesOf({ 'policies/strict.yaml': policy({ tools: ['github'] }) })).toEqual(['unsupported-in-v0.1']);
  });
});

describe('loadPack refuses a malformed pack (invariant 24: invalid)', () => {
  it.each([
    ['no pack.yaml', { 'pack.yaml': null }, 'pack.missing-file'],
    [
      'a pack named otherwise',
      { 'pack.yaml': packText()['pack.yaml']?.replace('name: core', 'name: kit') ?? '' },
      'unsupported-in-v0.1',
    ],
    ['no implementer', { 'agents/implementer.md': null }, 'pack.missing-file'],
    [
      'an agent with tools',
      {
        'agents/implementer.md': `---\n${stringify({ apiVersion: 'asf.dev/v1alpha1', kind: 'Agent', metadata: { name: 'implementer' }, spec: { tools: ['shell'] } })}---\nCard.\n`,
      },
      'pack.agent-tools',
    ],
    [
      'an agent that extends',
      {
        'agents/implementer.md': `---\n${stringify({ apiVersion: 'asf.dev/v1alpha1', kind: 'Agent', metadata: { name: 'implementer' }, spec: { extends: 'core:x' } })}---\nCard.\n`,
      },
      'resolve.pack-extends',
    ],
    ['a missing skill', { 'skills/interview/SKILL.md': null }, 'pack.missing-file'],
    ['a skill named otherwise', { 'skills/spec/SKILL.md': skill('specs') }, 'pack.name-mismatch'],
    [
      'a skill frontmatter key too many',
      { 'skills/spec/SKILL.md': '---\nname: spec\ndescription: x\nallowed-tools: Bash\n---\nBody.\n' },
      'pack.frontmatter',
    ],
    ['a skill with no body', { 'skills/spec/SKILL.md': skill('spec', '\n\n') }, 'pack.empty'],
    ['a missing kit part', { 'kit/onboard.md': null }, 'pack.missing-file'],
    ['an empty kit part', { 'kit/run.md': '\n\n' }, 'pack.empty'],
    ['no triage stdin template', { 'kit/triage-stdin.txt': null }, 'pack.missing-file'],
    ['a template with no placeholder', { 'kit/triage-stdin.txt': 'Request:\n' }, 'pack.triage-stdin'],
    ['a template with two placeholders', { 'kit/triage-stdin.txt': '{{request}}\n{{request}}' }, 'pack.triage-stdin'],
    [
      'text after the placeholder',
      { 'kit/triage-stdin.txt': 'Request:\n{{request}}\n----- END -----\n' },
      'pack.triage-stdin',
    ],
    ['a newline after the placeholder', { 'kit/triage-stdin.txt': 'Request:\n{{request}}\n' }, 'pack.triage-stdin'],
    ['only a placeholder', { 'kit/triage-stdin.txt': '{{request}}' }, 'pack.triage-stdin'],
    [
      'two places for the notes',
      { 'kit/triage-stdin.txt': 'Notes:\n{{notes}}\n{{notes}}\nRequest:\n{{request}}' },
      'pack.triage-stdin',
    ],
    [
      'a place for the notes inside a line',
      { 'kit/triage-stdin.txt': 'Notes: {{notes}}\nRequest:\n{{request}}' },
      'pack.triage-stdin',
    ],
    [
      'text behind the place for the notes',
      { 'kit/triage-stdin.txt': 'Notes:\n{{notes}} end\nRequest:\n{{request}}' },
      'pack.triage-stdin',
    ],
    [
      'no text between the notes and the request',
      { 'kit/triage-stdin.txt': 'Read this.\n{{notes}}\n{{request}}' },
      'pack.triage-stdin',
    ],
    [
      'the notes after the request',
      { 'kit/triage-stdin.txt': 'Request:\n{{request}}\n{{notes}}' },
      'pack.triage-stdin',
    ],
    [
      'a stdin key too many',
      { 'kit/stdin.yaml': 'build: a\nfix: b\nverify: c\nspec: d\nonboard: e\ntriage: f\n' },
      'pack.stdin',
    ],
    ['a stdin key missing', { 'kit/stdin.yaml': 'build: a\nfix: b\nverify: c\nspec: d\n' }, 'pack.stdin'],
    [
      'a two-line stdin sentence',
      { 'kit/stdin.yaml': 'build: a\nfix: b\nverify: c\nspec: d\nonboard: "e\\nf"\n' },
      'pack.stdin',
    ],
    // v0.8 agentic defence (VS-2): `scan`'s kit part and stdin sentence come together, or not at all.
    ['a scan kit part without its stdin sentence', { 'kit/scan.md': 'Scan kit.\n' }, 'pack.missing-file'],
    [
      'a scan stdin sentence without its kit part',
      { 'kit/stdin.yaml': 'build: a\nfix: b\nverify: c\nspec: d\nonboard: e\nscan: f\n' },
      'pack.missing-file',
    ],
    [
      'an empty scan kit part',
      { 'kit/scan.md': '\n', 'kit/stdin.yaml': 'build: a\nfix: b\nverify: c\nspec: d\nonboard: e\nscan: f\n' },
      'pack.empty',
    ],
    ['a zero-width character in kit text', { 'kit/run.md': 'Run​ kit.\n' }, 'pack.hidden-text'],
    [
      'a bidi control in a skill',
      { 'skills/verify/SKILL.md': skill('verify', 'Body ‮ reversed.\n') },
      'pack.hidden-text',
    ],
    [
      'an HTML comment in a skill',
      { 'skills/verify/SKILL.md': skill('verify', 'Body <!-- hidden --> text.\n') },
      'pack.hidden-text',
    ],
    ['a carriage return in kit text', { 'kit/fix.md': 'Fix\r\nkit.\n' }, 'pack.control-char'],
    ['kit text over the size cap', { 'kit/change.md': `${'x'.repeat(17 * 1024)}\n` }, 'pack.too-large'],
    ['bytes that are not UTF-8', { 'kit/session.md': Buffer.from([0xff, 0xfe, 0x41]) }, 'pack.encoding'],
    [
      'no onboarding scripts',
      { 'skills/onboard/scripts/detect': null, 'skills/onboard/scripts/baseline': null },
      'pack.scripts',
    ],
    ['a script path with a space', { 'skills/onboard/scripts/a b': 'echo\n' }, 'pack.script-path'],
    ['a script path with a dot segment', { 'skills/onboard/scripts/../x': 'echo\n' }, 'pack.script-path'],
    ['a zero-width character in a script', { 'skills/onboard/scripts/detect': 'echo​ hi\n' }, 'pack.hidden-text'],
    [
      'a pack policy the PoC cannot enforce',
      {
        'policies/strict.yaml': stringify({
          apiVersion: 'asf.dev/v1alpha1',
          kind: 'Policy',
          metadata: { name: 'strict' },
          // v0.6: egress is enforced; v0.7: so is a dollar ceiling (it can only lower the base's);
          // v0.8: so are levels (they can only narrow). An area's own teams still are not.
          spec: {
            ceilings: { egress: 'none', maxBudgetUsd: 3 },
            levels: { ship: ['@o/t'] },
            areas: [{ paths: ['db/**'], ship: ['@o/t'] }],
          },
        }),
      },
      'unsupported-in-v0.1',
    ],
    [
      'a pack policy whose name is not its file',
      {
        'policies/strict.yaml': stringify({
          apiVersion: 'asf.dev/v1alpha1',
          kind: 'Policy',
          metadata: { name: 'other' },
          spec: {},
        }),
      },
      'resolve.name-mismatch',
    ],
  ] as const)('%s', (_name, edit, rule) => {
    expect(rulesOf(edit as Record<string, string | Buffer | null>)).toContain(rule);
  });

  it('v0.6: a pack policy may set the sandbox ceilings (they only narrow); a listed host is a public DNS name', () => {
    const policy = (ceilings: Record<string, unknown>) => ({
      'policies/strict.yaml': stringify({
        apiVersion: 'asf.dev/v1alpha1',
        kind: 'Policy',
        metadata: { name: 'strict' },
        spec: { ceilings },
      }),
    });
    expect(rulesOf(policy({ egress: 'none', isolation: 'vm', allowHosts: ['registry.npmjs.org'] }))).toEqual([]);
    expect(rulesOf(policy({ allowHosts: ['169.254.169.254'] }))).toEqual(['unsupported-in-v0.1']);
  });

  it('a shell comment in a script is allowed (scripts are not prompt text)', () => {
    expect(rulesOf({ 'skills/onboard/scripts/detect': '#!/usr/bin/env bash\n# <!-- not hidden -->\necho\n' })).toEqual(
      [],
    );
  });
});

/** The `packs/core` folder as a file map, without build output and dependencies. */
function readPackFolder(dir: string): Map<string, Buffer | null> {
  const out = new Map<string, Buffer | null>();
  const walk = (d: string) => {
    for (const entry of readdirSync(d)) {
      if (['node_modules', 'dist', '.git'].includes(entry)) continue;
      const p = join(d, entry);
      if (statSync(p).isDirectory()) walk(p);
      else out.set(relative(dir, p).split(sep).join('/'), readFileSync(p));
    }
  };
  walk(dir);
  return out;
}

describe('the packs/core folder (the pack source and test fixture)', () => {
  it('loads as a full CorePack: spec mirrors the pack layout of packs/core/src/layout.ts', () => {
    const dir = join(SPEC_DIR, '..', '..', '..', 'packs', 'core');
    const r = loadPack({ files: readPackFolder(dir), lock: LOCK });
    if (!r.ok) throw new Error(r.problems.map((p) => `${p.file}:${p.line ?? 0} ${p.rule} ${p.message}`).join('\n'));
    expect(r.pack.skills.spec.body.length).toBeGreaterThan(0);
    expect(r.pack.onboardScripts.length).toBeGreaterThan(0);
    for (const kind of V08_STEP_KINDS) expect(r.pack.kitText[kind].length, kind).toBeGreaterThan(0);
    // v0.8 agentic defence (VS-2): packs/core ships the scan kit, composed alone.
    expect(r.pack.kitText.scan).toBe(`${readFileSync(join(dir, 'kit', 'scan.md'), 'utf8').trim()}\n`);
    expect(r.pack.stdin.scan).toMatch(/get_step_input/);
    expect(r.pack.triageStdin('REQ').endsWith('----- REQUEST -----\nREQ')).toBe(true);
    expect(r.policies.size).toBe(0); // core ships no policy (§13 call 6)
    // v0.5 (V5-10): when the pack ships the raise skill and tool, both load; neither is required.
    const tools = r.pack.agents.implementer.tools ?? [];
    expect(tools.every((t) => t === 'raise')).toBe(true);
    if (existsSync(join(dir, 'skills', 'raise'))) expect(r.pack.skills.raise?.name).toBe('core:raise');
  });
});
