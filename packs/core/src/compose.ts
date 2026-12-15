// Builds the `CorePack` value from checked sources. All text is fixed at load: nothing from a
// request, brief or repo is ever added, except triage's stdin, which frames the app's notes and the
// masked request.
// The same files make the same value in the service's `loadPack` (v0.3 §3.5), which reads the
// pinned pack's files only: see `layout.ts` for the composition both follow.
import type { CorePack, PackKitStepKind, PackSkill } from '@asf/api';
import { KIT_COMPOSITION, type KitSource, REVIEW_COMPOSITION, SESSION_COMPOSITION, type SkillName } from './layout.js';
import type { PackSources } from './sources.js';

function part(sources: PackSources, source: KitSource): string {
  if (source === 'card') return sources.card;
  if (source === 'card:answer') return sources.answer.card;
  if (source.startsWith('skill:')) return sources.skills[source.slice('skill:'.length) as SkillName];
  return sources.kit[source as Exclude<KitSource, 'card' | 'card:answer' | `skill:${string}`>];
}

function compose(sources: PackSources, parts: readonly KitSource[]): string {
  return `${parts.map((p) => part(sources, p)).join('\n\n')}\n`;
}

const skill = (sources: PackSources, name: SkillName): PackSkill =>
  Object.freeze({ name: `core:${name}`, body: `${sources.skills[name]}\n` });

export function composeCorePack(sources: PackSources): CorePack {
  const kitText = Object.fromEntries(
    (Object.keys(KIT_COMPOSITION) as PackKitStepKind[]).map((kind) => [kind, compose(sources, KIT_COMPOSITION[kind])]),
  ) as Record<PackKitStepKind, string>;
  const { beforeNotes, beforeRequest } = sources.triageStdin;
  // v0.8 (V8-7): `sre` rides along as `CorePack.agents.sre` (proposed for V8-0's `pack.ts`; the
  // maintenance lane's card). No step kind composes it yet: no kit text holds it.
  const agents = {
    implementer: Object.freeze({ name: 'core:implementer', card: `${sources.card}\n`, tools: sources.tools }),
    sre: Object.freeze({ name: 'core:sre', card: `${sources.sre.card}\n`, tools: sources.sre.tools }),
    // v1.x ASK (wave 1): the `ask` step's card (its kit text composes it).
    answer: Object.freeze({ name: 'core:answer', card: `${sources.answer.card}\n`, tools: sources.answer.tools }),
  };
  const pack: CorePack = {
    name: 'core',
    version: sources.version,
    agents: Object.freeze(agents),
    skills: Object.freeze({
      triage: skill(sources, 'triage'),
      verify: skill(sources, 'verify'),
      interview: skill(sources, 'interview'),
      spec: skill(sources, 'spec'),
      onboard: skill(sources, 'onboard'),
      raise: skill(sources, 'raise'),
      answer: skill(sources, 'answer'),
      migrate: skill(sources, 'migrate'),
      // autonomy AU-4
      review: skill(sources, 'review'),
    }),
    kitText: Object.freeze(kitText),
    stdin: Object.freeze({ ...sources.stdin }),
    // The template's text, the notes at their place, then the request verbatim: concatenation,
    // never a replace, so nothing in either (`$&`, a second placeholder) is ever expanded,
    // and the request runs to the end of the input, so no text inside it can close a delimiter.
    triageStdin: (maskedRequest: string, notes = ''): string =>
      beforeNotes === null
        ? beforeRequest + maskedRequest
        : `${beforeNotes}${notes === '' ? '' : `${notes}\n`}${beforeRequest}${maskedRequest}`,
    ...(beforeNotes === null ? {} : { triageNotes: true as const }),
    sessionKitText: compose(sources, SESSION_COMPOSITION),
    onboardScripts: Object.freeze(sources.onboardScripts.map((f) => Object.freeze({ ...f }))),
    // A pack read from a local folder has no lock: the service runs no step with it (§3.5).
    source: null,
    // Autonomy AU-4, AU-6 (as `loadPack`'s `autonomyOf`): the review kit and the checks rule.
    autonomy: Object.freeze({
      review: Object.freeze({ kitText: compose(sources, REVIEW_COMPOSITION) }),
      checksRule: `${sources.kit.checks}\n`,
    }),
  };
  return Object.freeze(pack);
}
