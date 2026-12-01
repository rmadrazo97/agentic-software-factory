// Which repo a run's branch lives on, for the crash sweep's head check (plan-v0.3 §3.3, §3.4).
import { type EffectiveConfig, type Repo, type Run, repoOfOnboardUrl } from '@asf/api';
import type { ServiceContext } from '../context.js';

export type RepoLookup =
  | { kind: 'repo'; repo: Repo }
  /** No configuration is applied yet: try again later. */
  | { kind: 'unknown' }
  /** The run's repo can no longer be known (app gone from the config, onboarding text expired). */
  | { kind: 'gone' };

/**
 * An app run's repo is its app's in the applied configuration. An onboarding run's app is not in
 * `factory.yaml` until its control pull request is merged: its repo is the item's request text,
 * the canonical URL `onboard` stored (§3.4 step 1).
 */
export async function repoOfRun(
  c: Pick<ServiceContext, 'store'>,
  run: Run,
  config: EffectiveConfig | null,
): Promise<RepoLookup> {
  const item = await c.store.getWorkItem(run.workItemId);
  if (!item) return { kind: 'gone' };
  if (item.route === 'onboard') {
    const text = item.requestTextId ? await c.store.getText(item.requestTextId) : null;
    const repo = text === null ? null : repoOfOnboardUrl(text.trim());
    return repo ? { kind: 'repo', repo } : { kind: 'gone' };
  }
  if (!config) return { kind: 'unknown' };
  const repo = config.apps[run.app]?.repo;
  return repo ? { kind: 'repo', repo } : { kind: 'gone' };
}
