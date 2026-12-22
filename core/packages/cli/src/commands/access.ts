// `factory access [people | checks | log]`: the Security & access screen on the command line, view
// only (spec SA/RV §4.4). Reads the optional `accessPeople`, `accessChecks` and `accessDecisions`
// actions; with no view it prints all three, in the screen's order. `--json` prints the answer as
// served (with no view: one object `{ people, checks, log }`). An older service that does not serve
// the reads says so. Nothing here changes anything: people change on GitHub, settings by pull request.
// Every served string goes through `line()`: a profile name is whatever its person typed on GitHub.
import {
  type AccessApp,
  type AccessChecksOutput,
  type AccessDecisionDoor,
  type AccessDecisionRow,
  type AccessDecisionsOutput,
  type AccessDecisionVerb,
  type AccessPeopleOutput,
  type AccessPerson,
  type ApiClient,
  ApiError,
  type DeviceFlowState,
} from '@asf/api';
import type { CliDeps } from '../deps.js';
import { CliError, EXIT, type ExitCode } from '../errors.js';
import { formatAge, line } from '../render.js';

export const ACCESS_VIEWS = ['people', 'checks', 'log'] as const;
export type AccessView = (typeof ACCESS_VIEWS)[number];

const OLDER =
  'this factory does not serve the Security & access reads yet (an older service): update it to see who can do what';

const ago = (at: string, now: Date): string => `${formatAge((now.getTime() - Date.parse(at)) / 1000)} ago`;

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

// ---- people ----

const appLabel = (a: AccessApp): string =>
  a.control ? `${a.repo.owner}/${a.repo.name} (control repo)` : (a.app ?? `${a.repo.owner}/${a.repo.name}`);

function roleCell(p: AccessPerson, a: AccessApp): string {
  if (a.state === 'unreadable') return 'not known';
  return p.roles.find((r) => r.app === a.app)?.role ?? 'no access';
}

export function renderAccessPeople(v: AccessPeopleOutput, now: Date): string {
  const owner = line(`@${v.owner.login}`);
  if (!v.fromGitHub) {
    return [
      'GitHub as the access list: off. Only the owner decides.',
      `Owner: ${owner} (the configured owner decides and approves merges).`,
      'Roles on GitHub are not read while the switch is off, so nobody else can act here.',
      'It is turned on by x-asf.policy.access.fromGitHub: true, merged in the control repo.',
    ].join('\n');
  }
  const out = [
    `GitHub as the access list: on. GitHub roles decide${v.readAt === null ? '.' : ` (read ${ago(v.readAt, now)}).`}`,
    `Owner: ${owner}`,
    '',
    'Apps',
  ];
  if (v.apps.length === 0) out.push('  none you hold a role on');
  const width = Math.min(40, Math.max(0, ...v.apps.map((a) => line(appLabel(a)).length)));
  for (const a of v.apps) {
    const where = `${a.repo.owner}/${a.repo.name}`;
    // The manage link is printed for every app: a CLI read carries no person, so the service answers
    // as the owner (an admin everywhere). When the CLI reads as a person, print it only on their admin
    // repos and "admin changes it" elsewhere (spec SA/RV, the people table).
    const facts = [
      a.control ? null : where,
      a.state === 'unreadable' ? 'GitHub did not answer: roles not known' : null,
      `manage on GitHub: https://github.com/${where}/settings/access`,
    ].filter((f): f is string => f !== null);
    out.push(line(`  ${appLabel(a).padEnd(width)}  ${facts.join(' · ')}`));
  }
  out.push('', 'People');
  if (v.people.length === 0) out.push('  nobody listed');
  for (const p of v.people) {
    // The login and the roles first, the profile name last: a name is free text its person typed, so
    // it must not come before the parts that say whose row this is and what they hold.
    const tag = p.id === v.owner.id ? ' (owner)' : '';
    const cells = v.apps.map((a) => `${a.control ? 'control repo' : a.app}: ${roleCell(p, a)}`).join(' · ');
    const name = p.name === undefined ? '' : `  (${p.name})`;
    out.push(line(`  @${p.login}${tag}  ${cells}${name}`));
  }
  const notes: string[] = [];
  if (v.hiddenApps > 0) {
    notes.push(
      `${plural(v.hiddenApps, 'app is', 'apps are')} hidden: you hold no role on ${v.hiddenApps === 1 ? 'it' : 'them'}.`,
    );
  }
  if (v.more) notes.push('A list was cut: GitHub lists more people than were read.');
  if (v.apps.some((a) => a.state === 'unreadable')) {
    notes.push('GitHub did not answer for some repos: their roles are not known, and actions there are refused.');
  }
  notes.push('To add or remove someone, change their role on the app’s repo on GitHub. Nothing else.');
  if (v.apps.some((a) => a.personal)) {
    notes.push(
      'On a repo a personal account owns, a collaborator is always write and the owner admin; read, triage and maintain need an organisation.',
    );
  }
  out.push('', ...notes);
  return out.join('\n');
}

