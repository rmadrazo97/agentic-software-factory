// `factory answer <key> [<n> <text> | <n> --recommended]...` (v0.3 §3.1 step 3). Every open
// question of the item's parked run is answered at once; the service takes them from the
// requester only, masks the text, and queues the same run on its branch. With no answers given
// the questions are shown, and a person at a terminal is asked for each one (Enter takes the
// recommended answer).
import { type AnswerItem, type ApiClient, ApiError, STEP_LIMITS } from '@asf/api';
import { draftQuestions, notWaitingText } from '../answer-command.js';
import type { CliDeps } from '../deps.js';
import { CliError, EXIT, type ExitCode } from '../errors.js';
import { renderQuestions } from '../render.js';
import { itemStatus } from './accept.js';

/** The flag that takes the step's recommended answer for the question before it. */
export const RECOMMENDED_FLAG = '--recommended';

export const ANSWER_USAGE = `factory answer <key> <n> "<text>" | <n> ${RECOMMENDED_FLAG} ...`;

/** `1 "text" 2 --recommended` → answers. Each question number once; text within the limit. */
export function parseAnswers(tokens: readonly string[]): AnswerItem[] {
  if (tokens.length % 2 !== 0) {
    throw new CliError(`each question number needs a text or ${RECOMMENDED_FLAG}: ${ANSWER_USAGE}`);
  }
  const seen = new Set<number>();
  const out: AnswerItem[] = [];
  for (let i = 0; i < tokens.length; i += 2) {
    const nText = tokens[i] ?? '';
    const value = tokens[i + 1] ?? '';
    const n = Number(nText);
    if (!/^[1-9][0-9]*$/.test(nText) || n > STEP_LIMITS.questionsMax) {
      throw new CliError(`"${nText.slice(0, 20)}" is not a question number (1 to ${STEP_LIMITS.questionsMax})`);
    }
    if (seen.has(n)) throw new CliError(`question ${n} is answered twice`);
    seen.add(n);
    if (value === RECOMMENDED_FLAG) {
      out.push({ n, recommended: true });
      continue;
    }
    if (value.trim() === '')
      throw new CliError(`the answer to question ${n} is empty: give a text or ${RECOMMENDED_FLAG}`);
    if (value.length > STEP_LIMITS.answer) {
      throw new CliError(`the answer to question ${n} is longer than ${STEP_LIMITS.answer} characters`);
    }
    out.push({ n, text: value });
  }
  return out.sort((a, b) => a.n - b.n);
}

/** Asks a person at a terminal for each question; null when input ended (nothing is sent). */
async function askEach(deps: CliDeps, numbers: readonly number[]): Promise<AnswerItem[] | null> {
  const out: AnswerItem[] = [];
  for (const n of numbers) {
    const typed = await deps.io.prompt(`Answer ${n} (Enter takes the recommended answer): `);
    if (typed === null) return null;
    const text = typed.trim();
    if (text.length > STEP_LIMITS.answer) {
      throw new CliError(`the answer to question ${n} is longer than ${STEP_LIMITS.answer} characters`);
    }
    out.push(text === '' ? { n, recommended: true } : { n, text });
  }
  return out;
}

export async function answerCommand(
  deps: CliDeps,
  client: ApiClient,
  key: string,
  tokens: readonly string[],
): Promise<ExitCode> {
  let answers: AnswerItem[];
  if (tokens.length > 0) {
    answers = parseAnswers(tokens);
  } else {
    const s = await itemStatus(client, key);
    const r = s.run;
    if (r?.state !== 'waiting' || r.waitKind !== 'answer') {
      throw new CliError(notWaitingText(s), EXIT.refused);
    }
    const questions = r.questions ?? [];
    if (questions.length === 0) throw new CliError(`the service did not show ${key}'s questions`, EXIT.refused);
    deps.io.out(renderQuestions(key, questions));
    deps.io.out('');
    if (!deps.io.isInteractive()) {
      deps.io.err(`Nothing answered. Answer every question at once: ${ANSWER_USAGE}`);
      return EXIT.refused;
    }
    const asked = await askEach(
      deps,
      questions.map((q) => q.n),
    );
    if (!asked) {
      deps.io.err('Nothing answered.');
      return EXIT.refused;
    }
    answers = asked;
  }
  const r = await client.answer({ key, answers }).catch(async (e: unknown) => {
    // The service's refusal names no command: a plan's questions have their own.
    const s =
      e instanceof ApiError && e.rule === 'not-waiting' ? await itemStatus(client, key).catch(() => null) : null;
    throw s && draftQuestions(s) > 0 ? new CliError(notWaitingText(s), EXIT.refused) : e;
  });
  const n = answers.length;
  deps.io.out(
    `Answered ${n} question${n === 1 ? '' : 's'} of ${r.key}: run ${r.runId} is ${r.state} on its branch. Follow it: factory status ${r.key} --watch`,
  );
  return EXIT.ok;
}
