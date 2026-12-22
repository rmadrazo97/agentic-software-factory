// `request` (plan §10, §12; invariants 1 and 6). Creates an item in `created` from the owner's
// text. The text is untrusted input whichever door sent it (decision 23): it is masked here.
// v0.8 (plan-v0.8 3.2, inv-70; decision 56's end): `request` creates the tracker item (the masked
// text is its title and body: the member's own words, in their tracker) and the service records
// key, tracker ID, app and requester only. The service stores no request text; triage reads the
// text back from the tracker (`items/text.ts`). v0.7's local intake is gone (V8-14): an install
// without `deploy.tracker` has nowhere to put an item, so `request` refuses (`config-invalid`,
// rule `no-tracker`) before it reads or writes anything (fail closed).
// R-M4: the item's request origin (AU-1's `requesters`) comes from the verified caller
// (`requestOriginFor`): a member asking through a door is `level:<x>`, never `owner`.
// NP-D2 (new-product spec §2.2): an optional `design`, the person's own HTML mock, is checked
// before and after masking and refuses the whole request when it breaks a rule (nothing is
// created, no `request.refused` row). A kept design is stored masked as the item's visual
// `design` (`stepKind: 'triage'`, no step), as run text that expires; the tracker gets one fixed
// line and never the body. A deliberate exception to "the service stores no request text".
// NP-D3: the line names the console's Inbox; when the design cannot be saved after the issue exists,
// a fixed comment corrects the line, and triage reads the store, never the line.
import {
  type ActionInput,
  type ActionOutput,
  ApiError,
  briefSha256,
  type ClassifiedDraft,
  DESIGN_UNAVAILABLE_RULE, // NP-D2
  DESIGN_VISUAL_NAME, // NP-D2
  type Design, // NP-D2
  DRAFT_BRIEF_EXPIRY_DAYS,
  designActionError, // NP-D2
  designProblem, // NP-D2
  levelOrigin,
  maskLine,
  PERSON_LEVELS,
  type PersonLevel,
  type Repo,
  type RequestOrigin,
  type StoreQueries,
  TEXT_TTL_DAYS, // NP-D2
} from '@asf/api';
import { inLinkedAccount } from '../account.js';
import type { Caller, ServiceContext } from '../context.js';
import { serialItems } from '../items/lock.js';
import { DAY_MS, refuseRequest, requestApp } from './common.js';

export async function handleRequest(
  ctx: ServiceContext,
  input: ActionInput<'request'>,
  caller: Caller,
): Promise<ActionOutput<'request'>> {
  await requestRepo(ctx, input.app, caller);
  // Remote MCP door P6: no HTML mock from the internet (the door refuses it too); nothing is created.
  if (caller.remote === true && input.design !== undefined) {
    throw new ApiError('forbidden', 'a design is not taken through the remote door', 'remote-door');
  }
  // NP-D2: the design is checked before anything is written; a refusal creates nothing.
  const design = input.design ? checkedDesign(ctx, input.design) : undefined;
  // Masking can change a valid design (a digit run read as a phone or card); say so in the log.
  const designMasked = input.design !== undefined && design !== designLines(input.design.body);
  const masked = ctx.mask(input.text);
  // P6: a remote request's issue says where it came from, in fixed words (the title is the chat's).
  const tail = caller.remote === true ? REMOTE_TRACKER_LINE : design === undefined ? null : DESIGN_TRACKER_LINE;
  const body = tail === null ? masked : `${masked}\n\n${tail}`;
  const { key } = await requestInTracker(
    ctx,
    { app: input.app, title: requestTitle(masked), body, ...(design === undefined ? {} : { design, designMasked }) },
    caller,
  );
  ctx.log.info('intake.request.created', { key, door: caller.door, tracker: true });
  let url: string | undefined;
  try {
    url = ctx.tracker.url(key);
  } catch {
    url = undefined;
  }
  return { key, state: 'created', ...(url ? { url } : {}) };
}

// ---- NP-D2 (new-product spec §2.2): the design a person sends with `request` ----

/**
 * The one line the tracker item gets for a design (fixed; the body never goes to the tracker). NP-D3:
 * it names where the design is shown, the item in the console's Inbox.
 */
export const DESIGN_TRACKER_LINE = "A design is attached; see this item in the console's Inbox.";

/**
 * Remote MCP door P6: the one fixed line the issue of a request made through the public listener
 * gets, so the person who accepts it sees that a chat (which may have read injected text) wrote it.
 * Triage takes it out, as it does the design line.
 */
