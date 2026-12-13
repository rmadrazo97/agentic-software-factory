import { describe, expect, it } from 'vitest';
import { contextScope, isFixedContextFile, targetRefusal } from './targets.js';

describe('targetRefusal: shared context files only, never instruction or settings paths', () => {
  it.each([
    ['AGENTS.md', ['']],
    ['services/api/AGENTS.md', ['']],
    ['context/glossary.md', []],
    ['context/system-map.md', []],
    ['context/data/orders.md', ['']],
    ['apps/web/context/data/orders.md', ['apps/web']],
  ])('allows %s', (path, roots) => {
    expect(targetRefusal(path, [], roots)).toBeNull();
  });

  it.each([
    // Instruction files outside the context taxonomy.
    ['CLAUDE.md', 'not-context'],
    ['CLAUDE.local.md', 'not-context'],
    ['AGENTS.override.md', 'not-context'],
    ['apps/web/agents.md', 'not-context'],
    ['README.md', 'not-context'],
    ['docs/context.md', 'not-context'],
    ['context/notes.txt', 'not-context'],
    // A nested `context/` folder that is not an app root.
    ['lib/context/x.md', 'not-context'],
    // Harness, factory and forge settings, and folded look-alikes.
    ['.claude/AGENTS.md', 'forbidden-path'],
    ['.claude/settings.json', 'forbidden-path'],
    ['.mcp.json', 'forbidden-path'],
    ['.factory/factory.yaml', 'forbidden-path'],
    ['.github/AGENTS.md', 'forbidden-path'],
    ['CODEOWNERS', 'forbidden-path'],
    ['.Claude/AGENTS.md', 'forbidden-path'],
    ['.\uff43laude/AGENTS.md', 'forbidden-path'],
    ['.GitHub/AGENTS.md', 'forbidden-path'],
    ['Skills/deploy/AGENTS.md', 'settings-path'],
    ['.codex/AGENTS.md', 'settings-path'],
    ['.cursor/context/x.md', 'settings-path'],
    // Skills and agent definitions change only by a factory-change proposal.
    ['skills/deploy/AGENTS.md', 'settings-path'],
    ['skills/deploy/SKILL.md', 'settings-path'],
    ['packs/core/skills/x/AGENTS.md', 'settings-path'],
    ['packs/core/agents/AGENTS.md', 'settings-path'],
    ['.agents/AGENTS.md', 'settings-path'],
    // Decisions are appended, never edited.
    ['context/decisions/0001-ledger.md', 'decision-record'],
    // The service's own notes, folded look-alikes too.
    ['context/decisions/GH-1-1.md', 'decision-record'],
    ['context/recent/2026-12-13-GH-1.md', 'service-note'],
    ['context/recent/AGENTS.md', 'service-note'],
    ['Context/Recent/AGENTS.md', 'service-note'],
    // Unsafe names.
    ['../AGENTS.md', 'unsafe-path'],
    ['/AGENTS.md', 'unsafe-path'],
    ['a‮/AGENTS.md', 'unsafe-path'],
    ['', 'unsafe-path'],
  ])('refuses %s as %s', (path, why) => {
    expect(targetRefusal(path, [], [''])).toBe(why);
  });

  it('refuses a path under dataBoundaries.deny', () => {
    expect(targetRefusal('context/data/payroll.md', ['context/data/payroll.md'], [''])).toBe('forbidden-path');
    expect(targetRefusal('secret/AGENTS.md', ['secret/**'], [''])).toBe('forbidden-path');
  });
});

describe('contextScope', () => {
  it('is the folder of an AGENTS.md, or the folder holding context/', () => {
    expect(contextScope('AGENTS.md')).toBe('');
    expect(contextScope('a/b/AGENTS.md')).toBe('a/b');
    expect(contextScope('context/glossary.md')).toBe('');
    expect(contextScope('apps/web/context/data/x.md')).toBe('apps/web');
    expect(contextScope('src/main.ts')).toBeNull();
  });

  it('fixed files: at the repo root, and at each app root under MAP (fix round)', () => {
    expect(isFixedContextFile('AGENTS.md', [''])).toBe(true);
    expect(isFixedContextFile('apps/web/AGENTS.md', [''])).toBe(false);
    expect(isFixedContextFile('apps/web/AGENTS.md', ['apps/web'])).toBe(true);
    expect(isFixedContextFile('apps/web/context/glossary.md', ['apps/web', 'apps/api'])).toBe(true);
    expect(isFixedContextFile('apps/web/legacy/AGENTS.md', ['apps/web'])).toBe(false);
  });
});
