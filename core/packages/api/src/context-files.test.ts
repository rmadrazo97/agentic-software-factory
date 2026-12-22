import { describe, expect, it } from 'vitest';
import { ACTION_NAMES, MCP_SESSION_ACTION_NAMES, OPTIONAL_ACTIONS } from './actions.js';
import {
  CONTEXT_FILES_LIMITS,
  ContextFileInputSchema,
  ContextFileOutputSchema,
  ContextFilesInputSchema,
  ContextFilesOutputSchema,
} from './context-files.js';

const SHA = 'a'.repeat(40);
const AT = '2026-12-16T10:00:00.000Z';
const STEP = '00000000-0000-4000-8000-000000000001';

describe('the context browser actions', () => {
  it('are optional reads on the cli and console doors only: no MCP tool, no session, no chat', () => {
    for (const n of ['contextFiles', 'contextFile'] as const) {
      const a = OPTIONAL_ACTIONS[n];
      expect([...a.doors].sort(), n).toEqual(['cli', 'cli-https', 'console']);
      expect(a.mcpTool, n).toBeNull();
      expect(a.mutates, n).toBe(false);
      expect(ACTION_NAMES as readonly string[]).not.toContain(n);
      expect(MCP_SESSION_ACTION_NAMES as readonly string[]).not.toContain(n);
    }
    expect(OPTIONAL_ACTIONS.contextFiles.path).toBe('/v1/context/files');
    expect(OPTIONAL_ACTIONS.contextFile.path).toBe('/v1/context/file');
  });

  it('contextFiles input: an app and an optional search of 1 to 200 characters, nothing else', () => {
    expect(ContextFilesInputSchema.safeParse({ app: 'shop' }).success).toBe(true);
    expect(ContextFilesInputSchema.safeParse({ app: 'shop', q: '🙂'.repeat(200) }).success).toBe(true);
    expect(ContextFilesInputSchema.safeParse({ app: 'shop', q: '🙂'.repeat(201) }).success).toBe(false);
    expect(ContextFilesInputSchema.safeParse({ app: 'shop', q: '' }).success).toBe(false);
    expect(ContextFilesInputSchema.safeParse({ app: 'shop', all: true }).success).toBe(false);
  });

  it('contextFile input: a scoped path or a step', () => {
    expect(ContextFileInputSchema.safeParse({ app: 'shop', scope: 'app', path: 'AGENTS.md' }).success).toBe(true);
    expect(ContextFileInputSchema.safeParse({ app: 'shop', step: STEP }).success).toBe(true);
    expect(ContextFileInputSchema.safeParse({ app: 'shop', path: 'AGENTS.md' }).success).toBe(false);
    expect(ContextFileInputSchema.safeParse({ app: 'shop', step: STEP, path: 'x' }).success).toBe(false);
  });

  it('a list: each kind with its own fields only', () => {
    const ok = {
      app: 'shop',
      commits: { app: SHA, shared: null },
      files: [
        { kind: 'long', scope: 'app', path: 'AGENTS.md', modifiedAt: AT, addedAt: AT, bytes: 10 },
        {
          kind: 'long',
          scope: 'shared',
          path: 'context/security.md',
          modifiedAt: null,
          bytes: 3,
          staleAfter: null,
          overdue: true,
        },
        {
          kind: 'medium',
          scope: 'app',
          path: 'context/recent/2026-12-10-ASF-1.md',
          key: 'ASF-1',
          modifiedAt: AT,
          bytes: 5,
          expiresAt: AT,
        },
        {
          kind: 'short',
          scope: 'app',
          path: 'ASF-1/build-2.md',
          step: STEP,
          key: 'ASF-1',
          modifiedAt: AT,
          bytes: 9,
          expiresAt: AT,
          match: 'text',
          snippet: 'a line',
        },
        { kind: 'long', scope: 'app', path: 'context/x.md', modifiedAt: null, bytes: 0, leftOut: 'denied' },
        {
          kind: 'long',
          scope: 'app',
          path: 'context/y.md',
          modifiedAt: null,
          bytes: 0,
          leftOut: 'no-room',
          match: 'name',
        },
      ],
      truncated: false,
    };
    expect(ContextFilesOutputSchema.safeParse(ok).success).toBe(true);
    const bad = (row: Record<string, unknown>) =>
      ContextFilesOutputSchema.safeParse({ ...ok, files: [{ ...ok.files[0], ...row }] }).success;
    expect(bad({ step: STEP })).toBe(false); // a step on long memory
    expect(bad({ kind: 'short' })).toBe(false); // short memory without its step
    expect(bad({ kind: 'medium', overdue: true })).toBe(false);
    expect(bad({ match: 'name', snippet: 'x' })).toBe(false);
    expect(bad({ snippet: 'x'.repeat(CONTEXT_FILES_LIMITS.snippet + 1), match: 'text' })).toBe(false);
    expect(bad({ leftOut: 'secret' })).toBe(false);
    expect(bad({ draft: true })).toBe(false);
  });

  it('one file: a git file names its commit, a report does not', () => {
    const git = { kind: 'long', scope: 'app', path: 'AGENTS.md', commit: SHA, body: '# A', behind: 0, modifiedAt: AT };
    expect(ContextFileOutputSchema.safeParse(git).success).toBe(true);
    expect(ContextFileOutputSchema.safeParse({ ...git, commit: undefined }).success).toBe(false);
    const short = {
      kind: 'short',
      scope: 'app',
      path: 'ASF-1/build-2.md',
      body: '# Build report',
      expiresAt: AT,
      modifiedAt: AT,
    };
    expect(ContextFileOutputSchema.safeParse(short).success).toBe(true);
    expect(ContextFileOutputSchema.safeParse({ ...short, commit: SHA }).success).toBe(false);
    expect(ContextFileOutputSchema.safeParse({ ...git, body: 'x'.repeat(CONTEXT_FILES_LIMITS.body + 1) }).success).toBe(
      false,
    );
  });
});
