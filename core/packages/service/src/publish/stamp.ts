// Stamped comments (plan-v0.3 §3.3, invariant 23): a crash may redo a step whose comment was
// already posted. Every comment the service posts on a pull request ends with one stamp line
// naming what it is for, the run and the head it speaks about; before posting, the service looks
// for that stamp among the comments it wrote itself and posts nothing when it is there. The
// stamp is built from service values only (never agent or person text).
import type { Repo } from '@asf/api';
import type { Forge } from '@asf/seams';

export interface CommentStamp {
  /** What the comment is, e.g. `review-brief`: lower-case letters and `-`. */
  purpose: string;
  /** The run it belongs to; null for a session pull request (v0.2). */
  runId: string | null;
  /** The head commit it speaks about. */
  headSha: string;
  /**
   * GH-104 spec 3: the attempt on the same run and head (an integer, at least 2), for a comment the
   * service posts again on purpose. Absent for the first attempt, so that stamp is unchanged.
   */
  attempt?: number;
}

/**
 * The bodies of the comments the factory itself wrote on pull request `n`, oldest first. Only
 * the factory's own: a stamp copied into someone else's comment must not stop a post.
 */
export type OwnComments = (repo: Repo, n: number) => Promise<readonly string[]>;

const PURPOSE = /^[a-z][a-z-]{0,31}$/u;
const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;

/** The stamp line; throws on a field that is not a service value of the expected shape. */
export function stampLine(s: CommentStamp): string {
  if (!PURPOSE.test(s.purpose)) throw new Error('bad stamp purpose');
  if (s.runId !== null && !RUN_ID.test(s.runId)) throw new Error('bad stamp run');
  if (!SHA.test(s.headSha)) throw new Error('bad stamp head');
  if (s.attempt !== undefined && !(Number.isSafeInteger(s.attempt) && s.attempt >= 2))
    throw new Error('bad stamp attempt');
  const attempt = s.attempt !== undefined ? ` attempt=${s.attempt}` : '';
  return `factory-stamp: ${s.purpose} run=${s.runId ?? 'session'} head=${s.headSha}${attempt}`;
}

/** `body` with the stamp as its last line. */
export function stamped(body: string, s: CommentStamp): string {
  return `${body.replace(/\s+$/u, '')}\n\n${stampLine(s)}\n`;
}

/** True when `body` ends with exactly this stamp line (a quoted stamp elsewhere does not count). */
export function hasStamp(body: string, s: CommentStamp): boolean {
  const lines = body.replace(/\s+$/u, '').split('\n');
  return lines[lines.length - 1] === stampLine(s);
}

/**
 * Posts `body` stamped, unless a comment with the same stamp is already there. A failure to
 * read the comments throws (nothing posted): the caller retries or reports it, as for a failed
 * post.
 */
export async function postStampedComment(i: {
  forge: Pick<Forge, 'comment'>;
  ownComments: OwnComments;
  repo: Repo;
  prNumber: number;
  stamp: CommentStamp;
  body: string;
}): Promise<'posted' | 'already-posted'> {
  const text = stamped(i.body, i.stamp);
  const seen = await i.ownComments(i.repo, i.prNumber);
  if (seen.some((b) => hasStamp(b, i.stamp))) return 'already-posted';
  await i.forge.comment(i.repo, i.prNumber, text);
  return 'posted';
}
