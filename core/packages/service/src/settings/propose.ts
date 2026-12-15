// plan-ofs WP7c (§7.6): the `settingsPropose {edits, reason}` handler. Reads the control repo's
// `.factory/` at the protected head (`Forge.readProtectedTree`), runs the writer (`proposeEdit`: each
// edit inside its declared files and YAML paths, the whole tree validated O1–A5), then opens the
// pull request through the generalised onboarding control-PR path (`control-pr.ts`), on branch
// `factory/settings/<slug>-<shortid>`, titled "Factory settings: <summary>". It never uses the run
// publisher (which refuses `.factory`), writes nothing to the store (S22), and never merges,
// approves or reviews: a person merges the pull request (ALWAYS_HUMAN), and only an apply of the
// merged commit changes what the factory does.
// Who may call it (Ship level, no agent, the console with its person) is checked by the HTTP API
// (`http.ts`) before this handler runs; served only while the applied tree is OFS.
import { createHash } from 'node:crypto';
import {
  ApiError,
  type FactoryFormat,
  findHiddenText,
  mask,
  type Repo,
  SETTINGS_BRANCH_PREFIX,
  type SettingsEdit,
  type SettingsProposeInput,
  type SettingsProposeOutput,
  type VerifiedUser,
} from '@asf/api';
import { OFS_TREE_PREFIX, onboardingCodeSpan, proposeEdit, type TypedEdit } from '@asf/factory';
import { type Forge, ProtectedTreeRefused } from '@asf/seams';
import type { Caller, ServiceLogger } from '../context.js';
import { prUrl } from '../intake/common.js';
import { ControlPrBranchMoved, openControlPr } from './control-pr.js';

export interface SettingsProposeDeps {
  controlRepo: Repo;
  forge: Pick<Forge, 'readProtectedTree' | 'mirror' | 'listBranches' | 'push' | 'openOrUpdatePR'>;
  /** The applied tree's format, read at each call (served only for `ofs`). */
  format: () => FactoryFormat;
  log: ServiceLogger;
  scratchRoot?: string;
}

/** §7.1a: settings that take effect only at the next service start. */
const AT_RESTART = new Set(['liveSteps', 'sessionPollSeconds']);

/** A served edit as the writer's typed edit (the served union is the writer's minus `addApp`). */
export function toTypedEdit(e: SettingsEdit): TypedEdit {
  return e;
}

function slugOf(e: SettingsEdit): string {
  switch (e.kind) {
    case 'setOperation':
      return e.key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
    case 'setPaused':
      return e.paused ? 'pause' : 'unpause';
    case 'setAppPaused':
      return `${e.paused ? 'pause' : 'unpause'}-${e.app}`;
    case 'setAutomationEnabled':
      return `${e.enabled ? 'enable' : 'disable'}-${e.name}`;
    case 'setAppTriggers':
      return `triggers-${e.app}`;
  }
}

/** `factory/settings/<slug>-<shortid>`: the id binds the base commit, the edits and the reason. */
export function settingsBranch(base: string, input: SettingsProposeInput): string {
  const first = input.edits[0];
  const slug = (first ? slugOf(first) : 'edit').slice(0, 48).replace(/-+$/, '');
  const more = input.edits.length > 1 ? `-and-${input.edits.length - 1}` : '';
  const id = createHash('sha256')
    .update(JSON.stringify({ base, edits: input.edits, reason: input.reason }))
    .digest('hex')
    .slice(0, 8);
  return `${SETTINGS_BRANCH_PREFIX}${slug}${more}-${id}`;
}

function summaryOf(e: SettingsEdit): string {
  switch (e.kind) {
    case 'setOperation':
      return e.key === 'pauseReason' ? 'pause reason' : `${e.key} ${e.value}`;
    case 'setPaused':
      return e.paused ? 'pause the factory' : 'unpause the factory';
    case 'setAppPaused':
      return `${e.paused ? 'pause' : 'unpause'} app ${e.app}`;
    case 'setAutomationEnabled':
      return `${e.enabled ? 'enable' : 'disable'} automation ${e.name}`;
    case 'setAppTriggers':
      return `app ${e.app} triggers`;
  }
}

export function settingsTitle(input: SettingsProposeInput): string {
  const t = `Factory settings: ${input.edits.map(summaryOf).join(', ')}`;
  return t.length <= 100 ? t : `${t.slice(0, 99)}…`;
}

