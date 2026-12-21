// Inbox reads on the CLI: `factory whoami` (who you are here and what would pass now) and
// `factory history` (finished requests, a page at a time). Both print the catalogue's answer.
import { type ActionOutput, type ApiClient, HISTORY_STATES, type HistoryState } from '@asf/api';
import { InvalidArgumentError } from 'commander';
import { accessSwitch } from '../connect.js';
import type { CliDeps } from '../deps.js';
import { EXIT, type ExitCode } from '../errors.js';
import { whoamiSignInLines } from '../person.js';
import { line } from '../render.js';

export function renderWhoami(w: ActionOutput<'whoami'>): string {
  const who = w.login === null ? 'nobody signed in' : `${line(w.login)}${w.owner ? ' (the owner)' : ''}`;
  const out = [
    `${who} · level ${w.level ?? 'not read'}`,
    `decide here (accept, adjust, cancel, answer): ${w.canDecide ? 'yes' : 'no'}`,
    `run control here (retry, close, pause, resume, kill, onboard): ${w.canAct ? 'yes' : 'no'}`,
    `decision doors: ${w.decisionDoors.join(', ')}`,
  ];
  if (w.signInFreshUntil) out.push(`sign-in good for decisions until ${w.signInFreshUntil}`);
  return out.join('\n');
}

export async function whoamiCommand(deps: CliDeps, client: ApiClient, o: { json?: boolean }): Promise<ExitCode> {
  const w = await client.whoami({});
  if (o.json) {
    deps.io.out(JSON.stringify(w, null, 2));
    return EXIT.ok;
  }
  // Sign-in [13]: with `access.fromGitHub` on, also the GitHub sign-in on this computer. The
  // service's answer names no repo role yet, so the lines say roles are not read here.
  const extra = (await accessSwitch(deps)) ? await whoamiSignInLines(deps) : [];
  deps.io.out([renderWhoami(w), ...extra].join('\n'));
  return EXIT.ok;
}

/** `--state`: one or more of `HISTORY_STATES`, comma-separated or repeated. */
export function parseHistoryStates(v: string, prev: HistoryState[] = []): HistoryState[] {
  const out = [...prev];
  for (const s of v.split(',').map((x) => x.trim())) {
    if (!(HISTORY_STATES as readonly string[]).includes(s)) {
      throw new InvalidArgumentError(`one or more of ${HISTORY_STATES.join(', ')}`);
    }
    if (!out.includes(s as HistoryState)) out.push(s as HistoryState);
  }
  return out;
}

export function renderHistory(h: ActionOutput<'history'>, more: (cursor: string) => string): string {
  if (h.items.length === 0) return h.next ? `Nothing on this page.\nMore: ${more(h.next)}` : 'Nothing finished yet.';
  const out = h.items.map((r) => {
    const why = r.reason ? ` (${r.reason})` : '';
    const back = r.takenBackBy ? ` by ${r.takenBackBy}` : '';
    const title = r.title ? `  ${line(r.title)}` : '';
    return `  ${r.key.padEnd(9)} ${line(r.app)}${title}  ${r.state}${why}${back}  ${r.at}${r.prUrl ? `  ${line(r.prUrl)}` : ''}`;
  });
  if (h.next) out.push(`More: ${more(h.next)}`);
  return out.join('\n');
}

export async function historyCommand(
  deps: CliDeps,
  client: ApiClient,
  o: { app?: string; state?: HistoryState[]; before?: string; limit?: number; json?: boolean },
): Promise<ExitCode> {
  const h = await client.history({
    ...(o.app ? { app: o.app } : {}),
    ...(o.state?.length ? { states: o.state } : {}),
    ...(o.before ? { before: o.before } : {}),
    ...(o.limit !== undefined ? { limit: o.limit } : {}),
  });
  const again = (cursor: string) =>
    [
      'factory history',
      o.app ? `--app ${o.app}` : '',
      o.state?.length ? `--state ${o.state.join(',')}` : '',
      o.limit !== undefined ? `--limit ${o.limit}` : '',
      `--before ${cursor}`,
    ]
      .filter(Boolean)
      .join(' ');
  deps.io.out(o.json ? JSON.stringify(h, null, 2) : renderHistory(h, again));
  return EXIT.ok;
}
