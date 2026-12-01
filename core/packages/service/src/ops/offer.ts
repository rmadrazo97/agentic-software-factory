// Decision 63 (OP-2, Round 11): who records an offered release. The service reads the update bot's
// open pull request through the forge and records the offer (`factory_state.last_offered_release`,
// `offered_at`), the facts `patch.stale` and `/healthz` read; nothing runs on the host for it.
//
// The update bot (`packs/kit/update-bot/renovate.json`) opens one pull request per move of our
// `stable` tag on the control repo, changing only `factory-release.yaml`'s pinned digest. The offer
// is that digest, read from the pull request's head in the mirror (plumbing only, never a checkout),
// and the day is the first day the service saw it open (within an hour of the bot opening it). A
// pull request that changes anything else, a draft, a head the mirror lacks or a file off the one
// shape offers nothing. Fixed text only in the log: never the title, a path or the digest.
import type { Repo } from '@asf/api';
import { type Forge, git } from '@asf/seams';

/** The release file the update bot moves (the kit's `factory-release.yaml`). */
export const RELEASE_FILE_RE = /(^|\/)factory-release\.yaml$/;

/** The one line the kit's file holds: `image: <registry>/<name>:stable@sha256:<64 hex>` (renovate.json's match). */
const IMAGE_LINE_RE =
  /^image: [a-z0-9][a-z0-9.-]*(?::[0-9]+)?(?:\/[a-z0-9][a-z0-9._-]*)+:stable@(sha256:[0-9a-f]{64})[ \t]*$/m;

/** How often the open pull requests are read (ours: the offer day is a day; an hour is plenty). */
export const OFFER_READ_EVERY_MS = 60 * 60_000;

/** The image digest a `factory-release.yaml` text pins, or null when it is off the one shape. */
export function offeredDigestOf(text: string): string | null {
  return IMAGE_LINE_RE.exec(text)?.[1] ?? null;
}

/**
 * The digest the update bot's newest open pull request offers, or null when none is open. A forge
 * that cannot be read throws (the caller records nothing: the last offer stands).
 */
export async function readOfferedImage(
  forge: Pick<Forge, 'listOpenPRs' | 'mirror'>,
  repo: Repo,
): Promise<string | null> {
  const prs = (await forge.listOpenPRs(repo))
    .filter((p) => !p.draft && p.files.length === 1 && RELEASE_FILE_RE.test(p.files[0] ?? ''))
    .sort((a, b) => b.number - a.number);
  if (prs.length === 0) return null;
  const { gitDir } = await forge.mirror(repo);
  for (const pr of prs) {
    if (!/^[0-9a-f]{40}$/.test(pr.headSha)) continue;
    const r = await git(['cat-file', 'blob', `${pr.headSha}:${pr.files[0]}`], { gitDir, check: false });
    if (r.code !== 0) continue;
    const digest = offeredDigestOf(r.stdout);
    if (digest) return digest;
  }
  return null;
}
