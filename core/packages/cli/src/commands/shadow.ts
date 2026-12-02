// `factory shadow prep|bundle|check|clean` (plan-v1.x §4 "SHD"; wave 3 wiring): the entry point of
// `core:shadow`'s fixed prep script (`packs/core/skills/shadow/scripts/prep.sh`). Local only: it
// reads files on the person's machine, writes the take folder and the draft's files, and calls no
// service, forge or model. Hidden from the help; `@asf/shadowing` is loaded only when it runs.
//
// - Off until the sheet's shadowing block is filled and the person's written consent is given
//   (`openGate`, K6; no code checks that the records are genuine: a manual item).
// - Session and text only (owner call 7): every media input is refused (`media-off`); no reducer
//   or transcriber is wired. The built-in mask is the redactor (SHD-1: a local Presidio is not
//   reached from the CLI).
// - SHD-3: `prep` and `bundle` need a person at a terminal; `bundle` and `check` run the local
//   hidden-text check (and SHD-2's raw-path check) on the draft's files; `clean` deletes the take
//   folder and the raw files it owns at merge or withdrawal.
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { parse as parseYaml } from 'yaml';
import type { CliDeps } from '../deps.js';
import { CliError, EXIT, type ExitCode } from '../errors.js';

type Shadowing = typeof import('@asf/shadowing');
type Refusal = { readonly code: string; readonly message: string };

const load = (): Promise<Shadowing> => import('@asf/shadowing');

function abs(deps: CliDeps, p: string): string {
  return isAbsolute(p) ? resolve(p) : resolve(deps.cwd, p);
}

async function readData(deps: CliDeps, what: string, path: string | undefined): Promise<unknown> {
  if (path === undefined) return undefined;
  let text: string;
  try {
    text = await readFile(abs(deps, path), 'utf8');
  } catch {
    throw new CliError(`shadow: the ${what} file could not be read`);
  }
  try {
    return parseYaml(text) as unknown;
  } catch {
    throw new CliError(`shadow: the ${what} file is not YAML or JSON`);
  }
}

function refused(deps: CliDeps, refusals: readonly Refusal[]): ExitCode {
  for (const r of refusals) deps.io.err(`refused (${r.code}): ${r.message}`);
  return EXIT.refused;
}

function needTerminal(deps: CliDeps, verb: string): void {
  // SHD-3: nobody else starts it (a script, a pipe, an agent's tool).
  if (!deps.io.isInteractive()) {
    throw new CliError(`shadow ${verb} needs a person at a terminal (SHD-3)`, EXIT.refused);
  }
}

/** The take's record, or null after printing why the folder is not a take. */
async function takeRecord(deps: CliDeps, s: Shadowing, takeDir: string) {
  try {
    return await s.readTakeRecord(takeDir, deps.homeDir);
  } catch (e) {
    if (e instanceof s.ShadowingRefused) {
      refused(deps, e.refusals);
      return null;
    }
    throw e;
  }
}

interface GateFiles {
  sheet?: string;
  consent?: string;
}

async function gateFor(
  deps: CliDeps,
  s: Shadowing,
  o: GateFiles,
  startedBy: string,
  task: string,
): Promise<{ ok: true; gate: import('@asf/shadowing').OpenGate } | { ok: false; refusals: Refusal[] }> {
  const g = s.openGate({
    sheet: await readData(deps, 'sheet', o.sheet),
    consent: await readData(deps, 'consent', o.consent),
    startedBy,
    task,
    now: deps.now(),
  });
  return g.ok ? { ok: true, gate: g.value } : { ok: false, refusals: g.refusals };
}

export interface ShadowPrepOptions extends GateFiles {
  manifest: string;
  take: string;
  repo?: string;
}

