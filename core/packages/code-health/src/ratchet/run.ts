// The comparison step (plan-v0.5 3.4 step 2): measure the merge base and the head with the same
// pinned tools and the merge base's config, then apply the one rule (`compare.ts`).
//
// 1. Resolve the merge base of the protected base and the head (never the base's tip). None: red.
// 2. Copy the merge base's `.github/code-health/` out of the repo; parse `ratchet.json`. The head's
//    copy is never read.
// 3. Check out three disposable worktrees: the merge base; the head with its protected files
//    (ignore files, manifests) replaced by the merge base's; and, only when the head changed one of
//    them, the head as it is. Tool config files are stripped from every tree.
// 4. Run each configured tool on each tree, with the copied config, an empty home and no inherited
//    tool settings. Any failure is red (fail closed); a report-only tool only shows. The counts
//    compared ignore no tracked file (review F3: ignore files are not honoured, so a file under a
//    path the merge base ignores still counts); ignore files are honoured only to see whether the
//    head's own hide anything (the head as is, against the head with the merge base's).
import { lstat, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { biomeArgs, biomeVersionMatches, countSuppressions, isBiomeFile, parseBiomeJson } from './biome.js';
import { compareRatchet } from './compare.js';
import { CONFIG_DIR, CONFIG_FILE, parseRatchetConfig, type RatchetConfig, type ToolConfig } from './config.js';
import {
  addWorktree,
  checkoutPaths,
  copyPrefix,
  listIndex,
  listTree,
  mergeBase,
  pruneWorktrees,
  removePaths,
  removeWorktree,
  resolveCommit,
} from './git.js';
import { JSCPD_REPORT, jscpdArgs, jscpdVersionMatches, parseJscpdReport } from './jscpd.js';
import { runProc } from './proc.js';
import { isSymlink, overlayChanges, overlayPlan, strippedPaths } from './protect.js';
import type { RatchetFailure, RatchetResult, ToolComparison, ToolFailure, ToolOutcome } from './types.js';

export interface ToolRunContext {
  /** The tree to measure (a worktree). */
  tree: string;
  /** The merge base's `.github/code-health/`, copied out of every tree. */
  configDir: string;
  /** A fresh folder for this run's output. */
  scratch: string;
  /** Environment for the tool: no inherited tool settings, an empty home. */
  env: NodeJS.ProcessEnv;
  timeoutMs: number;
  /**
   * Whether the tool honours ignore files. False for the counts compared (review F3: every
   * tracked file counts); true only for the hide check of the head's own ignore files.
   */
  ignoreFiles: boolean;
}

export interface ToolAdapter {
  id: string;
  reportOnly: boolean;
  run(ctx: ToolRunContext): Promise<ToolOutcome>;
}

/** Pinned binaries the workflow installed itself (never from the app's manifest). */
export interface ToolBins {
  biome?: string;
  jscpd?: string;
}

export interface RunOptions {
  repo: string;
  /** The protected base: the target branch's commit, as CI fetched it. */
  base: string;
  head: string;
  bins: ToolBins;
  /** Per tool run. Default 10 minutes. */
  timeoutMs?: number;
  /** Parent folder for the worktrees and scratch output. Default: the OS temp folder. */
  workDir?: string;
}

const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;

function failed(failure: ToolFailure, detail: string): ToolOutcome {
  return { ok: false, failure, detail };
}

/** A run that produced no output to parse. */
function crashOutcome(r: { code: number | null; signal: string | null; timedOut: boolean; notFound: boolean }) {
  if (r.notFound) return failed('tool-missing', 'binary not found');
  if (r.timedOut) return failed('tool-timeout', 'timed out');
  if (r.signal) return failed('tool-crash', `signal ${r.signal}`);
  return failed('tool-crash', `exit code ${r.code}`);
}

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
}

function versionCheck(bin: string, args: string[], matches: (out: string) => boolean, cwd: string) {
  let pending: Promise<ToolOutcome | null> | null = null;
  return (env: NodeJS.ProcessEnv): Promise<ToolOutcome | null> => {
    pending ??= runProc(bin, args, { cwd, env, timeoutMs: 60_000 }).then((r) => {
      if (r.code !== 0) return crashOutcome(r);
      return matches(r.stdout) ? null : failed('tool-version', 'not the pinned version');
    });
    return pending;
  };
}

