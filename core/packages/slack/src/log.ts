// The door's log. Lines are fixed templates (an action name, a reason code, a count) and pass
// `mask` before they are written, so a token that slips into an error message is still masked.
// The door never logs message text, Slack IDs or API answers.
import { mask } from '@asf/api';

export type LogLevel = 'info' | 'warn' | 'error';

export interface DoorLogger {
  info(line: string): void;
  warn(line: string): void;
  error(line: string): void;
}

const MAX_LINE = 300;

export function cleanLogLine(line: string): string {
  const one = mask(line).replace(/\s+/g, ' ').trim();
  return one.length <= MAX_LINE ? one : `${one.slice(0, MAX_LINE - 1)}…`;
}

/** A logger that masks and caps every line, then hands it to `write`. */
export function createLogger(write: (level: LogLevel, line: string) => void): DoorLogger {
  return {
    info: (l) => write('info', cleanLogLine(l)),
    warn: (l) => write('warn', cleanLogLine(l)),
    error: (l) => write('error', cleanLogLine(l)),
  };
}

/** The process logger: one line per entry on stderr. */
export function stderrLogger(now: () => Date = () => new Date()): DoorLogger {
  return createLogger((level, line) => {
    process.stderr.write(`${now().toISOString()} slack-door ${level} ${line}\n`);
  });
}

/** Names an error by its class and code only; the message may hold request text or a token. */
export function errorName(e: unknown): string {
  if (e instanceof Error) {
    const code = (e as { code?: unknown }).code;
    return typeof code === 'string' && /^[A-Za-z0-9_.-]{1,64}$/.test(code) ? `${e.name}:${code}` : e.name;
  }
  return typeof e;
}
