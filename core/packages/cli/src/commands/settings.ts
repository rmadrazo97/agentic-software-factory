// `factory settings propose <edit>... --reason <text>` (plan-ofs WP7c, §7.6): typed settings edits as
// a control-repo pull request, which you merge on GitHub; the service never merges it. Served only
// while the applied tree is OFS (a legacy install answers "not served"). Ship level. Each edit is
// one `name=value` word:
//   dailyRunCap=<n>  liveSteps=<n>  sessionPollSeconds=<n>  pauseReason=<text>
//   paused=true|false
//   app.<app>.paused=true|false      app.<app>.triggers=<t1,t2,...> (empty: none)
//   automation.<name>.enabled=true|false
import {
  type ApiClient,
  ApiError,
  type SettingsEdit,
  SettingsEditSchema,
  type SettingsProposeOutput,
  terminalClean,
} from '@asf/api';
import type { CliDeps } from '../deps.js';
import { CliError, EXIT, type ExitCode } from '../errors.js';

const bool = (v: string, word: string): boolean => {
  if (v === 'true') return true;
  if (v === 'false') return false;
  throw new CliError(`${word}: the value is true or false`);
};

const int = (v: string, word: string): number => {
  if (!/^[0-9]{1,6}$/.test(v)) throw new CliError(`${word}: the value is a whole number`);
  return Number(v);
};

/** One `name=value` word as a typed edit (checked against the action's own schema). */
export function parseSettingsEdit(word: string): SettingsEdit {
  const eq = word.indexOf('=');
  if (eq <= 0) throw new CliError(`${word}: write each edit as name=value`);
  const name = word.slice(0, eq);
  const value = word.slice(eq + 1);
  let edit: unknown;
  const parts = name.split('.');
  if (name === 'dailyRunCap' || name === 'liveSteps' || name === 'sessionPollSeconds') {
    edit = { kind: 'setOperation', key: name, value: int(value, word) };
  } else if (name === 'pauseReason') {
    edit = { kind: 'setOperation', key: name, value };
  } else if (name === 'paused') {
    edit = { kind: 'setPaused', paused: bool(value, word) };
  } else if (parts.length === 3 && parts[0] === 'app' && parts[2] === 'paused') {
    edit = { kind: 'setAppPaused', app: parts[1], paused: bool(value, word) };
  } else if (parts.length === 3 && parts[0] === 'app' && parts[2] === 'triggers') {
    edit = { kind: 'setAppTriggers', app: parts[1], triggers: value === '' ? [] : value.split(',') };
  } else if (parts.length === 3 && parts[0] === 'automation' && parts[2] === 'enabled') {
    edit = { kind: 'setAutomationEnabled', name: parts[1], enabled: bool(value, word) };
  } else {
    throw new CliError(
      `${word}: not a setting the factory proposes (dailyRunCap, liveSteps, sessionPollSeconds, pauseReason, paused, app.<app>.paused, app.<app>.triggers, automation.<name>.enabled)`,
    );
  }
  const parsed = SettingsEditSchema.safeParse(edit);
  if (!parsed.success) throw new CliError(`${word}: the value is out of range or the name is not valid`);
  return parsed.data;
}

export function renderSettingsProposal(r: SettingsProposeOutput): string {
  return [
    `Opened pull request #${r.pr.number} in the control repo: ${terminalClean(r.pr.url)}`,
    `Branch ${terminalClean(r.branch)}; changes ${r.files.map(terminalClean).join(', ')}.`,
    'Review and merge it on GitHub: the service never merges it, and the settings take effect once the merged commit applies.',
  ].join('\n');
}

export async function settingsProposeCommand(
  deps: CliDeps,
  client: ApiClient,
  words: readonly string[],
  o: { reason: string; json?: boolean },
): Promise<ExitCode> {
  if (words.length === 0) throw new CliError('settings propose needs at least one name=value edit');
  const edits = words.map(parseSettingsEdit);
  if (!client.settingsPropose) throw new CliError('settings proposals are not served by this factory');
  let r: SettingsProposeOutput;
  try {
    r = await client.settingsPropose({ edits, reason: o.reason });
  } catch (e) {
    if (e instanceof ApiError && e.code === 'not-found') {
      throw new CliError(
        'settings proposals are served only once the control repo holds an OFS tree (factory migrate)',
      );
    }
    throw e;
  }
  deps.io.out(o.json ? JSON.stringify(r, null, 2) : renderSettingsProposal(r));
  return EXIT.ok;
}