export const REMOTE_TRACKER_LINE =
  'Filed through the remote MCP door (a chat): no rule accepts it; accept it only if you asked for this.';

/** NP-D3: every wording of that line an issue may hold (NP-D2's first one too); triage takes each out. */
export const DESIGN_TRACKER_LINES: readonly string[] = [DESIGN_TRACKER_LINE, 'A design is attached; see the console.'];

/**
 * NP-D3: the fixed comment that corrects the issue when its design could not be saved after the
 * issue was created (the body's line is then false; the service never edits an issue body).
 */
export const DESIGN_NOT_SAVED_COMMENT =
  'Correction: the design sent with this request could not be saved, so no design is attached. Send it again with a new request.';

/** The design with CRLF line ends made LF, so a file saved on Windows is not refused for `\r`. */
export function designLines(body: string): string {
  return body.replace(/\r\n/g, '\n');
}

/**
 * The design's masked body (CRLF made LF first), or the refusal thrown: `design-unavailable` while the `visual` pack is
 * not pinned or no visual store is wired (fail closed, never a silent drop); else the first rule
 * `designProblem` finds before or after masking. Throws a plain `ApiError`: no `request.refused`
 * row, no event. The body is never logged, only the rule.
 */
export function checkedDesign(ctx: Pick<ServiceContext, 'factory' | 'visuals' | 'mask' | 'log'>, d: Design): string {
  const refuse = (rule: Parameters<typeof designActionError>[0], message: string): never => {
    ctx.log.warn('intake.request.design_refused', { rule });
    throw new ApiError(designActionError(rule), message, rule);
  };
  if (!ctx.factory.current()?.addOnPacks?.visual || !ctx.visuals) {
    refuse(DESIGN_UNAVAILABLE_RULE, 'a design needs the visual pack pinned; nothing was created');
  }
  const raw = designLines(d.body);
  const before = designProblem(raw);
  if (before) refuse(before, `the design breaks rule ${before}; nothing was created`);
  const masked = ctx.mask(raw);
  const after = designProblem(masked);
  if (after) refuse(after, `the design breaks rule ${after} once masked; nothing was created`);
  return masked;
}

/**
 * Stores the checked design as the item's visual `design`, expiring with run text; false when it
 * could not. The tracker item exists already, so a store failure is logged and the request still
 * answers created (the item has no design; a retry would make a second item). NP-D3: the issue's
 * line is then false, so the caller corrects it with a fixed comment (`correctDesignLine`) once the
 * item queue is free. Triage never trusts the line: it reads the store.
 */
async function putDesign(
  ctx: Pick<ServiceContext, 'visuals' | 'clock' | 'log'>,
  item: { workItemId: string; key: string },
  body: string,
  masked: boolean,
): Promise<boolean> {
  const expiresAt = new Date(ctx.clock.now().getTime() + TEXT_TTL_DAYS * DAY_MS);
  try {
    if (!ctx.visuals) throw new Error('no visual store');
    await ctx.visuals.put({
      workItemId: item.workItemId,
      stepId: null,
      stepKind: 'triage',
      visual: { kind: 'html', name: DESIGN_VISUAL_NAME, body },
      expiresAt,
    });
    ctx.log.info('intake.request.design_stored', {
      key: item.key,
      bytes: Buffer.byteLength(body, 'utf8'),
      masked,
    });
    return true;
  } catch (e) {
    ctx.log.error('intake.request.design_store_failed', {
      key: item.key,
      error: e instanceof Error ? e.name : 'unknown',
    });
    return false;
  }
}

/**
 * NP-D3: the fixed correction comment on an issue whose design was not saved (`DESIGN_NOT_SAVED_COMMENT`);
 * a tracker without comments, or a failed comment, is logged. Never throws. It is posted whatever
 * `tracker.updates` says: it is not a status update but the correction of the service's own false
 * line in the issue body, fixed text with no request data.
 */
async function correctDesignLine(ctx: Pick<ServiceContext, 'tracker' | 'log'>, key: string): Promise<void> {
  if (!ctx.tracker.comment) {
    ctx.log.warn('intake.request.design_line_uncorrected', { key, why: 'no-comments' });
    return;
  }
  try {
    await ctx.tracker.comment(key, DESIGN_NOT_SAVED_COMMENT);
    ctx.log.info('intake.request.design_line_corrected', { key });
  } catch (e) {
    ctx.log.warn('intake.request.design_line_uncorrected', { key, why: e instanceof Error ? e.name : 'unknown' });
  }
}
// ---- end NP-D2 ----

