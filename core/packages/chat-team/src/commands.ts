// Team text → one command. Only the command word and its fixed arguments are read; the text of
// `request` and `ask` is passed on unchanged as untrusted input (CHT-5) and is never parsed for
// further commands or links. Owner actions stay on the owner's pinned DM and the CLI.
// GH-115 part 5: with `chat` in the decision doors (`decisions`), the owner's `accept`, `adjust`,
// `confirm`, `cancel` and `answer` are parsed here; the service decides who may use them. Off, `adjust`,
// `confirm` and `cancel` are unknown commands, `accept` the hand-over and `answer` the owner-only pointer.
import {
  ADJUST_NOTE_MAX,
  AppNameSchema,
  ASK_LIMITS,
  PERSON_CLOSE_REASONS,
  type PersonCloseReason,
  STEP_LIMITS,
  WorkItemKeySchema,
} from '@asf/api';
import type { ChatAnswer } from './contract.js';

export type TeamHelpProblem =
  | 'unknown'
  | 'bad-key'
  | 'empty'
  | 'too-long'
  | 'bad-app'
  | 'bad-arguments'
  | 'bad-decision';

/** Commands a team member cannot use here: the owner's DM door and the CLI hold them. */
export const OWNER_ONLY_COMMANDS = [
  'pause',
  'resume',
  'kill',
  'retry',
  'onboard',
  'close',
  'config',
  'digest',
  'brief',
  'answer',
] as const;

export type TeamCommand =
  | { kind: 'request'; app: string | null; text: string }
  | { kind: 'status'; key: string | null }
  | { kind: 'needs-you' }
  | { kind: 'ask'; question: string }
  /**
   * Off: accept never completes in chat (decision 24), the door answers with the page link. GH-115
   * part 5, on: the owner gets the whole brief posted, and accepts with `confirm`.
   */
  | { kind: 'accept'; key: string }
  // GH-115 part 5: parsed only with `chat` in the decision doors.
  | { kind: 'adjust-note'; key: string; note: string }
  | { kind: 'adjust-answers'; key: string; answers: ChatAnswer[] }
  | { kind: 'confirm'; key: string; version: number }
  | { kind: 'cancel'; key: string; reason: PersonCloseReason | null }
  | { kind: 'answer'; key: string; answers: ChatAnswer[] }
  | { kind: 'link' }
  | { kind: 'unlink' }
  | { kind: 'owner-only'; name: string }
  | { kind: 'help'; problem: TeamHelpProblem | null };

const OWNER_ONLY: ReadonlySet<string> = new Set(OWNER_ONLY_COMMANDS);

function splitWord(text: string): { word: string; rest: string } {
  const m = /^(\S+)(?:\s+([\s\S]*))?$/.exec(text);
  return { word: m?.[1] ?? '', rest: m?.[2] ?? '' };
}

function key(text: string | undefined): string | null {
  if (text === undefined) return null;
  const k = text.toUpperCase();
  return WorkItemKeySchema.safeParse(k).success ? k : null;
}

function parseRequest(after: string): TeamCommand {
  let app: string | null = null;
  let text = after;
  const first = splitWord(after);
  if (first.word === '--app' || first.word.startsWith('--app=')) {
    const inline = first.word.startsWith('--app=');
    const name = inline ? first.word.slice('--app='.length) : splitWord(first.rest).word;
    if (!AppNameSchema.safeParse(name).success) return { kind: 'help', problem: 'bad-app' };
    app = name;
    text = inline ? first.rest : splitWord(first.rest).rest;
  }
  if (text.trim() === '') return { kind: 'help', problem: 'empty' };
  if (text.length > STEP_LIMITS.requestText) return { kind: 'help', problem: 'too-long' };
  return { kind: 'request', app, text };
}

/**
 * `<n>: <text> <n>: <text>…`: each answer starts at a number and a colon followed by a space (so
 * `10:30` inside a text does not split it). Null: no answer, an empty or too long text, a bad number.
 */
