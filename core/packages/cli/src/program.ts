// The `factory` command line (plan §1, §10). A thin client of the loopback API plus local
// commands. `main` never throws and never prints a stack: it returns an exit code.
import {
  type ActionName,
  APP_COLORS,
  ApiError,
  type AppColor,
  AppNameSchema,
  AppRelatedSchema,
  HISTORY_LIMIT_MAX,
  HISTORY_STATES,
  type HistoryState,
  KEY_ROUTES,
  type KeyRouteName,
  mask,
  NO_ACCEPTED_BRIEF_RULE,
  PERSON_CLOSE_REASONS,
  type PersonCloseReason,
  RunnerNameSchema,
  SESSION_HEAD_REFUSAL_RULES,
  Sha256HexSchema,
  ShaSchema,
  type UndoErrorRule,
  type V03ActionErrorRule,
  type V04ActionErrorRule,
  type V05ActionErrorRule,
  WorkItemKeySchema,
} from '@asf/api';
import { redactSecrets } from '@asf/factory';
import { Command, CommanderError, InvalidArgumentError } from 'commander';
import { ZodError } from 'zod';
import { acceptCommand, assertTypedKeyPossible, requestCommand } from './commands/accept.js';
import { ACCESS_VIEWS, type AccessView, accessCommand } from './commands/access.js';
import { adjustCommand, assertAdjustPossible, assertNoAgentSession } from './commands/adjust.js';
import { agentsCommand } from './commands/agents.js';
import { answerCommand, RECOMMENDED_FLAG } from './commands/answer.js';
import { askCommand } from './commands/ask.js';
import { cancelCommand } from './commands/cancel.js';
import { contextCommand } from './commands/context.js';
import {
  closeCommand,
  configCommand,
  killCommand,
  needsYouCommand,
  operationsCommand,
  pauseCommand,
  replayCommand,
  resumeCommand,
  retryCommand,
} from './commands/control.js';
import { credentialCheckCommand } from './commands/credential.js';
import { digestCommand, parseWeek } from './commands/digest.js';
import { doctorCommand } from './commands/doctor.js';
import { explainCommand, parseRef, parseTarget, parseWouldAccept, type WouldAccept } from './commands/explain.js';
// AU-20: `factory explain-feature <key> [--open]`.
import { explainFeatureCommand } from './commands/explain-feature.js';
import { githubRulesetsCommand } from './commands/github-rulesets.js';
import { historyCommand, parseHistoryStates, whoamiCommand } from './commands/inbox.js';
import { initCommand } from './commands/init.js';
import { installAnyCommand } from './commands/install-ofs.js';
import { instancesCommand, pickInstance } from './commands/instances.js';
import { briefCommand, onboardCommand } from './commands/items.js';
import { loginCommand, logoutCommand, startCommand, upCommand } from './commands/local.js';
import { machinesCommand } from './commands/machines.js';
import { migrateCommand } from './commands/migrate.js';
import { pipelineCommand } from './commands/pipeline.js';
import { setupRemoteMcpCommand } from './commands/remote-mcp.js';
import { settingsProposeCommand } from './commands/settings.js';
import { setupReviewCommand } from './commands/setup-review.js';
import { setupSigninCommand } from './commands/setup-signin.js';
import { shadowBundleCommand, shadowCheckCommand, shadowCleanCommand, shadowPrepCommand } from './commands/shadow.js';
import { parseOrigin } from './commands/signin-app.js';
import { skillsCommand } from './commands/skills.js';
import { statusCommand } from './commands/status.js';
import { undoCommand } from './commands/undo.js';
import { validateCommand } from './commands/validate.js';
import { validateOfsCommand } from './commands/validate-ofs.js';
// AU-7: `factory vm toolchain sync`.
import { vmToolchainSyncCommand } from './commands/vm.js';
import { type Connection, connect, withPersonDecisions } from './connect.js';
import type { CliDeps } from './deps.js';
import { CliError, EXIT, type ExitCode } from './errors.js';
import { signedInHere } from './person.js';
import { line } from './render.js';
import { createTopDown } from './topdown.js';

/**
 * The CLI command of each catalogue action (v0.3 invariant 28: one catalogue, a handler per action
 * per door). Typed over every action, so a new one does not build until it has a command here.
 */
export const CLI_COMMAND_OF: Readonly<Record<ActionName, string>> = {
  request: 'request',
  accept: 'accept',
  needsYou: 'needs-you',
  status: 'status',
  kill: 'kill',
  pause: 'pause',
  resume: 'resume',
  retry: 'retry',
  config: 'config',
  getStepInput: 'brief',
  answer: 'answer',
  onboard: 'onboard',
  // The takeover marker: `factory start` records it after its takeover check (the launcher).
  takeover: 'start',
  // v0.4 §3.2: the weekly digest (`claimPost` is the Slack door's; the CLI never sends it).
  digest: 'digest',
  // v0.5 3.3: close an undecided agent-raised item with a reason (blocks its key).
  close: 'close',
  // v0.8 3.6: replay recent merged items on another runner (a table; publishes nothing).
  replay: 'replay',
  // GH-115 part 3: the owner's adjust and cancel (both refuse inside an agent session).
  adjust: 'adjust',
  cancel: 'cancel',
  // Inbox reads: who you are here, and finished requests.
  whoami: 'whoami',
  history: 'history',
};

/** `history --limit`: 1 to `HISTORY_LIMIT_MAX`. */
function parseHistoryLimit(v: string): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > HISTORY_LIMIT_MAX) {
    throw new InvalidArgumentError(`a whole number from 1 to ${HISTORY_LIMIT_MAX}`);
  }
  return n;
}

function parseKey(v: string): string {
  if (!WorkItemKeySchema.safeParse(v).success) throw new InvalidArgumentError('a key looks like ASF-12');
  return v;
}

/** `close --reason`: a person's reason only (`expired` is the daily tick's, v0.5 3.3). */
function parseCloseReason(v: string): PersonCloseReason {
  if ((PERSON_CLOSE_REASONS as readonly string[]).includes(v)) return v as PersonCloseReason;
  throw new InvalidArgumentError(`one of ${PERSON_CLOSE_REASONS.join(', ')}`);
}

/** `--reviewed` (v0.2 §3.6 step 5) and `undo --to`: a full commit SHA. An abbreviation could name another commit. */
function parseCommit(v: string): string {
  const sha = v.trim().toLowerCase();
  if (!ShaSchema.safeParse(sha).success) throw new InvalidArgumentError('a full commit SHA (40 hex characters)');
  return sha;
}