/** `factory shadow prep`: gate, manifest, the fixed prep order; prints the drafting session's folder. */
export async function shadowPrepCommand(deps: CliDeps, o: ShadowPrepOptions): Promise<ExitCode> {
  needTerminal(deps, 'prep');
  const s = await load();
  const manifest = await readData(deps, 'manifest', o.manifest);
  const media = s.refuseMediaInputs(manifest);
  if (media.length > 0) return refused(deps, media);
  const m = (manifest ?? {}) as { subjectRef?: unknown; task?: unknown };
  const g = await gateFor(
    deps,
    s,
    o,
    typeof m.subjectRef === 'string' ? m.subjectRef : '',
    typeof m.task === 'string' ? m.task : '',
  );
  if (!g.ok) return refused(deps, g.refusals);
  const prepared = await s.prepareTake({
    gate: g.gate,
    manifest,
    fromTerminal: true,
    takeDir: abs(deps, o.take),
    repoRoot: abs(deps, o.repo ?? '.'),
    redactor: s.maskRedactor,
    // fix-cht-shd: the take record is MAC'd under a key in the person's own config folder.
    keyHome: deps.homeDir,
  });
  if (!prepared.ok) return refused(deps, prepared.refusals);
  const take = prepared.value;
  // Session and text only: no frame was staged, so the pick is empty and immediate.
  await take.pick([]);
  const inputs = await take.sessionInputs();
  deps.io.out(
    [
      `Prepared take ${take.takeId}: ${inputs.texts.length} scanned text file(s), no frames.`,
      ...(take.flags.length > 0 ? [`Flags: ${take.flags.join(', ')}`] : []),
      `Open a fresh drafting session on this folder only: ${inputs.sessionDir}`,
      `It writes ${join(inputs.sessionDir, 'draft.json')}; then run \`prep.sh bundle\`.`,
    ].join('\n'),
  );
  return EXIT.ok;
}

export interface ShadowBundleOptions extends GateFiles {
  take: string;
  draft?: string;
  repo?: string;
  controlRepo?: string;
}

function inside(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel !== '' && !rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel);
}

/**
 * `factory shadow bundle`: the draft the session wrote, through `buildDraftBundle` (self-test,
 * hidden text, names, purpose limit) and the local checks, into the worktree(s) as new files. Prints
 * the draft pull request(s) to open; nothing here pushes, opens, approves or merges one.
 */
