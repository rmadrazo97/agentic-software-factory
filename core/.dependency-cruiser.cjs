// Import boundaries for the Factory Core (plan §3, §15). Paths are relative to core/.
// Workspace packages resolve through the `source` export condition to their src/ folders,
// so these rules work before a build.

// v0.6 (V6-0): `proxy` (C5) and `seat-box` join `sandbox-e2b`; like every adapter they import seams only.
// v0.7 (V7-0): `route-key` (C10, both key routes; was route-anthropic and route-openrouter).
// v0.8 agentic defence: `advisory-osv` (the watch's OSV-Scanner and OSV adapters).
const ADAPTERS =
  '(sandbox-poc|sandbox-e2b|proxy|seat-box|harness-claude|forge-github|telemetry-otlp|route-key|tracker-github|dump-s3|advisory-osv|redactor-presidio)';
// The reference proxy (plan-v0.6 owner call 5): test code only, never wiring.
const REFERENCE_PROXY = '^packages/proxy/src/(node-proxy\\.ts|testing/)';
// An adapter's own test code (test files and testing/ folders).
const ADAPTER_TEST_CODE = `^packages/${ADAPTERS}/(.*\\.(test|spec)\\.[cm]?[jt]s$|(test|tests|__tests__|testing)/|.*/(test|tests|__tests__|testing)/)`;
// Any first-party module: a workspace package, the e2e suite, the core pack or an add-on pack
// (v0.8 agentic defence: security; v1.x: new-product).
const FIRST_PARTY = '^(packages/[^/]+|e2e|\\.\\./packs/(core|security|new-product))/';
// Test code: test files, test folders, the e2e suite.
const TEST_CODE = ['\\.(test|spec)\\.[cm]?[jt]s$', '(^|/)(test|tests|__tests__|testing)/', '^e2e/'];

