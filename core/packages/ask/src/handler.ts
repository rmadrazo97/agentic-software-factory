// The `ask` action (plan-v1.x §4 "ASK"; design "Asking" 1 to 6). One read-only service action:
// checked quotes from certified context, or "not found". The order of the checks:
//
//   1. switch       off → `not-enabled` (the card: a direct call to an off module)
//   2. asker        anything but a member → `not-member`; nothing else is touched (ASK-5)
//   3. input        `AskInputSchema`; hidden text → `hidden-text`
//   4. cap          a cheap count first, so a capped person costs no forge call (ASK-4)
//                   then the slots: all at work → `factory-busy`; paused → `factory-paused`
//   5. admit        the ask's run row first (D3), then count and insert in one locked transaction
//                   (ASK-4); the masked question only (ASK-3). From here the question counts
//   6. mount        access checks and reads; forge down → `forge-unavailable` (ASK-1, ASK-4)
//   7. run          the `ask` step over the mount tar, the masked question as data (ASK-5); no slot
//                   after all → refused as in 4, and the question does not count
//   8. check        every claim's quote at `path@commit` in the mount (ASK-2)
//   9. reply        masked quotes with `behind` and `overdue` (ASK-3); cited paths to the log
//
// The reply goes back to the caller only; this module posts, comments and publishes nothing.
import { ApiError, type ApiErrorCode, findHiddenText, mask, type Repo } from '@asf/api';
import {
  type AnswerRunner,
  ASK_LIMITS,
  type AskEvent,
  type Asker,
  AskInputSchema,
  type AskLogStore,
  type AskRefusal,
  type AskReply,
  AskReplySchema,
  NO_SLOT,
} from './contract.js';
import { buildMount, MountError, type MountForge, mountFiles, mountSources, mountTar } from './mount.js';
import { checkQuotes, parseAnswer, toClaims } from './quotes.js';
import type { AskSwitch } from './switch.js';

const DAY_MS = 24 * 60 * 60 * 1000;

const REFUSAL_CODES: Readonly<Record<AskRefusal, ApiErrorCode>> = {
  'not-enabled': 'forbidden',
  'not-member': 'forbidden',
  'hidden-text': 'refused',
  'cap-per-day': 'refused',
  'factory-busy': 'unavailable',
  'factory-paused': 'unavailable',
  'forge-unavailable': 'unavailable',
  'mount-too-large': 'refused',
  'answer-failed': 'unavailable',
};

/** Fixed messages: no repo, path, count or question text in any refusal (ASK-5). */
const REFUSAL_MESSAGES: Readonly<Record<AskRefusal, string>> = {
  'not-enabled': 'ask is not enabled on this factory',
  'not-member': 'ask is for members of this factory',
  'hidden-text': 'the question holds invisible or bidirectional characters',
  'cap-per-day': `ask allows ${ASK_LIMITS.perPersonPerDay} questions a day per person`,
  'factory-busy': 'the factory is busy; ask again in a few minutes',
  'factory-paused': 'the factory is paused; ask again when it runs',
  'forge-unavailable': 'the factory could not check on GitHub what you can read; try again later',
  'mount-too-large': 'the context is larger than ask can read',
  'answer-failed': 'no answer this time (a request may have needed the factory); try again later',
};

export function askRefusal(rule: AskRefusal): ApiError {
  return new ApiError(REFUSAL_CODES[rule], REFUSAL_MESSAGES[rule], rule);
}

export interface AskDeps {
  /** Read on every call, so a config apply that removes the agent turns `ask` off at once. */
  askSwitch: () => AskSwitch;
  /**
   * The applied config: the control repo, the apps and `dataBoundaries.deny`. v1.x MAP (fix
   * round): `contextScope`, a repo's context-review globs (its app roots' `context/`), so an
   * app root's context is mounted too; absent: the repo root's `context/` only.
   */
  config: () => {
    controlRepo: Repo;
    apps: Record<string, { repo: Repo }>;
    deny: readonly string[];
    contextScope?: (repo: Repo) => readonly string[];
  };
  forge: MountForge;
  store: AskLogStore;
  runner: AnswerRunner;
  now: () => Date;
  /** Run-log rows (numbers and codes only). */
  log?: (e: AskEvent) => void;
}

