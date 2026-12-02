// The mount's path rule (ASK-1), as a table: allowlist first, then refusals; case and Unicode
// variants of denied and forbidden paths are refused too.
import { describe, expect, it } from 'vitest';
import { mountRefusal } from './paths.js';

const DENY = ['context/secret/**', 'private'];

describe('mountRefusal', () => {
  it.each([
    ['AGENTS.md', null],
    ['services/api/AGENTS.md', null],
    ['context/glossary.md', null],
    ['context/decisions/0001-x.md', null],
    ['context/data/orders.md', null],
    ['context/AGENTS.md', null],
    // never code, never other instruction files
    ['src/index.ts', 'not-context'],
    ['README.md', 'not-context'],
    ['CLAUDE.md', 'not-context'],
    ['AGENTS.override.md', 'not-context'],
    ['agents.md', 'not-context'],
    ['docs/context/x.md', 'not-context'],
    ['src/context/x.md', 'not-context'],
    ['context', 'not-context'],
    // context is Markdown
    ['context/schema.sql', 'not-markdown'],
    ['context/notes.txt', 'not-markdown'],
    ['context/x.MD', 'not-markdown'],
    // not certified context folders
    ['skills/deploy/AGENTS.md', 'not-context'],
    ['packs/x/agents/AGENTS.md', 'not-context'],
    ['node_modules/pkg/AGENTS.md', 'not-context'],
    ['.agents/AGENTS.md', 'not-context'],
    ['.claude/AGENTS.md', 'not-context'],
    ['.github/AGENTS.md', 'not-context'],
    ['Skills/deploy/AGENTS.md', 'not-context'],
    // deny and forbidden classes
    ['context/secret/plan.md', 'denied'],
    ['private/AGENTS.md', 'denied'],
    ['context/private/x.md', 'denied'],
    ['context/Secret/plan.md', 'folded-denied'],
    ['Private/AGENTS.md', 'folded-denied'],
    ['context/ｓecret/plan.md', 'folded-denied'],
    // unsafe names
    ['../AGENTS.md', 'unsafe-path'],
    ['/AGENTS.md', 'unsafe-path'],
    ['a//AGENTS.md', 'unsafe-path'],
    ['a\\AGENTS.md', 'unsafe-path'],
    ['context/gloss​ary.md', 'hidden-code-point'],
    ['context/‮gnp.md', 'hidden-code-point'],
  ] as const)('%s → %s', (path, want) => {
    expect(mountRefusal(path, DENY)).toBe(want);
  });

  it('an empty deny list still refuses the forbidden classes', () => {
    expect(mountRefusal('.factory/AGENTS.md', [])).toBe('not-context');
    expect(mountRefusal('context/.git/AGENTS.md', [])).toBe('not-context');
  });
});
