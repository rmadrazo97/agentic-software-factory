// GH-115 part 3 (specs/GH-115/3-adjust-cancel-answer.md): `factory adjust` (and `factory cancel`),
// the owner's decisions besides accept. Both refuse inside an agent session before any call to the
// service (`AGENT_ENV_MARKERS`, as `factory accept`): an agent in the owner's shell must not use
// the owner's API token to decide.
// - `factory adjust <key> --note "<text>"`: the draft goes back to triage with the note.
// - `factory adjust <key> --answer <n>=<text>...`: an accept with the owner's own answers. It prints
//   the whole brief and asks for the typed key at a terminal only, as `factory accept` does, and
//   sends the GitHub user token (cached for at most 8 hours). `--remember <n>` keeps that answer in the
//   app's notes, `--remember <n>="<sentence>"` a sentence of the owner's: each is printed, as it will be
//   kept and where, before the typed key.
// `factory cancel` is in `cancel.ts`.
import {
  ADJUST_NOTE_MAX,
  type AdjustAnswer,
  type ApiClient,
  ApiError,
  type CliAdjustAnswer,
  decisionNotePath,
  mask,
  RememberSchema,
  STEP_LIMITS,
} from '@asf/api';
import type { CliDeps } from '../deps.js';
import { CliError, EXIT, type ExitCode } from '../errors.js';
import { line } from '../render.js';
import { dropUserToken, getUserToken } from '../user-token.js';
import { agentSessionRefusal, isUserTokenRefusal, itemStatus, showDraftBrief, typedKeyRefusal } from './accept.js';

export const ADJUST_USAGE =
  'factory adjust <key> --note "<text>" | --answer <n>=<text>... [--remember <n>[=<sentence>]...]';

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

/** `answers` with what `--remember` asks: `n`, the answer itself, or `n=<one sentence>`. */
export function withRemember(answers: readonly AdjustAnswer[], pairs: readonly string[]): CliAdjustAnswer[] {
  const asked = new Map<number, string | true>();
  for (const pair of pairs) {
    const m = /^([1-9][0-9]*)(?:=([\s\S]*))?$/.exec(pair);
    if (!m) throw new CliError(`"${line(pair.slice(0, 20))}" is not <n> or <n>=<sentence>`);
    const n = Number(m[1]);
    if (!answers.some((a) => a.n === n)) throw new CliError(`--remember ${n} needs your --answer ${n}=<text>`);
    if (asked.has(n)) throw new CliError(`--remember ${n} is given twice`);
    const sentence = m[2] === undefined ? true : m[2].trim();
    // Masked too: the service keeps it so.
    if (![sentence, sentence === true || mask(sentence)].every((s) => RememberSchema.safeParse(s).success)) {
      throw new CliError(`what to remember of question ${n} is one line of 1 to ${STEP_LIMITS.remember} characters`);
    }
    asked.set(n, sentence);
  }
  return answers.map((a) => {
    const remember = asked.get(a.n);
    return remember === undefined ? a : { ...a, remember };
  });
}

/** What will be kept, as the service keeps it (masked), where, and who may read it. */
function rememberLines(
  key: string,
  appRoot: string,
  questions: readonly string[],
  answers: readonly CliAdjustAnswer[],
): string[] {
  const kept = answers.filter((a) => a.remember !== undefined);
  if (kept.length === 0) return [];
  return [
    `It will remember (${kept.length})`,
    ...kept.flatMap((a) => [
      `  ${decisionNotePath(key, a.n, appRoot)}`,
      `    asked: ${line(questions[a.n - 1] ?? '')}`,
      `    kept:  ${line(mask(a.remember === true ? a.text : (a.remember as string)))}`,
    ]),
    "Each goes into the app's repository with this change (under the next free number if that name is taken) and",
    "stays in its history. If the app's repository is public, it becomes public.",
    '',
  ];
}

/** The refusal of `verb` inside an agent session, before any call; nothing is sent. */
export function assertNoAgentSession(deps: CliDeps, verb: string): void {
  const refusal = agentSessionRefusal(deps, verb);
  if (refusal) throw new CliError(`${refusal}. Nothing was changed.`, EXIT.refused);
}

export interface AdjustOptions {
  note?: string;
  answer?: string[];
  remember?: string[];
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
    if (o.remember !== undefined) throw new CliError('--remember goes with --answer, not with --note');
    const text = o.note?.trim() ?? '';
    if (text === '') throw new CliError('the note is empty');
    if (text.length > ADJUST_NOTE_MAX) throw new CliError(`the note is longer than ${ADJUST_NOTE_MAX} characters`);
    return;
  }
  withRemember(parseAdjustAnswers(o.answer ?? []), o.remember ?? []);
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
  const answers = withRemember(parseAdjustAnswers(o.answer ?? []), o.remember ?? []);
  const { brief: b, sha256 } = showDraftBrief(deps, key, s);
  if (b.questions.length === 0) throw new CliError(`${key}'s brief has no questions: factory accept ${key}`);
  if (answers.some((a) => a.remember !== undefined)) {
    if (b.route === 'program') {
      throw new CliError(`${key}'s plan only writes specs, so nothing of it is remembered: leave --remember out`);
    }
    const app = (await client.config({})).apps.find((a) => a.name === s.item.app);
    for (const l of rememberLines(key, app?.path ?? '', b.questions, answers)) deps.io.out(l);
  }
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