export function parseAnswers(text: string): ChatAnswer[] | null {
  const body = text.trim();
  const marks = [...body.matchAll(/(?:^|\s)(\d{1,2}):(?=\s|$)/g)];
  if (marks.length === 0 || marks[0]?.index !== 0) return null;
  const out: ChatAnswer[] = [];
  for (let i = 0; i < marks.length; i += 1) {
    const m = marks[i] as RegExpExecArray;
    const end = i + 1 < marks.length ? (marks[i + 1]?.index ?? body.length) : body.length;
    const n = Number(m[1]);
    const answer = body.slice((m.index ?? 0) + m[0].length, end).trim();
    if (n < 1 || n > STEP_LIMITS.questionsMax || answer === '' || answer.length > STEP_LIMITS.answer) return null;
    out.push({ n, text: answer });
  }
  return out.length > STEP_LIMITS.questionsMax ? null : out;
}

/** GH-115 part 5: the decision commands, parsed only with `chat` in the decision doors. */
function parseDecision(cmd: string, rest: string): TeamCommand | null {
  const first = splitWord(rest.trim());
  const k = key(first.word || undefined);
  switch (cmd) {
    case 'adjust': {
      if (!k) return { kind: 'help', problem: 'bad-key' };
      const how = splitWord(first.rest.trim());
      if (how.word.toLowerCase() === 'note') {
        if (how.rest.trim() === '') return { kind: 'help', problem: 'empty' };
        if (how.rest.length > ADJUST_NOTE_MAX) return { kind: 'help', problem: 'too-long' };
        return { kind: 'adjust-note', key: k, note: how.rest };
      }
      if (how.word.toLowerCase() === 'answers') {
        const answers = parseAnswers(how.rest);
        return answers ? { kind: 'adjust-answers', key: k, answers } : { kind: 'help', problem: 'bad-decision' };
      }
      return { kind: 'help', problem: 'bad-decision' };
    }
    case 'confirm': {
      if (!k) return { kind: 'help', problem: 'bad-key' };
      const v = /^v(\d{1,9})$/i.exec(first.rest.trim());
      const version = v ? Number(v[1]) : 0;
      return version >= 1 ? { kind: 'confirm', key: k, version } : { kind: 'help', problem: 'bad-decision' };
    }
    case 'cancel': {
      if (!k) return { kind: 'help', problem: 'bad-key' };
      const reason = first.rest.trim().toLowerCase();
      if (reason === '') return { kind: 'cancel', key: k, reason: null };
      return (PERSON_CLOSE_REASONS as readonly string[]).includes(reason)
        ? { kind: 'cancel', key: k, reason: reason as PersonCloseReason }
        : { kind: 'help', problem: 'bad-decision' };
    }
    case 'answer': {
      if (!k) return { kind: 'help', problem: 'bad-key' };
      const answers = parseAnswers(first.rest);
      return answers ? { kind: 'answer', key: k, answers } : { kind: 'help', problem: 'bad-decision' };
    }
    default:
      return null;
  }
}

/** `decisions`: GH-115 part 5, `chat` is in the decision doors (absent: off, today's commands). */
export function parseTeamCommand(input: string, o: { decisions?: boolean } = {}): TeamCommand {
  const { word, rest } = splitWord(input.replace(/^\s+/, ''));
  const cmd = word.toLowerCase();
  const args = rest.trim() === '' ? [] : rest.trim().split(/\s+/);
  if (o.decisions === true) {
    const decision = parseDecision(cmd, rest);
    if (decision) return decision;
  }
  switch (cmd) {
    case 'request':
      return parseRequest(rest);
    case 'ask':
      if (rest.trim() === '') return { kind: 'help', problem: 'empty' };
      if (rest.length > ASK_LIMITS.questionMax) return { kind: 'help', problem: 'too-long' };
      return { kind: 'ask', question: rest };
    case 'status': {
      if (args.length === 0) return { kind: 'status', key: null };
      const k = args.length === 1 ? key(args[0]) : null;
      return k ? { kind: 'status', key: k } : { kind: 'help', problem: 'bad-key' };
    }
    case 'needs-you':
    case 'needsyou':
      return args.length === 0 ? { kind: 'needs-you' } : { kind: 'help', problem: 'bad-arguments' };
    case 'accept': {
      const k = args.length === 1 ? key(args[0]) : null;
      return k ? { kind: 'accept', key: k } : { kind: 'help', problem: 'bad-key' };
    }
    case 'link':
    case 'unlink':
      return args.length === 0 ? { kind: cmd } : { kind: 'help', problem: 'bad-arguments' };
    case 'help':
    case '':
      return { kind: 'help', problem: null };
    default:
      return OWNER_ONLY.has(cmd) ? { kind: 'owner-only', name: cmd } : { kind: 'help', problem: 'unknown' };
  }
}
