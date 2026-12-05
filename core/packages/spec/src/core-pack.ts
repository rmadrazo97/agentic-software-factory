// The names a `core:` reference may resolve to. v0.1 and v0.2: the pack built into the service.
// v0.3 (plan-v0.3 §3.5): core is a pinned pack fetched at apply, but its shape is fixed by the
// `CorePack` contract (api `pack.ts`), so the resolve layer still checks agent and skill names
// from the files alone. Core ships no policy; a `core:<policy>` reference resolves when the pack
// loads (pack/policies.ts), where a missing one is refused.

export const CORE_PACK_ALIAS = 'core';

/**
 * The add-on packs the service loads today (v1.x wave 1 fix, correctness review 5). `ADD_ON_PACKS`
 * (api) is the static list the lock format admits; a pin of an alias outside this list would
 * validate and then load nothing, so `factory.yaml` and the resolve layer refuse it until its
 * module's wiring loads it. v1.x NPR (wave 3 wiring): `new-product` loads (apply checks its pin as
 * the core pack's; its skill joins the `spec` step's kit while pinned).
 */
// AU-19: `visual` loads too (apply checks its pin as the core pack's; its skills join `triage` and `spec`).
export const LOADED_ADD_ON_PACKS: readonly string[] = ['security', 'new-product', 'visual'];

export const BUILT_IN_CORE_PACK = {
  // v0.8 (3.6): `sre`, the maintenance lane's card (optional in a pack: `CorePack.agents.sre`).
  // v1.x CUR (wave 2): `context-review`, the curator a `schedule` lane may name (the service's own
  // run; naming it switches nothing on without the deployment's cron and the app's trigger, X-3).
  agents: ['implementer', 'sre', 'context-review'],
  // v0.5: `raise` (optional in a pack: `CorePack.skills.raise`).
  skills: ['triage', 'verify', 'interview', 'spec', 'onboard', 'raise'],
  policies: [] as string[],
} as const;

export type RefKind = 'agent' | 'skill' | 'policy';

export function builtInHas(kind: RefKind, name: string): boolean {
  const list: readonly string[] =
    kind === 'agent'
      ? BUILT_IN_CORE_PACK.agents
      : kind === 'skill'
        ? BUILT_IN_CORE_PACK.skills
        : BUILT_IN_CORE_PACK.policies;
  return list.includes(name);
}

/** `alias:name` → `{ alias, name }`; a bare name has a null alias. */
export function splitRef(ref: string): { alias: string | null; name: string } {
  const i = ref.indexOf(':');
  return i < 0 ? { alias: null, name: ref } : { alias: ref.slice(0, i), name: ref.slice(i + 1) };
}
