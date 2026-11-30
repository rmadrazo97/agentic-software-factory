// Builds the `CorePack` value from checked sources. All text is fixed at load: nothing from a
// request, brief or repo is ever added, except triage's stdin, which frames the masked request.
import type { CorePack, StepKind } from '@asf/api';
import { KIT_COMPOSITION, type KitSource, SESSION_COMPOSITION } from './layout.js';
import type { PackSources } from './sources.js';

function part(sources: PackSources, source: KitSource): string {
  if (source === 'card') return sources.card;
  if (source === 'skill:triage') return sources.skills.triage;
  if (source === 'skill:verify') return sources.skills.verify;
  return sources.kit[source];
}

function compose(sources: PackSources, parts: readonly KitSource[]): string {
  return `${parts.map((p) => part(sources, p)).join('\n\n')}\n`;
}

export function composeCorePack(sources: PackSources): CorePack {
  const kitText = Object.fromEntries(
    (Object.keys(KIT_COMPOSITION) as StepKind[]).map((kind) => [kind, compose(sources, KIT_COMPOSITION[kind])]),
  ) as Record<StepKind, string>;
  const triagePrefix = `${sources.stdin.triage}\n`;
  const pack: CorePack = {
    name: 'core',
    version: sources.version,
    agents: { implementer: Object.freeze({ name: 'core:implementer', card: `${sources.card}\n` }) },
    skills: {
      triage: Object.freeze({ name: 'core:triage', body: `${sources.skills.triage}\n` }),
      verify: Object.freeze({ name: 'core:verify', body: `${sources.skills.verify}\n` }),
    },
    kitText: Object.freeze(kitText),
    stdin: Object.freeze({ build: sources.stdin.build, fix: sources.stdin.fix, verify: sources.stdin.verify }),
    // The request runs to the end of the input, so no text inside it can close a delimiter early.
    triageStdin: (maskedRequest: string): string => triagePrefix + maskedRequest,
    sessionKitText: compose(sources, SESSION_COMPOSITION),
  };
  return Object.freeze(pack);
}