function biomeAdapter(t: ToolConfig, bin: string | undefined, cwd: string): ToolAdapter {
  const check =
    bin && t.version ? versionCheck(bin, ['--version'], (o) => biomeVersionMatches(o, t.version ?? ''), cwd) : null;
  return {
    id: t.id,
    reportOnly: t.reportOnly,
    async run(ctx) {
      if (!bin) return failed('tool-missing', 'no binary given');
      if (!(await exists(join(ctx.configDir, 'biome.json'))) && !(await exists(join(ctx.configDir, 'biome.jsonc')))) {
        return failed('tool-config-missing', 'no biome.json at the merge base');
      }
      const v = check ? await check(ctx.env) : null;
      if (v) return v;
      const r = await runProc(bin, biomeArgs(ctx.configDir, ctx.tree, ctx.ignoreFiles), {
        cwd: ctx.tree,
        env: ctx.env,
        timeoutMs: ctx.timeoutMs,
      });
      // 0: clean or warnings only; 1: errors found. Anything else is the tool failing.
      if (r.code !== 0 && r.code !== 1) return crashOutcome(r);
      return parseBiomeJson(r.stdout);
    },
  };
}

function suppressionAdapter(t: ToolConfig): ToolAdapter {
  return {
    id: t.id,
    reportOnly: t.reportOnly,
    async run(ctx) {
      const index = await listIndex(ctx.tree);
      const texts: string[] = [];
      for (const [path, e] of index) {
        if (isSymlink(e) || (e.mode !== '100644' && e.mode !== '100755') || !isBiomeFile(path)) continue;
        try {
          texts.push(await readFile(join(ctx.tree, path), 'utf8'));
        } catch {
          return failed('tool-crash', 'unreadable file');
        }
      }
      return { ok: true, counts: countSuppressions(texts) };
    },
  };
}

function jscpdAdapter(t: ToolConfig, bin: string | undefined, cwd: string): ToolAdapter {
  const check =
    bin && t.version ? versionCheck(bin, ['--version'], (o) => jscpdVersionMatches(o, t.version ?? ''), cwd) : null;
  return {
    id: t.id,
    reportOnly: t.reportOnly,
    async run(ctx) {
      if (!bin) return failed('tool-missing', 'no binary given');
      const configFile = join(ctx.configDir, '.jscpd.json');
      if (!(await exists(configFile))) return failed('tool-config-missing', 'no .jscpd.json at the merge base');
      const v = check ? await check(ctx.env) : null;
      if (v) return v;
      const out = join(ctx.scratch, 'jscpd');
      await mkdir(out, { recursive: true });
      const r = await runProc(bin, jscpdArgs(configFile, out, ctx.ignoreFiles), {
        cwd: ctx.tree,
        env: ctx.env,
        timeoutMs: ctx.timeoutMs,
      });
      if (r.code !== 0 && r.code !== 1) return crashOutcome(r);
      let report: string;
      try {
        report = await readFile(join(out, JSCPD_REPORT), 'utf8');
      } catch {
        return failed('tool-unparsable', 'no report written');
      }
      return parseJscpdReport(report);
    },
  };
}

/** Ring 0's adapters for a config. */
export function adaptersFor(config: RatchetConfig, bins: ToolBins, cwd: string): ToolAdapter[] {
  return config.tools.map((t) => {
    if (t.id === 'biome') return biomeAdapter(t, bins.biome, cwd);
    if (t.id === 'jscpd') return jscpdAdapter(t, bins.jscpd, cwd);
    return suppressionAdapter(t);
  });
}

function toolEnv(home: string): NodeJS.ProcessEnv {
  // Built from nothing: no BIOME_*, JSCPD_*, NODE_OPTIONS or git config leaks in from the runner.
  return {
    PATH: process.env.PATH ?? '/usr/bin:/bin',
    HOME: home,
    LANG: 'C.UTF-8',
    NO_COLOR: '1',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
  };
}

function result(i: {
  mergeBase: string | null;
  head: string | null;
  setup: RatchetFailure[];
  tools?: ToolComparison[];
}): RatchetResult {
  return compareRatchet({ mergeBase: i.mergeBase, head: i.head, setup: i.setup, tools: i.tools ?? [] });
}

