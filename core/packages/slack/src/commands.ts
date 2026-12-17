// DM text → one command (plan §10, plan-v0.3 §3.7). Only the command word and its fixed
// arguments are read; the text of `request` and of each `answer` is passed on unchanged as
// untrusted input (inv 6) and is never parsed for further commands. Anything else is help, which
// starts nothing.
import {
  type AnswerItem,
  AppNameSchema,
  ASK_LIMITS,
  IsoWeekSchema,
  OnboardRepoUrlSchema,
  PERSON_CLOSE_REASONS,
  type PersonCloseReason,
  RunnerNameSchema,
  Sha256HexSchema,
  STEP_LIMITS,
  WorkItemKeySchema,
} from '@asf/api';

export type HelpProblem =
  | 'unknown'
  | 'bad-key'
  | 'empty-request'
  | 'request-too-long'
  | 'bad-app'
  | 'bad-arguments'
  | 'bad-answers'
  | 'answer-too-long'
  | 'bad-repo'
  | 'bad-reason';

/** Commands that exist on the CLI only: they act on the owner's machine, not on the service. */
export const CLI_ONLY_COMMANDS = ['validate', 'start', 'up', 'logout', 'install'] as const;
export type CliOnlyCommand = (typeof CLI_ONLY_COMMANDS)[number];

export type Command =
  | { kind: 'request'; app: string | null; text: string }
  | { kind: 'status'; key: string | null }
  | { kind: 'needs-you' }
  /** Inbox reads: who you are here, and the newest finished requests. */
  | { kind: 'whoami' }
  | { kind: 'history' }
  | { kind: 'pause' }
  | { kind: 'resume' }
  /** v0.8 3.1 (inv-83): `kill --app <name>` stops one app. */
  | { kind: 'kill'; target: { key: string } | { app: string } | { all: true } }
  | { kind: 'retry'; key: string }
  /** `answers` are passed on as typed: each text is untrusted, never echoed or logged. */
  | { kind: 'answer'; key: string; answers: AnswerItem[] }
  | { kind: 'onboard'; repo: string; name: string }
  | { kind: 'brief'; key: string }
  | { kind: 'config'; refresh: boolean }
  /** v0.4 §3.2: the weekly digest; `week` an ISO week (`2026-W50`), null for this week. */
  | { kind: 'digest'; week: string | null }
  /** v0.5 §3.3: close an undecided agent-raised item (`close <key> <reason>`). */
  | { kind: 'close'; key: string; reason: PersonCloseReason }
  /** v0.8 3.6 (inv-80): `replay --runner <name> [--set <id>]`, or `replay <name>`. */
  | { kind: 'replay'; runner: string; set: string | null }
  /** Accept is never completed here: the door answers with the hand-over and calls nothing. */
  | { kind: 'accept'; key: string | null }
  /** v1.x ASK (wave 1): `ask <question>`; served only while the service serves `ask` (not in the help). */
  | { kind: 'ask'; question: string }
  | { kind: 'cli-only'; name: CliOnlyCommand }
  | { kind: 'help'; problem: HelpProblem | null };

const CLI_ONLY: ReadonlySet<string> = new Set(CLI_ONLY_COMMANDS);

function key(text: string | undefined): string | null {
  if (text === undefined) return null;
  const k = text.toUpperCase();
  return WorkItemKeySchema.safeParse(k).success ? k : null;
}

/** Splits off the first whitespace-separated word; `rest` keeps everything after the separating run. */
function splitWord(text: string): { word: string; rest: string } {
  const m = /^(\S+)(?:\s+([\s\S]*))?$/.exec(text);
  return { word: m?.[1] ?? '', rest: m?.[2] ?? '' };
}

function parseRequest(after: string): Command {
  let app: string | null = null;
  let text = after;
  const first = splitWord(after);
  if (first.word === '--app') {
    const name = splitWord(first.rest);
    if (!AppNameSchema.safeParse(name.word).success) return { kind: 'help', problem: 'bad-app' };
    app = name.word;
    text = name.rest;
  } else if (first.word.startsWith('--app=')) {
    const name = first.word.slice('--app='.length);
    if (!AppNameSchema.safeParse(name).success) return { kind: 'help', problem: 'bad-app' };
    app = name;
    text = first.rest;
  }
  if (text.trim() === '') return { kind: 'help', problem: 'empty-request' };
  if (text.length > STEP_LIMITS.requestText) return { kind: 'help', problem: 'request-too-long' };
  return { kind: 'request', app, text };
}

/** Closing quote for each opening quote Slack clients send (straight, or a smart pair). */
const QUOTES: Record<string, string> = { '"': '"', '“': '”' };