function parseAppName(v: string): string {
  if (!AppNameSchema.safeParse(v).success) throw new InvalidArgumentError('letters, digits, ".", "_" or "-"');
  return v;
}

/** `onboard --color`: one of the app colours. */
function parseAppColor(v: string): AppColor {
  if (!(APP_COLORS as readonly string[]).includes(v)) throw new InvalidArgumentError(`one of ${APP_COLORS.join(', ')}`);
  return v as AppColor;
}

/** `onboard --related a,b`: app names, each once (the service checks the factory lists them). */
function parseRelated(v: string): string[] {
  const apps = v
    .split(',')
    .map((a) => a.trim())
    .filter((a) => a.length > 0);
  if (apps.length === 0 || !AppRelatedSchema.safeParse(apps).success) {
    throw new InvalidArgumentError('app names (a-z, 0-9 and -), comma-separated, each once');
  }
  return apps;
}

/** `replay --runner`: a runner's name as `runners.<name>` declares it (v0.8 3.6). */
function parseRunner(v: string): string {
  if (!RunnerNameSchema.safeParse(v).success) throw new InvalidArgumentError('a runner name, e.g. next');
  return v;
}

/** `replay --set`: a fixed set's id (64 hex characters), as `replay` printed it with --json. */
function parseSetId(v: string): string {
  const id = v.trim().toLowerCase();
  if (!Sha256HexSchema.safeParse(id).success) throw new InvalidArgumentError('a set id (64 hex characters)');
  return id;
}

/** `credential check --route`: a key route (plan-v0.7 3.1). */
function parseKeyRoute(v: string): KeyRouteName {
  if ((KEY_ROUTES as readonly string[]).includes(v)) return v as KeyRouteName;
  throw new InvalidArgumentError(`one of ${KEY_ROUTES.join(', ')}`);
}

/** `access [view]`: one of the Security & access screen's three parts. */
function parseAccessView(v: string): AccessView {
  if ((ACCESS_VIEWS as readonly string[]).includes(v)) return v as AccessView;
  throw new InvalidArgumentError(`one of ${ACCESS_VIEWS.join(', ')}`);
}

function parseMinutes(v: string): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 24 * 60) throw new InvalidArgumentError('whole minutes, 1 to 1440');
  return n;
}

const API_FAILURE: ReadonlySet<string> = new Set(['unauthorized', 'unavailable', 'internal']);

const SESSION_HEAD_FIX =
  'merge that part of your session pull request yourself (or drop it from the branch), then repeat';

/** What to do next after a v0.3 action refusal (`V03_ACTION_ERRORS`). */
const V03_HINTS: Readonly<Record<V03ActionErrorRule, string>> = {
  'not-waiting': 'the run is not waiting for answers: factory status <key>',
  'answers-incomplete': 'answer every open question at once (factory answer <key> shows them)',
  'not-requester': 'only the person who requested the item can answer its questions',
  'repo-not-installed': 'install the factory App on that repo (it must be yours), then repeat',
  'app-exists': 'that app name is taken: pick another --name',
};

/** What to do next after a v0.4 refusal (`V04_ACTION_ERRORS`). */
const V04_HINTS: Readonly<Record<V04ActionErrorRule, string>> = {
  'text-expired':
    'that text expired after 30 days and is gone; the log rows remain (factory status <key>): request it again',
  'bad-week': 'that year has no such ISO week (W53 exists only in some years)',
};

/** What to do next after a v0.5 `close` refusal (`V05_ACTION_ERRORS`). */
const V05_HINTS: Readonly<Record<V05ActionErrorRule, string>> = {
  'not-agent-raised': 'only an agent-raised item can be closed; to stop your own item: factory kill <key>',
  'already-decided': 'that item is already accepted, closed or expired: factory status <key>',
};

/** GH-115 part 3: what to do next after an adjust, cancel or answer refusal. Fixed text. */
const DECISION_HINTS: Readonly<Record<string, string>> = {
  'not-owner': 'only the configured owner can decide this, with their own API token',
  'door-off': 'decisions are off on that door (decisionDoors); decide on the CLI',
  'stale-version': 'the draft changed since it was shown: factory status <key>, then repeat',
  'note-unredacted': 'the note could not be redacted; nothing was changed: try again',
};

/** What to do next after a v0.8 refusal: levels from host teams (3.5) and replay (3.6). Fixed text. */
const V08_HINTS: Readonly<Record<string, string>> = {
  level: 'that needs the Ship level: a host team that the Policy’s levels.ship maps',
  'level-too-low': 'your host team’s level does not cover this action; a person at a higher level can do it',
  'not-a-member': 'you are in no host team that levels.* maps; ask an owner to add your team',
  'level-unreadable': 'your level could not be read from the forge; nothing was done: try again',
  'replay-open': 'a replay set is still open: factory replay --runner <name> shows it',
  'set-too-large': 'a replay set is at most 200 runs; nothing was fixed',
};

/** What to do next after an `undo` refusal (V1 plan, item 7; `UNDO_ERRORS`). */
const UNDO_HINTS: Readonly<Record<UndoErrorRule, string>> = {
  'not-merged': 'see where that request is: factory status <key>',
  'no-merge-commit': 'go back to a version: factory undo --app <name> --to <commit>',
  'not-a-version':
    'a version is the full merge commit of a change on the app’s branch: git log --first-parent lists them',
  'undo-private': 'say what should change, in your words: factory request "<text>"',
  'undo-unreadable': 'say what should change, in your words: factory request "<text>"',
};

/**
 * Parity review: what to do next after a `request --design` refusal (`DesignRefusalRule`). A saved
 * web page often carries `<meta>`, `<link>` or comments, which the mock rules refuse. Fixed text.
 */
const DESIGN_FIX = 'nothing was created: fix the file and repeat, or send the request without --design';
const DESIGN_HINTS: Readonly<Record<string, string>> = {
  'design-html-meta': `the design has a <meta> tag (a saved page's <head> often does): remove it; ${DESIGN_FIX}`,
  'design-html-link': `the design has a <link> tag (a stylesheet or icon): put the CSS in a <style> block; ${DESIGN_FIX}`,
  'design-html-external-url': `the design has a URL attribute (src, href, …): a mock fetches and links nothing; ${DESIGN_FIX}`,
  'design-hidden-text': `the design has hidden text (an <!-- comment -->, an invisible character or an odd end tag): remove it; ${DESIGN_FIX}`,
  'design-too-large': `the design is over 32 KB; ${DESIGN_FIX}`,
  'design-unavailable':
    'a design needs the visual pack pinned (factory install --update); send the request without --design',
};
/** Any other `design-` rule: one of the HTML mock rules (docs/getting-started/07-optional-modules.md). */
const DESIGN_OTHER_HINT = `the design breaks one of the HTML mock rules (the visual pack's Safety section); ${DESIGN_FIX}`;

