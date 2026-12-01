# Requests from ahead-v08-value (`packages/value`, built ahead for v0.8 V8-5/V8-6)

The package imports no workspace package, so nothing below blocks it. These are for V8-0 (wave A)
and the coordinator. Status lines are for the coordinator.

## 1. (coordinator) Register the package in the solution build
- Why: `core/tsconfig.json` lists every project; the brief forbids editing it from a build-ahead
  worktree. Vitest, Biome and dependency-cruiser already pick the package up (verified).
- Diff (`core/tsconfig.json`, `references`): add `{ "path": "./packages/value" }` (no dependencies, any position).
- `pnpm-lock.yaml` gains the `packages/value` importer (dev deps from the catalog only); it is in the commit.

## 2. (V8-0, api `states.ts`) `VERDICTS`
- Why: plan §5 names `VERDICTS`; the package defines it in `src/proposed-contract.ts`.
- Diff:
  ```ts
  +/** The three words of a value note (docs/value §3), in the table's order. */
  +export const VERDICTS = ['better', 'no better', 'cannot tell'] as const;
  +export type Verdict = (typeof VERDICTS)[number];
  ```
  Then `@asf/value` re-exports `VERDICTS` from `@asf/api` and `src/proposed-contract.ts` goes.

## 3. (V8-0, api `events.ts`) `value.note` event data
- Why: plan §5 lists `value.note`; docs/value §4 "linked from one digest event line". Counts and words only.
- Diff (`LOG_EVENTS`):
  ```ts
  +  'value.note': z
  +    .object({
  +      app: z.string().min(1).max(64),
  +      week: z.number().int().min(12).multipleOf(12),
  +      path: z.string().regex(/^\.factory\/value\/week-\d{2,3}\.md$/),
  +      prUrl: z.string().url(),
  +      governing: z.enum(VERDICTS),
  +      words: z
  +        .array(z.object({ number: z.union([z.literal(3), z.literal(4)]), word: z.enum(VERDICTS),
  +          standing: z.enum(['binding', 'provisional']) }).strict())
  +        .max(2),
  +    })
  +    .strict(),
  ```
  (Shape in `src/proposed-contract.ts` `ValueNoteEventData`.)

## 4. (V8-0, api `actions.ts`) `DigestView.valueNote?`
- Diff: `valueNote?: { app: string; week: number; governing: Verdict; prUrl: string }` on the digest view
  (shape `DigestValueNote` in `src/proposed-contract.ts`).

## 5. (owner / V8-5) Where the code lives, and the import rule
- Plan §4 puts `judge.ts` and `simulate.ts` inside `packages/heartbeat`, and §8 wave B says heartbeat
  imports only `seams` and `api`. Two options:
  - (a) V8-5 adds `@asf/value` as a dependency of `@asf/heartbeat` and a dependency-cruiser rule
    `heartbeat-imports-only-seams-api-value`; `judge`/`simulate` in heartbeat are one-line calls
    (plan 3.4: "thin calls to it"). Recommended: the client's CI rerun can depend on this one
    small package, with no seams or api.
  - (b) V8-5 moves `packages/value/src/**` into `packages/heartbeat/src/value/**` unchanged.

## 6. (owner, call 6) The statistics package
- Plan call 6 recommends `statsmodels` in a network-less job and "no hand-written statistics (value 4)".
  This package implements the model in TypeScript with no dependency (reasons in
  `notes/ahead-v08-value.md`, "The statistics choice"). If VA-1 keeps `statsmodels`, this package
  stays the reference the fixtures are checked against and V8-5 makes `judge` call the Python job;
  if VA-1 accepts the in-package method, value §"Values check" row 4 needs the owner's amendment.