/** Fixed service text around validated names, values and the masked reason (as a code span). */
export function settingsBody(i: {
  input: SettingsProposeInput;
  reasonSpan: string;
  explain: readonly string[];
  files: readonly string[];
  base: string;
  proposer: string;
  door: string;
}): string {
  const restart = i.input.edits.some((e) => e.kind === 'setOperation' && AT_RESTART.has(e.key));
  return [
    `Factory settings proposed by \`${i.proposer}\` through the ${i.door} door, on \`${i.base.slice(0, 12)}\`.`,
    '',
    `- Reason: ${i.reasonSpan}`,
    '- Changes:',
    ...i.explain.map((row) => `  - \`${row}\``),
    `- Files: ${i.files.map((p) => `\`${p}\``).join(', ')}`,
    '',
    'Written by the factory service from typed edits: each one changes only its own settings, and the whole tree was validated before this pull request was opened.',
    'The service never merges it. The settings take effect when you merge it and the service applies the merged commit.',
    ...(restart
      ? [
          '`liveSteps` and `sessionPollSeconds` take effect at the next service start (`factory status` shows `restart-needed`).',
        ]
      : []),
  ].join('\n');
}

export function createSettingsPropose(
  deps: SettingsProposeDeps,
): (input: SettingsProposeInput, caller: Caller, user: VerifiedUser | null) => Promise<SettingsProposeOutput> {
  return async (input, caller, user) => {
    if (deps.format() !== 'ofs') throw new ApiError('not-found', 'no such action');
    // The reason reaches the pull request body only masked, as one code span, never hidden text.
    const reason = input.reason;
    if (findHiddenText(reason).length > 0 || findHiddenText(mask(reason)).length > 0) {
      throw new ApiError('invalid-input', 'the reason holds hidden characters', 'hidden-text');
    }
    let reasonSpan: string;
    try {
      reasonSpan = onboardingCodeSpan(reason);
    } catch {
      throw new ApiError('invalid-input', 'the reason holds hidden characters', 'hidden-text');
    }

    if (!deps.forge.readProtectedTree) throw new ApiError('unavailable', 'the forge cannot read the control repo');
    let base: string;
    let files: Map<string, Uint8Array>;
    try {
      const t = await deps.forge.readProtectedTree(deps.controlRepo, OFS_TREE_PREFIX);
      base = t.commit;
      files = new Map(t.entries.map((e) => [e.path, new Uint8Array(e.bytes)]));
    } catch (e) {
      deps.log.warn('settings.unreadable', { error: e instanceof ProtectedTreeRefused ? e.code : 'forge' });
      throw new ApiError('unavailable', 'the control repo’s .factory/ could not be read; nothing was proposed');
    }

    const r = proposeEdit({ files, commit: base, controlRepo: deps.controlRepo }, input.edits.map(toTypedEdit));
    if (!r.ok) {
      const rules = [...new Set(r.diagnostics.map((d) => d.rule))];
      deps.log.info('settings.refused', { rules: rules.join(',') });
      const first = r.diagnostics
        .slice(0, 3)
        .map((d) => `${d.rule}: ${d.message}`)
        .join('; ');
      const noChange = rules.length === 1 && rules[0] === 'edit-no-change';
      throw new ApiError(
        noChange ? 'conflict' : 'invalid-input',
        `nothing was proposed: ${first}`,
        noChange ? 'no-change' : 'settings-invalid',
      );
    }

    const branch = settingsBranch(base, input);
    const changed = r.files.map((f) => `${OFS_TREE_PREFIX}${f.path}`);
    const proposer = user?.login ?? caller.owner.login;
    let pr: { number: number };
    try {
      ({ pr } = await openControlPr(
        { forge: deps.forge, ...(deps.scratchRoot ? { scratchRoot: deps.scratchRoot } : {}) },
        {
          repo: deps.controlRepo,
          parent: base,
          files: Object.fromEntries(r.files.map((f) => [`${OFS_TREE_PREFIX}${f.path}`, f.after])),
          message: [settingsTitle(input), '', 'Typed settings edits, written by the factory service.'].join('\n'),
          branch,
          title: settingsTitle(input),
          body: settingsBody({
            input,
            reasonSpan,
            explain: r.explain,
            files: changed,
            base,
            proposer,
            door: caller.door,
          }),
        },
      ));
    } catch (e) {
      if (e instanceof ControlPrBranchMoved) {
        throw new ApiError('conflict', 'the settings branch holds other changes; nothing was forced', 'branch-moved');
      }
      throw e;
    }
    deps.log.info('settings.proposed', {
      pr: pr.number,
      edits: input.edits.map((e) => e.kind).join(','),
      files: changed.length,
      door: caller.door,
    });
    return { pr: { number: pr.number, url: prUrl(deps.controlRepo, pr.number) }, branch, files: changed.sort() };
  };
}