/** What to do next after a v0.2 refusal rule (§3.5); the service's message says what was found. */
const REFUSAL_HINTS: Readonly<Record<string, string>> = {
  [SESSION_HEAD_REFUSAL_RULES['forbidden-path']]: `the session diff touches a guardrail path: ${SESSION_HEAD_FIX}`,
  [SESSION_HEAD_REFUSAL_RULES['hidden-text']]: `the session diff holds hidden text: ${SESSION_HEAD_FIX}`,
  [SESSION_HEAD_REFUSAL_RULES.unreadable]:
    'your session pull request could not be read; nothing was started: try again',
  [NO_ACCEPTED_BRIEF_RULE]: 'this item has no accepted brief and earlier run to hand over: request it again',
  ...V03_HINTS,
  ...V04_HINTS,
  ...V05_HINTS,
  ...V08_HINTS,
  ...DECISION_HINTS,
  ...UNDO_HINTS,
};

function report(deps: CliDeps, e: unknown, url: string | null): ExitCode {
  if (e instanceof CliError) {
    deps.io.err(`factory: ${line(e.message)}`);
    return e.exitCode;
  }
  if (e instanceof ApiError) {
    const what = `${e.code}${e.rule ? `/${e.rule}` : ''}`;
    deps.io.err(`factory: ${API_FAILURE.has(e.code) ? 'failed' : 'refused'} (${what}): ${line(e.message)}`);
    const hint = e.rule
      ? (REFUSAL_HINTS[e.rule] ??
        DESIGN_HINTS[e.rule] ??
        (e.rule.startsWith('design-') ? DESIGN_OTHER_HINT : undefined))
      : undefined;
    if (hint) deps.io.err(`factory: ${hint}`);
    return API_FAILURE.has(e.code) ? EXIT.error : EXIT.refused;
  }
  if (e instanceof ZodError) {
    deps.io.err('factory: the service answered with a shape this CLI does not know (versions differ?)');
    return EXIT.error;
  }
  // The client's own time limit ended: the service may be busy, and may still do what was asked.
  if (e instanceof Error && e.name === 'TimeoutError') {
    const where = url ? ` at ${url}` : '';
    deps.io.err(`factory: the factory service${where} is slow to answer: no answer in time`);
    deps.io.err('factory: it may still finish what you asked: check `factory status`, then try again');
    return EXIT.error;
  }
  // fetch rejects with TypeError('fetch failed') when nothing listens.
  if (e instanceof TypeError && e.message === 'fetch failed') {
    deps.io.err(`factory: cannot reach the factory service${url ? ` at ${url}` : ''}: run \`factory up\``);
    return EXIT.error;
  }
  // WP6c review: an unexpected error's message may quote an input (a config line); masked and redacted.
  deps.io.err(`factory: unexpected error: ${e instanceof Error ? line(redactSecrets(mask(e.message))) : 'unknown'}`);
  return EXIT.error;
}

