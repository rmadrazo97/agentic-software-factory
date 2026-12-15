// plan-ofs WP7c: a small lock-less profile-1 tree for the settings writer's service tests (the shape
// of `@asf/factory`'s `testing/tree.ts` base spec, which that package does not export): two apps in
// two repositories, the development automation and a nightly scan automation. `factory.yaml` is
// hand-written block YAML with comments, as an owner's would be.
import type { Repo } from '@asf/api';

export const OFS_CONTROL: Repo = { owner: 'owner', name: 'control' };

const FACTORY_YAML = `# The owner's factory (hand-written).
schemaVersion: "0.1"
name: owner-factory
description: The owner factory.
codeForges: [github]
repositories:
  - owner: owner
    name: control
    x-asf:
      apps:
        core: {triggers: [request], maxParallelRuns: 1}
  - owner: owner
    name: web
    x-asf:
      apps:
        web: {triggers: [request]}
networkPolicy:
  allowedHosts: []
  x-asf: {packageMirrors: true}
workerDefaults:
  harness:
    type: claude-code
    model: tier/standard
    auth: {source: environment}
    x-asf: {version: "2.1.30"}
  runner: sandbox
  x-asf:
    limits: {maxTurns: 80, timeoutMinutes: 60}
blueprint:
  worker: foreman
  start: {to: triage}
  stages:
    triage: {worker: triage, prompt: {file: stages/triage.md}, to: build}
    build: {worker: implement, prompt: {file: stages/build.md}, to: end}
    session: {worker: session, prompt: {file: stages/session.md}, to: end}
    ask: {worker: answer, prompt: {file: stages/ask.md}, to: end}
    scan-scanner: {worker: scanner, prompt: {file: stages/scan.md}, to: end}
    context-review: {worker: curator, prompt: {file: stages/context-review.md}, to: end}
x-asf:
  profile: 1 # ASF profile 1
  packs:
    core: {git: "https://github.com/asf-packs/core", ref: v0.9.0, path: packs/core}
  models:
    provider: anthropic
    tiers: {tier/standard: model-standard}
  policy: {}
`;

const worker = (fm: string, body = '') => `---\n${fm}\n---\n${body}`;

/** The tree's files by path relative to `.factory/`. */
export function ofsTreeFiles(over: { factoryYaml?: string } = {}): Record<string, string> {
  return {
    'factory.yaml': over.factoryYaml ?? FACTORY_YAML,
    'workers/foreman/worker.md': worker('workerRole: foreman\nx-asf: {pack: core}'),
    'workers/triage/worker.md': worker('x-asf: {pack: core}'),
    'workers/implement/worker.md': worker(
      'workerRole: implement\nx-asf: {pack: core, agentRef: "core:implementer", tools: [raise]}',
      'The implementer card.\n',
    ),
    'workers/session/worker.md': worker('x-asf: {pack: core}'),
    'workers/answer/worker.md': worker('x-asf: {pack: core, agentRef: "core:answer"}'),
    'workers/scanner/worker.md': worker('x-asf: {pack: security, agentRef: "security:scanner"}'),
    'workers/curator/worker.md': worker('x-asf: {pack: core, agentRef: "core:context-review"}'),
    'automations/development/automation.md': worker(
      'triggers:\n  - {provider: asf, event: request_received}\nstage: triage\nx-asf: {lane: request, maxOpenPRs: 3}',
    ),
    'automations/nightly-deps/automation.md': worker(
      '# the nightly dependency scan\ntriggers:\n  - provider: schedule\n    event: cron_fired\n    schedule: {name: nightly-deps, cron: "0 3 * * *"}\nstage: scan-scanner\nx-asf: {lane: scan, maxOpenPRs: 1}',
      'Scans the dependencies every night.\n',
    ),
    'runners/sandbox.yaml': 'platform:\n  os: linux\n  linux: {dockerImage: asf-local-vm}\nx-asf: {isolation: vm}\n',
    'stages/triage.md': 'Triage.\n',
    'stages/build.md': 'Build.\n',
    'stages/session.md': 'Session.\n',
    'stages/ask.md': 'Ask.\n',
    'stages/scan.md': 'Scan.\n',
    'stages/context-review.md': 'Context review.\n',
  };
}

/** The same tree as control-repo paths (`.factory/...`), for `FakeForge.addRepo`. */
export function ofsControlFiles(over: { factoryYaml?: string } = {}): Record<string, string> {
  return Object.fromEntries(Object.entries(ofsTreeFiles(over)).map(([p, t]) => [`.factory/${p}`, t]));
}