/** The repo of an app this caller may make a request for now; else the refusal, logged and thrown. */
export async function requestRepo(ctx: ServiceContext, app: string, caller: Caller): Promise<Repo> {
  const owner = ctx.config.owner;
  // v0.1 has one requester: the configured owner (decision 47). Decisions use the numeric ID.
  if (caller.owner.id !== owner.id) {
    throw await refuseRequest(ctx, caller.actor, caller.owner.id, 'refused', {
      check: 'not-owner',
      rule: 'not-owner',
      message: 'only the configured owner can request',
    });
  }
  if (await ctx.control.paused()) {
    throw await refuseRequest(ctx, caller.actor, owner.id, 'refused', {
      check: 'paused',
      rule: 'paused',
      message: 'the factory is paused; run `factory resume` first',
    });
  }
  const target = requestApp(ctx.factory.current(), app);
  if (!target.ok) throw await refuseRequest(ctx, caller.actor, owner.id, 'refused', target.refusal);
  // v0.8 (3.2, inv-70): items live in the tracker; with none deployed nothing is created.
  if (!ctx.config.deploy?.tracker) {
    throw await refuseRequest(ctx, caller.actor, owner.id, 'refused', {
      check: 'config-invalid',
      rule: 'no-tracker',
      message: 'no tracker is configured (deploy.tracker); items live in the tracker, so nothing was created',
    });
  }

  // The repo must be in the linked account (decision 47's scope; v0.8: a client organisation). Unreadable: refuse.
  let ownerId: number;
  try {
    ownerId = (await ctx.forge.installation(target.repo)).ownerId;
  } catch {
    ctx.log.warn('intake.request.forge-unavailable', { check: 'installation' });
    throw new ApiError('unavailable', 'the forge could not be read; nothing was created');
  }
  if (!inLinkedAccount(ctx.config, target.repo, ownerId)) {
    throw await refuseRequest(ctx, caller.actor, owner.id, 'refused', {
      check: 'repo-not-owned',
      rule: 'repo-not-owned',
      message: "the app's repository is not in this install's account",
    });
  }

  return target.repo;
}

/** The tracker item's title (ours): the masked text's first line, capped. Never shown by a door. */
export const REQUEST_TITLE_MAX = 120;

/** The first non-blank line of the masked text, one line, at most `REQUEST_TITLE_MAX` code points. */
export function requestTitle(masked: string): string {
  const first = masked.split('\n').find((l) => l.trim() !== '') ?? '';
  const line = maskLine(first, REQUEST_TITLE_MAX);
  return line === '' ? 'Factory request' : line;
}

/**
 * R-M4: the item's request origin, from the verified caller, never from the door alone. No acting
 * person: the configured owner's own door token (no applied configuration, or the v0.7 path). An
 * acting person (the door's people check, from a forge-verified ID) is `owner` only when their
 * opaque ID maps back to the configured owner's forge ID; any other member is `level:<x>` at the
 * level read for this call (a Propose member's `level:propose` is never in a rule). Anything that
 * cannot be read is `other` (no rule names it). The owner from an agent session (the CLI's marker,
 * or the MCP door) is `owner-agent`; a member's agent session keeps the member's level. A call
 * through the remote MCP door's public listener (`Caller.remote`) is `other`, whoever made it.
 */
export async function requestOriginFor(
  ctx: Pick<ServiceContext, 'store' | 'config'>,
  caller: Pick<Caller, 'person' | 'agentShell' | 'door' | 'remote'>,
): Promise<RequestOrigin> {
  // Remote MCP door P6: a request from the internet is never accepted by a standing rule
  // (`autoAccept`, the autopilot): `other` is never matched, so a person accepts it.
  if (caller.remote === true) return 'other';
  const owner = (): RequestOrigin => (caller.agentShell === true || caller.door === 'mcp' ? 'owner-agent' : 'owner');
  if (caller.person === undefined) return owner();
  let forgeId: number | null;
  try {
    forgeId = await ctx.store.forgeIdOf(caller.person.opaqueId);
  } catch {
    return 'other';
  }
  if (forgeId === null) return 'other';
  if (forgeId === ctx.config.owner.id) return owner();
  const level: unknown = caller.person.level;
  return PERSON_LEVELS.includes(level as PersonLevel) ? levelOrigin(level as PersonLevel) : 'other';
}