/** `leadingInstance`: the `--instance` `main` took from before the command (none: undefined). */
export function buildProgram(
  baseDeps: CliDeps,
  setResult: (code: ExitCode) => void,
  leadingInstance?: string,
): Command {
  // AU-14: top-down output. Commands print through `td.deps`; `td.around` turns a command's output
  // into a verdict and a short summary unless --detail, --json or ASF_DETAIL=1 asks for all of it.
  const td = createTopDown(baseDeps);
  const deps = td.deps;
  // end AU-14
  let conn: Connection | null = null;
  const api = async (): Promise<Connection> => {
    if (conn === null) {
      const c = await connect(deps);
      // signin 0.2: a decision (adjust, cancel, answer, takeover) names the signed-in person.
      conn = td.connection({ ...c, client: withPersonDecisions(deps, c.client) }); // AU-14: a recording client
    }
    return conn;
  };
  /**
   * `kill` and `pause`: a stop never fails or waits because of GitHub. With a GitHub sign-in kept on
   * this computer they go on the door token alone: no refresh, no keychain read, and in the service no
   * token check and no role read. That token may already stop everything, so this grants nothing; the
   * run log names the owner's door, not the person. With none kept, as every other command.
   */
  const stopApi = async (): Promise<Connection> => {
    if (conn === null && (await signedInHere(deps))) conn = td.connection(await connect(deps, { anonymous: true }));
    return api();
  };
  const run =
    <A extends unknown[]>(fn: (...args: A) => Promise<ExitCode>) =>
    async (...args: A): Promise<void> => {
      try {
        setResult(await td.around(args, () => fn(...args))); // AU-14
      } catch (e) {
        setResult(report(deps, e, conn?.url ?? null));
      }
    };

  const program = new Command('factory')
    .description('The agentic software factory: request, accept, watch, control')
    .showHelpAfterError()
    // Each command's help lists --instance too: it may stand before or after the command.
    .configureHelp({ showGlobalOptions: true })
    .exitOverride()
    .configureOutput({
      writeOut: (s) => deps.io.out(s.replace(/\n$/, '')),
      writeErr: (s) => deps.io.err(s.replace(/\n$/, '')),
    })
    // AU-11: read by `main` before parsing (it picks the files every command reads); listed for help.
    // Commander also takes it after the command (`factory status --instance trial`): the preAction
    // hook below sends that back to `main`, so it is never silently ignored.
    .option(
      '--instance <name>',
      'the factory instance (default: $ASF_INSTANCE, else "default")',
      (name: string, previous: string | undefined) => sameInstance(previous, name),
    );

  // Quickstart round 3: a late `--instance` (after the command) once fell through to the default
  // instance. Before any action runs: the same name as the leading one goes on; another name is
  // refused; with no leading one, `main` runs the line again with it first.
  program.hook('preAction', () => {
    const late = (program.opts() as { instance?: string }).instance;
    if (late === undefined) return;
    if (leadingInstance === undefined) throw new LateInstance(late);
    sameInstance(leadingInstance, late);
  });

  program
    .command('request')
    .description('Create a work item from your text; triage starts')
    .argument('<text...>', 'what you want, in your words')
    .option('--app <name>', 'the app (default: the app whose repo is this folder’s origin)')
    .option('--wait', 'wait for triage and go on to accept')
    .option('--timeout <minutes>', 'how long --wait waits for triage', parseMinutes)
    .option(
      '--design <file>',
      'your own static HTML mock (one page, at most 32 KB; no <meta>, <link>, comments or URLs), sent with the request',
    )
    .action(
      run(async (words: string[], o: { app?: string; wait?: boolean; timeout?: number; design?: string }) =>
        requestCommand(deps, (await api()).client, words, o),
      ),
    );

  program
    .command('accept')
    .description(
      'Print the whole brief, type the key, accept (GitHub sign-in at most once per 8 hours). The only place a brief is accepted: it needs a terminal',
    )
    .argument('<key>', 'the item key', parseKey)
    .action(
      run(async (key: string) => {
        assertTypedKeyPossible(deps);
        return acceptCommand(deps, (await api()).client, key);
      }),
    );

  // GH-115 part 3: adjust (a note back to triage, or an accept with your answers) and cancel. Both
  // refuse inside an agent session before connecting.
  program
    .command('adjust')
    .description(
      'Send a draft back to triage with a note (--note), or accept it with your own answers to its questions (--answer <n>=<text>...: prints the whole brief, type the key)',
    )
    .usage('<key> --note "<text>" | --answer <n>=<text>... [--remember <n>[=<sentence>]...]')
    .argument('<key>', 'the item key', parseKey)
    .option('--note <text>', 'a note triage drafts the brief again against')
    .option('--answer <pairs...>', "your answer to each of the draft's questions, as <n>=<text>")
    .option(
      '--remember <numbers...>',
      "keep the answer to question <n> in the app's notes; <n>=<sentence> keeps your sentence instead",
    )
    .action(
      run(async (key: string, o: { note?: string; answer?: string[]; remember?: string[] }) => {
        assertAdjustPossible(deps, o);
        return adjustCommand(deps, (await api()).client, key, o);
      }),
    );

  program
    .command('cancel')
    .description(
      'Cancel an item: stops its run, or closes it while undecided or failed (an agent item nobody accepted cannot be raised again for a while)',
    )
    .argument('<key>', 'the item key', parseKey)
    .option('--reason <reason>', `one of ${PERSON_CLOSE_REASONS.join(', ')} (default not-worth-it)`, parseCloseReason)
    .action(
      run(async (key: string, o: { reason?: PersonCloseReason }) => {
        assertNoAgentSession(deps, 'cancel');
        return cancelCommand(deps, (await api()).client, key, o);
      }),
    );

  program
    .command('answer')
    .description(
      `Answer every parked question of a Spec or Program run at once (${RECOMMENDED_FLAG} takes the recommended answer); with no answers, show the questions and ask`,
    )
    .usage(`<key> [<n> "<text>" | <n> ${RECOMMENDED_FLAG}]...`)
    .argument('<key>', 'the item key', parseKey)
    .argument('[answers...]', `pairs: a question number, then its text or ${RECOMMENDED_FLAG}`)
    // `--recommended` is a value inside the pairs, not an option of the command.
    .allowUnknownOption()
    .action(
      run(async (key: string, answers: string[]) => answerCommand(deps, (await api()).client, key, answers ?? [])),
    );

  program
    .command('onboard')
    .description('Propose onboarding another repo of yours as an app: an estimate to read and accept')
    .argument('<repo>', 'https://github.com/<owner>/<name>')
    .requiredOption('--name <app>', 'the new app’s name', parseAppName)
    .option('--color <color>', `the app’s colour in the console: ${APP_COLORS.join(', ')}`, parseAppColor)
    .option('--related <apps>', 'apps of this factory that share context for planning, comma-separated', parseRelated)
    .action(
      run(async (repo: string, o: { name: string; color?: AppColor; related?: string[] }) =>
        onboardCommand(deps, (await api()).client, repo, o),
      ),
    );

  program
    .command('brief')
    .description('Print an item’s accepted brief')
    .argument('<key>', 'the item key', parseKey)
    .option('--json', 'print the answer as JSON')
    .action(run(async (key: string, o: { json?: boolean }) => briefCommand(deps, (await api()).client, key, o)));

  program
    .command('status')
    .description('Factory health and open items, or one item: state, step, elapsed time, events')
    .argument('[key]', 'the item key', parseKey)
    .option('--watch', 'follow the item until it ends')
    .option('--json', 'print the answer as JSON')
    .action(
      run(async (key: string | undefined, o: { watch?: boolean; json?: boolean }) =>
        statusCommand(deps, (await api()).client, key, o),
      ),
    );

  // AU-11 (#18): every factory instance on this machine. Local: no service call.
  program
    .command('instances')
    .description('List the factory instances on this machine: ports, and whether each runs')
    .option('--json', 'print the answer as JSON')
    .action(run(async (o: { json?: boolean }) => instancesCommand(deps, o)));

  // v1.x ASK (wave 1): off only when the pinned core pack holds no answering agent.
  program
    .command('ask')
    .description('Ask your context files a question: the answer with its source, or "I don\'t know"')
    .argument('<question>', 'the question, in quotes (at most 1000 characters; 20 questions a day)')
    .option('--json', 'print the answer as JSON')
    .action(
      run(async (question: string, o: { json?: boolean }) => askCommand(deps, (await api()).client, question, o)),
    );

  program
    .command('needs-you')
    .description(
      'Briefs to accept, questions to answer, run pull requests by tier, failed runs, session reviews, your own session rows and lane',
    )
    .option('--app <name>', 'only this app')
    .option('--json', 'print the answer as JSON')
    .action(run(async (o: { app?: string; json?: boolean }) => needsYouCommand(deps, (await api()).client, o)));

  // Inbox reads: who you are on this door, and finished requests.
  program
    .command('whoami')
    .description('Who you are here: login, level, whether you are the owner, and what you can do')
    .option('--json', 'print the answer as JSON')
    .action(run(async (o: { json?: boolean }) => whoamiCommand(deps, (await api()).client, o)));

  program
    .command('history')
    .description('Finished requests (merged, taken back, cancelled, expired, failed), newest first')
    .option('--app <name>', 'only this app')
    .option('--state <states>', `only these, comma-separated: ${HISTORY_STATES.join(', ')}`, parseHistoryStates)
    .option('--before <cursor>', 'the page after this one (the "More" line gives it)')
    .option('--limit <n>', `rows per page, at most ${HISTORY_LIMIT_MAX}`, parseHistoryLimit)
    .option('--json', 'print the answer as JSON')
    .action(
      run(async (o: { app?: string; state?: HistoryState[]; before?: string; limit?: number; json?: boolean }) =>
        historyCommand(deps, (await api()).client, o),
      ),
    );

  program
    .command('kill')
    .description(
      'Cancel an item’s run; --app stops one app (its claims, runs and sandboxes); --all pauses the factory and ends the live step',
    )
    .argument('[key]', 'the item key', parseKey)
    .option('--app <name>', 'stop one app; other apps run on', parseAppName)
    .option('--all', 'pause and end the live step')
    .action(
      run(async (key: string | undefined, o: { all?: boolean; app?: string }) =>
        killCommand(deps, (await stopApi()).client, key, o),
      ),
    );

  program
    .command('pause')
    .description('Stop starting runs (a live step runs on)')
    .action(run(async () => pauseCommand(deps, (await stopApi()).client)));

  program
    .command('resume')
    .description('Start runs again and lift every app kill; --app lifts one app kill only')
    .option('--app <name>', 'lift one app kill; the pause stays as it is', parseAppName)
    .action(run(async (o: { app?: string }) => resumeCommand(deps, (await api()).client, o)));

  // plan-ofs WP7b: the optional `operations` action (served only on an OFS install).
  program
    .command('operations')
    .description(
      'Operations as code (OFS installs): effective pause, emergency stops and their stop/resume PRs, drift, restart-needed',
    )
    .option('--json', 'print the answer as JSON')
    .action(run(async (o: { json?: boolean }) => operationsCommand(deps, (await api()).client, o)));

  // The context browser: the optional `contextFiles` and `contextFile` actions (cli and console only).
  program
    .command('context')
    .description(
      "An app's context files: long (AGENTS.md, context/), medium (recent answers), Shared (the control repo's) and short (build and fix reports); --show prints one, masked",
    )
    .argument('<app>', 'the app', parseAppName)
    .option('--search <text>', 'only files whose name or text holds this (1 to 200 characters)')
    .option('--show <path|step-id>', 'print one file: a listed path, or a short-memory report by its step ID')
    .option('--shared', "with --show: the path is the control repo's (Shared)")
    .option('--json', 'print the answer as JSON')
    .action(
      run(async (app: string, o: { search?: string; show?: string; shared?: boolean; json?: boolean }) =>
        contextCommand(deps, (await api()).client, app, o),
      ),
    );

  // The pipeline screen: the optional `pipeline` action (cli and console only).
  program
    .command('pipeline')
    .description(
      "The factory's blueprint, stage by stage (worker, gates, next stages), with an app's 30-day step stats per stage",
    )
    .argument('<app>', 'the app', parseAppName)
    .option('--json', 'print the answer as JSON')
    .action(run(async (app: string, o: { json?: boolean }) => pipelineCommand(deps, (await api()).client, app, o)));

  // The Skills & tools screen: the optional `skills` action (cli and console only).
  program
    .command('skills')
    .description('The skills and tools the factory gives its agents: where each is defined and who uses it (read only)')
    .argument('<app>', 'the app', parseAppName)
    .option('--json', 'print the answer as JSON')
    .action(run(async (app: string, o: { json?: boolean }) => skillsCommand(deps, (await api()).client, app, o)));

  // The machines screen: the optional `machines` action (cli and console only).
  program
    .command('machines')
    .description(
      'The machines the factory uses: its workspace slot VMs and the CI runner VMs, with their state, size and usage',
    )
    .option('--json', 'print the answer as JSON')
    .action(run(async (o: { json?: boolean }) => machinesCommand(deps, (await api()).client, o)));

  // The Agents screen: the optional `agents` action (cli and console only).
  program
    .command('agents')
    .description('The factory’s agents: what each is made of, whether it runs for an app, and how (read only)')
    .argument('<app>', 'the app', parseAppName)
    .option('--json', 'print the answer as JSON')
    .action(run(async (app: string, o: { json?: boolean }) => agentsCommand(deps, (await api()).client, app, o)));

  // The Security & access screen: the optional `accessPeople`, `accessChecks` and `accessDecisions`
  // reads (cli and console only). View only: people change on GitHub, settings by pull request.
  program
    .command('access')
    .description(
      'Who can do what here, read from GitHub: people and their roles per app, the sign-in App and doors, recent decisions (read only)',
    )
    .argument('[view]', `one part only: ${ACCESS_VIEWS.join(', ')} (default: all three)`, parseAccessView)
    .option('--json', 'print the answer as JSON')
    .action(
      run(async (view: AccessView | undefined, o: { json?: boolean }) =>
        accessCommand(deps, (await api()).client, view, o),
      ),
    );

  program
    .command('retry')
    .description(
      'A new run from the same accepted brief and limits (a failed or cancelled item); hands over from your open session/<key> pull request head when there is one. An item parked as verify-incomplete verifies its existing pull request head again instead',
    )
    .argument('<key>', 'the item key', parseKey)
    .action(run(async (key: string) => retryCommand(deps, (await api()).client, key)));

  // V1 plan, item 7: not a catalogue action (`UNDO_ACTION`), so `CLI_COMMAND_OF` does not name it.
  program
    .command('undo')
    .description(
      'Take back a merged change (<key>), or go back to a version (--to): shows what goes away, then you type the key and approve its pull request on GitHub',
    )
    .argument('[key]', 'the merged item whose change goes away; later work stays', parseKey)
    .option('--to <commit>', 'go back to this merge commit; everything merged after it goes away', parseCommit)
    .option('--app <name>', 'with --to: the app (default: the app whose repo is this folder’s origin)', parseAppName)
    .option(
      '--json',
      'print the answer as JSON; to accept it, run the same command without --json in your own terminal',
    )
    .action(
      run(async (key: string | undefined, o: { app?: string; to?: string; json?: boolean }) =>
        undoCommand(deps, (await api()).client, key, o),
      ),
    );

  // plan-ofs WP7c (§7.6): an optional action (`OPTIONAL_ACTIONS.settingsPropose`), served on OFS trees.
  const settings = program
    .command('settings')
    .description('Factory settings, changed by pull request (an install whose control repo holds an OFS tree)');
  settings
    .command('propose')
    .description(
      'Propose settings as a control-repo pull request you merge on GitHub (Ship level): e.g. dailyRunCap=500 app.web.triggers=request,ci-failure; to pause, use factory pause, resume or kill --app',
    )
    .argument('<edit...>', 'name=value edits')
    .requiredOption('--reason <text>', 'why, shown in the pull request')
    .option('--json', 'print the answer as JSON')
    .action(
      run(async (words: string[], o: { reason: string; json?: boolean }) =>
        settingsProposeCommand(deps, (await api()).client, words, o),
      ),
    );

  program
    .command('replay')
    .description('Replay recent merged items on another runner: a table, publishes nothing (Ship level)')
    .requiredOption('--runner <name>', 'the runner to compare with the pinned one', parseRunner)
    .option('--set <id>', 'show that fixed set (its 64-hex id) instead of the runner’s open one', parseSetId)
    .option('--json', 'print the answer as JSON')
    .action(
      run(async (o: { runner: string; set?: string; json?: boolean }) => replayCommand(deps, (await api()).client, o)),
    );

  program
    .command('close')
    .description(
      'Close an undecided agent-raised item; the agent cannot raise it again for a while (later: 14 days, the others: 90)',
    )
    .argument('<key>', 'the item key', parseKey)
    .requiredOption('--reason <reason>', `one of ${PERSON_CLOSE_REASONS.join(', ')}`, parseCloseReason)
    .action(
      run(async (key: string, o: { reason: PersonCloseReason }) => closeCommand(deps, (await api()).client, key, o)),
    );

  program
    .command('digest')
    .description(
      'The weekly digest at three depths (--for business|product|engineering; default a line of each); --detail: heartbeat per app, needs-you, failed-at-a-limit runs, refusals, no-owner, value note, host sessions, unverified count, export backlog (recomputed from the run log)',
    )
    .option('--week <week>', 'an ISO week, e.g. 2026-W50 (default: this week)', parseWeek)
    .option('--json', 'print the answer as JSON')
    .action(run(async (o: { week?: string; json?: boolean }) => digestCommand(deps, (await api()).client, o)));

  program
    .command('config')
    .description('The applied .factory configuration')
    .option('--refresh', 'read the control repo’s protected head now')
    .option('--json', 'print the answer as JSON')
    .action(run(async (o: { refresh?: boolean; json?: boolean }) => configCommand(deps, (await api()).client, o)));

  program
    .command('validate')
    .description('Validate .factory/ (or a pack) with the service’s own code (exit 0 valid, 1 refused)')
    .argument('[path]', 'a repo root holding .factory/, the .factory folder, or a pack folder', '.')
    .option('--ofs-only', 'check <path> as a pure Open Factory Spec 0.1 tree (the folder holding factory.yaml)')
    .action(
      run(async (path: string, o: { ofsOnly?: boolean }) =>
        o.ofsOnly ? validateOfsCommand(deps, path) : validateCommand(deps, path),
      ),
    );

  const credential = program
    .command('credential')
    .description('The model key held for the run proxy (local; never prints the key)');
  credential
    .command('check')
    .description(
      'Check the model key file on this host: 0600, yours, and the route’s API-key form. Prints only a pass or the refusal',
    )
    .option('--file <path>', 'the key file (default: deploy.modelKey.file in service.yaml)')
    .option('--route <route>', `the key route: ${KEY_ROUTES.join(' or ')}`, parseKeyRoute, 'anthropic-api')
    .action(
      run(async (o: { file?: string; route: KeyRouteName }) =>
        credentialCheckCommand(deps, o.file === undefined ? { route: o.route } : { file: o.file, route: o.route }),
      ),
    );

  program
    .command('explain')
    .description(
      'Every effective .factory value, its origin file:line and the ceiling that bounds it (local, the service’s own spec code); --diff <ref> prints only what HEAD changes',
    )
    .argument(
      '[target]',
      'only this path and below, e.g. agent/build or lanes.development; on an OFS tree: blueprint, operations, automations or deviations',
      parseTarget,
    )
    .option('--diff <ref>', 'compare HEAD with <ref> from their merge base, as a pull request shows it', parseRef)
    .option('--path <dir>', 'a repo root holding .factory/, or the .factory folder', '.')
    .option('--json', 'print the rows as JSON')
    // AU-1: which standing accept rule (policy.autoAccept) would accept such a brief.
    .option(
      '--would-accept <app:route:requester>',
      // AU-16: an optional `:<kind>:<risk>` tail (e.g. my-app:direct:owner:bugfix:low).
      'which standing accept rule would accept a brief, e.g. my-app:direct:owner or my-app:direct:owner:bugfix:low (exit 1 when none)',
      parseWouldAccept,
    )
    .action(
      run(
        async (
          target: string | undefined,
          o: { diff?: string; path: string; json?: boolean; wouldAccept?: WouldAccept },
        ) => explainCommand(deps, target, o),
      ),
    );

  // AU-20: the item's explainer page (the visual pack's `visual:explain`), as a local file.
  program
    .command('explain-feature')
    .description(
      'Write the item’s interactive explainer (design diagram, plain-words explanation, the code at the pull request’s head) to a temp HTML file and print its path',
    )
    .argument('<key>', 'the work item, e.g. ASF-12', parseKey)
    .option('--open', 'also open it in the browser')
    .action(
      run(async (key: string, o: { open?: boolean }) =>
        explainFeatureCommand(deps, (await api()).client, key, o.open === true ? { open: true } : {}),
      ),
    );

  program
    .command('install')
    .description(
      'Check .factory/factory.lock against factory.yaml and the fetched pack (--frozen), or rewrite it for a pull request (--update); local, with your own git',
    )
    .argument('[path]', 'a repo root holding .factory/, or the .factory folder', '.')
    .option('--frozen', 'fail on a missing, stale or tampered lock; write nothing')
    .option('--update', 'fetch packs.core at its ref and rewrite the lock')
    .action(run(async (path: string, o: { frozen?: boolean; update?: boolean }) => installAnyCommand(deps, path, o)));

  // plan-ofs WP5: a new control repo's `.factory/` as an OFS tree, with its packs installed.
  program
    .command('init')
    .description(
      'Write a new .factory/ (an Open Factory Spec tree) from setup’s answers and install its packs; local, with your own git',
    )
    .argument('[path]', 'the control repo’s root (it must not hold a .factory/ yet)', '.')
    .requiredOption('--from-answers <json>', 'the answers file (JSON) setup writes')
    .option('--no-lock', 'write the vendored files without factory.lock (a lock-less tree)')
    .action(run(async (path: string, o: { fromAnswers: string; lock: boolean }) => initCommand(deps, path, o)));

  // plan-ofs WP6c (§11.1): the legacy .factory/ and service.yaml → an OFS tree and host.yaml; local.
  program
    .command('migrate')
    .description(
      'Move a legacy .factory/ to an Open Factory Spec tree and write host.yaml, only when the config stays equal; local, never the service (plan without --write)',
    )
    .argument('[path]', 'the control repo checkout’s root', '.')
    .option('--control-repo <owner/name>', 'the control repo (default: the checkout’s origin)')
    .option(
      '--host <path>',
      'the host.yaml to write; service.yaml and setup/ are read beside it (default: ~/.config/asf/host.yaml)',
    )
    .option('--write', 'write the tree, host.yaml (0600) and migrate-report.md (service.yaml is kept)')
    .action(
      run(async (path: string, o: { controlRepo?: string; host?: string; write?: boolean }) =>
        migrateCommand(deps, path, o),
      ),
    );

  // plan-ofs WP8b (§7.1 row 45): the committed rulesets against a repository's, by the person's gh.
  const github = program.command('github').description('GitHub settings kept as code (local, through your own gh)');
  const rulesets = github
    .command('rulesets')
    .description('The committed rulesets (core/github/rulesets) against a repository’s live ones');
  rulesets
    .command('check')
    .description('Exit 0 when every committed ruleset is live and nowhere weaker; 1 lists each drift')
    .argument('<repo>', '<owner>/<name>')
    .action(run(async (repo: string) => githubRulesetsCommand(deps, 'check', repo)));
  rulesets
    .command('apply')
    .description('Create each committed ruleset the repository lacks and update each that differs (by name)')
    .argument('<repo>', '<owner>/<name>')
    .action(run(async (repo: string) => githubRulesetsCommand(deps, 'apply', repo)));

  program
    .command('start')
    .description(
      'Open your own agent on the item’s session branch (local; not a service action). After a failed or cancelled run, its branch opens only after the takeover check (exit 3 on hits)',
    )
    .argument('<key>', 'the item key', parseKey)
    .option('--agent <name>', 'the agent to start', 'claude')
    .option(
      '--reviewed <commit>',
      'open exactly this run commit (full SHA) after you read the takeover hits on the forge',
      parseCommit,
    )
    .action(run(async (key: string, o: { agent: string; reviewed?: string }) => startCommand(deps, key, o)));

  program
    .command('up')
    .description('Start the VM, Postgres, the service and the Slack door if set up')
    .argument('[args...]', 'passed to the start-up script')
    .action(run(async (args: string[]) => upCommand(deps, args)));

  // ---- AU-7 (plan-autonomy §3): the local VM's toolchains, as the apps declare them. ----
  const vm = program.command('vm').description('The local VM (local mode)');
  vm.command('toolchain')
    .description('The VM’s toolchains (apps.<app>.toolchains in factory.yaml)')
    .command('sync')
    .description(
      'Install the toolchains the apps declare in the VM: Node, Rust and apt packages, each download checked against vm/toolchains.lock',
    )
    .option('--dry-run', 'print the plan only')
    .action(run(async (o: { dryRun?: boolean }) => vmToolchainSyncCommand(deps, (await api()).client, o)));

  // ---- v1.x SHD (wave 3): `core:shadow`'s local prep (its `scripts/prep.sh` calls these). Hidden
  // and local: no service action; off until the sheet's shadowing block and a written consent are
  // given; session and text only (owner call 7). ----
  const shadow = program
    .command('shadow', { hidden: true })
    .description('Shadowing, on your machine: prep a take, bundle the draft, check it, clean up');
  shadow
    .command('prep')
    .description('Gate, scan and stage one take (text only); prints the folder the drafting session may open')
    .requiredOption('--manifest <file>', 'the take manifest (YAML or JSON)')
    .requiredOption('--take <dir>', 'a new folder outside the repo')
    .option('--sheet <file>', "the compliance sheet's shadowing block (YAML or JSON); absent: off")
    .option('--consent <file>', "the person's written consent record (YAML or JSON)")
    .option('--repo <dir>', 'the repo the skill is for (default: this folder)')
    .action(
      run(async (o: { manifest: string; take: string; sheet?: string; consent?: string; repo?: string }) =>
        shadowPrepCommand(deps, o),
      ),
    );
  shadow
    .command('bundle')
    .description("Turn the session's draft into the skill and its outcome check (new files), after the self-test")
    .requiredOption('--take <dir>', 'the take folder')
    .option('--sheet <file>', "the compliance sheet's shadowing block")
    .option('--consent <file>', "the person's written consent record")
    .option('--draft <file>', 'the draft (default: <take>/session/draft.json)')
    .option('--repo <dir>', 'the app repo worktree (default: this folder)')
    .option('--control-repo <dir>', 'the control repo worktree, when the sheet says control-repo')
    .action(
      run(
        async (o: {
          take: string;
          sheet?: string;
          consent?: string;
          draft?: string;
          repo?: string;
          controlRepo?: string;
        }) => shadowBundleCommand(deps, o),
      ),
    );
  shadow
    .command('check')
    .description('The local hidden-text and raw-path check over the draft files, before you push')
    .argument('<files...>', 'the draft files')
    .requiredOption('--take <dir>', 'the take folder')
    .action(run(async (files: string[], o: { take: string }) => shadowCheckCommand(deps, files, o)));
  shadow
    .command('clean')
    .description('At merge or withdrawal: delete the take folder and the raw files it owns')
    .argument('<take>', 'the take folder')
    .option('--merged', 'the draft pull request merged')
    .option('--withdrawn', 'the person withdrew, or the pull request closed')
    .action(
      run(async (take: string, o: { merged?: boolean; withdrawn?: boolean }) => shadowCleanCommand(deps, take, o)),
    );
  // ---- end v1.x SHD ----

  // Sign-in item 25: the sign-in App from a manifest, and the read-only doctor (local; no service action).
  const setup = program.command('setup').description('One-time setup steps on this host (local)');
  setup
    .command('signin')
    .description(
      'Create the sign-in GitHub App in one click (a manifest), save its client secret (0600) and client ID; device flow is ticked by hand',
    )
    .option(
      '--url <origin>',
      'an https origin people open the console on (repeatable); http://127.0.0.1 is always listed',
      (v: string, prev: string[]) => [...prev, parseOrigin(v)],
      [] as string[],
    )
    .option('--name <name>', 'the App’s name on GitHub (default factory-signin-<account>)')
    .option('--org <org>', 'create it under this organisation (default: organisation in host.yaml)')
    .option('--private', 'a private App: only your account (or your organisation’s members) can sign in')
    .option('--replace', 'switch from the sign-in App already set')
    .option('--client-id <id>', 'finish with an App made earlier: check its device flow, then write its client ID')
    .action(
      run(
        async (o: {
          url: string[];
          name?: string;
          org?: string;
          private?: boolean;
          replace?: boolean;
          clientId?: string;
        }) =>
          setupSigninCommand(deps, {
            urls: o.url,
            ...(o.name !== undefined ? { name: o.name } : {}),
            ...(o.org !== undefined ? { org: o.org } : {}),
            ...(o.private ? { private: true } : {}),
            ...(o.replace ? { replace: true } : {}),
            ...(o.clientId !== undefined ? { clientId: o.clientId } : {}),
          }),
      ),
    );

  // Remote MCP door P5 (spec 9.1, 9.2): the remote door's own App from a manifest, its client ID into
  // the host file's mcp.public block, its client secret to a 0600 file for the claude.ai connector.
  setup
    .command('remote-mcp')
    .description(
      'Create the remote MCP door’s GitHub App in one click (no permission, claude.ai callbacks, only on this account), write mcp.public, and save its client secret (0600) for you to paste into claude.ai and delete',
    )
    .option('--url <origin>', 'the https origin claude.ai reaches (the console’s domain); the door serves <origin>/mcp')
    .option('--name <name>', 'the App’s name on GitHub (default factory-mcp-<account>)')
    .option('--replace', 'make a new remote door App and switch to it')
    .option(
      '--client-id <id>',
      'finish with an App made earlier or by hand: write its client ID (nothing on GitHub changes)',
    )
    .action(
      run(async (o: { url?: string; name?: string; replace?: boolean; clientId?: string }) =>
        setupRemoteMcpCommand(deps, {
          ...(o.url !== undefined ? { url: o.url } : {}),
          ...(o.name !== undefined ? { name: o.name } : {}),
          ...(o.replace ? { replace: true } : {}),
          ...(o.clientId !== undefined ? { clientId: o.clientId } : {}),
        }),
      ),
    );

  // Console reviews RV-8 (SA/RV spec 9.1): the review App from a manifest (pull requests write only,
  // private, device flow off), reviewApp in the host file, its client secret (0600) for the console.
  setup
    .command('review')
    .description(
      'Create the review GitHub App in one click (pull requests write only, private, device flow off), write reviewApp, and save its client secret (0600) for the console',
    )
    .option(
      '--url <origin>',
      'an https origin people open the console on (repeatable); http://127.0.0.1 is always listed',
      (v: string, prev: string[]) => [...prev, parseOrigin(v)],
      [] as string[],
    )
    .option('--name <name>', 'the App’s name on GitHub (default factory-reviews-<account>)')
    .option('--org <org>', 'create it under this organisation (default: organisation in host.yaml)')
    .option('--public', 'with --replace: a public App (only once a second account could not authorise the private one)')
    .option('--replace', 'make a new review App and switch to it')
    .option(
      '--restore',
      'copy reviewApp from host.yaml into service.yaml after a scripts/poc-setup.sh rerun (device flow must be off)',
    )
    .action(
      run(
        async (o: {
          url: string[];
          name?: string;
          org?: string;
          public?: boolean;
          replace?: boolean;
          restore?: boolean;
        }) =>
          setupReviewCommand(deps, {
            urls: o.url,
            ...(o.name !== undefined ? { name: o.name } : {}),
            ...(o.org !== undefined ? { org: o.org } : {}),
            ...(o.public ? { public: true } : {}),
            ...(o.replace ? { replace: true } : {}),
            ...(o.restore ? { restore: true } : {}),
          }),
      ),
    );

  program
    .command('doctor')
    .description(
      'Read-only checks of this host’s factory files: the sign-in App (client ID, secret file mode, device flow) and, when set, the remote MCP door (mcp.public, its listener) and the review App (reviewApp, device flow off); exit 1 on a problem',
    )
    .option('--offline', 'do not ask GitHub about the Apps')
    .option('--json', 'print the rows as JSON')
    .action(run(async (o: { offline?: boolean; json?: boolean }) => doctorCommand(deps, o)));

  program
    .command('login')
    .description('Sign in with GitHub so this CLI acts as you, at your level (v0.8)')
    .action(run(async () => loginCommand(deps)));

  program
    .command('logout')
    .description("Drop the cached GitHub user token and this computer's GitHub sign-in (not revoked at GitHub)")
    .action(run(async () => logoutCommand(deps)));

  // AU-14: --detail/-v on the top-down commands, --for on digest.
  td.addOptions(program);
  // end AU-14

  return program;
}

