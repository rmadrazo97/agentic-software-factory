import { describe, expect, it } from 'vitest';
import {
  FORBIDDEN_CLASSES,
  factoryBranch,
  forbiddenClass,
  isFactoryBranch,
  isHiddenTextScope,
  matchGlob,
  neverAutoMergeClass,
  pathSegments,
} from './paths.js';

describe('matchGlob', () => {
  it.each([
    ['.env*', '.env', true],
    ['.env*', 'a/b/.env.local', true],
    ['.env*', 'x/.envdir/file', true],
    ['.env*', 'env', false],
    ['secrets/**', 'secrets/a.txt', true],
    ['secrets/**', 'secrets', true],
    ['secrets/**', 'app/secrets/a.txt', false],
    ['**/secrets/**', 'app/secrets/a.txt', true],
    ['src/*.ts', 'src/a.ts', true],
    ['src/*.ts', 'src/x/a.ts', false],
    ['docs/', 'docs/a.md', true],
    ['a?c', 'x/abc', true],
    ['*.Dockerfile', 'svc/api.Dockerfile', true],
  ])('%s vs %s → %s', (pattern, path, want) => {
    expect(matchGlob(pattern, path)).toBe(want);
  });
  it('never matches unsafe paths', () => {
    for (const p of ['/etc/passwd', '../x', 'a/../b', '', 'a\\b', 'a//b']) {
      expect(pathSegments(p)).toBeNull();
      expect(matchGlob('**', p)).toBe(false);
    }
  });
});

describe('forbidden paths (§7 step 4), one fixture per class', () => {
  const deny = ['.env*', 'secrets/**'];
  it.each([
    ['.env', 'denied'],
    ['secrets/k.pem', 'denied'],
    ['.claude/settings.json', 'harness-config'],
    ['pkg/.claude/hooks.json', 'harness-config'],
    ['.mcp.json', 'harness-config'],
    ['.factory/factory.yaml', 'factory-config'],
    ['.github/workflows/ci.yml', 'forge-config'],
    ['CODEOWNERS', 'codeowners'],
    ['docs/CODEOWNERS', 'codeowners'],
    ['.gitmodules', 'submodules'],
    ['vendor/lib/.git/config', 'nested-git'],
  ] as const)('%s → %s', (path, cls) => {
    expect(forbiddenClass(path, deny)).toBe(cls);
  });
  it('allows ordinary paths', () => {
    expect(forbiddenClass('src/export.ts', deny)).toBeNull();
    expect(forbiddenClass('README.md', deny)).toBeNull();
  });
  it('lists every class', () => {
    expect(FORBIDDEN_CLASSES).toHaveLength(7);
  });
});

describe('never-auto-merge paths (invariant 12)', () => {
  it.each([
    ['AGENTS.md', 'instruction'],
    ['pkg/CLAUDE.md', 'instruction'],
    ['context/glossary.md', 'instruction'],
    ['skills/triage/SKILL.md', 'skill'],
    ['tools/x/SKILL.md', 'skill'],
    ['.opencode/agent.json', 'harness-config'],
    ['.devcontainer/devcontainer.json', 'sandbox-definition'],
    ['Dockerfile', 'sandbox-definition'],
    ['deploy/docker-compose.prod.yml', 'sandbox-definition'],
    ['.npmrc', 'package-manager-config'],
    ['package.json', 'dependency-manifest'],
    ['web/pnpm-lock.yaml', 'dependency-manifest'],
    ['requirements-dev.txt', 'dependency-manifest'],
  ] as const)('%s → %s', (path, cls) => {
    expect(neverAutoMergeClass(path)).toBe(cls);
  });
  it('leaves source alone', () => {
    expect(neverAutoMergeClass('src/context.ts')).toBeNull();
    expect(neverAutoMergeClass('src/context/index.ts')).toBeNull();
  });
  it('scans instruction and skill files for hidden text', () => {
    expect(isHiddenTextScope('AGENTS.md')).toBe(true);
    expect(isHiddenTextScope('skills/a/SKILL.md')).toBe(true);
    expect(isHiddenTextScope('src/a.ts')).toBe(false);
  });
});

describe('branches', () => {
  it('names factory branches', () => {
    const b = factoryBranch('ASF-1', '3f2b8c1e-9a4d-4c3e-8f1a-2b3c4d5e6f70');
    expect(b).toBe('factory/ASF-1-3f2b8c1e-9a4d-4c3e-8f1a-2b3c4d5e6f70');
    expect(isFactoryBranch(b)).toBe(true);
    expect(isFactoryBranch('factory/')).toBe(false);
    expect(isFactoryBranch('main')).toBe(false);
    expect(isFactoryBranch('factory/../main')).toBe(false);
  });
});
