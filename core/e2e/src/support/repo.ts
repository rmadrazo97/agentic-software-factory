// The owner's app repo for the scenarios: the three `.factory/` files of plan §9 (with setup's
// placeholders filled in), v0.3's `factory.lock` and `AGENTS.md` (start checks `lock`, `agents-md`), CODEOWNERS and a CI workflow that pass the CI credential check (§11),
// a protected harness config, and denied files (`dataBoundaries.deny`).
import type { Repo } from '@asf/api';

export const OWNER = { login: 'owner', id: 1001 } as const;
export const STRANGER = { login: 'someone', id: 2002 } as const;
export const REPO: Repo = { owner: OWNER.login, name: 'my-app' };
export const APP = 'my-app';
export const PIN = '2.1.7';
export const MODEL_ID = 'model-id-from-setup';

export interface FactoryOptions {
  timeoutMinutes?: number;
  maxOpenPRs?: number;
  /** A second app whose repo lives in another account (scenario g). */
  foreignApp?: Repo;
  /** v0.3: `.factory/factory.lock` (the world publishes the pack and writes it); absent: no lock. */
  lock?: string;
  /** v0.3: core pack policies listed after `local` (`core:<name>`, scenario am). */
  packPolicies?: string[];
  /** v0.3: `packs.core.git` (default the official `https://github.com/asf-packs/core`). */
  packUrl?: string;
}

export function factoryYaml(o: FactoryOptions = {}): string {
  const foreign = o.foreignApp
    ? `\n    their-app: { repo: https://github.com/${o.foreignApp.owner}/${o.foreignApp.name} }`
    : '';
  return `apiVersion: asf.dev/v1alpha1
kind: Factory
metadata: { name: owner }
spec:
  packs: { core: { git: ${o.packUrl ?? 'https://github.com/asf-packs/core'}, ref: v0.1.0 } }
  policies: [${['local', ...(o.packPolicies ?? []).map((n) => `core:${n}`)].join(', ')}]
  runners:
    default:
      harness: { type: claude-code, version: "${PIN}" }
      model: tier/coding-mid
      limits: { maxTurns: 60, timeoutMinutes: ${o.timeoutMinutes ?? 45} }
  lanes:
    development: { triggers: [request], agent: core:implementer, intake: core:triage, maxOpenPRs: ${o.maxOpenPRs ?? 2} }
    attended: { triggers: [session], maxOpenPRs: 2 }
  apps:
    my-app: { repo: . }${foreign}
`;
}

export function policyYaml(o: FactoryOptions = {}): string {
  const foreign = o.foreignApp ? ', their-app: { triggers: [request] }' : '';
  return `apiVersion: asf.dev/v1alpha1
kind: Policy
metadata: { name: local }
spec:
  apps: { my-app: { triggers: [request] }${foreign} }
  mergeTiers: { approveMerge: { maxLines: 200, require: [factory/verify] } }
  ceilings: { maxTurns: 80, timeoutMinutes: 60, maxOpenPRs: 3, models: [tier/coding-mid] }
  dataBoundaries: { deny: [".env*", "secrets/**"] }
`;
}

export const MODELS_YAML = `provider: anthropic\nplan: seat\ntiers: { tier/coding-mid: ${MODEL_ID} }\n`;

/** A workflow inside the CI credential check's scope that passes every rule of §11.4. */
export const GOOD_WORKFLOW = `name: ci
on: [push, pull_request]
permissions: { contents: read }
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - run: echo ok
`;

/** The same workflow reading a repository secret: rule 4 fails (scenario h). */
export const SECRET_WORKFLOW = GOOD_WORKFLOW.replace(
  '      - run: echo ok',
  // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression, not JS.
  '      - run: echo ${{ secrets.NPM_TOKEN }}',
);

/** Content of the protected harness config at the app commit (a step must not change it). */
export const CLAUDE_SETTINGS = '{ "permissions": { "deny": ["WebFetch"] } }\n';
export const DENIED = {
  '.env': 'DATABASE_PASSWORD=do-not-export\n',
  'secrets/deploy.key': 'not for the agent\n',
} as const;

export function appFiles(o: FactoryOptions = {}): Record<string, string> {
  return {
    '.factory/factory.yaml': factoryYaml(o),
    '.factory/policies/local.yaml': policyYaml(o),
    '.factory/models.yaml': MODELS_YAML,
    ...(o.lock ? { '.factory/factory.lock': o.lock } : {}),
    CODEOWNERS: `* @${OWNER.login}\n`,
    '.github/workflows/ci.yml': GOOD_WORKFLOW,
    '.claude/settings.json': CLAUDE_SETTINGS,
    'AGENTS.md': '# Agents\n\nRun `npm test` before you finish.\n',
    'README.md': '# my-app\n',
    'src/export.ts': 'export function exportAll(): string {\n  return "csv";\n}\n',
    ...DENIED,
  };
}