// ---- checks ----

const FLOW: Record<DeviceFlowState, string> = {
  on: 'device flow on',
  off: 'device flow off',
  'not-known': 'device flow not known',
};

const CALLBACK_USE = {
  'console-local': 'the console on this computer, any port',
  'mcp-local': 'agents on this computer (MCP)',
  'console-served': 'the served console',
} as const;

export function renderAccessChecks(c: AccessChecksOutput, now: Date): string {
  const out: string[] = [];
  if (c.signIn === null) {
    out.push('Sign-in App      not configured (factory setup signin makes it)');
  } else {
    const s = c.signIn;
    const name = s.slug === undefined ? s.clientId : `${s.slug} (${s.clientId})`;
    const checked = s.checkedAt === undefined ? '' : `, checked ${ago(s.checkedAt, now)}`;
    out.push(line(`Sign-in App      ${name} · ${s.kind} · ${FLOW[s.deviceFlow]}${checked}`));
    if (s.callbacks.length > 0) {
      out.push('  Callback URLs (GitHub keeps its own copy: when one changes, change both)');
      const width = Math.max(...s.callbacks.map((cb) => cb.url.length));
      for (const cb of s.callbacks) out.push(line(`    ${cb.url.padEnd(width)}  ${CALLBACK_USE[cb.use]}`));
    }
  }
  if (c.reviewApp === null) {
    out.push('Review App       not configured');
  } else {
    const r = c.reviewApp;
    const name = r.slug === undefined ? r.clientId : `${r.slug} (${r.clientId})`;
    const problem =
      r.deviceFlow === 'on' ? ': a problem, it must be off (turn it off in the App’s settings on GitHub)' : '';
    out.push(line(`Review App       ${name} · ${FLOW[r.deviceFlow]}${problem}`));
  }
  const m = c.mcp.public;
  if (m === null) {
    out.push('Chat connector   off: no public listener (agents on this machine use the local MCP door)');
  } else {
    out.push(line(`Chat connector   on · ${m.url} · App ${m.clientId}`));
    out.push(line(`  tools ${m.tools.length > 0 ? m.tools.join(', ') : 'none'} · the owner only`));
    out.push(`  run text in answers: ${m.text ? 'on' : 'off'} · changes from chat: ${m.write ? 'on' : 'off'}`);
  }
  out.push(
    c.github === 'ok'
      ? 'GitHub           answering'
      : `GitHub           not answering${c.since === undefined ? '' : ` since ${ago(c.since, now)}`}: roles are not known, so actions are refused`,
  );
  return out.join('\n');
}

// ---- log ----

const VERB: Record<AccessDecisionVerb, string> = {
  accepted: 'accepted',
  adjusted: 'adjusted',
  cancelled: 'cancelled',
  answered: 'answered',
  asked: 'asked for',
  retried: 'retried',
  closed: 'closed',
  stopped: 'stopped',
  paused: 'paused',
  resumed: 'resumed',
  approved: 'approved',
  'changes-requested': 'requested changes on',
  'merged-on-approval': 'merged on approval',
  refused: 'refused',
};