/**
 * `answer <key> <n> "<text>" <n> --recommended …`, as the CLI. A text is quoted (it may hold
 * newlines; it ends at the first closing quote) or, for the last answer only, unquoted: the rest
 * of the message. Numbers are 1 to 5, each once. The texts are not trimmed or read further.
 */
function parseAnswer(after: string): Command {
  const head = splitWord(after);
  const k = key(head.word);
  if (k === null) return { kind: 'help', problem: 'bad-key' };
  const answers: AnswerItem[] = [];
  const seen = new Set<number>();
  let rest = head.rest;
  while (rest.trim() !== '') {
    const m = /^\s*([1-9][0-9]*)(?:\s+|$)/.exec(rest);
    if (!m) return { kind: 'help', problem: 'bad-answers' };
    const n = Number(m[1]);
    if (n > STEP_LIMITS.questionsMax || seen.has(n)) return { kind: 'help', problem: 'bad-answers' };
    seen.add(n);
    rest = rest.slice(m[0].length);
    const flag = /^--recommended(?:\s+|$)/.exec(rest);
    if (flag) {
      answers.push({ n, recommended: true });
      rest = rest.slice(flag[0].length);
      continue;
    }
    let text: string;
    const close = QUOTES[rest[0] ?? ''];
    if (close !== undefined) {
      const end = rest.indexOf(close, 1);
      if (end < 0) return { kind: 'help', problem: 'bad-answers' };
      text = rest.slice(1, end);
      rest = rest.slice(end + 1);
      if (rest !== '' && !/^\s/.test(rest)) return { kind: 'help', problem: 'bad-answers' };
    } else {
      text = rest;
      rest = '';
    }
    if (text.trim() === '') return { kind: 'help', problem: 'bad-answers' };
    if (text.length > STEP_LIMITS.answer) return { kind: 'help', problem: 'answer-too-long' };
    answers.push({ n, text });
  }
  if (answers.length === 0) return { kind: 'help', problem: 'bad-answers' };
  return { kind: 'answer', key: k, answers };
}

/** Slack sends a pasted URL as `<url>` or `<url|label>`; the URL inside is what was typed. */
function unwrapSlackLink(word: string): string {
  const m = /^<([^|<>]+)(?:\|[^<>]*)?>$/.exec(word);
  return m ? (m[1] as string) : word;
}

/** `onboard <https://github.com/owner/repo> --name <app>` (`--name=<app>` too, either order). */
function parseOnboard(args: string[]): Command {
  let repo: string | null = null;
  let name: string | null = null;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i] as string;
    let value: string | undefined;
    if (a === '--name') {
      i += 1;
      value = args[i];
      if (value === undefined || name !== null) return { kind: 'help', problem: 'bad-arguments' };
    } else if (a.startsWith('--name=')) {
      value = a.slice('--name='.length);
      if (name !== null) return { kind: 'help', problem: 'bad-arguments' };
    }
    if (value !== undefined) {
      if (!AppNameSchema.safeParse(value).success) return { kind: 'help', problem: 'bad-app' };
      name = value;
      continue;
    }
    if (repo !== null) return { kind: 'help', problem: 'bad-arguments' };
    repo = unwrapSlackLink(a);
    if (!OnboardRepoUrlSchema.safeParse(repo).success) return { kind: 'help', problem: 'bad-repo' };
  }
  if (repo === null) return { kind: 'help', problem: 'bad-repo' };
  if (name === null) return { kind: 'help', problem: 'bad-app' };
  return { kind: 'onboard', repo, name };
}

/**
 * v0.5 3.3: `close <key> <reason>`, or `close <key> --reason <reason>` (`--reason=<reason>`) as on
 * the CLI. Only a person's reason: `expired` is the daily tick's, so it is refused here too.
 */
function parseClose(args: string[]): Command {
  const k = key(args[0]);
  if (k === null) return { kind: 'help', problem: 'bad-key' };
  const rest = args.slice(1);
  let reason: string | undefined;
  if (rest.length === 1 && rest[0]?.startsWith('--reason=')) reason = rest[0].slice('--reason='.length);
  else if (rest.length === 2 && rest[0] === '--reason') reason = rest[1];
  else if (rest.length === 1 && !rest[0]?.startsWith('--')) reason = rest[0];
  else {
    const noReason = rest.length === 0 || (rest.length === 1 && rest[0] === '--reason');
    return { kind: 'help', problem: noReason ? 'bad-reason' : 'bad-arguments' };
  }
  const r = reason?.toLowerCase();
  return r !== undefined && (PERSON_CLOSE_REASONS as readonly string[]).includes(r)
    ? { kind: 'close', key: k, reason: r as PersonCloseReason }
    : { kind: 'help', problem: 'bad-reason' };
}

