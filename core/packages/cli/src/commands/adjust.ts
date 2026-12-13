// GH-115 part 3 (specs/GH-115/3-adjust-cancel-answer.md): `factory adjust` (and `factory cancel`),
// the owner's decisions besides accept. Both refuse inside an agent session before any call to the
// service (`AGENT_ENV_MARKERS`, as `factory accept`): an agent in the owner's shell must not use
// the owner's API token to decide.
// - `factory adjust <key> --note "<text>"`: the draft goes back to triage with the note.
// - `factory adjust <key> --answer <n>=<text>...`: an accept with the owner's own answers. It prints
//   the whole brief and asks for the typed key at a terminal only, as `factory accept` does, and
//   sends the GitHub user token (cached for at most 8 hours).
// `factory cancel` is in `cancel.ts`.
import { ADJUST_NOTE_MAX, type AdjustAnswer, type ApiClient, ApiError, STEP_LIMITS } from '@asf/api';
import type { CliDeps } from '../deps.js';
import { CliError, EXIT, type ExitCode } from '../errors.js';
import { dropUserToken, getUserToken } from '../user-token.js';
import { agentSessionRefusal, isUserTokenRefusal, itemStatus, showDraftBrief, typedKeyRefusal } from './accept.js';

export const ADJUST_USAGE = 'factory adjust <key> --note "<text>" | --answer <n>=<text>...';

/** `1=text` pairs → answers: each question number once, a text within the limit. */
export function parseAdjustAnswers(pairs: readonly string[]): AdjustAnswer[] {
  const seen = new Set<number>();
  const out: AdjustAnswer[] = [];
  for (const pair of pairs) {
    const m = /^([1-9][0-9]*)=([\s\S]*)$/.exec(pair);
    const n = m ? Number(m[1]) : Number.NaN;
    if (!m || n > STEP_LIMITS.questionsMax) {
      throw new CliError(`"${pair.slice(0, 20)}" is not <n>=<text> (n from 1 to ${STEP_LIMITS.questionsMax})`);
    }
    if (seen.has(n)) throw new CliError(`question ${n} is answered twice`);
    seen.add(n);
    const text = m[2] ?? '';
    if (text.trim() === '') throw new CliError(`the answer to question ${n} is empty`);
    if (text.length > STEP_LIMITS.answer) {
      throw new CliError(`the answer to question ${n} is longer than ${STEP_LIMITS.answer} characters`);
    }
    out.push({ n, text });
  }
  return out;
}

/** The refusal of `verb` inside an agent session, before any call; nothing is sent. */
export function assertNoAgentSession(deps: CliDeps, verb: string): void {
  const refusal = agentSessionRefusal(deps, verb);
  if (refusal) throw new CliError(`${refusal}. Nothing was changed.`, EXIT.refused);
}

export interface AdjustOptions {
  note?: string;
  answer?: string[];
}

/**
 * Checks what can be checked before any call: no agent session (both modes), exactly one mode,
 * and for `--answer` a person at a terminal. The program runs it before it connects.
 */
export function assertAdjustPossible(deps: CliDeps, o: AdjustOptions): void {
  assertNoAgentSession(deps, 'adjust');
  const note = o.note !== undefined;
  const answer = (o.answer?.length ?? 0) > 0;
  if (note === answer) throw new CliError(`give either --note or --answer: ${ADJUST_USAGE}`);
  if (note) {
    const text = o.note?.trim() ?? '';
    if (text === '') throw new CliError('the note is empty');
    if (text.length > ADJUST_NOTE_MAX) throw new CliError(`the note is longer than ${ADJUST_NOTE_MAX} characters`);
    return;
  }
  parseAdjustAnswers(o.answer ?? []);
  const refusal = typedKeyRefusal(deps, 'adjust');
  if (refusal) throw new CliError(`${refusal}. Nothing was changed.`, EXIT.refused);
}

export async function adjustCommand(
  deps: CliDeps,
  client: ApiClient,
  key: string,
  o: AdjustOptions,
): Promise<ExitCode> {
  assertAdjustPossible(deps, o);
  const s = await itemStatus(client, key);
  if (o.note !== undefined) {
    const b = s.brief;
    if (b?.status !== 'draft') throw new CliError(`${key} has no draft brief to adjust`, EXIT.refused);
    const r = await client.adjust({ key, mode: 'triage', version: b.version, note: o.note.trim() });
    deps.io.out(`${r.key}: back to triage with your note (draft v${b.version}). Follow it: factory status ${r.key}`);
    return EXIT.ok;
  }
  const answers = parseAdjustAnswers(o.answer ?? []);
  const { brief: b, sha256 } = showDraftBrief(deps, key, s);
  if (b.questions.length === 0) throw new CliError(`${key}'s brief has no questions: factory accept ${key}`);
  // The typed key, at a terminal only (checked again: nothing is asked from piped input).
  const refusal = typedKeyRefusal(deps, 'adjust');
  if (refusal) throw new CliError(`${refusal}. Nothing was changed.`, EXIT.refused);
  const typed = (
    await deps.io.prompt(
      `Type ${key} to accept this brief with your ${answers.length} answer(s) (anything else cancels): `,
    )
  )?.trim();
  if (typed !== key) {
    deps.io.err('Not accepted.');
    return EXIT.refused;
  }
  const userToken = await getUserToken(deps);
  try {
    const r = await client.adjust({
      key,
      mode: 'accept',
      confirmKey: typed,
      version: b.version,
      sha256,
      answers,
      userToken,
    });
    if (r.state !== 'queued' || !('runId' in r)) throw new CliError('the service answered adjust without a run');
    deps.io.out(
      `Accepted ${r.key} with your answers: run ${r.runId} is ${r.state}. Follow it: factory status ${r.key} --watch`,
    );
    return EXIT.ok;
  } catch (e) {
    if (e instanceof ApiError && isUserTokenRefusal(e)) {
      await dropUserToken(deps.homeDir, deps.instance);
      deps.io.err('The cached GitHub token was dropped; the next accept signs in again.');
    }
    throw e;
  }
}
