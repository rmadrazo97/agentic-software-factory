// Test helper: the three v0.1 files of plan §9 as objects, to mutate per test and serialise.
import { stringify } from 'yaml';
import type { Factory } from '../generated/factory.js';
import type { Policy } from '../generated/policy.js';
import type { ModelMapV07 } from '../model-route.js';
import { filesOf } from './tree-files.js';

export interface V01Docs {
  factory: Factory;
  policy: Policy;
  /** v0.7: with the model map's `prices` and `monthlyBudgetUsd` (request V7-2 §1). */
  models: ModelMapV07;
}

export function v01Docs(): V01Docs {
  return {
    factory: {
      apiVersion: 'asf.dev/v1alpha1',
      kind: 'Factory',
      metadata: { name: 'owner' },
      spec: {
        packs: { core: { git: 'https://github.com/asf-packs/core', ref: 'v0.1.0' } },
        policies: ['local'],
        runners: {
          default: {
            harness: { type: 'claude-code', version: '2.1.7' },
            model: 'tier/coding-mid',
            limits: { maxTurns: 60, timeoutMinutes: 45 },
          },
        },
        lanes: {
          development: { triggers: ['request'], agent: 'core:implementer', intake: 'core:triage', maxOpenPRs: 2 },
          attended: { triggers: ['session'], maxOpenPRs: 2 },
        },
        apps: { 'my-app': { repo: '.' } },
      },
    },
    policy: {
      apiVersion: 'asf.dev/v1alpha1',
      kind: 'Policy',
      metadata: { name: 'local' },
      spec: {
        apps: { 'my-app': { triggers: ['request'] } },
        mergeTiers: { approveMerge: { maxLines: 200, require: ['factory/verify'] } },
        ceilings: { maxTurns: 80, timeoutMinutes: 60, maxOpenPRs: 3, models: ['tier/coding-mid'] },
        dataBoundaries: { deny: ['.env*', 'secrets/**'] },
      },
    },
    models: { provider: 'anthropic', plan: 'seat', tiers: { 'tier/coding-mid': 'model-id-from-setup' } },
  };
}

/** The v0.1 tree after `edit`, plus `extra` files (null removes a file). */
export function v01Files(
  edit: (d: V01Docs) => void = () => {},
  extra: Record<string, string | null> = {},
): Map<string, Buffer | null> {
  const d = v01Docs();
  edit(d);
  return filesOf({
    '.factory/factory.yaml': stringify(d.factory),
    '.factory/policies/local.yaml': stringify(d.policy),
    '.factory/models.yaml': stringify(d.models),
    ...extra,
  });
}