/**
 * Makes the tracker item and records it. `i.draft`, the service's own brief (an undo's), is stored with
 * it in one transaction: an item without a draft is triage's, so an agent would write its brief. Asked
 * again by the same person with the same draft (the answer was lost, or read and left), the request that
 * waits already is the answer; another person gets their own. The same undo worked out anew (the app moved on) is that request's next draft, which
 * supersedes the one that waits: no second issue. `version` is that brief's, 0 without one. When the store fails here, the new issue stays
 * in the tracker, which closes nothing (inv-73): the poll records it as any issue that the factory's App
 * wrote, gated, so a person must accept it.
 */
export async function requestInTracker(
  ctx: ServiceContext,
  i: { app: string; title: string; body: string; draft?: ClassifiedDraft; design?: string; designMasked?: boolean },
  caller: Caller,
): Promise<{ key: string; version: number }> {
  // The requester's opaque ID first: a store failure leaves no orphan issue behind.
  const requester = caller.person?.opaqueId ?? (await ctx.store.personId(ctx.config.owner.id)).id;
  const origin = await requestOriginFor(ctx, caller);
  const draftOf = (workItemId: string, body: ClassifiedDraft) => ({
    workItemId,
    body,
    sha256: briefSha256(body),
    expiresAt: new Date(ctx.clock.now().getTime() + DRAFT_BRIEF_EXPIRY_DAYS * DAY_MS),
    actor: 'service' as const,
  });
  let designNotSaved = null as string | null;
  const made = await serialItems(ctx.tracker, async () => {
    const waits = i.draft ? await waitingRequest(ctx, { app: i.app, requester }, i.draft) : null;
    if (waits && 'version' in waits) return waits;
    if (waits && i.draft) {
      const { version } = await ctx.store.insertDraftBrief(draftOf(waits.workItemId, i.draft));
      return { key: waits.key, version };
    }
    let facts: Awaited<ReturnType<ServiceContext['tracker']['create']>>;
    try {
      facts = await ctx.tracker.create({ kind: 'request', app: i.app, title: i.title, body: i.body });
    } catch {
      ctx.log.warn('intake.request.tracker-unavailable', { door: caller.door });
      throw new ApiError('unavailable', 'the tracker could not be written; nothing was created');
    }
    const put = (q: Pick<StoreQueries, 'putItemRef'>) =>
      q.putItemRef({
        key: facts.key,
        trackerId: facts.trackerId,
        app: i.app,
        gated: false,
        eventKind: null,
        requester,
        // The configured owner's forge ID, as v0.1's items held it (every requester check reads it).
        requesterId: ctx.config.owner.id,
        // AU-1: who asked, from the verified caller (R-M4).
        requestOrigin: origin,
        actor: caller.actor,
      });
    const body = i.draft;
    if (!body) {
      const { ref } = await put(ctx.store);
      // NP-D2: stored straight after the item row, before the answer; triage reads it later (D3).
      if (i.design !== undefined && !(await putDesign(ctx, ref, i.design, i.designMasked === true))) {
        designNotSaved = ref.key;
      }
      return { key: ref.key, version: 0 };
    }
    return ctx.store.tx(async (q) => {
      const { ref } = await put(q);
      const { version } = await q.insertDraftBrief(draftOf(ref.workItemId, body));
      return { key: ref.key, version };
    });
  });
  // NP-D3: after the item queue, so a slow tracker never holds the other items.
  if (designNotSaved !== null) await correctDesignLine(ctx, designNotSaved);
  return made;
}

/** The requester's open request whose draft is this brief, else one whose draft is the same undo, worked out earlier. */
async function waitingRequest(
  ctx: ServiceContext,
  of: { app: string; requester: string },
  draft: ClassifiedDraft,
): Promise<{ key: string; version: number } | { key: string; workItemId: string } | null> {
  const now = ctx.clock.now();
  const sha256 = briefSha256(draft);
  let older: { key: string; workItemId: string } | null = null;
  for (const item of await ctx.store.listWorkItems({ states: ['triaged'], ...of })) {
    const b = await ctx.store.getLatestBrief(item.id);
    if (b?.status !== 'draft' || b.redactedAt || b.expiresAt <= now) continue;
    if (b.sha256 === sha256) return { key: item.key, version: b.version };
    const u = b.body.undo;
    if (u && u.kind === draft.undo?.kind && u.commit === draft.undo.commit) {
      older ??= { key: item.key, workItemId: item.id };
    }
  }
  return older;
}