const DOOR: Record<AccessDecisionDoor, string> = {
  cli: 'CLI',
  console: 'console',
  chat: 'chat',
  mcp: 'MCP',
  github: 'GitHub review',
};

function rowText(r: AccessDecisionRow): string {
  const what =
    r.refused === undefined
      ? `${VERB[r.verb]}${r.key === undefined ? '' : ` ${r.key}`}`
      : `refused ${r.refused.action}${r.key === undefined ? '' : ` ${r.key}`} (${r.refused.rule})`;
  const where = r.app ?? (r.key === undefined ? 'the factory' : null);
  return [what, where, r.role === undefined ? null : `as ${r.role}`, DOOR[r.door]]
    .filter((p) => p !== null)
    .join(' · ');
}

export function renderAccessLog(v: AccessDecisionsOutput, now: Date): string {
  const out: string[] = [];
  if (v.rows.length === 0) out.push('No decisions or refusals in the recent log.');
  const whoOf = (r: AccessDecisionRow) => (r.login === null ? 'someone no longer listed' : `@${r.login}`);
  const when = v.rows.map((r) => ago(r.at, now));
  const wWhen = Math.max(0, ...when.map((w) => w.length));
  const wWho = Math.min(32, Math.max(0, ...v.rows.map((r) => whoOf(r).length)));
  v.rows.forEach((r, i) => {
    out.push(line(`${(when[i] ?? '').padEnd(wWhen)}  ${whoOf(r).padEnd(wWho)}  ${rowText(r)}`));
  });
  const notes: string[] = [];
  if (v.hidden > 0)
    notes.push(
      `${plural(v.hidden, 'row', 'rows')} on apps you hold no role on ${v.hidden === 1 ? 'is' : 'are'} hidden.`,
    );
  if (v.unnamedRefusals > 0) {
    notes.push(`${plural(v.unnamedRefusals, 'refusal', 'refusals')} by people the log does not name.`);
  }
  notes.push('Sign-ins are not listed: the factory keeps no session, GitHub does.');
  out.push('', ...notes);
  return out.join('\n');
}

// ---- the command ----

async function read<T>(call: (() => Promise<T>) | null): Promise<T> {
  if (!call) throw new CliError('this client cannot read Security & access');
  try {
    return await call();
  } catch (e) {
    if (e instanceof ApiError && e.code === 'not-found') throw new CliError(OLDER);
    throw e;
  }
}

export async function accessCommand(
  deps: CliDeps,
  client: ApiClient,
  view: AccessView | undefined,
  o: { json?: boolean },
): Promise<ExitCode> {
  const now = deps.now();
  const { accessPeople, accessChecks, accessDecisions } = client;
  const people = () => read(accessPeople ? () => accessPeople({}) : null);
  const checks = () => read(accessChecks ? () => accessChecks({}) : null);
  const log = () => read(accessDecisions ? () => accessDecisions({}) : null);
  if (view === 'people') {
    const v = await people();
    deps.io.out(o.json ? JSON.stringify(v, null, 2) : renderAccessPeople(v, now));
  } else if (view === 'checks') {
    const v = await checks();
    deps.io.out(o.json ? JSON.stringify(v, null, 2) : renderAccessChecks(v, now));
  } else if (view === 'log') {
    const v = await log();
    deps.io.out(o.json ? JSON.stringify(v, null, 2) : renderAccessLog(v, now));
  } else {
    const [p, c, l] = await Promise.all([people(), checks(), log()]);
    deps.io.out(
      o.json
        ? JSON.stringify({ people: p, checks: c, log: l }, null, 2)
        : [
            '== People ==',
            renderAccessPeople(p, now),
            '',
            '== Sign-in and doors ==',
            renderAccessChecks(c, now),
            '',
            '== Recent decisions ==',
            renderAccessLog(l, now),
          ].join('\n'),
    );
  }
  return EXIT.ok;
}
