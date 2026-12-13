// The mount's path rule (ASK-1), as a table: allowlist first, then refusals; case and Unicode
// variants of denied and forbidden paths are refused too.
import { contextReviewScope } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { isMountable, mountRefusal } from './paths.js';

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
    // test fixtures are made up: never knowledge, whatever the case; only the exact folder name
    ['core/packages/curator/fixtures/app/tree/AGENTS.md', 'not-context'],
    ['core/packages/curator/fixtures/app/tree/services/api/AGENTS.md', 'not-context'],
    ['context/fixtures/a.md', 'not-context'],
    ['fixtures/AGENTS.md', 'not-context'],
    ['packages/x/Fixtures/AGENTS.md', 'not-context'],
    ['context/fixtures.md', null],
    ['apps/fixtures-calendar/AGENTS.md', null],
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

  it('a recent note is never mounted, at the repo root or an app root, whatever the case', () => {
    const scope = contextReviewScope(['apps/web']);
    for (const p of [
      'context/recent/2026-12-01-GH-7.md',
      'context/recent/AGENTS.md',
      'context/Recent/deep/a.md',
      'context/ｒecent/a.md',
      'context/recent./a.md',
      'apps/web/context/recent/2026-12-01-WEB-7.md',
      'apps/web/context/RECENT/a.md',
    ]) {
      expect(mountRefusal(p, [], scope), p).toBe('recent');
      expect(isMountable(p, [], scope), p).toBe(false);
    }
    // Only that folder: what stays true is mounted as before, and so is code that happens to share the name.
    for (const p of ['context/decisions/GH-7-1.md', 'context/recently.md', 'src/context/recent/AGENTS.md']) {
      expect(mountRefusal(p, [], scope), p).toBeNull();
    }
    // A denied one keeps its own answer.
    expect(mountRefusal('context/recent/a.md', ['context/recent/**'])).toBe('denied');
  });

  it('an app root named in the scope does not bring its fixtures back in', () => {
    const scope = ['apps/web/context/**/*.md'];
    expect(mountRefusal('apps/web/context/fixtures/a.md', [], scope)).toBe('not-context');
    expect(mountRefusal('apps/web/context/a.md', [], scope)).toBeNull();
  });

  it('an empty deny list still refuses the forbidden classes', () => {
    expect(mountRefusal('.factory/AGENTS.md', [])).toBe('not-context');
    expect(mountRefusal('context/.git/AGENTS.md', [])).toBe('not-context');
  });

  // v1.x MAP (fix round `fix-map-cur`, correctness review w23 finding 3): the repo's context-review
  // scope (service `contextReviewScopeOf`) adds each app root's `context/`; nothing else.
  it('with app roots, an app root’s context folder is mounted; other nested context folders stay out', () => {
    const scope = ['AGENTS.md', '**/AGENTS.md', 'context/**/*.md', 'apps/web/context/**/*.md'];
    expect(mountRefusal('apps/web/context/a.md', [], scope)).toBeNull();
    expect(mountRefusal('apps/web/context/deep/a.md', [], scope)).toBeNull();
    expect(mountRefusal('apps/web/context/a.md', [])).toBe('not-context'); // no scope: root only
    expect(mountRefusal('apps/api/context/a.md', [], scope)).toBe('not-context');
    expect(mountRefusal('apps/web/src/context/a.md', [], scope)).toBe('not-context');
    expect(mountRefusal('apps/web/context/a.ts', [], scope)).toBe('not-context');
    // Every refusal still applies inside the scope: deny under the root, folded deny.
    expect(mountRefusal('apps/web/context/private/x.md', ['apps/web/context/private/**'], scope)).toBe('denied');
    expect(mountRefusal('apps/web/context/Private/x.md', ['apps/web/context/private/**'], scope)).toBe('folded-denied');
  });
});
