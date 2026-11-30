// DM text → one command (plan §10). Only the command word and its fixed arguments are read; the
// text of `request` is passed on unchanged as untrusted input to triage (inv 6) and is never
// parsed for further commands. Anything else is help, which starts nothing.
import { AppNameSchema, STEP_LIMITS, WorkItemKeySchema } from '@asf/api';

export type HelpProblem = 'unknown' | 'bad-key' | 'empty-request' | 'request-too-long' | 'bad-app' | 'bad-arguments';

export type Command =
  | { kind: 'request'; app: string | null; text: string }
  | { kind: 'status'; key: string | null }
  | { kind: 'needs-you' }
  | { kind: 'pause' }
  | { kind: 'resume' }
  | { kind: 'kill'; target: { key: string } | { all: true } }
  /** Accept is never completed here: the door answers with the hand-over and calls nothing. */
  | { kind: 'accept'; key: string | null }
  /** Commands that exist on the CLI but not on this door in v0.1. */
  | { kind: 'cli-only'; name: 'retry' | 'config' | 'validate' | 'start' | 'up' | 'logout' }
  | { kind: 'help'; problem: HelpProblem | null };

const CLI_ONLY = new Set(['retry', 'config', 'validate', 'start', 'up', 'logout']);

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

export function parseCommand(input: string): Command {
  const trimmed = input.replace(/^\s+/, '');
  const { word, rest } = splitWord(trimmed);
  const cmd = word.toLowerCase();
  const args = rest.trim() === '' ? [] : rest.trim().split(/\s+/);

  switch (cmd) {
    case 'request':
      return parseRequest(rest);
    case 'status': {
      if (args.length === 0) return { kind: 'status', key: null };
      const k = args.length === 1 ? key(args[0]) : null;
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
      return args.length === 0 ? { kind: cmd } : { kind: 'help', problem: 'bad-arguments' };
    case 'kill': {
      if (args.length === 1 && args[0] === '--all') return { kind: 'kill', target: { all: true } };
      const k = args.length === 1 ? key(args[0]) : null;
      return k ? { kind: 'kill', target: { key: k } } : { kind: 'help', problem: 'bad-key' };
    }
    case 'accept':
      return { kind: 'accept', key: args.length === 1 ? key(args[0]) : null };
    case 'help':
      return { kind: 'help', problem: null };
    default:
      if (CLI_ONLY.has(cmd)) {
        return { kind: 'cli-only', name: cmd as Extract<Command, { kind: 'cli-only' }>['name'] };
      }
      return { kind: 'help', problem: 'unknown' };
  }
}
