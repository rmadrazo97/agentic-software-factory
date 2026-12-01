#!/usr/bin/env bash
# promote.sh: a person of ours promotes a ring-0 release to the stable channel (plan-v0.8 3.6;
# operator model "Releases: two rings"; security "Supply chain"). Every rule is @asf/release's
# `promoteToStable` (build it first: pnpm --filter @asf/release build); this script reads the
# files, moves `stable` only when that function says ok, and writes ring 0's numbers into the
# release notes (`ring0Notes`, verbatim).
#
#   scripts/promote.sh --record releases/1.4.0.json --channel releases/stable.json \
#     --signals ring0-signals.json [--baseline ring0-baseline.json] \
#     --operators operators.json --promoter <your opaque id> \
#     --notes releases/1.4.0.notes.txt --image ghcr.io/<us>/factory --pack-repo <pack checkout> \
#     [--security] [--dry-run]
#
# Refused, with nothing moved: a release younger than 7 days on ring 0 (one day for a security
# release, and only with --security), an ERROR page or a rise in failed runs on ring 0, missing or
# stale ring-0 counts, a promoter who is not one of `operators`, the same person who cut the
# release where a second person exists, and any run in CI: a person promotes, never a bot.
# An ERROR page or a rise at soak end halts the release: the halted record replaces --record.
#
# Files (JSON): --record is the release record (ReleaseRecordSchema); --channel the stable
# channel (absent before the first promotion); --signals ring 0's counts over the soak
# `{from, to, errorPages, failedRuns, totalRuns}`, `from` at the ring-0 deploy and `to` within the
# hour; --baseline the current stable release's ring-0 counts `{version, failedRuns, totalRuns}`;
# --operators the opaque IDs of our people who may promote.
#
# `stable` moves as the image tag (crane, on our registry) and as a lightweight git tag on the
# pack repo, pushed to its `origin`; each client's own update bot follows it. Exit codes: 0
# promoted (or a dry run that would), 1 usage or tool error, 3 refused, 4 refused and halted.
# ASF_RELEASE_DIST names another build of @asf/release (tests and development only).
set -euo pipefail

core_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
die() { echo "promote: $*" >&2; exit 1; }
refuse() { echo "promote: refused: $*" >&2; exit 3; }

record="" channel="" signals="" baseline="" operators="" promoter="" notes="" image="" pack_repo=""
security=0 dry_run=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    --record) record="${2:-}"; shift 2 ;;
    --channel) channel="${2:-}"; shift 2 ;;
    --signals) signals="${2:-}"; shift 2 ;;
    --baseline) baseline="${2:-}"; shift 2 ;;
    --operators) operators="${2:-}"; shift 2 ;;
    --promoter) promoter="${2:-}"; shift 2 ;;
    --notes) notes="${2:-}"; shift 2 ;;
    --image) image="${2:-}"; shift 2 ;;
    --pack-repo) pack_repo="${2:-}"; shift 2 ;;
    --security) security=1; shift ;;
    --dry-run) dry_run=1; shift ;;
    *) die "unknown argument: $1" ;;
  esac
done

# A person promotes (operator model): no CI job, no bot, no schedule.
if [ -n "${CI:-}" ] || [ -n "${GITHUB_ACTIONS:-}" ]; then
  refuse "promoter-not-person (promotion runs only from a person's shell, never in CI)"
fi

for v in record channel signals operators promoter notes image pack_repo; do
  [ -n "${!v}" ] || die "--${v//_/-} is required"
done
for f in "$record" "$signals" "$operators" ${baseline:+"$baseline"}; do
  [ -f "$f" ] || die "no such file: $f"
done
[[ $image =~ ^[a-z0-9][a-z0-9.-]*(:[0-9]+)?(/[a-z0-9][a-z0-9._-]*)+$ ]] || die "--image is not <registry>/<name>"
[ -d "$pack_repo" ] || die "--pack-repo is not a folder"
command -v node >/dev/null 2>&1 || die "node is required"
command -v git >/dev/null 2>&1 || die "git is required"
[ "$dry_run" = 1 ] || command -v crane >/dev/null 2>&1 || die "crane is required to move the image tag"

dist="${ASF_RELEASE_DIST:-$core_dir/packages/release/dist}"
[ -f "$dist/index.js" ] || die "@asf/release is not built (pnpm --filter @asf/release build)"

out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT

# The decision: @asf/release only. Writes its results to $out; prints refusal codes; exit 3 or 4.
set +e
# shellcheck disable=SC2016 # JavaScript template literals, not shell expansions
node --input-type=module -e '
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
const [dist, recordP, channelP, signalsP, baselineP, operatorsP, promoter, security, out] = process.argv.slice(1);
const r = await import(pathToFileURL(`${dist}/index.js`).href);
const read = (p) => JSON.parse(readFileSync(p, "utf8"));
const s = read(signalsP);
const result = r.promoteToStable({
  record: read(recordP),
  channel: existsSync(channelP) ? read(channelP) : null,
  signals: { from: new Date(s.from), to: new Date(s.to), errorPages: s.errorPages, failedRuns: s.failedRuns, totalRuns: s.totalRuns },
  baseline: baselineP === "" ? null : read(baselineP),
  promoter: { kind: "person", id: promoter },
  operators: read(operatorsP),
  security: security === "1",
  now: new Date(),
});
const json = (v) => `${JSON.stringify(v, null, 2)}\n`;
if (!result.ok) {
  if (result.halted) writeFileSync(`${out}/halted.json`, json(result.halted));
  process.stderr.write(`promote: refused: ${result.refused.join(" ")}\n`);
  process.exit(result.halted ? 4 : 3);
}
writeFileSync(`${out}/record.json`, json(result.record));
writeFileSync(`${out}/channel.json`, json(result.channel));
writeFileSync(`${out}/notes.txt`, `${r.ring0Notes(result.record).join("\n")}\n`);
writeFileSync(`${out}/move`, `${result.record.version} ${result.record.image.digest} ${result.record.packCommit}\n`);
' "$dist" "$record" "$channel" "$signals" "$baseline" "$operators" "$promoter" "$security" "$out"
code=$?
set -e

if [ "$code" = 4 ]; then
  if [ "$dry_run" = 0 ]; then
    cp "$out/halted.json" "$record"
    echo "promote: the release is halted; $record now records it" >&2
  fi
  exit 4
fi
[ "$code" = 3 ] && exit 3
[ "$code" = 0 ] || die "the decision failed (exit $code)"

read -r version digest commit < "$out/move"
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "bad version from the record"
[[ $digest =~ ^sha256:[0-9a-f]{64}$ ]] || die "bad digest from the record"
[[ $commit =~ ^[0-9a-f]{40}$ ]] || die "bad pack commit from the record"

if [ "$dry_run" = 1 ]; then
  echo "promote: dry run: $version would move stable to $image@$digest and pack $commit"
  cat "$out/notes.txt"
  exit 0
fi

git -C "$pack_repo" cat-file -e "$commit^{commit}" 2>/dev/null || die "the pack repo has no commit $commit"

# Move `stable`: the image tag, then the pack tag. Both are idempotent, so a failed run is rerun
# as it is; the record and channel are written last, only after both moved.
crane tag "$image@$digest" stable
git -C "$pack_repo" tag -f stable "$commit" >/dev/null
git -C "$pack_repo" push --quiet --force origin refs/tags/stable

cp "$out/record.json" "$record"
cp "$out/channel.json" "$channel"
cp "$out/notes.txt" "$notes"
echo "promote: $version is stable ($image@$digest, pack $commit); notes in $notes"