export interface AskModule {
  ask(input: unknown, asker: Asker): Promise<AskReply>;
  /** The daily tick: deletes log rows older than 30 days. */
  expire(): Promise<number>;
}

export function createAsk(deps: AskDeps): AskModule {
  const log = deps.log ?? (() => undefined);
  const refuse = (rule: AskRefusal): never => {
    log({ event: 'ask.refused', data: { rule } });
    throw askRefusal(rule);
  };

  return {
    async expire() {
      return deps.store.expire(deps.now());
    },

    async ask(input, asker) {
      // 1. switch. Off answers the same whatever the asker or input.
      if (!deps.askSwitch().on) refuse('not-enabled');
      // 2. asker. External agents, non-members and unlinked chat accounts get nothing.
      if (asker.kind !== 'member') refuse('not-member');
      const member = asker as Extract<Asker, { kind: 'member' }>;
      // 3. input. The question is data: masked before it is stored or run.
      const parsed = AskInputSchema.safeParse(input);
      if (!parsed.success) throw new ApiError('invalid-input', 'ask takes {question}, at most 1000 characters');
      const question = parsed.data.question;
      if (findHiddenText(question).length > 0) refuse('hidden-text');
      const maskedQuestion = mask(question);
      // 4. cap, cheap first.
      const now = deps.now();
      const since = new Date(now.getTime() - DAY_MS);
      if ((await deps.store.countSince(member.personId, since)) >= ASK_LIMITS.perPersonPerDay) refuse('cap-per-day');
      // A question never waits for a slot (it would hold up a request), so it costs nothing here.
      const busy = await deps.runner.busy();
      if (busy) refuse(busy);
      // 5. admit, under the lock, naming the ask's run (D3: recorded first).
      const { runId } = await deps.runner.open({ personId: member.personId });
      const adm = await deps.store.admit({
        runId,
        personId: member.personId,
        maskedQuestion,
        at: now,
        perDay: ASK_LIMITS.perPersonPerDay,
      });
      if ('refused' in adm) {
        await deps.runner.abandon(runId);
        refuse('cap-per-day');
      }
      const id = (adm as Extract<typeof adm, { admitted: unknown }>).admitted.id;
      // 6. mount.
      let mount: Awaited<ReturnType<typeof buildMount>>;
      try {
        const cfg = deps.config();
        mount = await buildMount({
          forge: deps.forge,
          sources: mountSources({ controlRepo: cfg.controlRepo, apps: cfg.apps }),
          asker: member.forge,
          deny: cfg.deny,
          ...(cfg.contextScope ? { scopeOf: cfg.contextScope } : {}),
        });
      } catch (e) {
        await deps.runner.abandon(runId);
        if (e instanceof MountError) refuse(e.rule);
        throw e;
      }
      // Nothing this person can read: nothing to ask a model about.
      if (mount.repos.length === 0) {
        await deps.runner.abandon(runId, 'done');
        log({ event: 'ask.answered', data: { claims: 0, dropped: 0, repos: 0 } });
        return { claims: [], notFound: true };
      }
      // 7. run.
      let output: unknown | null;
      try {
        output = await deps.runner.run({
          runId,
          mountTar: await mountTar(mount),
          mountFiles: mountFiles(mount),
          input: { question: maskedQuestion, scopes: mount.repos.map((r) => ({ scope: r.folder, commit: r.commit })) },
        });
      } catch {
        output = null;
      }
      if (output === NO_SLOT) {
        await deps.store.withdraw(id);
        refuse((await deps.runner.busy()) ?? 'factory-busy');
      }
      const answer = output === null ? null : parseAnswer(output);
      if (!answer) refuse('answer-failed');
      // 8. check.
      const { kept, dropped } = checkQuotes(answer as NonNullable<typeof answer>, mount);
      // 9. reply.
      const claims = await toClaims(kept, mount, now);
      await deps.store.cited(
        id,
        claims.map((c) => `${c.scope}/${c.path}`),
      );
      log({
        event: 'ask.answered',
        data: { claims: claims.length, dropped: dropped.length, repos: mount.repos.length },
      });
      return AskReplySchema.parse({ claims, notFound: claims.length === 0 });
    },
  };
}
