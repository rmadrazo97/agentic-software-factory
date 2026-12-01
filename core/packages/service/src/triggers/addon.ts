// v0.8 agentic defence (VS-6): the pinned `security` add-on pack of `alert` runs. It loads only
// when the applied configuration locks it (`EffectiveConfig.addOnPacks.security`: `packs.security`
// in `factory.yaml`, its lock entry, `packs.allow`), through the pack source's own checks (commit,
// tree hash; `loadAddOnPack` reads text only). No pin: no alert run has an agent (fail closed).
import type { AddOnPackContents, EffectiveConfig } from '@asf/api';
import { PackRefused, type PackSource } from '../context.js';
import { packsAllowOf } from '../packs/allow.js';

/** The loaded security pack of `config`, or the rule that refused it. */
export async function securityPackOf(
  ctx: { packSource: PackSource },
  config: EffectiveConfig,
): Promise<{ pack: AddOnPackContents } | { rules: string[] }> {
  const lock = config.addOnPacks?.security;
  if (!lock) return { rules: ['no-security-pack'] };
  if (!ctx.packSource.loadSecurity) return { rules: ['pack-unavailable'] };
  try {
    return { pack: await ctx.packSource.loadSecurity(lock, packsAllowOf(config)) };
  } catch (err) {
    return { rules: [err instanceof PackRefused ? `pack-${err.check}` : 'pack-unavailable'] };
  }
}

/**
 * The `tools` of an add-on agent (`security:<name>`) in the security pack the applied configuration
 * locks, as last loaded (the launch loads it before the step starts); null when it is not loaded or
 * names no such agent. The raise sink reads it for an `alert` run's scan step (never the lane's).
 */
export function securityAgentTools(
  ctx: { packSource?: PackSource; factory: { current(): EffectiveConfig | null } },
  agent: string,
): readonly string[] | null {
  const lock = ctx.factory.current()?.addOnPacks?.security;
  if (!lock || !ctx.packSource?.loadedSecurity || !agent.startsWith('security:')) return null;
  const pack = ctx.packSource.loadedSecurity(lock);
  const name = agent.slice('security:'.length);
  const a = pack && Object.hasOwn(pack.agents, name) ? pack.agents[name] : undefined;
  return a?.name === agent ? [...(a.tools ?? [])] : null;
}