// v0.8 agentic defence and v1.x (V1x contracts design C6; inv-X-2): each optional module imports
// only the listed workspace packages, and only the listed importers (and test code) import it. A
// static importer under `service/src/<module>/` is itself reached only from `wiring.ts` when the
// module is on, so a default start loads none. `redactor-presidio` is an adapter (`ADAPTERS`).
const WIRING = '^packages/service/src/wiring\\.ts$';
const DEFENCE_MODULES = [
  {
    pkg: 'webhooks',
    imports: ['api', 'seams'],
    importers: [WIRING, '^packages/service/src/triggers/(hooks|listen)\\.ts$'],
    by: 'wiring-and-triggers-hooks',
  },
  {
    pkg: 'script-monitor',
    imports: ['api'],
    importers: [
      '^packages/service/src/(triggers/alert|run/alert-run|ops/pages|observe/digest[^/]*)\\.ts$',
      '^\\.\\./packs/security/',
    ],
    by: 'service-alerts-and-the-security-pack',
  },
];
// v1.x modules, built ahead and off by default: nothing on a default start imports them.
const V1X_MODULES = [
  { pkg: 'accept-screen', imports: ['api'], importers: [WIRING], by: 'wiring' },
  { pkg: 'ask', imports: ['api', 'seams'], importers: [WIRING], by: 'wiring' },
  {
    pkg: 'campaigns',
    imports: ['api', 'seams'],
    importers: [WIRING, '^packages/service/src/gates/sweep\\.ts$'],
    by: 'wiring-and-gates-sweep',
  },
  {
    pkg: 'curator',
    imports: ['api'],
    importers: [WIRING, '^packages/service/src/context/'],
    by: 'wiring-and-service-context',
  },
  // Fix round (security review w23 finding 6): spec reads MAP's rules from api; the service's
  // `mounts.ts` reaches the package by a dynamic `import()` only (rule `multi-app-dynamic-only`).
  {
    pkg: 'multi-app',
    imports: ['api'],
    importers: ['^packages/service/src/mounts\\.ts$'],
    by: 'service-mounts',
  },
  {
    pkg: 'chat-team',
    imports: ['api'],
    importers: [WIRING, '^packages/slack/src/team-[^/]*\\.ts$'],
    by: 'wiring-and-slack-team',
  },
  { pkg: 'shadowing', imports: ['api'], importers: ['^packages/cli/'], by: 'cli' },
];
const OPTIONAL_MODULE_RULES = [...DEFENCE_MODULES, ...V1X_MODULES].flatMap((m) => [
  {
    name: `${m.pkg}-imports-only-${m.imports.join('-')}`,
    comment: `v1.x C6: ${m.pkg} imports only ${m.imports.join(' and ')} (and its own files).`,
    severity: 'error',
    from: { path: `^packages/${m.pkg}/`, pathNot: TEST_CODE },
    to: { path: FIRST_PARTY, pathNot: [`^packages/${m.pkg}/`, ...m.imports.map((i) => `^packages/${i}/`)] },
  },
  {
    name: `nothing-imports-${m.pkg}-but-${m.by}`,
    comment: `v1.x C6, inv-X-2: only the listed importers (and test code) import ${m.pkg}.`,
    severity: 'error',
    from: { pathNot: [`^packages/${m.pkg}/`, ...m.importers, ...TEST_CODE] },
    to: { path: `^packages/${m.pkg}/` },
  },
]);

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
      name: 'multi-app-dynamic-only',
      comment:
        'v1.x inv-X-2 (fix round): service/src/mounts.ts loads @asf/multi-app by dynamic import() (and types) only, so a default start never loads it.',
      severity: 'error',
      from: { path: '^packages/service/src/mounts\\.ts$' },
      to: { path: '^packages/multi-app/', dependencyTypesNot: ['dynamic-import', 'type-only', 'type-import'] },
    },
    {
      name: 'adapters-import-only-seams',
      comment: 'Adapters import only seams (plan §15).',
      severity: 'error',
      from: { path: `^packages/${ADAPTERS}/`, pathNot: ADAPTER_TEST_CODE },
      to: { path: FIRST_PARTY, pathNot: ['^packages/seams/', '^packages/$1/'] },
    },
    {
      name: 'adapter-tests-import-seams-and-the-reference-proxy',
      comment:
        "An adapter's tests import seams, the adapter itself and (v0.6, egressContract's policy group) the reference proxy.",
      severity: 'error',
      from: { path: ADAPTER_TEST_CODE },
      to: { path: FIRST_PARTY, pathNot: ['^packages/seams/', '^packages/$1/', REFERENCE_PROXY] },
    },
    {
      name: 'only-wiring-imports-adapters',
      comment:
        'Only service/src/wiring.ts imports adapters; the service otherwise sees seams only. v0.6: the egress module may use the pure plan builder (`@asf/proxy/plan`), and test code the reference proxy.',
      severity: 'error',
      from: { pathNot: [`^packages/${ADAPTERS}/`, '^packages/service/src/wiring\\.ts$'] },
      to: { path: `^packages/${ADAPTERS}/`, pathNot: ['^packages/proxy/src/(plan|hosts)\\.ts$', REFERENCE_PROXY] },
    },
    {
      name: 'only-egress-imports-the-plan-builder',
      comment: 'v0.6: outside wiring and the adapters, only service/src/egress/ (V6-8) builds egress plans.',
      severity: 'error',
      from: {
        pathNot: [`^packages/${ADAPTERS}/`, '^packages/service/src/(wiring\\.ts$|egress/)', ...TEST_CODE],
      },
      to: { path: '^packages/proxy/src/(plan|hosts)\\.ts$' },
    },
    {
      name: 'reference-proxy-test-only',
      comment:
        'v0.6 owner call 5: NodeProxy is the reference for tests; no shipped module (wiring included) imports it.',
      severity: 'error',
      from: { pathNot: [...TEST_CODE, REFERENCE_PROXY] },
      to: { path: REFERENCE_PROXY },
    },
    {
      name: 'cli-imports-api-spec-launcher',
      // v1.x SHD (wave 3): and `shadowing`, the local prep `factory shadow` loads (dynamic import).
      // plan-ofs WP1: and `ofs`, for `factory validate --ofs-only`.
      // plan-ofs WP5: and `factory`, for `factory install` (lock v2) and `factory init` (§9).
      comment:
        'The CLI imports api, spec and launcher only (v1.x SHD: and shadowing; plan-ofs WP1: and ofs; WP5: and factory).',
      severity: 'error',
      from: { path: '^packages/cli/', pathNot: '^packages/cli/src/real-deps\\.ts$' },
      to: { path: FIRST_PARTY, pathNot: ['^packages/(cli|api|spec|launcher|shadowing|ofs|factory)/'] },
    },
    {
      name: 'cli-real-deps-imports-service-config-only',
      // plan-ofs WP6c (§11.1 steps 2 and 6): `factory migrate` computes the parsed service config of
      // both sides with the service's own `loadServiceConfig` and `mergeHostConfig`. Only the CLI's
      // real-deps reaches the service, only its `config.ts` (`@asf/service/config`, a dynamic import).
      comment:
        'WP6c: the CLI real-deps may also import @asf/service/config (factory migrate parity); nothing else of the service.',
      severity: 'error',
      from: { path: '^packages/cli/src/real-deps\\.ts$' },
      to: {
        path: FIRST_PARTY,
        pathNot: ['^packages/(cli|api|spec|launcher|shadowing|ofs|factory)/', '^packages/service/src/config\\.ts$'],
      },
    },
    {
      name: 'ofs-imports-no-workspace-package',
      comment:
        'plan-ofs §6.1, WP1: @asf/ofs is pure OFS; it imports no @asf/* package (nor any other first-party module).',
      severity: 'error',
      from: { path: '^packages/ofs/' },
      to: { path: FIRST_PARTY, pathNot: ['^packages/ofs/'] },
    },
    {
      name: 'ofs-npm-only-its-four',
      comment: 'plan-ofs WP1: @asf/ofs uses no npm package but ajv, ajv-formats, yaml and zod (tests: vitest too).',
      severity: 'error',
      from: { path: '^packages/ofs/', pathNot: TEST_CODE },
      to: {
        dependencyTypes: ['npm', 'npm-dev', 'npm-peer', 'npm-optional', 'npm-no-pkg', 'npm-unknown'],
        pathNot: '(^|/)node_modules/(ajv|ajv-formats|yaml|zod)/',
      },
    },
    {
      name: 'factory-imports-only-api-ofs',
      comment:
        'plan-ofs §6.4, WP2b: @asf/factory imports api and ofs only: never @asf/service, and never the legacy reader @asf/spec (its modules are copied, never imported, so WP9 can delete it).',
      severity: 'error',
      from: { path: '^packages/factory/' },
      to: { path: FIRST_PARTY, pathNot: ['^packages/(factory|api|ofs)/'] },
    },
    {
      name: 'factory-npm-only-its-three',
      comment: 'plan-ofs WP2a: @asf/factory uses no npm package but ajv, ajv-formats and zod (tests: vitest too).',
      severity: 'error',
      from: { path: '^packages/factory/', pathNot: [...TEST_CODE, '^packages/factory/src/write/'] },
      to: {
        dependencyTypes: ['npm', 'npm-dev', 'npm-peer', 'npm-optional', 'npm-no-pkg', 'npm-unknown'],
        pathNot: '(^|/)node_modules/(ajv|ajv-formats|zod)/',
      },
    },
    {
      name: 'factory-writer-npm-only-its-four',
      comment:
        'plan-ofs WP7c (§7.6, §11): the settings writer edits with the yaml Document API (comments and order kept), so `write/` may use yaml too; nothing else.',
      severity: 'error',
      from: { path: '^packages/factory/src/write/', pathNot: TEST_CODE },
      to: {
        dependencyTypes: ['npm', 'npm-dev', 'npm-peer', 'npm-optional', 'npm-no-pkg', 'npm-unknown'],
        pathNot: '(^|/)node_modules/(ajv|ajv-formats|zod|yaml)/',
      },
    },
    {
      name: 'factory-imports-no-service',
      comment:
        'plan-ofs §6.4, WP3: @asf/factory never imports @asf/service (the asf: keys are data; the service-side table test binds them).',
      severity: 'error',
      from: { path: '^packages/factory/' },
      to: { path: '^packages/service/' },
    },
    {
      name: 'launcher-mcp-slack-import-only-api',
      comment: 'launcher, mcp and the Slack door import api only.',
      severity: 'error',
      // v1.x CHT (wave 2 wiring): the Slack door's team files have their own rule (below).
      from: { path: '^packages/(launcher|mcp|slack)/', pathNot: '^packages/slack/src/team-[^/]*\\.ts$' },
      to: { path: FIRST_PARTY, pathNot: ['^packages/$1/', '^packages/api/'] },
    },
    {
      name: 'slack-team-imports-api-and-chat-team',
      comment: 'v1.x CHT: the Slack team files (`team-*.ts`) import api, chat-team and their own package only.',
      severity: 'error',
      from: { path: '^packages/slack/src/team-[^/]*\\.ts$' },
      to: { path: FIRST_PARTY, pathNot: ['^packages/slack/', '^packages/api/', '^packages/chat-team/'] },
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
      name: 'script-monitor-sensor-node-only',
      comment:
        'v1.x SEC: the sensor is bundled into one file a client commits under .github/; it imports only Node built-ins and its own folder.',
      severity: 'error',
      from: { path: '^packages/script-monitor/src/sensor/', pathNot: TEST_CODE },
      to: { pathNot: '^packages/script-monitor/src/sensor/', dependencyTypesNot: ['core'] },
    },
    {
      name: 'only-the-security-pack-imports-the-sensor',
      comment:
        'v1.x SEC: the service never runs the sensor; only its own package, the security pack and tests import it.',
      severity: 'error',
      from: { pathNot: ['^packages/script-monitor/', '^\\.\\./packs/security/', ...TEST_CODE] },
      to: { path: '^packages/script-monitor/src/sensor/' },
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
      name: 'heartbeat-imports-only-api-value',
      comment:
        'v0.8 (plan 3.4, request ahead-v08-heartbeat 1): the heartbeat is a fixed, pure script: api and (owner call, option a) value only; no node built-in, no npm package.',
      severity: 'error',
      from: { path: '^packages/heartbeat/', pathNot: TEST_CODE },
      to: { pathNot: ['^packages/(heartbeat|api|value)/'] },
    },
    {
      name: 'value-imports-nothing',
      comment:
        "v0.8 (value 4, request ahead-v08-value 5): the value judgement imports nothing but its own files, so the client's CI can rerun it alone.",
      severity: 'error',
      from: { path: '^packages/value/', pathNot: TEST_CODE },
      to: { pathNot: ['^packages/value/'] },
    },
    {
      name: 'release-and-operator-access-import-only-api',
      comment:
        'v0.8 (requests ahead-v08-release 1, ahead-v08-operator 3): pure packages on api; no other workspace package.',
      severity: 'error',
      from: { path: '^packages/(release|operator-access)/' },
      to: { path: FIRST_PARTY, pathNot: ['^packages/$1/', '^packages/api/'] },
    },
    ...OPTIONAL_MODULE_RULES,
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
    exclude: { path: ['^(packages/[^/]+|e2e|\\.\\./packs/(core|security|new-product))/(dist|coverage)/'] },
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