/**
 * The value of `flag` when `args` is exactly `flag <value>` or `flag=<value>`; null when `flag` is
 * there in any other shape; undefined when it is not there at all.
 */
function flagValue(args: readonly string[], flag: string): string | null | undefined {
  if (args.length === 2 && args[0] === flag) return args[1] as string;
  if (args.length === 1 && args[0]?.startsWith(`${flag}=`)) return args[0].slice(flag.length + 1);
  return args.some((a) => a === flag || a.startsWith(`${flag}=`)) ? null : undefined;
}

/** `replay --runner <name> [--set <id>]` (either order, `=` forms too), or `replay <name>`. */
function parseReplay(args: readonly string[]): Command {
  let runner: string | null = null;
  let set: string | null = null;
  const bad: Command = { kind: 'help', problem: 'bad-arguments' };
  if (args.length === 1 && !args[0]?.startsWith('--')) runner = args[0] as string;
  else {
    for (let i = 0; i < args.length; i += 1) {
      const a = args[i] as string;
      const [flag, inline] = a.includes('=') ? [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)] : [a, null];
      const value = inline ?? args[++i];
      if (value === undefined) return bad;
      if (flag === '--runner' && runner === null) runner = value;
      else if (flag === '--set' && set === null) set = value.toLowerCase();
      else return bad;
    }
  }
  if (runner === null || !RunnerNameSchema.safeParse(runner).success) return bad;
  if (set !== null && !Sha256HexSchema.safeParse(set).success) return bad;
  return { kind: 'replay', runner, set };
}

export function parseCommand(input: string): Command {
  const trimmed = input.replace(/^\s+/, '');
  const { word, rest } = splitWord(trimmed);
  const cmd = word.toLowerCase();
  const args = rest.trim() === '' ? [] : rest.trim().split(/\s+/);
  const oneKey = (): string | null => (args.length === 1 ? key(args[0]) : null);

  switch (cmd) {
    case 'request':
      return parseRequest(rest);
    case 'ask': {
      const question = rest.trim();
      if (question === '' || [...question].length > ASK_LIMITS.questionMax)
        return { kind: 'help', problem: 'bad-arguments' };
      return { kind: 'ask', question };
    }
    case 'status': {
      if (args.length === 0) return { kind: 'status', key: null };
      const k = oneKey();
      return k ? { kind: 'status', key: k } : { kind: 'help', problem: 'bad-key' };
    }
    case 'needs-you':
    case 'needsyou':
      return args.length === 0 ? { kind: 'needs-you' } : { kind: 'help', problem: 'bad-arguments' };
    case 'needs':
      return args.length === 1 && args[0]?.toLowerCase() === 'you'
        ? { kind: 'needs-you' }
        : { kind: 'help', problem: 'unknown' };
    case 'pause':
    case 'resume':
    case 'whoami':
    case 'history':
      return args.length === 0 ? { kind: cmd } : { kind: 'help', problem: 'bad-arguments' };
    case 'kill': {
      if (args.length === 1 && args[0] === '--all') return { kind: 'kill', target: { all: true } };
      const app = flagValue(args, '--app');
      if (app !== undefined) {
        return app !== null && AppNameSchema.safeParse(app).success
          ? { kind: 'kill', target: { app } }
          : { kind: 'help', problem: 'bad-app' };
      }
      const k = oneKey();
      return k ? { kind: 'kill', target: { key: k } } : { kind: 'help', problem: 'bad-key' };
    }
    case 'retry':
    case 'brief': {
      const k = oneKey();
      return k ? { kind: cmd, key: k } : { kind: 'help', problem: 'bad-key' };
    }
    case 'answer':
      return parseAnswer(rest);
    case 'onboard':
      return parseOnboard(args);
    case 'config':
      if (args.length === 0) return { kind: 'config', refresh: false };
      return args.length === 1 && args[0] === '--refresh'
        ? { kind: 'config', refresh: true }
        : { kind: 'help', problem: 'bad-arguments' };
    case 'digest': {
      if (args.length === 0) return { kind: 'digest', week: null };
      const week = args.length === 1 ? args[0]?.toUpperCase() : undefined;
      return week !== undefined && IsoWeekSchema.safeParse(week).success
        ? { kind: 'digest', week }
        : { kind: 'help', problem: 'bad-arguments' };
    }
    case 'close':
      return parseClose(args);
    case 'replay':
      return parseReplay(args);
    case 'accept':
      return { kind: 'accept', key: oneKey() };
    case 'help':
      return { kind: 'help', problem: null };
    default:
      if (CLI_ONLY.has(cmd)) return { kind: 'cli-only', name: cmd as CliOnlyCommand };
      return { kind: 'help', problem: 'unknown' };
  }
}
