// Import boundaries for the Factory Core (plan §3, §15). Paths are relative to core/.
// Workspace packages resolve through the `source` export condition to their src/ folders,
// so these rules work before a build.

const ADAPTERS = '(sandbox-poc|sandbox-e2b|harness-claude|forge-github|telemetry-otlp)';
// Any first-party module: a workspace package, the e2e suite or the core pack.
const FIRST_PARTY = '^(packages/[^/]+|e2e|\\.\\./packs/core)/';
// Test code: test files, test folders, the e2e suite.
const TEST_CODE = ['\\.(test|spec)\\.[cm]?[jt]s$', '(^|/)(test|tests|__tests__|testing)/', '^e2e/'];

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-agent-sdk',
      comment: 'Decision 47 and invariant 3: the unmodified claude CLI only. Nothing imports the Agent SDK.',
      severity: 'error',
      from: {},
      to: { path: '@anthropic-ai/(claude-agent-sdk|claude-code)(/|$)' },
    },
    {
      name: 'adapters-import-only-seams',
      comment: 'Adapters import only seams (plan §15).',
      severity: 'error',
      from: { path: `^packages/${ADAPTERS}/` },
      to: { path: FIRST_PARTY, pathNot: ['^packages/seams/', '^packages/$1/'] },
    },
    {
      name: 'only-wiring-imports-adapters',
      comment: 'Only service/src/wiring.ts imports adapters; the service otherwise sees seams only.',
      severity: 'error',
      from: { pathNot: [`^packages/${ADAPTERS}/`, '^packages/service/src/wiring\\.ts$'] },
      to: { path: `^packages/${ADAPTERS}/` },
    },
    {
      name: 'cli-imports-api-spec-launcher',
      comment: 'The CLI imports api, spec and launcher only.',
      severity: 'error',
      from: { path: '^packages/cli/' },
      to: { path: FIRST_PARTY, pathNot: ['^packages/(cli|api|spec|launcher)/'] },
    },
    {
      name: 'launcher-mcp-slack-import-only-api',
      comment: 'launcher, mcp and the Slack door import api only.',
      severity: 'error',
      from: { path: '^packages/(launcher|mcp|slack)/' },
      to: { path: FIRST_PARTY, pathNot: ['^packages/$1/', '^packages/api/'] },
    },
    {
      name: 'slack-npm-only-slack',
      comment: 'The Slack door uses no npm package other than @slack/* (tests may use their dev tools).',
      severity: 'error',
      from: { path: '^packages/slack/', pathNot: TEST_CODE },
      to: {
        dependencyTypes: ['npm', 'npm-dev', 'npm-peer', 'npm-optional', 'npm-no-pkg', 'npm-unknown'],
        pathNot: '(^|/)@slack/',
      },
    },
    {
      name: 'api-imports-no-workspace-package',
      comment: 'api is the bottom layer.',
      severity: 'error',
      from: { path: '^packages/api/' },
      to: { path: FIRST_PARTY, pathNot: ['^packages/api/'] },
    },
    {
      name: 'seams-import-only-api',
      comment: 'seams sits on api only, so every adapter and the service can depend on it.',
      severity: 'error',
      from: { path: '^packages/seams/' },
      to: { path: FIRST_PARTY, pathNot: ['^packages/(seams|api)/'] },
    },
    {
      name: 'no-fakes-outside-tests',
      comment: 'Reference fakes are for tests only (plan §15).',
      severity: 'error',
      from: { pathNot: [...TEST_CODE, '^packages/seams/src/fakes/'] },
      to: { path: '^packages/seams/src/fakes/' },
    },
    {
      name: 'no-circular',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
    {
      name: 'not-to-unresolvable',
      comment: 'Every import resolves.',
      severity: 'error',
      from: {},
      to: { couldNotResolve: true },
    },
    {
      name: 'no-non-package-json',
      comment: 'Every npm import is declared in the importing package.json.',
      severity: 'error',
      from: {},
      to: { dependencyTypes: ['npm-no-pkg', 'npm-unknown'] },
    },
    {
      name: 'not-to-dev-dep',
      comment: 'Shipped code does not import devDependencies.',
      severity: 'error',
      from: { path: FIRST_PARTY, pathNot: TEST_CODE },
      to: { dependencyTypes: ['npm-dev'], dependencyTypesNot: ['type-only', 'npm-peer'] },
    },
    {
      name: 'not-to-test',
      comment: 'Shipped code does not import test code.',
      severity: 'error',
      from: { pathNot: TEST_CODE },
      to: { path: TEST_CODE },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: ['^(packages/[^/]+|e2e|\\.\\./packs/core)/(dist|coverage)/'] },
    tsPreCompilationDeps: true,
    combinedDependencies: false,
    moduleSystems: ['es6', 'cjs'],
    tsConfig: { fileName: 'tsconfig.base.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['source', 'import', 'node', 'default', 'types'],
      mainFields: ['module', 'main', 'types'],
      extensions: ['.ts', '.mts', '.js', '.mjs', '.cjs', '.json'],
    },
    reporterOptions: { text: { highlightFocused: true } },
  },
};