/** A `--instance` after the command, with none before it: `main` runs the line again with it first. */
class LateInstance extends Error {
  constructor(readonly instance: string) {
    super('late --instance');
  }
}

/**
 * AU-11: `--instance <name>` (or `--instance=<name>`) before the command, taken out of `argv`. A
 * later one is commander's to read (see the preAction hook in `buildProgram`).
 */
export function splitInstanceFlag(argv: readonly string[]): { flag: string | undefined; rest: string[] } {
  const rest = [...argv];
  let flag: string | undefined;
  for (let i = 0; i < rest.length; ) {
    const a = rest[i] as string;
    if (!a.startsWith('-')) break;
    if (a === '--instance') {
      flag = sameInstance(flag, rest[i + 1] ?? '');
      rest.splice(i, 2);
    } else if (a.startsWith('--instance=')) {
      flag = sameInstance(flag, a.slice('--instance='.length));
      rest.splice(i, 1);
    } else {
      i += 1;
    }
  }
  return { flag, rest };
}

/** One `--instance` name per line: a second, different one is refused rather than one winning. */
function sameInstance(previous: string | undefined, name: string): string {
  if (previous !== undefined && previous !== name) {
    throw new CliError(
      `--instance is given twice, as ${JSON.stringify(previous.slice(0, 40))} and ${JSON.stringify(name.slice(0, 40))}: give one`,
    );
  }
  return name;
}

export async function main(argv: readonly string[], rawDeps: CliDeps): Promise<ExitCode> {
  let result: ExitCode = EXIT.ok;
  // AU-11 (#18): the instance every command talks to.
  let split: { flag: string | undefined; rest: string[] };
  let deps = rawDeps;
  try {
    split = splitInstanceFlag(argv);
    const instance = pickInstance(split.flag ?? rawDeps.instance, rawDeps.env);
    deps = { ...rawDeps, instance };
  } catch (e) {
    return report(rawDeps, e, null);
  }

  const program = buildProgram(
    deps,
    (c) => {
      result = c;
    },
    split.flag,
  );
  try {
    await program.parseAsync(split.rest, { from: 'user' });
  } catch (e) {
    if (e instanceof CommanderError) {
      // Help and version end here with exit 0; usage errors were already printed by commander.
      return e.exitCode === 0 ? EXIT.ok : EXIT.error;
    }
    // No action ran yet: the same line again, with the late --instance first (once: it then leads).
    if (e instanceof LateInstance && split.flag === undefined)
      return main(['--instance', e.instance, ...argv], rawDeps);
    return report(deps, e, null);
  }
  return result;
}