export async function shadowBundleCommand(deps: CliDeps, o: ShadowBundleOptions): Promise<ExitCode> {
  needTerminal(deps, 'bundle');
  const s = await load();
  const takeDir = abs(deps, o.take);
  const record = await takeRecord(deps, s, takeDir);
  if (!record) return EXIT.refused;
  const draft = await readData(deps, 'draft', o.draft ?? join(takeDir, 'session', 'draft.json'));
  // The gate again (another process): the consent names the person and the task the take was for.
  const consent = (await readData(deps, 'consent', o.consent)) as { subjectRef?: unknown; task?: unknown } | undefined;
  const subject = typeof consent?.subjectRef === 'string' ? consent.subjectRef : '';
  const task = typeof consent?.task === 'string' ? consent.task : '';
  const g = await gateFor(deps, s, o, subject, task);
  if (!g.ok) return refused(deps, g.refusals);
  const built = s.buildDraftBundle({ gate: g.gate, task, draft: draft as never, prepFlags: record.flags });
  if (!built.ok) return refused(deps, built.refusals);
  const bundle = built.value;
  const files = bundle.pullRequests.flatMap((pr) => pr.files);
  const local = s.checkDraftFiles(files, record.rawPaths);
  if (local.length > 0) return refused(deps, local);

  const roots = { app: abs(deps, o.repo ?? '.'), control: o.controlRepo ? abs(deps, o.controlRepo) : null };
  const writes: { file: string; content: string }[] = [];
  for (const pr of bundle.pullRequests) {
    const root = pr.repo === 'app' ? roots.app : roots.control;
    if (!root) throw new CliError('shadow bundle: this sheet puts the check in a control repo; pass --control-repo');
    for (const f of pr.files) {
      const file = resolve(root, f.path);
      if (!inside(root, file)) throw new CliError(`shadow bundle: ${f.path} is outside the repo`);
      writes.push({ file, content: f.content });
    }
  }
  // All or nothing: a draft never overwrites a file.
  for (const w of writes) {
    const there = await access(w.file).then(
      () => true,
      () => false,
    );
    if (there)
      throw new CliError(`shadow bundle: ${relative(deps.cwd, w.file)} exists; a draft never overwrites a file`);
  }
  for (const w of writes) {
    await mkdir(dirname(w.file), { recursive: true });
    await writeFile(w.file, w.content, { flag: 'wx', mode: w.file.endsWith('.sh') ? 0o755 : 0o644 });
  }
  const out = [
    `Outcome check self-test: passes on the recorded state (${bundle.selfTest.recordedPasses ? 'yes' : 'no'}), fails on an untouched one (${bundle.selfTest.untouchedFails ? 'yes' : 'no'}).`,
  ];
  for (const pr of bundle.pullRequests) {
    const body = join(takeDir, `pr-${pr.order}.md`);
    await writeFile(body, pr.body, { mode: 0o600 });
    out.push(
      `Draft pull request ${pr.order} (${pr.repo} repo, draft, never auto-merged): ${pr.title}`,
      `  files: ${pr.files.map((f) => f.path).join(', ')}`,
      `  body: ${body}`,
    );
  }
  out.push(
    bundle.certification.required === 1
      ? `Certification: ${s.ONE_PERSON_NOTICE}. Run \`prep.sh check\` before you push.`
      : 'Certification: the person shadowed reviews first; a second owner of .factory/** merges. Run `prep.sh check` before you push.',
  );
  deps.io.out(out.join('\n'));
  return EXIT.ok;
}

/** `factory shadow check`: the local hidden-text and raw-path checks over the draft's files, before a push. */
export async function shadowCheckCommand(deps: CliDeps, paths: string[], o: { take: string }): Promise<ExitCode> {
  if (paths.length === 0)
    throw new CliError('shadow check needs the draft files: prep.sh check --take <dir> <file...>');
  const s = await load();
  const record = await takeRecord(deps, s, abs(deps, o.take));
  if (!record) return EXIT.refused;
  const files: { path: string; content: string }[] = [];
  for (const p of paths) {
    let content: string;
    try {
      content = await readFile(abs(deps, p), 'utf8');
    } catch {
      throw new CliError(`shadow check: ${p} could not be read`);
    }
    files.push({ path: p, content });
  }
  const hits = s.checkDraftFiles(files, record.rawPaths);
  if (hits.length > 0) return refused(deps, hits);
  deps.io.out(`Checked ${files.length} file(s): no hidden text, no raw input path.`);
  return EXIT.ok;
}

/** `factory shadow clean`: at merge or withdrawal, deletes the take folder and the raw files it owns. */
export async function shadowCleanCommand(
  deps: CliDeps,
  take: string,
  o: { merged?: boolean; withdrawn?: boolean },
): Promise<ExitCode> {
  if (o.merged === o.withdrawn) throw new CliError('shadow clean needs exactly one of --merged or --withdrawn');
  const s = await load();
  try {
    const r = await s.cleanTake(abs(deps, take), o.merged ? 'merged' : 'withdrawn', deps.homeDir);
    deps.io.out(
      `Deleted the take (${r.reason}): ${r.rawMediaDeleted} raw file(s) deleted` +
        (r.rawMediaRefused > 0 ? `, ${r.rawMediaRefused} left alone (not the file staged)` : '') +
        '. Your own documents stay.',
    );
    return EXIT.ok;
  } catch (e) {
    if (e instanceof s.ShadowingRefused) return refused(deps, e.refusals);
    throw e;
  }
}
