// What `packs.core` resolves to in v0.1: the pack built into the service (`@asf/pack-core`,
// plan §2). Spec does not import the pack; it only needs the names a reference may resolve to.
// `packs.core.{git, ref}` are inert and no `factory.lock` is read.

export const CORE_PACK_ALIAS = 'core';

export const BUILT_IN_CORE_PACK = {
  agents: ['implementer'],
  skills: ['triage', 'verify'],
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