/**
 * Runs the ratchet. Adapters default to ring 0's for the merge base's config; tests may pass
 * their own. Never throws for a repo or tool problem: that is a red result.
 */
export async function runRatchet(
  o: RunOptions,
  makeAdapters: (config: RatchetConfig, bins: ToolBins, cwd: string) => ToolAdapter[] = adaptersFor,
): Promise<RatchetResult> {
  const baseSha = await resolveCommit(o.repo, o.base);
  const headSha = await resolveCommit(o.repo, o.head);
  if (!baseSha || !headSha) {
    return result({ mergeBase: null, head: headSha, setup: [{ code: 'no-base', detail: 'base or head not found' }] });
  }
  const mb = await mergeBase(o.repo, baseSha, headSha);
  if (!mb) return result({ mergeBase: null, head: headSha, setup: [{ code: 'no-base', detail: 'no merge base' }] });

  const work = await mkdtemp(join(o.workDir ?? tmpdir(), 'code-health-'));
  const worktrees: string[] = [];
  try {
    const baseTree = await listTree(o.repo, mb);
    const headTree = await listTree(o.repo, headSha);

    const configDir = join(work, 'config');
    await mkdir(configDir, { recursive: true });
    const copied = await copyPrefix(o.repo, mb, baseTree, `${CONFIG_DIR}/`, configDir);
    if (!copied.includes(CONFIG_FILE)) {
      return result({
        mergeBase: mb,
        head: headSha,
        setup: [{ code: 'no-config', detail: `no ${CONFIG_DIR}/${CONFIG_FILE}` }],
      });
    }
    const parsed = parseRatchetConfig(await readFile(join(configDir, CONFIG_FILE), 'utf8'));
    if (!parsed.ok)
      return result({ mergeBase: mb, head: headSha, setup: [{ code: 'bad-config', detail: parsed.detail }] });

    const plan = overlayPlan(baseTree, headTree);
    if (plan.unsafe.length > 0) {
      return result({
        mergeBase: mb,
        head: headSha,
        setup: [{ code: 'overlay-unsafe', detail: `${plan.unsafe.length} path(s)` }],
      });
    }

    const make = async (name: string, commit: string, tree: Map<string, { mode: string; oid: string }>) => {
      const dir = join(work, name);
      await addWorktree(o.repo, dir, commit);
      worktrees.push(dir);
      await removePaths(dir, strippedPaths(tree));
      return dir;
    };
    const baseDir = await make('base', mb, baseTree);
    const headDir = await make('head', headSha, headTree);
    await removePaths(headDir, plan.remove);
    await checkoutPaths(headDir, mb, plan.restore);
    const asIsDir = overlayChanges(plan) ? await make('head-as-is', headSha, headTree) : null;

    const home = join(work, 'home');
    await mkdir(home, { recursive: true });
    const env = toolEnv(home);
    const timeoutMs = o.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const tools: ToolComparison[] = [];
    let n = 0;
    for (const a of makeAdapters(parsed.config, o.bins, work)) {
      const measure = async (tree: string, ignoreFiles = false) => {
        const scratch = join(work, `out-${n++}`);
        await mkdir(scratch, { recursive: true });
        try {
          return await a.run({ tree, configDir, scratch, env, timeoutMs, ignoreFiles });
        } catch {
          return failed('tool-crash', 'adapter error');
        }
      };
      tools.push({
        tool: a.id,
        reportOnly: a.reportOnly,
        base: await measure(baseDir),
        head: await measure(headDir),
        headAsIs: asIsDir ? await measure(asIsDir, true) : null,
        headIgnoring: asIsDir ? await measure(headDir, true) : null,
      });
    }
    return result({ mergeBase: mb, head: headSha, setup: [], tools });
  } catch {
    return result({
      mergeBase: mb,
      head: headSha,
      setup: [{ code: 'tool-crash', detail: 'the comparison step failed' }],
    });
  } finally {
    for (const d of worktrees) await removeWorktree(o.repo, d);
    await pruneWorktrees(o.repo);
    await rm(work, { recursive: true, force: true });
  }
}
