#!/usr/bin/env bash
# poc-setup.sh: the owner's one-time setup of the factory PoC (plan §1 "Once", §3, §11; WP-16;
# plan-v0.3 §4: --init-repo <url>, the OAuth step, --no-oauth; plan-v0.4 §4: the telemetry step,
# --no-telemetry).
#
#   scripts/poc-setup.sh [--instance <name>] [--no-github] [--no-slack] [--no-oauth] [--no-telemetry]
#                        [--redo <step>] [--claude-version <v>] [--slots <n>]
#   scripts/poc-setup.sh --init-repo <path | https://github.com/<you>/<repo>> [--no-github] [--yes] [--push]
#                        [--repo <owner/name>] [--model-id <id>] [--lane-number <n>] [--claude-version <v>]
#                        [--pack-url <https URL>] [--pack-ref <vX.Y.Z | commit>] [--pack-path <folder>]
#                        [--autopilot]
#
# AU-11 (#18) --instance <name> (or ASF_INSTANCE) sets up another factory on this machine, beside
# the first: its own folders (~/.config/asf/instances/<name>, ~/.local/share/asf/instances/<name>),
# VM asf-<name>, user services, Postgres and the first free port block (7471-7474, 7481-7484, …:
# API, MCP, accept page, then the Postgres socket number). Without it: instance `default`, today's
# install. A port another instance claims is refused with that instance named. The flag may come
# anywhere on the line (also `--instance=<name>`); two different names are refused.
#
# Decision 93: --slots <n> (or ASF_VM_SLOTS), 1 to 4, is how many steps may be live at once: one
# Lima VM per slot. Slot 1 is the VM above; slot k is VM asf-<k> (asf-<k>-<name> for a named
# instance), built the same way (vm/lima.yaml, vm/provision.sh) with its own asf-ctl key
# (vm_ed25519-<k>). Setup keeps the number, so a rerun without --slots keeps it; service.yaml then
# lists slots 2 to n under vm.slots. Each slot's run user needs a claude login: setup lists
# `scripts/poc.sh copy-login <k>` (copies slot 1's) and `scripts/poc.sh login <k>` (signs in by hand).
# Without --slots there is one slot, as before.
#
# Setup prints each step and can be run again: a step that is done says so and is skipped.
#   1 tools, and `factory` linked into ~/.local/bin     7 "extra usage is off", with the date
#   2 the Lima VM `asf`, provisioned (vm/provision.sh)  8 Slack (--no-slack skips it)
#   3 private Postgres (unix socket only), migrated     9 telemetry: your Langfuse project (optional;
#   4 the GitHub Apps: the factory App (ID, key) and      --no-telemetry skips it)
#     the identity-only sign-in App (client ID)        10 service.yaml, checked by the service's loader
#   5 the MCP door's sign-in (OAuth through the        11 the user service, if you want one
#     identity App; --no-oauth skips it)               12 `factory status`
#   6 the claude login command (VM)
# --redo <step> asks again for a step already done: github, oauth, slack, extra-usage, vm, telemetry.
# plan-ofs §7.2 (WP8b): step 10 also writes host.yaml beside service.yaml for an OFS install (one
# whose host.yaml exists, or whose control repo --init-repo gave an OFS tree): bindings, trust
# anchors and secret bindings only, split by the code `factory migrate` runs; the keys setup does
# not own are kept. A legacy install (service.yaml alone) never gets one and is set up as before.
#
# --init-repo shows the three rulesets and applies them through your own `gh` session, writes
# branch `asf-init` (CODEOWNERS, read-only `permissions` on workflows that lack one and, on the
# control repo only, .factory/ and an AGENTS.md stub) without touching your working tree, and runs
# the CI credential check. Given a URL instead of a path, it works in a temporary bare clone made
# with your own git, so asf-init is kept only if you push it. The first repo prepared is the control
# repo; any other repo gets no .factory/ and no AGENTS.md: `factory onboard <url> --name <app>`
# writes both through the onboarding run's two pull requests (plan-v0.3 §3.4).
# On the control repo it asks the session lane number (default 2): how many of your ready session
# pull requests get a review brief at a time (lanes.attended.maxOpenPRs, v0.2 §3.2). It must be 0 to
# the policy's ceiling (3); 0 means no session pull request gets a review brief. --lane-number sets
# it without asking. plan-ofs WP8b: .factory/ is an Open Factory Spec tree (profile 1) that
# `factory init --from-answers` writes, pinning the core pack (a packs.allow line for a pack outside
# the official org), vendoring it and writing .factory/factory.lock (your own git). Not with
# --no-github: asf-init then goes without .factory/ and a to-do says how to finish. The answers that
# are settings (the model ID, the pin, the lane number, autopilot, your daily run cap, your
# run.maxLiveSteps and the extra-usage date) go into the tree, so into the pull request you merge;
# setup keeps no model ID or pin in its state. That install then also gets host.yaml (step 10).
# AU-11 (#4): by default the core pack is the factory's own packs/core, at the commit this checkout
# runs (its vX.Y.Z tag when HEAD has one), from this checkout's GitHub origin: no pack repo, branch
# or tag of yours. --pack-url, --pack-ref and --pack-path (ASF_PACK_URL, ASF_PACK_REF,
# ASF_PACK_PATH) pin another; without an origin the old default (https://github.com/<you>/asf-pack-core
# at v0.5.0, its root) applies.
# A .factory/ that already exists is left as it is: change it by a pull request.
# P-H1: on the control repo it also asks whether to turn on autopilot (guide 08), default no:
# `autopilot: true` in the local policy, so low-risk requests start on their own and get the review
# agent. --autopilot (or ASF_AUTOPILOT=1) says yes without asking; --yes never does. Setup relaxes no
# review: until you mark the app `reviews: optional` (guide 08 §2), every pull request still waits
# for your approval, and nothing merges by itself.
#
# --no-github touches no GitHub at all (CI and offline runs): no `gh`, no App page, no rulesets,
# no clone, no push, no pack fetch, no live CI check. Values a step needs may come from the
# environment instead: ASF_OWNER_LOGIN, ASF_OWNER_ID, ASF_GITHUB_APP_ID, ASF_GITHUB_CLIENT_ID,
# ASF_GITHUB_APP_KEY (a key file path), ASF_IDENTITY_CLIENT_ID (the sign-in App;
# ASF_IDENTITY_CLIENT_KIND is github-app or oauth-app), ASF_CLAUDE_VERSION, ASF_MODEL_ID,
# ASF_LANE_NUMBER, ASF_PACK_URL, ASF_PACK_REF, ASF_PACK_PATH, ASF_DAILY_RUN_CAP. Without a terminal
# every question is skipped and listed at the end as still to do.
#
# AU-11: the daily run cap has one home, service.yaml's dailyRunCap. Setup writes it only when you
# chose one (ASF_DAILY_RUN_CAP, or a dailyRunCap line already in service.yaml, which every rerun
# keeps); without one the service's default applies: 1000 in local mode (a safety net on your own
# seat), 10 in a cloud install.
#
# The OAuth step writes service.yaml `oauth` (issuer, client ID, mode). Defaults: GitHub
# (https://github.com/login/oauth) with the identity App's client ID, mode `direct` (spike S3-2 has
# not run; `proxy` only after it fails). ASF_OAUTH_ISSUER (an https URL, or a loopback http URL
# for a test authorization server such as the seams FakeIdp), ASF_OAUTH_CLIENT_ID and
# ASF_MCP_AUTH_MODE (direct or proxy) override them. --no-oauth leaves `oauth` out: the MCP door
# then refuses every bearer but a run token, so no agent of yours can sign in.
#
# The telemetry step (plan-v0.4 3.1 step 9) asks for your Langfuse host (default
# https://cloud.langfuse.com, the EU region), public key and secret key, all read without echo. It
# writes ~/.config/asf/otlp-endpoint (<host>/api/public/otel) and ~/.config/asf/otlp-headers
# (Authorization=Basic … and x-langfuse-ingestion-version=4, in OTEL_EXPORTER_OTLP_HEADERS form),
# both 0600 on this machine, never in the VM, service.yaml or a log. It first checks them with the
# exporter's own code and posts one empty OTLP request (no span); a refused key saves nothing.
# scripts/poc.sh gives them to the service alone: the endpoint as OTEL_EXPORTER_OTLP_ENDPOINT, the
# headers file by its path (ASF_OTLP_HEADERS_FILE), so the key is in no process environment (review
# m4). Without a terminal it needs ASF_LANGFUSE_KEY_FILE
# (a file: the public key on line 1, the secret key on line 2) and optionally ASF_LANGFUSE_HOST (an
# https URL, or a loopback http URL for a test endpoint); otherwise it is skipped and export stays
# as it is. --no-telemetry skips it (by default it runs); --redo telemetry asks again, and
# answering no then offers to delete the two files (export off).
#
# Nothing here prints a token or a key. Secrets are read without echo and written to 0600 files
# in ~/.config/asf (0700).
set -euo pipefail

ASF_CORE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
# shellcheck source=scripts/poc.sh
. "$ASF_CORE_DIR/scripts/poc.sh"

readonly MIN_NODE=24.11
readonly DEFAULT_MODEL_ID=claude-opus-5-5
readonly CLAUDE_VERSION_RE='^[0-9]+\.[0-9]+\.[0-9]+$'
readonly LOGIN_RE='^[A-Za-z0-9][A-Za-z0-9-]{0,38}$'
readonly REPO_RE='^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9._-]{1,100}$'
readonly MODEL_RE='^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,127}$'
# The session lane number (decision 53): a plain integer, no sign, no leading zero (YAML 1.1 reads
# 010 as octal). The ceiling is the one policy_yaml writes; factory validate checks the pair again.
readonly LANE_NUMBER_RE='^(0|[1-9][0-9]{0,2})$'
readonly DEFAULT_LANE_NUMBER=2
readonly CEILING_MAX_OPEN_PRS=3
# The core pack (plan-v0.3 §3.5, §13 call 5): a private repo of the owner's until asf-packs exists.
# The same patterns as the spec's packSource and `factory install` (a vX.Y.Z tag).
readonly PACK_URL_RE='^https://[A-Za-z0-9.-]+(/[A-Za-z0-9._~-]+)+$'
readonly PACK_REF_RE='^(v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)|[0-9a-f]{40})$'
readonly PACK_TAG_RE='^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$'
readonly DEFAULT_PACK_REF=v0.5.0
# AU-11 (#4): a folder of the pack's repo (PACK_PATH_RE in @asf/api): no `.`/`..`/hidden segment.
readonly PACK_PATH_RE='^[A-Za-z0-9_][A-Za-z0-9._-]*(/[A-Za-z0-9_][A-Za-z0-9._-]*)*$'
readonly FACTORY_PACK_PATH=packs/core
# AU-11: the daily run cap's bounds (service config MAX_DAILY_RUN_CAP).
readonly DAILY_RUN_CAP_RE='^(0|[1-9][0-9]{0,3})$'
readonly MAX_DAILY_RUN_CAP=1000
# AU-11 (#2): how many times setup asks again for a value it cannot use.
readonly ASK_TRIES=3
readonly OFFICIAL_PACK_PREFIX='https://github.com/asf-packs/'
# The MCP door's authorization server (plan-v0.3 §3.6): GitHub on ring 0. A test issuer may be a
# loopback http URL (the seams FakeIdp listens on 127.0.0.1).
readonly DEFAULT_OAUTH_ISSUER='https://github.com/login/oauth'
readonly OAUTH_ISSUER_RE='^(https://[A-Za-z0-9.-]+(:[0-9]{1,5})?|http://(127\.0\.0\.1|localhost|\[::1\]):[0-9]{1,5})(/[A-Za-z0-9._~/-]*)?$'
readonly CLIENT_ID_RE='^[A-Za-z0-9._-]{1,64}$'
# Where your agent's MCP sign-in returns: GitHub lets a loopback callback URL take any port.
readonly OAUTH_CALLBACKS='http://127.0.0.1/callback http://localhost/callback'
# The owner's Langfuse project (plan-v0.4 §11: Cloud Hobby, EU). A test endpoint may be a loopback
# http URL; the exporter refuses http anywhere else. The keys' shapes are Langfuse's.
readonly DEFAULT_LANGFUSE_HOST='https://cloud.langfuse.com'
readonly LANGFUSE_HOST_RE='^(https://[A-Za-z0-9.-]+(:[0-9]{1,5})?|http://(127\.0\.0\.1|localhost|\[::1\]):[0-9]{1,5})(/[A-Za-z0-9._~/-]*)?$'
readonly LANGFUSE_PUBLIC_KEY_RE='^pk-lf-[A-Za-z0-9-]{8,128}$'
readonly LANGFUSE_SECRET_KEY_RE='^sk-lf-[A-Za-z0-9-]{8,128}$'

no_github=0
init_tree_wrote=0 # WP8b: init_tree sets it (1: it wrote .factory/)
no_slack=0
no_oauth=0
no_telemetry=0
assume_yes=0
push=0
init_path=''
repo_arg=''
redo=' '
claude_version_arg="${ASF_CLAUDE_VERSION:-}"
model_id_arg="${ASF_MODEL_ID:-}"
lane_number_arg="${ASF_LANE_NUMBER:-}"
lane_number_flag=0
pack_url_arg="${ASF_PACK_URL:-}"
pack_ref_arg="${ASF_PACK_REF:-}"
pack_path_arg="${ASF_PACK_PATH:-}"
pack_flag=0
# P-H1: autopilot on the control repo's policy: 1 yes, 0 no, empty to ask (default no).
autopilot_arg="${ASF_AUTOPILOT:-}"
autopilot_flag=0
# Decision 93: how many slot VMs (1 to 4); empty keeps what setup recorded (default 1).
slots_arg="${ASF_VM_SLOTS:-}"
pending=()
step_no=0
# AU-11 (#18): the --instance name this line gave, if any.
instance_picked=''
instance_arg=''

usage() {
  awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "${BASH_SOURCE[0]}" >&2
  exit 2
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --no-github) no_github=1 ;;
    --no-slack) no_slack=1 ;;
    --no-oauth) no_oauth=1 ;;
    # --no-otlp is plan-v0.4 §8's name for the same flag.
    --no-telemetry | --no-otlp) no_telemetry=1 ;;
    --yes) assume_yes=1 ;;
    --push) push=1 ;;
    --init-repo)
      [ "$#" -ge 2 ] || usage
      init_path=$2
      shift
      ;;
    --repo)
      [ "$#" -ge 2 ] || usage
      repo_arg=$2
      shift
      ;;
    --redo)
      [ "$#" -ge 2 ] || usage
      case "$2" in github | oauth | slack | extra-usage | vm | telemetry) redo="$redo$2 " ;; *) usage ;; esac
      shift
      ;;
    --claude-version)
      [ "$#" -ge 2 ] || usage
      claude_version_arg=$2
      shift
      ;;
    --model-id)
      [ "$#" -ge 2 ] || usage
      model_id_arg=$2
      shift
      ;;
    --lane-number)
      [ "$#" -ge 2 ] || usage
      lane_number_arg=$2
      lane_number_flag=1
      shift
      ;;
    --pack-url)
      [ "$#" -ge 2 ] || usage
      pack_url_arg=$2
      pack_flag=1
      shift
      ;;
    --pack-ref)
      [ "$#" -ge 2 ] || usage
      pack_ref_arg=$2
      pack_flag=1
      shift
      ;;
    --pack-path)
      [ "$#" -ge 2 ] || usage
      pack_path_arg=$2
      pack_flag=1
      shift
      ;;
    --autopilot)
      autopilot_arg=1
      autopilot_flag=1
      ;;
    --slots)
      [ "$#" -ge 2 ] || usage
      slots_arg=$2
      shift
      ;;
    --instance | --instance=*)
      # AU-11 (#18): another factory on this machine (its folders, VM, services and ports). Read
      # anywhere on the line; two different names are refused.
      if [ "$1" = --instance ]; then
        if [ "$#" -lt 2 ] || [ -z "$2" ]; then asf_die "--instance needs a name"; fi
        instance_arg=$2
        shift
      else
        instance_arg=${1#--instance=}
        [ -n "$instance_arg" ] || asf_die "--instance needs a name"
      fi
      if [ -n "$instance_picked" ] && [ "$instance_picked" != "$instance_arg" ]; then
        asf_die "--instance is given twice, as '$instance_picked' and '$instance_arg': give one"
      fi
      instance_picked=$instance_arg
      ASF_INSTANCE=$instance_arg
      asf_instance_paths
      ;;
    -h | --help) usage ;;
    *) usage ;;
  esac
  shift
done

if [ -n "$claude_version_arg" ] && ! [[ $claude_version_arg =~ $CLAUDE_VERSION_RE ]]; then
  asf_die "--claude-version must be an exact version such as 2.1.3"
fi
if [ -n "$model_id_arg" ] && ! [[ $model_id_arg =~ $MODEL_RE ]]; then
  asf_die "--model-id is not a model ID"
fi

daily_run_cap_ok() { # n → success when n is a daily run cap the service accepts (AU-11)
  [[ $1 =~ $DAILY_RUN_CAP_RE ]] && [ "$1" -le "$MAX_DAILY_RUN_CAP" ]
}

lane_number_ok() { # n → success when n is a lane number within the ceiling
  [[ $1 =~ $LANE_NUMBER_RE ]] && [ "$1" -le "$CEILING_MAX_OPEN_PRS" ]
}

if [ "$lane_number_flag" = 1 ] && [ -z "$init_path" ]; then
  asf_die "--lane-number applies only with --init-repo"
fi
if [ -n "$init_path" ] && [ -n "$lane_number_arg" ] && ! lane_number_ok "$lane_number_arg"; then
  asf_die "--lane-number (or ASF_LANE_NUMBER) must be a whole number from 0 to $CEILING_MAX_OPEN_PRS (the policy's ceilings.maxOpenPRs)"
fi
if [ "$pack_flag" = 1 ] && [ -z "$init_path" ]; then
  asf_die "--pack-url, --pack-ref and --pack-path apply only with --init-repo"
fi
if [ "$autopilot_flag" = 1 ] && [ -z "$init_path" ]; then
  asf_die "--autopilot applies only with --init-repo"
fi
case "$autopilot_arg" in
  '' | 0 | 1) ;;
  *) asf_die "ASF_AUTOPILOT must be 1 (on) or 0 (off)" ;;
esac
if [ -n "$pack_path_arg" ] && ! [[ $pack_path_arg =~ $PACK_PATH_RE ]]; then
  asf_die "--pack-path (or ASF_PACK_PATH) must be a folder of the pack's repo such as $FACTORY_PACK_PATH (no '.' or '..')"
fi
if [ -n "$pack_url_arg" ] && ! [[ $pack_url_arg =~ $PACK_URL_RE ]]; then
  asf_die "--pack-url (or ASF_PACK_URL) must be a plain https URL such as https://github.com/<you>/asf-pack-core"
fi
if [ -n "$pack_ref_arg" ] && ! [[ $pack_ref_arg =~ $PACK_REF_RE ]]; then
  asf_die "--pack-ref (or ASF_PACK_REF) must be a release tag such as $DEFAULT_PACK_REF or a full commit SHA"
fi
if [ -n "$slots_arg" ] && ! [[ $slots_arg =~ ^[1-4]$ ]]; then
  asf_die "--slots (or ASF_VM_SLOTS) must be a whole number from 1 to $ASF_VM_MAX_SLOTS (one Lima VM per slot)"
fi
if [ -n "${ASF_DAILY_RUN_CAP:-}" ] && ! daily_run_cap_ok "$ASF_DAILY_RUN_CAP"; then
  asf_die "ASF_DAILY_RUN_CAP must be a whole number from 0 to $MAX_DAILY_RUN_CAP"
fi

interactive=0
if [ -t 0 ] && [ -t 1 ] && [ -z "${ASF_NONINTERACTIVE:-}" ]; then interactive=1; fi
# Answers are read from the terminal on fd 3, opened once. AU-11 (#2): ASF_SETUP_TTY names another
# file to read them from (the setup tests drive the questions with it) and counts as a terminal.
if [ -n "${ASF_SETUP_TTY:-}" ] && [ -z "${ASF_NONINTERACTIVE:-}" ]; then interactive=1; fi
if [ "$interactive" = 1 ]; then exec 3<"${ASF_SETUP_TTY:-/dev/tty}"; fi

# ---- helpers ----

step() {
  step_no=$((step_no + 1))
  printf '\n==> %s. %s\n' "$step_no" "$*"
}

todo() {
  pending+=("$*")
  printf '   to do: %s\n' "$*"
}

redoing() { case "$redo" in *" $1 "*) return 0 ;; *) return 1 ;; esac }

ask() { # prompt, default → answer on stdout (prompt on stderr)
  local a
  read -r -p "   $1${2:+ [$2]}: " a <&3 || a=''
  printf '%s\n' "${a:-${2:-}}"
}

# AU-11 (#2): asks until the answer matches `re` (at most ASK_TRIES times); prints it, or fails
# after the last wrong answer. A default is offered and kept on Enter.
ask_valid() { # prompt, default, regex, what it must be
  local a tries=0
  while :; do
    a="$(ask "$1" "$2")"
    if [[ $a =~ $3 ]]; then
      printf '%s\n' "$a"
      return 0
    fi
    tries=$((tries + 1))
    [ "$tries" -lt "$ASK_TRIES" ] || return 1
    asf_warn "${a:-(nothing)} is not $4; try again ($((ASK_TRIES - tries)) left)"
  done
}

# A path as typed or dropped onto the terminal: surrounding blanks, one pair of quotes, `\ ` escapes
# and a leading ~ are undone.
clean_path() {
  local p=$1
  p="${p#"${p%%[![:space:]]*}"}"
  p="${p%"${p##*[![:space:]]}"}"
  case "$p" in
    \'*\') p="${p#\'}" && p="${p%\'}" ;;
    \"*\") p="${p#\"}" && p="${p%\"}" ;;
  esac
  p="${p//\\ / }"
  p="${p/#\~/$HOME}"
  printf '%s\n' "$p"
}

confirm() { # prompt → 0 on y/yes
  local a
  if [ "$assume_yes" = 1 ]; then return 0; fi
  [ "$interactive" = 1 ] || return 1
  read -r -p "   $1 [y/N]: " a <&3 || a=''
  case "$a" in y | Y | yes | YES | Yes) return 0 ;; *) return 1 ;; esac
}

lower() { printf '%s' "$1" | tr '[:upper:]' '[:lower:]'; }

version_ge() { # a b → a >= b, dotted numbers
  local IFS=.
  # shellcheck disable=SC2206 # splitting on dots is the point
  local a=($1) b=($2) i
  for i in 0 1 2; do
    if [ "${a[i]:-0}" -gt "${b[i]:-0}" ]; then return 0; fi
    if [ "${a[i]:-0}" -lt "${b[i]:-0}" ]; then return 1; fi
  done
  return 0
}

open_url() {
  case "$(asf_os)" in
    Darwin) open "$1" >/dev/null 2>&1 || true ;;
    *) if command -v xdg-open >/dev/null 2>&1; then xdg-open "$1" >/dev/null 2>&1 || true; fi ;;
  esac
}

# Small Node helpers over the built packages (the service's own config loader and CI-check
# rules, the Slack door's config loader): setup checks with the same code that later runs.
asf_js() { ASF_CORE_DIR="$ASF_CORE_DIR" node "$work_dir/helpers.mjs" "$@"; }

asf_js_source() {
  cat <<'JS'
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const core = process.env.ASF_CORE_DIR;
const [cmd, ...args] = process.argv.slice(2);
const load = (rel) => import(pathToFileURL(`${core}/${rel}`).href);
const stdin = () => readFileSync(0, 'utf8');
const line = (f) => `${f.file}:${f.line ?? 0} ${f.rule} ${f.fix}`;

async function gates() {
  try {
    return await load('packages/service/dist/gates/index.js');
  } catch {
    console.error('the CI check is not built: run pnpm build in core/');
    process.exit(3);
  }
}

switch (cmd) {
  case 'service-config': {
    const cfg = await load('packages/service/dist/config.js');
    try {
      const c = await cfg.loadServiceConfig(args[0]);
      await cfg.readApiToken(c.apiTokenPath);
      await cfg.readSlackApiToken(c.slackApiTokenPath);
      await cfg.readSlackApiToken(c.consoleApiTokenPath);
      await cfg.readPrivateFile(c.githubApp.privateKeyPath);
      // v0.6 (review M3): the service refuses to start without the deploy block. Decision 80:
      // `mode: local` is its own valid deployment (its start checks run at service start).
      console.log(
        c.deploy?.mode === 'local'
          ? 'ok local'
          : c.deploy?.sandbox && c.deploy?.proxy && c.deploy?.seatBox
            ? 'ok'
            : 'ok no-deploy',
      );
    } catch (e) {
      console.log(`${e.code ?? e.name}: ${e.message}`);
      process.exit(1);
    }
    break;
  }
  case 'host-yaml': {
    // host-yaml <service.yaml> <host.yaml> [oauth mode]: plan-ofs §7.2 (WP8b). Prints host.yaml: the
    // keys setup owns, split from the service.yaml setup rendered by the very code `factory migrate`
    // runs (hostOfServiceConfig), over every other key and secret binding of the existing host.yaml,
    // which are the owner's and kept as they are. The existing oauth.mode (a trust anchor) is kept
    // unless a mode is given (ASF_MCP_AUTH_MODE). Prints keys only on a refusal, never a value.
    const require = createRequire(`${core}/packages/service/package.json`);
    const { parse, stringify } = require('yaml');
    const { hostOfServiceConfig } = await load('packages/factory/dist/index.js');
    const OWNED = ['controlRepo', 'owner', 'githubApp', 'identityApp', 'postgres', 'vm', 'ports',
      'harnessBinaryPath', 'consoleApiTokenPath', 'mirrorRoot', 'packCacheDir', 'oauth'];
    const OWNED_SECRETS = ['GITHUB_APP_PRIVATE_KEY', 'ASF_DOOR_CLI_TOKEN', 'ASF_DOOR_SLACK_TOKEN',
      'ASF_DOOR_SLACK_TEAM_TOKEN'];
    const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
    let mine;
    try {
      mine = hostOfServiceConfig(parse(readFileSync(args[0], 'utf8')));
    } catch (e) {
      console.error(`host-yaml: ${e?.name === 'ConvertError' ? e.problems.map((p) => p.at).join(', ') : 'unreadable'}`);
      process.exit(1);
    }
    let old = {};
    if (args[1]) {
      try {
        old = parse(readFileSync(args[1], 'utf8')) ?? {};
      } catch (e) {
        if (e?.code !== 'ENOENT') {
          console.error(`host-yaml: ${args[1]} is not readable YAML; fix or move it, then run setup again`);
          process.exit(1);
        }
      }
      if (!isObj(old)) {
        console.error(`host-yaml: ${args[1]} is not a mapping; fix or move it, then run setup again`);
        process.exit(1);
      }
      if (old.secrets !== undefined && old.secrets !== null && !isObj(old.secrets)) {
        console.error(`host-yaml: secrets in ${args[1]} is not a mapping; fix or move it, then run setup again`);
        process.exit(1);
      }
    }
    const out = {};
    // Setup renders these only when it has them: unrendered, the owner's own value is kept.
    const KEPT_WHEN_UNRENDERED = ['mirrorRoot', 'packCacheDir'];
    for (const k of OWNED) {
      if (mine[k] !== undefined) out[k] = mine[k];
      else if (KEPT_WHEN_UNRENDERED.includes(k) && old[k] !== undefined) out[k] = old[k];
    }
    if (isObj(out.oauth) && isObj(old.oauth) && typeof old.oauth.mode === 'string' && !args[2]) {
      out.oauth = { ...out.oauth, mode: old.oauth.mode };
    }
    for (const [k, v] of Object.entries(old)) if (!OWNED.includes(k) && k !== 'secrets') out[k] = v;
    const secrets = {};
    for (const [n, b] of Object.entries(isObj(old.secrets) ? old.secrets : {})) {
      if (!OWNED_SECRETS.includes(n)) secrets[n] = b;
    }
    for (const [n, b] of Object.entries(isObj(mine.secrets) ? mine.secrets : {})) secrets[n] = b;
    const names = Object.keys(secrets).sort();
    if (names.length > 0) out.secrets = Object.fromEntries(names.map((n) => [n, secrets[n]]));
    process.stdout.write(
      '# Written by core/scripts/poc-setup.sh (plan-ofs §7.2): bindings, trust anchors and secret bindings\n' +
        '# only; every setting is code in the control repo. Setup rewrites the keys it owns on each run\n' +
        '# (the GitHub Apps, Postgres, the VM, ports, the door token bindings, oauth); every other key and\n' +
        '# secret binding is yours and kept. Comments are not kept: setup writes the file anew. It names\n' +
        '# files that hold secrets and never holds one.\n' +
        stringify(out, { lineWidth: 0 }),
    );
    break;
  }
  case 'ofs-factory-yaml': {
    // ofs-factory-yaml <file>: exit 0 when it is an OFS factory.yaml, as the CLI decides
    // (isOfsFactoryYaml: a mapping with schemaVersion), so setup and the CLI agree.
    const { isOfsFactoryYaml } = await load('packages/cli/dist/commands/install-ofs.js');
    let text;
    try {
      text = readFileSync(args[0], 'utf8');
    } catch {
      process.exit(1);
    }
    process.exit(isOfsFactoryYaml(text) ? 0 : 1);
  }
  case 'host-config': {
    // host-config <host.yaml>: the service's own loader (strict schema, 0600, moved-to-code).
    const cfg = await load('packages/service/dist/config.js');
    try {
      await cfg.loadHostConfig(args[0]);
      console.log('ok');
    } catch (e) {
      console.log(`${e.code ?? e.name}: ${e.message}`);
      process.exit(1);
    }
    break;
  }
  case 'init-answers': {
    // init-answers <name> <controlRepo> <app> <harness> <model> <lane> <autopilot 0|1> <pack url>
    //   <pack ref> <pack path|-> <daily cap|-> <live steps|-> <extra-usage date|-> <deploy mode|->
    //   <client work true|false|->: the answers file of `factory init --from-answers` (WP8b), as
    // JSON. `-` leaves a value out. The deploy mode and client work are service.yaml's, verbatim (as
    // migrate carries them, §7.1 row 10): local mode's live steps need both.
    const [name, controlRepo, app, harnessVersion, modelId, lane, autopilot, git, ref, path, cap, live, extra, mode, client] =
      args;
    const opt = (v) => (v === undefined || v === '-' || v === '' ? undefined : v);
    const operations = {};
    if (opt(cap) !== undefined) operations.dailyRunCap = Number(cap);
    if (opt(live) !== undefined) operations.liveSteps = Number(live);
    const deployment = {};
    if (opt(mode) !== undefined) deployment.mode = mode;
    if (opt(client) !== undefined) deployment.clientWork = client === 'true';
    const answers = {
      name,
      controlRepo,
      app,
      harnessVersion,
      modelId,
      sessionMaxOpenPRs: Number(lane),
      autopilot: autopilot === '1',
      packs: { core: { git, ref, ...(opt(path) !== undefined ? { path } : {}) } },
      ...(Object.keys(operations).length > 0 ? { operations } : {}),
      ...(Object.keys(deployment).length > 0 ? { deployment } : {}),
      ...(opt(extra) !== undefined ? { extraUsageOffConfirmedAt: extra } : {}),
    };
    console.log(JSON.stringify(answers, null, 2));
    break;
  }
  case 'service-field': {
    // service-field <service.yaml> <dotted path>: one number, true/false or one-word string of
    // service.yaml (the owner's run and deploy blocks), or nothing.
    const require = createRequire(`${core}/packages/service/package.json`);
    const { parse } = require('yaml');
    let doc;
    try {
      doc = parse(readFileSync(args[0], 'utf8'));
    } catch {
      break;
    }
    const v = args[1].split('.').reduce((o, k) => (o == null ? o : o[k]), doc);
    if (Number.isInteger(v) || typeof v === 'boolean' || (typeof v === 'string' && /^[a-z]+$/.test(v))) console.log(v);
    break;
  }
  case 'slack-config': {
    const cfg = await load('packages/slack/dist/config.js');
    try {
      await cfg.loadSlackConfig(args[0]);
      console.log('ok');
    } catch (e) {
      console.log(`${e.name}: ${e.message}`);
      process.exit(1);
    }
    break;
  }
  case 'slack-field': {
    // Prints one field of a Slack Web API reply, or `error <code>`; never the whole reply.
    let j;
    try {
      j = JSON.parse(stdin());
    } catch {
      console.log('error bad-reply');
      process.exit(1);
    }
    if (j.ok !== true) {
      console.log(`error ${typeof j.error === 'string' ? j.error.replace(/[^a-z_]/g, '') : 'unknown'}`);
      process.exit(1);
    }
    const v = args[0].split('.').reduce((o, k) => (o == null ? o : o[k]), j);
    console.log(typeof v === 'string' && /^[A-Za-z0-9]+$/.test(v) ? v : 'error missing-field');
    break;
  }
  case 'codeowners': {
    // codeowners <login> <path> <file>: failures of the file GitHub would use, as `file:line rule fix`.
    const g = await gates();
    const [login, path, file] = args;
    const picked = path ? { path, text: readFileSync(file, 'utf8') } : null;
    const out = g.checkCodeowners(picked, login);
    for (const f of out) console.log(line(f));
    process.exit(out.length > 0 ? 1 : 0);
    break;
  }
  case 'workflow-permissions': {
    // workflow-permissions <in> <out>: adds a top-level read-only `permissions` block when the
    // workflow has none, as text right before `jobs:` so nothing else in the file changes.
    const require = createRequire(`${core}/packages/service/package.json`);
    const { parseDocument, isMap } = require('yaml');
    const text = readFileSync(args[0], 'utf8');
    const doc = parseDocument(text);
    if (doc.errors.length > 0 || !isMap(doc.contents) || doc.contents.has('permissions')) {
      writeFileSync(args[1], text);
      console.log('unchanged');
      break;
    }
    const block = 'permissions:\n  contents: read\n\n';
    const m = /^jobs:/m.exec(text);
    const next = m ? text.slice(0, m.index) + block + text.slice(m.index) : `${text.replace(/\n*$/, '\n')}\n${block}`;
    writeFileSync(args[1], next);
    console.log('added');
    break;
  }
  case 'otlp-check': {
    // otlp-check <endpoint file> <headers file> [probe]: the exporter's own checks on the saved
    // values (plan-v0.4 3.1 step 9), then, with probe, one empty OTLP request (no span). Prints
    // `ok`, `config <reason>` or `status <status>`: never a value, the URL or the reply.
    let cfg;
    let post;
    try {
      cfg = await load('packages/telemetry-otlp/dist/config.js');
      post = await load('packages/telemetry-otlp/dist/post.js');
    } catch {
      console.log('config the exporter is not built: run pnpm build in core/');
      process.exit(3);
    }
    const first = (f) => readFileSync(f, 'utf8').split('\n')[0];
    let c;
    try {
      c = cfg.otlpConfigFromEnv({
        OTEL_EXPORTER_OTLP_ENDPOINT: first(args[0]),
        OTEL_EXPORTER_OTLP_HEADERS: first(args[1]),
        OTEL_EXPORTER_OTLP_PROTOCOL: 'http/protobuf',
      });
    } catch (e) {
      console.log(`config ${e?.name === 'OtlpConfigError' ? e.message : 'unreadable'}`);
      process.exit(1);
    }
    if (c === null) {
      console.log('config no endpoint');
      process.exit(1);
    }
    for (const h of ['authorization', 'x-langfuse-ingestion-version']) {
      if (!(h in c.headers)) {
        console.log(`config the headers lack ${h}`);
        process.exit(1);
      }
    }
    if (args[2] !== 'probe') {
      console.log('ok');
      break;
    }
    try {
      await post.postTraces(new Uint8Array(0), {
        url: new URL(c.url),
        headers: c.headers,
        timeoutMs: post.OTLP_TIMEOUT_MS,
        fetch,
      });
      console.log('ok');
    } catch (e) {
      console.log(`status ${e?.name === 'ExportFailed' ? e.status : 'network'}`);
      process.exit(4);
    }
    break;
  }
  case 'workflow-check': {
    const g = await gates();
    const out = g.checkWorkflow(args[0], readFileSync(args[1], 'utf8'));
    for (const f of out) console.log(line(f));
    process.exit(out.length > 0 ? 1 : 0);
    break;
  }
  case 'ci-check': {
    // ci-check <owner/name> <login> <id> <appId> <clientId> <keyPath> <mirrorRoot>: the live
    // check of plan §11, as the App, with the service's own code.
    const g = await gates();
    const { createGitHubForge } = await load('packages/forge-github/dist/index.js');
    const cfg = await load('packages/service/dist/config.js');
    const [slug, login, id, appId, clientId, keyPath, mirrorRoot] = args;
    const [owner, name] = slug.split('/');
    const privateKey = (await cfg.readPrivateFile(keyPath)).toString('utf8');
    const forge = createGitHubForge({ appId: Number(appId), privateKey, clientId, mirrorRoot });
    const r = await g.runCiCheck({ forge, repo: { owner, name }, owner: { login, id: Number(id) } });
    for (const f of r.failures) console.log(line(f));
    process.exit(r.failures.length > 0 ? 1 : 0);
    break;
  }
  default:
    console.error(`asf_js: unknown command ${cmd}`);
    process.exit(2);
}
JS
}

# ---- 1. tools ----

# Links `factory` into ~/.local/bin. AU-11 (#18): a named instance gets `factory-<name>` instead
# (always that instance, from this checkout); `factory` stays the first install's.
link_factory_cmd() {
  local wrapper
  mkdir -p "$HOME/.local/bin"
  wrapper="$(printf '#!/bin/sh\n# Written by core/scripts/poc-setup.sh.\nexec node "%s" "$@"\n' "$ASF_CORE_DIR/packages/cli/dist/bin.js")"
  if [ "$ASF_INSTANCE" = default ] || [ ! -f "$HOME/.local/bin/factory" ]; then
    if [ ! -f "$HOME/.local/bin/factory" ] || [ "$(cat "$HOME/.local/bin/factory")" != "$wrapper" ]; then
      printf '%s\n' "$wrapper" >"$HOME/.local/bin/factory"
      chmod 0755 "$HOME/.local/bin/factory"
    fi
    asf_ok "factory → $HOME/.local/bin/factory"
  fi
  if [ "$ASF_INSTANCE" != default ]; then
    # AU-11 (#18): `factory-<name>` always talks to this instance, from this checkout; `factory` stays
    # the first install's (use `factory --instance <name>` with it).
    wrapper="$(printf '#!/bin/sh\n# Written by core/scripts/poc-setup.sh --instance %s.\nASF_INSTANCE=%s exec node "%s" "$@"\n' \
      "$ASF_INSTANCE" "$ASF_INSTANCE" "$ASF_CORE_DIR/packages/cli/dist/bin.js")"
    if [ ! -f "$HOME/.local/bin/factory-$ASF_INSTANCE" ] || [ "$(cat "$HOME/.local/bin/factory-$ASF_INSTANCE")" != "$wrapper" ]; then
      printf '%s\n' "$wrapper" >"$HOME/.local/bin/factory-$ASF_INSTANCE"
      chmod 0755 "$HOME/.local/bin/factory-$ASF_INSTANCE"
    fi
    asf_ok "factory-$ASF_INSTANCE → $HOME/.local/bin/factory-$ASF_INSTANCE (or factory --instance $ASF_INSTANCE)"
  fi
}

step_tools() {
  local v missing=0
  step "Tools; link factory into ~/.local/bin"
  command -v node >/dev/null 2>&1 || asf_die "Node.js >= $MIN_NODE is required"
  v="$(node -p 'process.versions.node')"
  version_ge "$v" "$MIN_NODE" || asf_die "Node.js >= $MIN_NODE is required (found $v)"
  asf_ok "node $v"
  for t in git ssh ssh-keygen tar awk; do
    if ! command -v "$t" >/dev/null 2>&1; then
      printf '   missing: %s\n' "$t" >&2
      missing=1
    fi
  done
  [ "$missing" = 0 ] || asf_die "install the missing tools and run setup again"
  # Autonomy review fixes (C-L3): the conflict fix needs git >= 2.38 (merge-tree --write-tree).
  v="$(asf_git_version)"
  if asf_git_merge_tree_ok "$v"; then
    asf_ok "git $v"
  else
    asf_warn "git ${v:-unknown} is older than 2.38: the conflict fix (merge-tree --write-tree) cannot run, so conflicting pull requests go to a person; upgrade git (macOS: brew install git)"
  fi
  local pg
  pg="$(asf_pg_bin)" || asf_die "PostgreSQL 16 binaries not found: install them (macOS: brew install postgresql@16; Linux: postgresql-16) or set PG_BIN"
  asf_pg_version_ok "$pg" || asf_die "PostgreSQL 16 is required: $pg holds $("$pg/postgres" --version)"
  asf_ok "PostgreSQL 16 ($pg)"
  if [ "$no_github" = 0 ]; then
    command -v gh >/dev/null 2>&1 || asf_die "the GitHub CLI (gh) is required (or run with --no-github)"
    gh auth status >/dev/null 2>&1 || asf_die "gh is not logged in: run gh auth login"
    asf_ok "gh (logged in)"
  fi
  if asf_have_lima; then
    v="$(limactl --version 2>/dev/null | awk '{ print $NF }')"
    v="${v#v}"
    if ! version_ge "${v:-0}" 1.0; then asf_die "Lima >= 1.0 is required (found ${v:-unknown})"; fi
    asf_ok "Lima $v"
  else
    asf_warn "Lima (limactl) not found: the VM step is skipped"
  fi
  for f in packages/cli/dist/bin.js packages/service/dist/main.js packages/slack/dist/main.js \
    packages/store/node_modules/.bin/node-pg-migrate; do
    [ -e "$ASF_CORE_DIR/$f" ] || asf_die "core is not built ($f missing): run corepack enable && pnpm install --frozen-lockfile && pnpm build in core/"
  done
  asf_ok "core is built"

  asf_private_dir "$ASF_CONFIG_DIR"
  asf_private_dir "$ASF_STATE_DIR"
  asf_private_dir "$ASF_DATA_DIR"
  asf_private_dir "$ASF_LOG_DIR"
  asf_private_dir "$ASF_RUN_DIR"

  link_factory_cmd
  case ":$PATH:" in
    *":$HOME/.local/bin:"*) ;;
    *) todo "add ~/.local/bin to your PATH (e.g. in ~/.zshrc or ~/.bashrc)" ;;
  esac

  # The loopback API's bearer tokens, one per door (review m2): random, never printed. GH-115 part 2:
  # the console server's token is its own file; the console server never holds the CLI's api-token.
  local tok
  for tok in "$ASF_API_TOKEN" "$ASF_SLACK_API_TOKEN" "$ASF_CONSOLE_API_TOKEN"; do
    # AU-9 (issue #3): asf_token_ok (poc.sh) works on BSD and GNU alike.
    if ! asf_token_ok "$tok"; then
      od -An -tx1 -N32 /dev/urandom | tr -d ' \n' | asf_write_private "$tok"
      asf_ok "API token created ($tok)"
    else
      chmod 0600 "$tok"
      asf_ok "API token present ($tok)"
    fi
  done
  # The service's runner key for the VM (asf-ctl). It can only run the runner.
  if [ ! -f "$ASF_VM_KEY" ]; then
    ssh-keygen -q -t ed25519 -N '' -C asf-ctl -f "$ASF_VM_KEY" >/dev/null
    asf_ok "VM runner key created ($ASF_VM_KEY)"
  else
    asf_ok "VM runner key present"
  fi
  chmod 0600 "$ASF_VM_KEY"

  step_ports
}

# AU-11 (#18): the ports. `default` keeps 7461/7462 (or ASF_API_PORT/ASF_MCP_PORT, as before);
# another instance gets the first port block no instance claims and nothing holds now, kept in its
# setup state (`port-base`) so every rerun keeps it. A port another instance claims is refused.
# (The daily run cap is no longer kept here: it lives in service.yaml alone, see render_service_yaml.)
step_ports() {
  local base other p what
  for what in api mcp; do
    if [ "$what" = api ]; then p="${ASF_API_PORT:-}"; else p="${ASF_MCP_PORT:-}"; fi
    [ -n "$p" ] || continue
    if ! [[ $p =~ ^[1-9][0-9]{0,4}$ ]] || [ "$p" -gt 65535 ]; then
      asf_die "ASF_$(printf '%s' "$what" | tr '[:lower:]' '[:upper:]')_PORT must be a port number"
    fi
    if other="$(asf_port_claimed_by_other "$p")"; then
      asf_die "port $p ($what) is instance '${other% *}''s ($(asf_instance_config_dir "${other% *}")): pick another, or leave it unset for a free block"
    fi
    asf_state_set "$what-port" "$p"
  done
  if [ "$ASF_INSTANCE" != default ]; then
    base="$(asf_state_get port-base)"
    if [ -z "$base" ]; then
      base="$(asf_pick_port_block)" || asf_die "no free port block from $ASF_PORT_BLOCK_BASE (every block is claimed or in use)"
      asf_state_set port-base "$base"
      asf_instance_ports
    fi
  fi
  for what in api mcp; do
    if [ "$what" = api ]; then p="$(asf_api_port)"; else p="$(asf_mcp_port)"; fi
    if other="$(asf_port_claimed_by_other "$p")"; then
      asf_die "port $p ($what) is also instance '${other% *}''s ($(asf_instance_config_dir "${other% *}")/service.yaml): run setup --instance $ASF_INSTANCE with ASF_API_PORT and ASF_MCP_PORT unset, or move one of them"
    fi
  done
  asf_ok "instance $ASF_INSTANCE: API $(asf_api_port), MCP $(asf_mcp_port), Postgres socket $ASF_PG_PORT"
}

# ---- 2. the VM ----

claude_version() { # the pinned harness version, or nothing
  if [ -n "$claude_version_arg" ]; then printf '%s\n' "$claude_version_arg"; else asf_state_get claude-version; fi
}

# The service reaches the VM with `ssh -F $ASF_SSH_CONFIG` (service.yaml vm.sshConfigPath), so
# your own ~/.ssh/config is never edited (WP-16). An Include line an earlier setup added is
# harmless; this says it can go.
note_old_ssh_include() {
  local cfg="$HOME/.ssh/config"
  if [ -f "$cfg" ] && grep -Fqx "Include $ASF_SSH_CONFIG" "$cfg"; then
    asf_say "   ~/.ssh/config still has 'Include $ASF_SSH_CONFIG' from an earlier setup; it is no longer needed"
  fi
}

# Decision 93: --slots, kept in setup's state so every rerun keeps it. Nothing is written while
# there is one slot and none was recorded, so a one-slot install has no new file.
record_slots() {
  if [ -n "$slots_arg" ] && { [ "$slots_arg" != 1 ] || [ -n "$(asf_state_get vm-slots)" ]; }; then
    asf_state_set vm-slots "$slots_arg"
  fi
}

# The provisioning folder: what vm/provision.sh needs, with the current slot's asf-ctl key.
vm_stage() { # stage folder, claude version
  rm -rf "$1"
  mkdir -p "$1"
  cp "$ASF_CORE_DIR/vm/provision.sh" "$ASF_CORE_DIR/vm/asf-runner" "$ASF_CORE_DIR/vm/nftables.conf" "$1/"
  # AU-7: the VM's Node 24 LTS, checked against the pinned table.
  cp "$ASF_CORE_DIR/vm/toolchain.sh" "$ASF_CORE_DIR/vm/toolchains.lock" "$1/"
  cp -R "$ASF_CORE_DIR/vm/skel" "$1/skel"
  cp "$ASF_VM_KEY.pub" "$1/asf-ctl.pub"
  printf 'claude_version=%s\napi_port=%s\nmcp_port=%s\n' "$2" "$(asf_api_port)" "$(asf_mcp_port)" >"$1/provision.env"
}

# Provisions the current slot's VM from the stage folder; sets `provisioned_ver` to the claude
# version it reports.
vm_provision_run() { # stage folder, log
  local line
  # No host folder is mounted: the files travel as a tar on stdin (poc.sh, shared with restart's
  # runner update). The update lock keeps a start's runner update out while this runs.
  asf_update_lock
  if ! asf_vm_provision "$1" "$2"; then
    asf_update_unlock
    rm -rf "$1"
    tail -n 20 "$2" >&2
    asf_die "${ASF_SLOT_TAG}provisioning failed (log: $2)"
  fi
  asf_update_unlock
  rm -rf "$1"
  line="$(grep '^ASF-PROVISION-OK ' "$2" | tail -n 1)"
  [ -n "$line" ] || asf_die "${ASF_SLOT_TAG}provisioning did not finish (log: $2)"
  provisioned_ver="$(printf '%s\n' "$line" | awk '{ print $2 }')"
  [[ $provisioned_ver =~ $CLAUDE_VERSION_RE ]] || asf_die "${ASF_SLOT_TAG}provisioning reported a bad claude version"
}

# The current slot's VM host key, kept for the service's ssh login.
vm_known_host() {
  local out
  out="$(limactl shell --workdir / "$ASF_VM_NAME" cat /etc/ssh/ssh_host_ed25519_key.pub)"
  printf '%s\n' "$out" | awk -v h="$ASF_VM_ALIAS" '$1 == "ssh-ed25519" { print h, $1, $2 }' | asf_write_private "$ASF_VM_KNOWN_HOSTS"
  [ -s "$ASF_VM_KNOWN_HOSTS" ] || asf_die "${ASF_SLOT_TAG}could not read the VM's host key"
}

# Whether the service's forced-command login reaches the current slot's runner.
vm_check_login() {
  if ssh -F "$ASF_SSH_CONFIG" -o BatchMode=yes -o ConnectTimeout=15 "$ASF_VM_TARGET" list >/dev/null 2>&1; then
    asf_ok "${ASF_SLOT_TAG}the service's ssh login reaches the runner ($ASF_VM_TARGET)"
  else
    asf_warn "${ASF_SLOT_TAG}ssh -F $ASF_SSH_CONFIG $ASF_VM_TARGET list failed: see the README, troubleshooting"
    todo "make 'ssh -F $ASF_SSH_CONFIG $ASF_VM_TARGET list' succeed (README, troubleshooting)"
  fi
}

step_vm() {
  local st stage log ver
  step "Lima VM '$ASF_VM_NAME' from vm/lima.yaml, provisioned"
  record_slots
  if ! asf_have_lima; then
    asf_skip "Lima is not installed"
    if [ -n "$claude_version_arg" ]; then
      # Recorded so the config can be written and checked; the VM probe fails until it exists.
      asf_state_set claude-version "$claude_version_arg"
      asf_ok "harness version $claude_version_arg recorded (not installed: no VM)"
    fi
    todo "install Lima >= 1.0 (macOS: brew install lima; Linux: see the README) and run setup again; until then no run can start"
    return 0
  fi
  st="$(asf_vm_status)"
  if [ -z "$st" ]; then
    log="$ASF_RUN_DIR/limactl-create.log"
    asf_say "   creating the VM (downloads an Ubuntu image the first time; a few minutes)"
    limactl create --tty=false --name="$ASF_VM_NAME" "$ASF_CORE_DIR/vm/lima.yaml" >"$log" 2>&1 || {
      tail -n 20 "$log" >&2
      asf_die "limactl create failed (log: $log)"
    }
  fi
  asf_vm_start
  asf_ok "VM running"

  ver="$(claude_version)"
  if [ -n "$(asf_state_get provisioned)" ] && [ "$(asf_state_get provisioned)" = "${ver:-x}" ] && ! redoing vm &&
    [ -z "$claude_version_arg" ]; then
    asf_ok "provisioned (claude $ver)"
  else
    stage="$work_dir/provision"
    vm_stage "$stage" "$ver"
    log="$ASF_RUN_DIR/provision.log"
    asf_say "   provisioning (users, runner, sshd, nftables, claude ${ver:-latest}); log: $log"
    vm_provision_run "$stage" "$log"
    ver=$provisioned_ver
    if [ -n "$(asf_state_get claude-version)" ] && [ "$(asf_state_get claude-version)" != "$ver" ]; then
      todo "change runners.default.harness.version to \"$ver\" in the control repo's .factory/factory.yaml (a human-merged pull request); runs refuse until it matches"
    fi
    asf_state_set claude-version "$ver"
    asf_state_set provisioned "$ver"
    asf_ok "provisioned; claude $ver pinned at /opt/asf/harness/$ver/bin/claude"
  fi

  vm_known_host
  note_old_ssh_include
  vm_check_login
  asf_vm_each_slot step_vm_slot
}

# Decision 93: slot k's VM, built exactly like slot 1's: the same vm/lima.yaml, the same
# provisioning (runner, firewall, sudoers, one run user asf-run) at slot 1's claude version, with
# its own asf-ctl key. Each part is done only when missing, so a rerun converges.
step_vm_slot() {
  local st stage log ver new_key=0
  asf_say "   slot $ASF_VM_SLOT: Lima VM '$ASF_VM_NAME'"
  st="$(asf_vm_status)"
  if [ -z "$st" ]; then
    log="$ASF_RUN_DIR/limactl-create$ASF_SLOT_SFX.log"
    asf_say "   creating the VM '$ASF_VM_NAME' (a few minutes)"
    limactl create --tty=false --name="$ASF_VM_NAME" "$ASF_CORE_DIR/vm/lima.yaml" >"$log" 2>&1 || {
      tail -n 20 "$log" >&2
      asf_die "${ASF_SLOT_TAG}limactl create failed (log: $log)"
    }
  fi
  asf_vm_start
  asf_ok "${ASF_SLOT_TAG}VM running"
  # The service's runner key for this VM (asf-ctl): it can only run the runner.
  if [ ! -f "$ASF_VM_KEY" ]; then
    ssh-keygen -q -t ed25519 -N '' -C asf-ctl -f "$ASF_VM_KEY" >/dev/null
    asf_ok "${ASF_SLOT_TAG}VM runner key created ($ASF_VM_KEY)"
    new_key=1
  fi
  chmod 0600 "$ASF_VM_KEY"
  # One harness version for every slot (service.yaml names one harnessBinaryPath): slot 1's.
  ver="$(asf_state_get claude-version)"
  if [ -z "$ver" ]; then
    asf_skip "${ASF_SLOT_TAG}not provisioned: slot 1 has no claude version yet"
    todo "provision slot 1's VM, then run setup again for slot $ASF_VM_SLOT"
    return 0
  fi
  if [ "$(asf_state_get "provisioned$ASF_SLOT_SFX")" = "$ver" ] && [ "$new_key" = 0 ] && ! redoing vm; then
    asf_ok "${ASF_SLOT_TAG}provisioned (claude $ver)"
  else
    stage="$work_dir/provision$ASF_SLOT_SFX"
    vm_stage "$stage" "$ver"
    log="$ASF_RUN_DIR/provision$ASF_SLOT_SFX.log"
    asf_say "   ${ASF_SLOT_TAG}provisioning (users, runner, sshd, nftables, claude $ver); log: $log"
    vm_provision_run "$stage" "$log"
    if [ "$provisioned_ver" != "$ver" ]; then
      asf_die "${ASF_SLOT_TAG}provisioning installed claude $provisioned_ver, but slot 1 runs $ver (log: $log)"
    fi
    asf_state_set "provisioned$ASF_SLOT_SFX" "$ver"
    asf_ok "${ASF_SLOT_TAG}provisioned; claude $ver pinned at /opt/asf/harness/$ver/bin/claude"
  fi
  vm_known_host
  vm_check_login
}

# ---- 3. Postgres ----

step_postgres() {
  step "Private Postgres (unix socket only), migrated"
  asf_pg_start
  asf_ok "running on $ASF_PG_SOCKET_DIR (no TCP listener)"
  asf_pg_migrate
  asf_ok "database '$ASF_PG_DB' migrated; service role '$ASF_PG_SERVICE_ROLE' is a member of asf_service"
}

# ---- 4. GitHub App ----

# AU-11 (#2): checks and copies the key; on a bad path it warns and fails (the caller asks again or
# stops) instead of ending setup. The key is checked without printing it.
try_app_key() { # source path → 0 when copied
  local src
  src="$(clean_path "$1")"
  if [ -z "$src" ] || [ ! -f "$src" ]; then
    asf_warn "no file at ${src:-(nothing)}"
    return 1
  fi
  if ! grep -Eq '^-----BEGIN (RSA )?PRIVATE KEY-----$' "$src"; then
    asf_warn "$src is not a PEM private key"
    return 1
  fi
  asf_write_private "$ASF_APP_KEY" <"$src"
  asf_state_set app-key-path "$ASF_APP_KEY"
  asf_ok "App key copied to $ASF_APP_KEY (0600)"
}

store_app_key() { # source path (from the environment: a bad one ends setup, as before)
  try_app_key "$1" || asf_die "ASF_GITHUB_APP_KEY: no PEM private key at $(clean_path "$1")"
}

step_github() {
  local login id app client key
  step "GitHub App (permissions of plan §11)"
  # Environment values (CI, scripted runs) count in both modes.
  if [ -n "${ASF_OWNER_LOGIN:-}" ]; then
    [[ $ASF_OWNER_LOGIN =~ $LOGIN_RE && ${ASF_OWNER_ID:-} =~ ^[1-9][0-9]{0,18}$ ]] || asf_die "ASF_OWNER_LOGIN/ASF_OWNER_ID are malformed"
    asf_state_set owner-login "$ASF_OWNER_LOGIN"
    asf_state_set owner-id "$ASF_OWNER_ID"
  fi
  if [ -n "${ASF_GITHUB_APP_ID:-}" ]; then
    [[ $ASF_GITHUB_APP_ID =~ ^[1-9][0-9]{0,11}$ && ${ASF_GITHUB_CLIENT_ID:-} =~ ^[A-Za-z0-9._-]{1,64}$ ]] ||
      asf_die "ASF_GITHUB_APP_ID/ASF_GITHUB_CLIENT_ID are malformed"
    [ -n "${ASF_GITHUB_APP_KEY:-}" ] || asf_die "ASF_GITHUB_APP_KEY (the key file path) is required with ASF_GITHUB_APP_ID"
    asf_state_set app-id "$ASF_GITHUB_APP_ID"
    asf_state_set client-id "$ASF_GITHUB_CLIENT_ID"
    store_app_key "$ASF_GITHUB_APP_KEY"
  fi
  if [ -n "${ASF_IDENTITY_CLIENT_ID:-}" ]; then
    [[ $ASF_IDENTITY_CLIENT_ID =~ ^[A-Za-z0-9._-]{1,64}$ ]] || asf_die "ASF_IDENTITY_CLIENT_ID is malformed"
    case "${ASF_IDENTITY_CLIENT_KIND:-github-app}" in
      github-app | oauth-app) ;;
      *) asf_die "ASF_IDENTITY_CLIENT_KIND is github-app or oauth-app" ;;
    esac
    asf_state_set identity-client-id "$ASF_IDENTITY_CLIENT_ID"
    asf_state_set identity-client-kind "${ASF_IDENTITY_CLIENT_KIND:-github-app}"
  fi

  if [ "$no_github" = 0 ]; then
    login="$(gh api user --jq .login)"
    id="$(gh api user --jq .id)"
    [[ $login =~ $LOGIN_RE && $id =~ ^[1-9][0-9]{0,18}$ ]] || asf_die "gh api user returned an unexpected login or ID"
    asf_state_set owner-login "$login"
    asf_state_set owner-id "$id"
    asf_ok "owner: $login (ID $id)"
  elif [ -n "$(asf_state_get owner-login)" ]; then
    asf_ok "owner: $(asf_state_get owner-login) (ID $(asf_state_get owner-id))"
  else
    asf_skip "owner login (--no-github; set ASF_OWNER_LOGIN and ASF_OWNER_ID)"
    todo "record the owner: run setup without --no-github (or with ASF_OWNER_LOGIN and ASF_OWNER_ID)"
  fi

  if redoing github; then
    # --redo github starts over: the saved values are offered as defaults, the page opens again.
    rm -f "$ASF_STATE_DIR/app-page-opened" "$ASF_STATE_DIR/identity-page-opened"
  fi
  app="$(asf_state_get app-id)"
  client="$(asf_state_get client-id)"
  key="$(asf_state_get app-key-path)"
  if [ -n "$app" ] && [ -n "$client" ] && [ -n "$key" ] && [ -f "$key" ] && ! redoing github; then
    asf_ok "App $app (client ID $client), key $key"
    step_identity_app
    return 0
  fi
  if [ "$no_github" = 1 ]; then
    asf_skip "the GitHub App (--no-github)"
    todo "create the GitHub App: run setup without --no-github"
    step_identity_app
    return 0
  fi
  if [ "$interactive" = 0 ]; then
    asf_skip "the GitHub App needs a terminal"
    todo "create the GitHub App: run setup in a terminal"
    step_identity_app
    return 0
  fi
  local url
  url="$(head -n 1 "$ASF_CORE_DIR/github/app-url.txt")"
  # AU-11 (#2): once an App ID is saved (or the page was opened), the App exists: never invite a
  # second one. Only what is still missing is asked.
  if { [ -n "$app" ] || [ -n "$(asf_state_get app-page-opened)" ]; } && ! redoing github; then
    if [ -n "$app" ]; then
      asf_say "   Using App $app; setup --redo github starts over. Still needed: $(app_missing "$client" "$key")."
    else
      asf_say "   The new-App page was opened on $(asf_state_get app-page-opened); if you created the App, its"
      asf_say "   settings page shows the App ID and Client ID (setup --redo github opens the page again)."
    fi
  else
    cat <<EOF
   Create the factory's GitHub App. The page opens with these permissions filled in:
     Contents, Pull requests, Issues, Commit statuses: read and write. Checks, Metadata: read.
     (Issues: local mode files each request as an issue in your tracker repo, and an app set to
     ask on its own issues needs it there. Install the App on selected repositories only.)
     Administration, Workflows, Secrets, Actions: none. Webhook: inactive.
   On the page:
     1. Type a name (App names are global, e.g. "asf-$(asf_state_get owner-login)").
     2. Leave "Enable Device Flow" UNticked: nobody signs in with this App (its user token could
        approve and merge as you). Sign-in uses a separate identity App, next.
     3. "Only on this account". Create the App.
     4. Note the App ID and the Client ID. "Generate a private key" downloads a .pem file.
     5. "Install App" → only select repositories → the repos the factory will work on.
   URL: $url
EOF
    open_url "$url"
    asf_state_set app-page-opened "$(date -u +%Y-%m-%d)"
  fi
  # AU-11 (#2): each value is kept as soon as it is valid, so a rerun asks only for what is missing.
  if [ -z "$app" ] || redoing github; then
    app="$(ask_valid "App ID" "$app" '^[1-9][0-9]{0,11}$' 'an App ID (a number)')" || asf_die "an App ID is a number"
    asf_state_set app-id "$app"
  fi
  if [ -z "$client" ] || redoing github; then
    client="$(ask_valid "Client ID" "$client" '^[A-Za-z0-9._-]{1,64}$' 'a client ID')" || asf_die "that is not a client ID"
    asf_state_set client-id "$client"
  fi
  if [ -z "$key" ] || [ ! -f "$key" ] || redoing github; then
    local tries=0 typed
    while :; do
      typed="$(ask "Path of the downloaded .pem key (drag the file here)" "")"
      if try_app_key "$typed"; then break; fi
      tries=$((tries + 1))
      if [ "$tries" -ge "$ASK_TRIES" ]; then
        todo "copy in the App's private key: run setup again (App $app and client ID $client are kept)"
        step_identity_app
        return 0
      fi
      asf_say "   Try again ($((ASK_TRIES - tries)) left): the .pem file GitHub downloaded (\"Generate a private key\")."
    done
    todo "delete the downloaded key file ($(clean_path "$typed")); the factory uses its own copy"
  fi
  asf_ok "App $app (client ID $client)"
  step_identity_app
}

app_missing() { # client, key → what of the factory App setup still lacks
  local m=()
  [ -n "$1" ] || m+=("the Client ID")
  if [ -z "$2" ] || [ ! -f "$2" ]; then m+=("the .pem key"); fi
  printf '%s' "${m[*]:-nothing}" | sed 's/ the / and the /g'
}

# The identity-only App (review M1): `factory accept` signs in with it to prove who you are. It
# has no permissions, so its token can call GET /user and nothing else: it cannot approve, merge
# or push. It is never installed and needs no key.
step_identity_app() {
  local factory_client ident url
  factory_client="$(asf_state_get client-id)"
  ident="$(asf_state_get identity-client-id)"
  if [ -n "$ident" ] && ! redoing github; then
    [ "$ident" != "$factory_client" ] || asf_die "the identity App must not be the factory App: run setup --redo github"
    asf_ok "identity App (client ID $ident, $(asf_state_get identity-client-kind))"
    return 0
  fi
  if [ "$no_github" = 1 ] || [ "$interactive" = 0 ]; then
    asf_skip "the identity App (sign-in for factory accept) needs a terminal and GitHub"
    todo "create the identity App: run setup in a terminal (or set ASF_IDENTITY_CLIENT_ID)"
    return 0
  fi
  url="$(head -n 1 "$ASF_CORE_DIR/github/identity-app-url.txt")$(callback_url_params)"
  if [ -n "$(asf_state_get identity-page-opened)" ] && ! redoing github; then
    # AU-11 (#2): the page was opened before: never invite a second sign-in App.
    asf_say "   The sign-in App page was opened on $(asf_state_get identity-page-opened); enter that App's Client ID"
    asf_say "   (its settings page shows it; setup --redo github opens the page again)."
  else
    cat <<EOF
   Create a second GitHub App, for sign-in only. The page opens with NO permissions; keep it so.
     1. Type a name (e.g. "asf-signin-$(asf_state_get owner-login)").
     2. Tick "Enable Device Flow" and keep "Expire user authorization tokens" ticked.
     3. Keep the callback URLs filled in ($OAUTH_CALLBACKS): your agent's
        sign-in to the MCP door returns there (plan-v0.3 §3.6).
     4. Leave every permission at "No access". Webhook: inactive. "Only on this account".
     5. Create it and note its Client ID. Do not install it anywhere; it needs no private key.
   URL: $url
EOF
    open_url "$url"
    asf_state_set identity-page-opened "$(date -u +%Y-%m-%d)"
  fi
  local tries=0
  while :; do
    ident="$(ask_valid "Identity App Client ID" "" '^[A-Za-z0-9._-]{1,64}$' 'a client ID')" || {
      todo "enter the sign-in App's Client ID: run setup again"
      return 0
    }
    [ "$ident" = "$factory_client" ] || break
    tries=$((tries + 1))
    asf_warn "that is the factory App's client ID; the identity App is a second App"
    if [ "$tries" -ge "$ASK_TRIES" ]; then
      todo "enter the sign-in App's Client ID (not the factory App's): run setup again"
      return 0
    fi
  done
  asf_state_set identity-client-id "$ident"
  asf_state_set identity-client-kind github-app
  # The page above carried the callback URLs, so the OAuth step need not ask for them.
  asf_state_set oauth-callbacks "$(date -u +%Y-%m-%d)"
  asf_ok "identity App (client ID $ident)"
}

callback_url_params() { # the callback URLs as query parameters of GitHub's new-App page
  local u
  for u in $OAUTH_CALLBACKS; do
    printf '&callback_urls%%5B%%5D=%s' "$(printf '%s' "$u" | sed -e 's#:#%3A#g' -e 's#/#%2F#g')"
  done
}

# ---- 5. the MCP door's sign-in (plan-v0.3 §3.6) ----

# The door is a resource server only: it names an authorization server in its protected-resource
# metadata and checks each bearer with GET /user (the identity App's tokens only, owner ID). The
# client is the identity App, never the factory App: an agent holds the bearer, and a factory-App
# user token would carry the App's write permissions (review M1). Nothing here holds a secret.
oauth_issuer() {
  local v
  v="$(asf_state_get oauth-issuer)"
  printf '%s\n' "${v:-$DEFAULT_OAUTH_ISSUER}"
}

oauth_client() {
  local v
  v="$(asf_state_get oauth-client-id)"
  printf '%s\n' "${v:-$(asf_state_get identity-client-id)}"
}

oauth_mode() {
  local v
  v="$(asf_state_get mcp-auth-mode)"
  printf '%s\n' "${v:-direct}"
}

step_oauth() {
  local issuer client mode u
  step "MCP door sign-in (OAuth through the identity App; --no-oauth skips it)"
  if redoing oauth; then
    rm -f "$ASF_STATE_DIR/oauth-issuer" "$ASF_STATE_DIR/oauth-client-id" "$ASF_STATE_DIR/mcp-auth-mode" \
      "$ASF_STATE_DIR/oauth-callbacks"
  fi
  if [ -n "${ASF_OAUTH_ISSUER:-}" ]; then
    [[ $ASF_OAUTH_ISSUER =~ $OAUTH_ISSUER_RE ]] || asf_die "ASF_OAUTH_ISSUER must be an https URL (or a loopback http URL for a test server)"
    asf_state_set oauth-issuer "$ASF_OAUTH_ISSUER"
  fi
  if [ -n "${ASF_OAUTH_CLIENT_ID:-}" ]; then
    [[ $ASF_OAUTH_CLIENT_ID =~ $CLIENT_ID_RE ]] || asf_die "ASF_OAUTH_CLIENT_ID is malformed"
    asf_state_set oauth-client-id "$ASF_OAUTH_CLIENT_ID"
  fi
  if [ -n "${ASF_MCP_AUTH_MODE:-}" ]; then
    case "$ASF_MCP_AUTH_MODE" in direct | proxy) ;; *) asf_die "ASF_MCP_AUTH_MODE is direct or proxy" ;; esac
    asf_state_set mcp-auth-mode "$ASF_MCP_AUTH_MODE"
  fi
  if [ "$no_oauth" = 1 ]; then
    asf_skip "--no-oauth: service.yaml gets no oauth, so the MCP door takes run tokens only and no agent can sign in"
    return 0
  fi
  issuer="$(oauth_issuer)"
  client="$(oauth_client)"
  mode="$(oauth_mode)"
  if [ -z "$client" ]; then
    asf_skip "no client ID yet: the identity App comes first (step 4)"
    todo "the MCP door's sign-in needs the identity App: run setup in a terminal (or set ASF_IDENTITY_CLIENT_ID)"
    return 0
  fi
  [ "$client" != "$(asf_state_get client-id)" ] ||
    asf_die "the MCP door's client must not be the factory App (its user tokens can approve and merge): run setup --redo oauth"
  asf_ok "issuer $issuer, client ID $client, mode $mode"
  if [ "$mode" = proxy ]; then
    asf_warn "mode proxy is spike S3-2's fallback: it is not built yet, so the MCP door refuses to start with it"
    todo "set ASF_MCP_AUTH_MODE=direct and run setup --redo oauth, unless the proxy fallback has been built"
  fi
  if [ "$issuer" != "$DEFAULT_OAUTH_ISSUER" ]; then
    asf_ok "a non-GitHub issuer: its client and callback are that server's (a test authorization server)"
  elif [ -n "$(asf_state_get oauth-callbacks)" ]; then
    asf_ok "the identity App's callback URLs were set on $(asf_state_get oauth-callbacks)"
  elif [ "$interactive" = 1 ] && [ "$no_github" = 0 ] && [ "$assume_yes" = 0 ]; then
    # Asked even with a terminal only, never assumed by --yes: GitHub cannot be asked for them.
    cat <<EOF
   Your agent signs in to the MCP door through the identity App, so that App needs callback URLs.
   On GitHub: Settings → Developer settings → GitHub Apps → the sign-in App → Edit → General:
     add these callback URLs (GitHub lets a loopback callback take any port):
EOF
    for u in $OAUTH_CALLBACKS; do printf '       %s\n' "$u"; done
    asf_say "     Keep \"Enable Device Flow\" ticked and every permission at \"No access\". Save."
    if [ "$(identity_kind)" = oauth-app ]; then
      asf_say "     (An OAuth App has one \"Authorization callback URL\": use http://127.0.0.1/callback.)"
    fi
    if confirm "Are the callback URLs saved on the identity App?"; then
      asf_state_set oauth-callbacks "$(date -u +%Y-%m-%d)"
      asf_ok "callback URLs confirmed"
    else
      todo "add the callback URLs to the identity App, then run setup --redo oauth"
    fi
  else
    todo "add the callback URLs ($OAUTH_CALLBACKS) to the identity App on GitHub, then run setup --redo oauth"
  fi
  asf_say "   Your agent's MCP server: http://127.0.0.1:$(asf_mcp_port)/mcp (sign in once; README §5.3)."
}

# ---- 6. claude login ----

step_login() {
  step "claude login for the run user (in the VM)"
  login_slot1
  asf_vm_each_slot login_slot
}

login_slot1() {
  if ! asf_have_lima || [ "$(asf_vm_status)" != Running ]; then
    asf_skip "no VM"
    todo "sign in to claude in the VM once it exists: limactl shell $ASF_VM_NAME sudo -iu asf-run claude"
    return 0
  fi
  # Only the file's presence is checked; nobody opens it (S0 question 3 names the login files).
  if limactl shell --workdir / "$ASF_VM_NAME" sudo test -f /home/asf-run/.claude/.credentials.json; then
    asf_ok "the run user has a claude login"
    return 0
  fi
  asf_say "   Sign in as the run user, check /status (your plan), then exit:"
  asf_say "     limactl shell $ASF_VM_NAME sudo -iu asf-run claude"
  if [ "$interactive" = 1 ]; then
    ask "Press Enter when you have signed in (or type skip)" "" >/dev/null
    if limactl shell --workdir / "$ASF_VM_NAME" sudo test -f /home/asf-run/.claude/.credentials.json; then
      asf_ok "the run user has a claude login"
      return 0
    fi
  fi
  todo "sign in: limactl shell $ASF_VM_NAME sudo -iu asf-run claude"
}

# Decision 93: slot k's run user needs a login too. Setup only checks the file's presence and lists
# the two commands; the owner runs them.
login_slot() {
  local k=$ASF_VM_SLOT poc
  poc="scripts/poc.sh$(asf_instance_flag)"
  if asf_have_lima && [ "$(asf_vm_status)" = Running ] && asf_run_user_has_login; then
    asf_ok "${ASF_SLOT_TAG}the run user has a claude login"
    return 0
  fi
  todo "give slot $k ($ASF_VM_NAME) a claude login: $poc copy-login $k (copies slot 1's), or $poc login $k (sign in there)"
}

# ---- 7. extra usage ----

step_extra_usage() {
  local d
  step "Extra usage is off on your Claude plan"
  d="$(asf_state_get extra-usage-off)"
  if [ -n "$d" ] && ! redoing extra-usage; then
    asf_ok "confirmed on $d"
    return 0
  fi
  if [ "$interactive" = 0 ] || [ "$assume_yes" = 1 ]; then
    # Never confirmed on the owner's behalf, not even with --yes: no run starts until it is.
    asf_skip "needs your own confirmation in a terminal"
    todo "confirm that extra usage is off: run setup in a terminal (no run starts until then)"
    return 0
  fi
  asf_say "   Runs use your own plan (route 'seat'). Check claude.ai → Settings → Usage: extra usage must be off,"
  asf_say "   so a run that hits the plan limit stops instead of spending money."
  if [ "$(ask "Type 'off' to confirm extra usage is off" "")" = off ]; then
    d="$(date -u +%Y-%m-%d)"
    asf_state_set extra-usage-off "$d"
    asf_ok "confirmed on $d"
  else
    todo "confirm that extra usage is off: run setup --redo extra-usage"
  fi
}

# ---- 8. Slack ----

slack_call() { # method, token, then curl --data-urlencode args; prints the reply
  local method=$1 token=$2
  shift 2
  # The token goes to curl on stdin as a config line, never in its argv.
  printf 'header = "Authorization: Bearer %s"\n' "$token" |
    curl -sS --max-time 20 -K - "$@" "https://slack.com/api/$method"
}

step_slack() {
  local bot app user team channel out
  step "Slack door (about 5 minutes; --no-slack skips it)"
  if [ "$no_slack" = 1 ]; then
    asf_skip "--no-slack"
    return 0
  fi
  if [ -f "$ASF_SLACK_YAML" ] && ! redoing slack; then
    if out="$(asf_js slack-config "$ASF_SLACK_YAML")"; then
      asf_ok "configured ($ASF_SLACK_YAML)"
    else
      asf_warn "$ASF_SLACK_YAML: $out"
      todo "fix the Slack config: run setup --redo slack"
    fi
    return 0
  fi
  if [ "$interactive" = 0 ]; then
    asf_skip "needs a terminal (optional; the CLI does everything)"
    return 0
  fi
  command -v curl >/dev/null 2>&1 || asf_die "curl is required for the Slack step (or use --no-slack)"
  if ! confirm "Set up the Slack door now?"; then
    asf_skip "not now (run setup --redo slack later)"
    return 0
  fi
  cat <<EOF
   1. Slack → "Create New App" → "From an app manifest" → your workspace → paste:
------------------------------------------------------------------------
$(cat "$ASF_CORE_DIR/slack/manifest.yaml")
------------------------------------------------------------------------
   2. "Install to Workspace". Copy the Bot User OAuth Token (xoxb-…).
   3. Basic Information → App-Level Tokens → generate one with the scope connections:write (xapp-…).
   4. Your member ID: your Slack profile → ⋮ → "Copy member ID" (U…).
EOF
  read -r -s -p "   Bot token (xoxb-…, not shown): " bot <&3
  echo
  [[ $bot =~ ^xoxb-[A-Za-z0-9-]{10,250}$ ]] || asf_die "that is not a bot token"
  read -r -s -p "   App-level token (xapp-…, not shown): " app <&3
  echo
  [[ $app =~ ^xapp-[A-Za-z0-9-]{10,250}$ ]] || asf_die "that is not an app-level token"
  user="$(ask "Your member ID" "")"
  [[ $user =~ ^[UW][A-Z0-9]{2,20}$ ]] || asf_die "that is not a Slack member ID"

  out="$(slack_call auth.test "$bot" | asf_js slack-field team_id)" || asf_die "Slack refused the bot token ($out)"
  team="$out"
  printf '%s\n' "# Written by core/scripts/poc-setup.sh. Read only by the Slack door (0600)." \
    "# Rotate: create new tokens in Slack, then run setup --redo slack." \
    "workspaceId: $team" "userId: $user" "botToken: $bot" "appToken: $app" | asf_write_private "$ASF_SLACK_YAML"
  asf_ok "wrote $ASF_SLACK_YAML (0600), workspace $team"
  out="$(asf_js slack-config "$ASF_SLACK_YAML")" || asf_die "the Slack door refuses $ASF_SLACK_YAML: $out"

  if channel="$(slack_call conversations.open "$bot" --data-urlencode "users=$user" | asf_js slack-field channel.id)" &&
    out="$(slack_call chat.postMessage "$bot" --data-urlencode "channel=$channel" \
      --data-urlencode "text=Factory setup: this DM is the factory's Slack door. Start it with factory up." |
      asf_js slack-field ts)"; then
    asf_ok "test message sent to your DM"
  else
    asf_warn "the test message failed (${out:-$channel}); check the app's scopes and that it is installed"
    todo "check the Slack app (README, troubleshooting), then run setup --redo slack"
  fi
  unset bot app
}

# ---- 9. telemetry (plan-v0.4 3.1 step 9) ----

# Builds the two files in the work folder, checks them with the exporter's own code and one empty
# request, and only then saves them. The keys stay in shell variables: printf is a builtin and
# base64 reads stdin, so neither key is ever a process argument.
save_telemetry() { # host, public key, secret key
  local ep="$work_dir/otlp-endpoint" hd="$work_dir/otlp-headers" out code=0
  printf '%s/api/public/otel\n' "${1%/}" | asf_write_private "$ep"
  printf 'Authorization=Basic%%20%s,x-langfuse-ingestion-version=4\n' \
    "$(printf '%s:%s' "$2" "$3" | base64 | tr -d '\n')" | asf_write_private "$hd"
  out="$(asf_js otlp-check "$ep" "$hd" probe)" || code=$?
  case "$code:$out" in
    0:ok) asf_ok "the endpoint accepted an empty request with this key (no span was sent)" ;;
    4:"status 401" | 4:"status 403")
      rm -f "$ep" "$hd"
      asf_warn "Langfuse refused the key (${out#status }): nothing saved, export stays $(asf_otlp_state)"
      todo "check the project's API keys in Langfuse, then run setup --redo telemetry"
      return 0
      ;;
    4:"status 404")
      rm -f "$ep" "$hd"
      asf_warn "no OTLP endpoint at that host (404): nothing saved, export stays $(asf_otlp_state)"
      todo "check the Langfuse host, then run setup --redo telemetry"
      return 0
      ;;
    4:"status network" | 4:"status timeout")
      asf_warn "the endpoint did not answer (${out#status }): saved anyway; the exporter retries and factory status shows the backlog"
      todo "check the Langfuse host and that factory status shows export on with no growing backlog (or run setup --redo telemetry)"
      ;;
    4:*)
      asf_warn "the endpoint answered an empty request with ${out#status }: saved anyway; the exporter retries and factory status shows the backlog"
      todo "check that factory status shows export on with no growing backlog (or run setup --redo telemetry)"
      ;;
    *)
      rm -f "$ep" "$hd"
      asf_die "the endpoint or key is refused: ${out#config }"
      ;;
  esac
  asf_write_private "$ASF_OTLP_ENDPOINT" <"$ep"
  asf_write_private "$ASF_OTLP_HEADERS" <"$hd"
  rm -f "$ep" "$hd"
  asf_ok "saved $ASF_OTLP_ENDPOINT and $ASF_OTLP_HEADERS (0600, on this machine only; never shown)"
  asf_say "   The service reads them when it starts: scripts/poc.sh restart (then factory status: export on)."
}

step_telemetry() {
  local state out='' host a pk='' sk='' key_file
  step "Telemetry: traces to your Langfuse project (optional; --no-telemetry skips it)"
  state="$(asf_otlp_state)"
  if [ "$no_telemetry" = 1 ]; then
    if [ "$state" = off ]; then
      asf_skip "--no-telemetry: export stays off"
    else
      asf_skip "--no-telemetry: the files saved earlier stay, so export stays $state (setup --redo telemetry can turn it off)"
    fi
    return 0
  fi
  if [ "$state" != off ] && ! redoing telemetry; then
    if [ "$state" = on ] && out="$(asf_js otlp-check "$ASF_OTLP_ENDPOINT" "$ASF_OTLP_HEADERS")"; then
      asf_ok "export on: endpoint and key saved in $ASF_CONFIG_DIR (0600, never shown)"
    else
      asf_warn "the saved endpoint or key is refused: ${out:-not two 0600 files of yours}"
      todo "fix telemetry: run setup --redo telemetry (the service does not start until then)"
    fi
    return 0
  fi
  key_file="${ASF_LANGFUSE_KEY_FILE:-}"
  host="${ASF_LANGFUSE_HOST:-$DEFAULT_LANGFUSE_HOST}"
  if [ -n "$key_file" ]; then
    [ -f "$key_file" ] || asf_die "ASF_LANGFUSE_KEY_FILE is not a file"
    { IFS= read -r pk || true; IFS= read -r sk || true; } <"$key_file"
  elif [ "$interactive" = 1 ]; then
    if ! confirm "Send traces (fixed fields only, never text) to your Langfuse project?"; then
      if [ "$state" != off ] && confirm "Turn export off (deletes the saved endpoint and key)?"; then
        rm -f "$ASF_OTLP_ENDPOINT" "$ASF_OTLP_HEADERS"
        asf_ok "export off: endpoint and key deleted (restart the service: scripts/poc.sh restart)"
      else
        asf_skip "not now: export stays $state (run setup --redo telemetry later)"
      fi
      return 0
    fi
    asf_say "   In Langfuse (Cloud Hobby, EU region): your organisation → a project for the factory →"
    asf_say "   Settings → API Keys → \"Create new API keys\". Keep the page open for the two keys."
    asf_say "   Langfuse keeps traces until you delete them: Hobby has no retention setting (README §6.1)."
    read -r -s -p "   Langfuse host [$host] (not shown): " a <&3 || a=''
    echo
    host="${a:-$host}"
    read -r -s -p "   Public key (pk-lf-…, not shown): " pk <&3 || pk=''
    echo
    read -r -s -p "   Secret key (sk-lf-…, not shown): " sk <&3 || sk=''
    echo
  else
    asf_skip "needs a terminal or ASF_LANGFUSE_KEY_FILE (optional): export stays $state"
    return 0
  fi
  [[ $host =~ $LANGFUSE_HOST_RE ]] ||
    asf_die "the Langfuse host must be an https URL such as $DEFAULT_LANGFUSE_HOST (or a loopback http URL for a test endpoint)"
  [[ $pk =~ $LANGFUSE_PUBLIC_KEY_RE ]] || asf_die "that is not a Langfuse public key (pk-lf-…)"
  [[ $sk =~ $LANGFUSE_SECRET_KEY_RE ]] || asf_die "that is not a Langfuse secret key (sk-lf-…)"
  save_telemetry "$host" "$pk" "$sk"
  unset pk sk
}

# ---- 10. service config, user service, status ----

service_yaml_missing() { # sets `missing` to the values service.yaml still lacks
  missing=()
  [ -n "$(asf_state_get control-repo)" ] || missing+=("control repo (run --init-repo)")
  [ -n "$(asf_state_get owner-login)" ] && [ -n "$(asf_state_get owner-id)" ] || missing+=("owner")
  [ -n "$(asf_state_get app-id)" ] && [ -n "$(asf_state_get client-id)" ] && [ -n "$(asf_state_get app-key-path)" ] ||
    missing+=("GitHub App")
  [ -n "$(asf_state_get identity-client-id)" ] || missing+=("identity App (sign-in)")
  [ -n "$(asf_state_get claude-version)" ] || missing+=("harness version (VM step)")
}

identity_kind() { # github-app unless setup recorded oauth-app
  local k
  k="$(asf_state_get identity-client-kind)"
  printf '%s\n' "${k:-github-app}"
}

oauth_yaml() { # the oauth block of service.yaml, or nothing (--no-oauth, or no client yet)
  local client
  [ "$no_oauth" = 0 ] || return 0
  client="$(oauth_client)"
  [ -n "$client" ] || return 0
  cat <<EOF
# The MCP door's authorization server (plan-v0.3 §3.6): the door only names it and checks each
# bearer with GET /user; it issues nothing. mode: direct until spike S3-2 says otherwise.
oauth:
  issuer: "$(oauth_issuer)"
  clientId: "$client"
  mode: $(oauth_mode)
EOF
}

# AU-11: the daily run cap's one home is service.yaml. Prints the cap to write, or nothing (the
# service's default for its mode: 1000 local, 10 cloud). In order: ASF_DAILY_RUN_CAP; the line in
# service.yaml (yours: every rerun keeps it); the number an older setup kept in its state file
# (moved into service.yaml, then the file is deleted). An unmarked `dailyRunCap: 10` with no state
# file is the old setup's own default, not a choice: it is dropped, so local mode gets its default.
daily_run_cap_value() {
  local v='' line legacy
  legacy="$(asf_state_get daily-run-cap)"
  if [ -n "${ASF_DAILY_RUN_CAP:-}" ]; then
    v=$ASF_DAILY_RUN_CAP
  elif [ -f "$ASF_SERVICE_YAML" ] && line="$(grep -E '^dailyRunCap:' "$ASF_SERVICE_YAML" | head -n 1)" && [ -n "$line" ]; then
    v="$(printf '%s\n' "$line" | sed -E 's/^dailyRunCap:[[:space:]]*([0-9]+).*$/\1/')"
    case "$line" in
      *"# yours"*) ;;
      *) if [ -n "$legacy" ]; then v=$legacy; elif [ "$v" = 10 ]; then v=''; fi ;;
    esac
  elif [ -n "$legacy" ]; then
    v=$legacy
  fi
  if [ -n "$v" ] && ! daily_run_cap_ok "$v"; then
    asf_die "the daily run cap ($v, in $ASF_SERVICE_YAML or setup's state) must be a whole number from 0 to $MAX_DAILY_RUN_CAP"
  fi
  printf '%s' "$v"
}

render_service_yaml() { # prints service.yaml; call service_yaml_missing first
  local extra cap cap_line='' slots_lines='' k n
  extra="$(asf_state_get extra-usage-off)"
  cap="$(daily_run_cap_value)"
  if [ -n "$cap" ]; then
    cap_line="dailyRunCap: $cap # yours: setup keeps this line; delete it for the default (1000 local, 10 cloud)"$'\n'
  fi
  # Decision 93: slots 2 to n, each its VM's target and key (vm.sshConfigPath serves them all).
  # Nothing with one slot.
  n="$(asf_vm_slots)"
  if [ "$n" -gt 1 ]; then
    slots_lines="  slots:"$'\n'
    k=2
    while [ "$k" -le "$n" ]; do
      slots_lines="$slots_lines    - sshTarget: \"asf-ctl@$(asf_slot_vm_alias "$k")\""$'\n'"      sshKeyPath: \"$(asf_slot_vm_key "$k")\""$'\n'
      k=$((k + 1))
    done
  fi
  cat <<EOF
# Written by core/scripts/poc-setup.sh; run setup again to change it. It names files that hold
# secrets and never holds a secret itself (plan §3). Read only by the service.
controlRepo: "$(asf_state_get control-repo)"
owner:
  login: "$(asf_state_get owner-login)"
  id: $(asf_state_get owner-id)
githubApp:
  appId: $(asf_state_get app-id)
  clientId: "$(asf_state_get client-id)"
  privateKeyPath: "$(asf_state_get app-key-path)"
identityApp:
  clientId: "$(asf_state_get identity-client-id)"
  kind: "$(identity_kind)"
postgres:
  url: "$(asf_pg_url "$ASF_PG_SERVICE_ROLE")"
vm:
  sshTarget: "$ASF_VM_TARGET"
  sshKeyPath: "$ASF_VM_KEY"
  sshConfigPath: "$ASF_SSH_CONFIG"
${slots_lines}ports:
  api: $(asf_api_port)
  mcp: $(asf_mcp_port)
${cap_line}harnessBinaryPath: "/opt/asf/harness/$(asf_state_get claude-version)/bin/claude"
extraUsageOffConfirmedAt: $(if [ -n "$extra" ]; then printf '"%s"' "$extra"; else printf 'null'; fi)
apiTokenPath: "$ASF_API_TOKEN"
slackApiTokenPath: "$ASF_SLACK_API_TOKEN"
consoleApiTokenPath: "$ASF_CONSOLE_API_TOKEN"
EOF
  if [ "$ASF_INSTANCE" != default ]; then
    # AU-11 (#18): every file and folder of a named instance is its own (default: the built-in paths).
    cat <<EOF
slackTeamApiTokenPath: "$ASF_SLACK_TEAM_API_TOKEN"
mirrorRoot: "$ASF_MIRROR_DIR"
packCacheDir: "$ASF_DATA_DIR/packs"
EOF
  fi
  oauth_yaml
}

# The owner's hand-written top-level blocks of service.yaml, which setup writes none of and keeps
# on every rerun: `deploy:` (decision 80) and `run:` (draft decision 93, `run.maxLiveSteps`). Each
# is every line from its top-level key to the next top-level key (comments and blank lines inside
# it stay), in the file's order. Prints nothing when the file or the blocks are absent.
owner_service_blocks() {
  [ -f "$ASF_SERVICE_YAML" ] || return 0
  awk '/^(deploy|run):/{on=1; print; next} on && /^[^[:space:]#]/{on=0} on' "$ASF_SERVICE_YAML"
}

step_service_config() {
  local text out deploy
  step "Service config ($ASF_SERVICE_YAML)"
  service_yaml_missing
  if [ "${#missing[@]}" -gt 0 ]; then
    asf_skip "still missing: $(printf '%s; ' "${missing[@]}" | sed 's/; $//')"
    todo "finish the steps above; service.yaml is written once nothing is missing"
    return 0
  fi
  text="$(render_service_yaml)"
  deploy="$(owner_service_blocks)"
  if [ -n "$deploy" ]; then text="$text"$'\n'"$deploy"; fi
  if [ -f "$ASF_SERVICE_YAML" ] && [ "$(cat "$ASF_SERVICE_YAML")" = "$text" ]; then
    asf_ok "unchanged"
  else
    printf '%s\n' "$text" | asf_write_private "$ASF_SERVICE_YAML"
    asf_ok "written (0600)"
  fi
  # AU-11: the cap now lives in service.yaml alone; an older setup's copy goes.
  if [ -f "$ASF_STATE_DIR/daily-run-cap" ]; then
    rm -f "$ASF_STATE_DIR/daily-run-cap"
    asf_ok "the daily run cap now lives in service.yaml only (dailyRunCap); the old copy in setup's state is gone"
  fi
  if grep -Eq '^dailyRunCap:' "$ASF_SERVICE_YAML"; then
    asf_ok "daily run cap: $(daily_run_cap_value) (yours, in service.yaml)"
  else
    asf_ok "daily run cap: the service's default (1000 in local mode, 10 in a cloud install); set dailyRunCap in service.yaml to change it"
  fi
  if out="$(asf_js service-config "$ASF_SERVICE_YAML")"; then
    asf_ok "the service accepts it"
    if [ "$out" = "ok local" ]; then
      asf_ok "local mode (decision 80): the Lima VM, open egress, the seat route, your own repos only"
    elif [ "$out" = "ok no-deploy" ]; then
      asf_warn "no deploy block: this v0.6 service refuses to start without one (README §8.1)"
      todo "add the local block (docs/quickstart.md step 4), or the cloud deploy block (README §8.2)"
    fi
  else
    asf_warn "the service refuses it: $out"
    todo "fix service.yaml ($out)"
  fi
  # plan-ofs §7.2 (WP8b): an OFS install also gets host.yaml; a legacy install never does.
  if ofs_install; then step_host_config; fi
}

# plan-ofs §7.2 (WP8b): whether this install's factory is an OFS tree: host.yaml exists beside
# service.yaml (factory migrate --write, or an earlier setup wrote it), or --init-repo wrote an OFS
# tree (setup state `factory-format`: which host file this install binds, a binding answer). A
# legacy install has neither: setup then writes service.yaml alone, exactly as before.
ofs_install() {
  [ -f "$ASF_HOST_YAML" ] || [ "$(asf_state_get factory-format)" = ofs ]
}

# plan-ofs §7.2 (WP8b): prints host.yaml. The keys setup owns are split from the service.yaml setup
# renders (render_service_yaml, without the owner's deploy: and run: blocks) by the code factory
# migrate runs, so nothing that moved into code (dailyRunCap, extraUsageOffConfirmedAt) is in it.
# Every other key and secret binding of an existing host.yaml (trust.*, a credential's binding) is
# the owner's and kept. Call service_yaml_missing first.
render_host_yaml() {
  local src="$work_dir/host-source.yaml"
  render_service_yaml >"$src"
  asf_js host-yaml "$src" "$ASF_HOST_YAML" "${ASF_MCP_AUTH_MODE:-}"
}

step_host_config() {
  local text out
  step "Host config ($ASF_HOST_YAML)"
  if ! text="$(render_host_yaml)"; then
    asf_warn "host.yaml not written (the line above says why)"
    todo "fix $ASF_HOST_YAML (or what the line above names), then run setup again"
    return 0
  fi
  if [ -f "$ASF_HOST_YAML" ] && [ "$(cat "$ASF_HOST_YAML")" = "$text" ]; then
    asf_ok "unchanged"
  else
    printf '%s\n' "$text" | asf_write_private "$ASF_HOST_YAML"
    asf_ok "written (0600)"
  fi
  if out="$(asf_js host-config "$ASF_HOST_YAML")"; then
    asf_ok "the service accepts it (read at start once the applied factory is an OFS tree)"
  else
    asf_warn "the service refuses it: $out"
    todo "fix host.yaml ($out)"
  fi
}

step_user_service() {
  step "Start at login (user service: $(asf_unit_kind))"
  if asf_unit_installed; then
    asf_ok "installed (poc.sh uninstall-service removes it)"
    return 0
  fi
  local missing
  # Quickstart round 3: a user service installed before the deploy block exists only restarts a
  # service that refuses to start. Offered once the block is there.
  if missing="$(asf_deploy_missing)"; then
    asf_skip "not yet: $missing. Once it is there: scripts/poc.sh$(asf_instance_flag) install-service"
  elif [ "$interactive" = 1 ] && [ -f "$ASF_SERVICE_YAML" ] && confirm "Install a user service so the factory starts when you log in?"; then
    asf_install_service
  else
    asf_skip "not installed: start by hand with factory up (or run scripts/poc.sh install-service)"
  fi
}

step_status() {
  local code=0
  step "factory status"
  node "$ASF_CORE_DIR/packages/cli/dist/bin.js" --instance "$ASF_INSTANCE" status || code=$?
  if [ "$code" != 0 ]; then
    asf_say "   (the service is not running; start it with: $(factory_cmd) up)"
  fi
}

factory_cmd() { # how this instance's owner types `factory` (AU-11)
  if [ "$ASF_INSTANCE" = default ]; then printf 'factory\n'; else printf 'factory --instance %s\n' "$ASF_INSTANCE"; fi
}

summary() {
  local p
  printf '\n'
  if [ "${#pending[@]}" -eq 0 ]; then
    asf_say "Setup complete. Every day: $(factory_cmd) up; $(factory_cmd) status."
  else
    asf_say "Still to do:"
    for p in "${pending[@]}"; do printf '  - %s\n' "$p"; done
    asf_say "Run setup again after any of them; finished steps are skipped."
  fi
}

# ---- --init-repo ----

repo_slug_from_origin() { # path → owner/name of a github.com origin, or nothing
  local url
  url="$(git -C "$1" -c core.fsmonitor=false remote get-url origin 2>/dev/null || true)"
  printf '%s\n' "$url" | sed -E -n \
    -e 's#^(https://|ssh://git@|git@)github\.com[:/]([A-Za-z0-9-]+)/([A-Za-z0-9._-]+)$#\2/\3#p' |
    sed -E 's#\.git$##'
}

slug_from_url() { # https://github.com/<owner>/<name> → owner/name, or nothing
  printf '%s\n' "$1" | sed -E -n 's#^https://github\.com/([A-Za-z0-9-]+)/([A-Za-z0-9._-]+)/?$#\1/\2#p' |
    sed -E 's#\.git$##'
}

app_name_for() { # repo name → an app name (AppNameSchema)
  local n
  n="$(lower "$1" | sed -E 's/[^a-z0-9._-]+/-/g; s/^[^a-z0-9]+//' | cut -c1-63)"
  printf '%s\n' "${n:-app}"
}

g() { git -C "$repo_dir" -c core.fsmonitor=false -c core.hooksPath=/dev/null "$@"; }

blob_at() { # rev path → content on stdout (fails when absent)
  [ "$(g cat-file -t "$1:$2" 2>/dev/null)" = blob ] || return 1
  g cat-file blob "$1:$2"
}

stage_file() { # path, source file
  local sha
  sha="$(g hash-object -w -- "$2")"
  GIT_INDEX_FILE="$index" g update-index --add --cacheinfo "100644,$sha,$1"
  changed+=("$1")
}

factory_yaml() { # app name, owner login, harness version, session lane number, pack URL, pack ref[, pack folder]
  local pack_path_yaml=''
  # AU-11 (#4): a pack pinned from a folder of its repo (the factory's own packs/core).
  if [ -n "${7:-}" ]; then pack_path_yaml=", path: $7"; fi
  cat <<EOF
# The factory's configuration (plan §9). Written by core/scripts/poc-setup.sh --init-repo.
# Changes merge only by a human-reviewed pull request; the service reads them at the protected head.
apiVersion: asf.dev/v1alpha1
kind: Factory
metadata: { name: $(app_name_for "$2") }
spec:
  packs: { core: { git: "$5", ref: $6$pack_path_yaml } }
  policies: [local]
  runners:
    default:
      harness: { type: claude-code, version: "$3" }
      model: tier/coding-mid
      limits: { maxTurns: 60, timeoutMinutes: 45 }
  lanes:
    development: { triggers: [request], agent: core:implementer, intake: core:triage, maxOpenPRs: 2 }
    attended: { triggers: [session], maxOpenPRs: $4 }
  apps:
    $1: { repo: . }
EOF
}

policy_yaml() { # app name, pack URL[, autopilot 1]
  cat <<EOF
# The owner's policy (plan §9). Written by core/scripts/poc-setup.sh --init-repo.
apiVersion: asf.dev/v1alpha1
kind: Policy
metadata: { name: local }
spec:
  apps: { $1: { triggers: [request] } }
  mergeTiers: { approveMerge: { maxLines: 200, require: [factory/verify] } }
  ceilings: { maxTurns: 80, timeoutMinutes: 60, maxOpenPRs: $CEILING_MAX_OPEN_PRS, models: [tier/coding-mid] }
  dataBoundaries: { deny: [".env*", "secrets/**"] }
EOF
  # P-H1: the owner's yes to autopilot (guide 08). It relaxes no review: apps.<app>.reviews stays unset.
  if [ "${3:-0}" = 1 ]; then printf '  autopilot: true\n'; fi
  # One packs.allow line for a pack outside the official org (plan-v0.3 §13 call 5). A local line
  # replaces the built-in default (official packs only), so exactly that repo is allowed.
  case "$2" in
    "$OFFICIAL_PACK_PREFIX"*) ;;
    *) printf '  packs: { allow: ["%s"] }\n' "$2" ;;
  esac
}

# #4: whether origin has a vX.Y.Z tag that reaches commit $2 of checkout $1. Asked with
# ls-remote (a local tag may never have been pushed) and matched on the tag's commit. The service
# fetches a pinned commit by its SHA, so a release tag reaching it is enough: no branch has to.
# (The pin is then the SHA, not the tag, so it relies on GitHub serving that commit by SHA; the
# service's tag fallback only applies when the pin is the tag.)
origin_tag_reaches() { # checkout, commit
  local remote tag peeled tab=$'\t'
  # No prompt: a credential question would hang setup (the answer is "not reached" instead).
  remote="$(GIT_TERMINAL_PROMPT=0 git -C "$1" -c core.fsmonitor=false ls-remote --tags origin 2>/dev/null)" || return 1
  while IFS= read -r tag; do
    [[ $tag =~ $PACK_TAG_RE ]] || continue
    peeled="$(git -C "$1" -c core.fsmonitor=false rev-parse --verify -q "refs/tags/$tag^{commit}" 2>/dev/null)" ||
      continue
    if grep -qxF -e "$peeled${tab}refs/tags/$tag" -e "$peeled${tab}refs/tags/$tag^{}" <<<"$remote"; then
      return 0
    fi
  done < <(git -C "$1" -c core.fsmonitor=false tag --contains "$2" 2>/dev/null)
  return 1
}

# AU-11 (#4): the factory checkout setup runs from, as the core pack's source: its GitHub origin
# (https form), its packs/core folder, and the commit it runs: HEAD's vX.Y.Z tag when it has one,
# else HEAD when origin has it on a branch or under a release tag, else the newest commit of HEAD
# that origin has (the lock is made from what GitHub serves). Prints "url ref"; nothing when the
# checkout has no GitHub origin or no packs/core.
factory_checkout_pack() {
  local top slug ref tag base
  top="$(git -C "$ASF_CORE_DIR/.." -c core.fsmonitor=false rev-parse --show-toplevel 2>/dev/null)" || return 0
  [ -f "$top/$FACTORY_PACK_PATH/pack.yaml" ] || return 0
  slug="$(repo_slug_from_origin "$top")"
  [[ $slug =~ $REPO_RE ]] || return 0
  tag="$(git -C "$top" -c core.fsmonitor=false tag --points-at HEAD 2>/dev/null | grep -E "$PACK_TAG_RE" | head -n 1 || true)"
  if [ -n "$tag" ]; then
    printf 'https://github.com/%s %s\n' "$slug" "$tag"
    return 0
  fi
  ref="$(git -C "$top" -c core.fsmonitor=false rev-parse --verify -q 'HEAD^{commit}' 2>/dev/null)" || return 0
  if [ -z "$(git -C "$top" -c core.fsmonitor=false branch -r --contains "$ref" 2>/dev/null | head -n 1)" ] &&
    ! origin_tag_reaches "$top" "$ref"; then
    for base in refs/remotes/origin/HEAD '@{upstream}' refs/remotes/origin/main; do
      if base="$(git -C "$top" -c core.fsmonitor=false merge-base "$ref" "$base" 2>/dev/null)" && [ -n "$base" ]; then
        asf_warn "this checkout's HEAD is not on GitHub yet: the core pack is pinned at ${base:0:12}, the newest commit origin has" >&2
        ref=$base
        break
      fi
    done
  fi
  printf 'https://github.com/%s %s\n' "$slug" "$ref"
}

# plan-ofs WP8b: `nostate` reads no pin setup kept (pack-url, pack-ref, pack-path, §7.1 row 39):
# the pin is code in the init pull request, so only the flags and the defaults apply.
pick_pack() { # [nostate] → "url ref folder" of the core pack on stdout, folder `-` for the repo root (questions on stderr)
  local url ref login path from_factory
  login="$(asf_state_get owner-login)"
  if [ "${1:-}" = nostate ]; then
    url="$pack_url_arg"
    ref="$pack_ref_arg"
    path="$pack_path_arg"
  else
    url="${pack_url_arg:-$(asf_state_get pack-url)}"
    ref="${pack_ref_arg:-$(asf_state_get pack-ref)}"
    path="${pack_path_arg:-$(asf_state_get pack-path)}"
  fi
  if [ -z "$url" ] && [ -z "$ref" ] && [ -z "$path" ] && from_factory="$(factory_checkout_pack)" && [ -n "$from_factory" ]; then
    # AU-11 (#4): the default: the factory's own packs/core at the commit this checkout runs.
    url="${from_factory% *}"
    ref="${from_factory#* }"
    path=$FACTORY_PACK_PATH
    asf_say "   The core pack: $FACTORY_PACK_PATH of $url at $ref, the factory you run (no pack repo of yours)." >&2
  fi
  if [ -z "$url" ]; then
    url="https://github.com/${login:-${slug%%/*}}/asf-pack-core"
    if [ "$interactive" = 1 ]; then
      asf_say "   The core pack: a repo of yours holding packs/core at a release tag (README §5.6)." >&2
      url="$(ask "Core pack repository" "$url")"
    fi
  fi
  if [ -z "$ref" ]; then
    ref=$DEFAULT_PACK_REF
    if [ "$interactive" = 1 ]; then ref="$(ask "Core pack tag" "$ref")"; fi
  fi
  [[ $url =~ $PACK_URL_RE ]] || asf_die "the core pack repository must be a plain https URL"
  [[ $ref =~ $PACK_REF_RE ]] || asf_die "the core pack ref must be a tag such as $DEFAULT_PACK_REF or a full commit SHA"
  if [ -n "$path" ] && ! [[ $path =~ $PACK_PATH_RE ]]; then asf_die "the core pack folder must look like $FACTORY_PACK_PATH"; fi
  printf '%s %s %s\n' "$url" "$ref" "${path:--}"
}

models_yaml() { # model id
  cat <<EOF
# The model map (plan §9, decision D11). A tier's model ID is write-once: the service refuses a
# commit that changes one. Written by core/scripts/poc-setup.sh --init-repo.
provider: anthropic
plan: seat
tiers: { tier/coding-mid: $1 }
EOF
}

earlier_lane_number() { # → the lane number of an unmerged asf-init that setup wrote, or nothing
  local old
  old="$(g rev-parse --verify -q refs/heads/asf-init 2>/dev/null)" || return 0
  g log -1 --format=%B "$old" | grep -qx 'Asf-Setup: init' || return 0
  {
    blob_at "$old" .factory/factory.yaml 2>/dev/null |
      sed -E -n 's/^    attended: \{ triggers: \[session\], maxOpenPRs: ([0-9]+) \}$/\1/p' || true
    # plan-ofs WP8b: an OFS tree's session lane (factory init's automations/attended).
    blob_at "$old" .factory/automations/attended/automation.md 2>/dev/null |
      sed -E -n 's/^  maxOpenPRs: ([0-9]+)$/\1/p' || true
  } | head -n 1
}

pick_lane_number() { # → the session lane number on stdout (questions and warnings on stderr)
  local n tries=0 def
  if [ -n "$lane_number_arg" ]; then
    printf '%s\n' "$lane_number_arg"
    return 0
  fi
  def="$(earlier_lane_number)"
  lane_number_ok "${def:-x}" || def=$DEFAULT_LANE_NUMBER
  if [ "$interactive" = 0 ]; then
    printf '%s\n' "$def"
    return 0
  fi
  {
    asf_say "   Session lane number: how many of your ready session pull requests get a review brief at"
    asf_say "   a time (review slots). Others wait for a slot. 0 to $CEILING_MAX_OPEN_PRS (the policy's ceiling); 0 turns"
    asf_say "   session review briefs off. Change it later by a .factory/ pull request you merge."
  } >&2
  while :; do
    n="$(ask "Session lane number" "$def")"
    if lane_number_ok "$n"; then
      printf '%s\n' "$n"
      return 0
    fi
    tries=$((tries + 1))
    [ "$tries" -lt 3 ] || asf_die "the session lane number must be a whole number from 0 to $CEILING_MAX_OPEN_PRS"
    asf_warn "'$n' is not a whole number from 0 to $CEILING_MAX_OPEN_PRS (ceilings.maxOpenPRs in policies/local.yaml)"
  done
}

# P-H1: whether the control repo's policy gets `autopilot: true` (guide 08); prints 1 or 0. Asked only
# with a terminal; --yes never answers it (a yes must be the owner's own, or --autopilot).
pick_autopilot() {
  local a=''
  if [ -n "$autopilot_arg" ]; then
    printf '%s\n' "$autopilot_arg"
    return 0
  fi
  if [ "$interactive" = 0 ]; then
    printf '0\n'
    return 0
  fi
  {
    asf_say "   Autopilot (guide 08): low-risk requests start on their own, get the review agent, and"
    asf_say "   medium and high risk wait for one approval. No review is relaxed here: until you mark the"
    asf_say "   app reviews: optional yourself (guide 08 §2), every pull request still waits for you."
  } >&2
  read -r -p "   Turn on autopilot? [y/N]: " a <&3 || a=''
  case "$a" in y | Y | yes | YES | Yes) printf '1\n' ;; *) printf '0\n' ;; esac
}

agents_stub() {
  cat <<'EOF'
# AGENTS.md

Instructions for coding agents working in this repository (the factory's runs and your own
`claude` sessions read this file). Keep it short and factual.

## Build and test

- Install: <command>
- Test: <command>
- Lint: <command>

## Conventions

- <what a change must follow here>
EOF
}

lane_not_applied() { # repo holding .factory/
  if [ -n "$lane_number_arg" ]; then
    asf_warn "the session lane number $lane_number_arg is not applied: change lanes.attended.maxOpenPRs in $1's .factory/factory.yaml by a pull request you merge"
  fi
}

show_and_apply_rulesets() {
  local f name id existing out
  asf_say "   The three rulesets (core/github/rulesets/):"
  for f in "$ASF_CORE_DIR"/github/rulesets/*.json; do
    printf '\n   --- %s\n' "$(basename "$f")"
    sed 's/^/   /' "$f"
  done
  printf '\n'
  if ! confirm "Apply these rulesets to $slug through your gh session?"; then
    asf_skip "rulesets not applied (rerun with a terminal, or --yes)"
    todo "apply the rulesets: poc-setup.sh --init-repo $init_path"
    return 0
  fi
  existing="$(gh api "repos/$slug/rulesets" --jq '.[] | "\(.id) \(.name)"' 2>/dev/null)" || existing=''
  for f in "$ASF_CORE_DIR"/github/rulesets/*.json; do
    name="$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).name' "$f")"
    id="$(printf '%s\n' "$existing" | awk -v n="$name" '$2 == n { print $1; exit }')"
    if [ -n "$id" ]; then
      out="$(gh api -X PUT "repos/$slug/rulesets/$id" --input "$f" 2>&1 >/dev/null)" || {
        rules_error "$name" "$out"
        return 0
      }
      asf_ok "updated ruleset $name"
    else
      out="$(gh api -X POST "repos/$slug/rulesets" --input "$f" 2>&1 >/dev/null)" || {
        rules_error "$name" "$out"
        return 0
      }
      asf_ok "created ruleset $name"
    fi
  done
}

# AU-11: rulesets on a private repository of a personal account need a paid plan (GitHub Pro).
# Checked before anything is shown or applied, so the owner learns it here, plainly, and not from a
# refusal later. An unknown plan (the field is missing) goes on as before.
rulesets_plan_ok() {
  local plan
  [ "$repo_private" = true ] || return 0
  # Only a repository of your personal account depends on your plan; an organisation's has its own.
  [ "$(lower "${slug%%/*}")" = "$(lower "$(asf_state_get owner-login)")" ] || return 0
  plan="$(gh api user --jq '.plan.name // ""' 2>/dev/null || true)"
  case "$(lower "$plan")" in
    free)
      asf_warn "$slug is private and your GitHub plan is Free: rulesets on a private repository need GitHub Pro (or make the repository public)"
      asf_skip "rulesets not applied; everything else goes on"
      todo "upgrade to GitHub Pro or make $slug public, then run --init-repo $init_path again to apply the rulesets"
      return 1
      ;;
  esac
  return 0
}

rules_error() {
  asf_warn "GitHub refused ruleset $1: $2"
  if [ "$repo_private" = true ]; then
    asf_warn "rulesets on a private repository of a personal account need a paid GitHub plan (Pro)"
  fi
  todo "apply the rulesets to $slug (see the warning above), then run --init-repo again"
}

init_repo() {
  local login id ver model app base base_tree tree commit old parent tmp f p out picked rc
  local -a workflows
  changed=()
  step "Repository $init_path"
  url_mode=0
  case "$init_path" in
    https://*)
      # plan-v0.3 §4: a URL works in a temporary bare clone (your own git), made below.
      url_mode=1
      slug="$(slug_from_url "$init_path")"
      [[ $slug =~ $REPO_RE ]] || asf_die "--init-repo takes https://github.com/<owner>/<name> or a local checkout"
      if [ -n "$repo_arg" ] && [ "$(lower "$repo_arg")" != "$(lower "$slug")" ]; then
        asf_die "--repo $repo_arg is not the repository of $init_path"
      fi
      [ "$no_github" = 0 ] || asf_die "--init-repo <url> clones from GitHub: with --no-github pass a local checkout"
      ;;
    *)
      repo_dir="$(cd "$init_path" 2>/dev/null && git -c core.fsmonitor=false rev-parse --show-toplevel 2>/dev/null)" ||
        asf_die "$init_path is not a git repository"
      slug="${repo_arg:-$(repo_slug_from_origin "$repo_dir")}"
      [[ $slug =~ $REPO_RE ]] || asf_die "no github.com origin in $repo_dir: pass --repo <owner/name>"
      ;;
  esac

  login="${ASF_OWNER_LOGIN:-$(asf_state_get owner-login)}"
  id="${ASF_OWNER_ID:-$(asf_state_get owner-id)}"
  if [ -z "$login" ] && [ "$no_github" = 0 ]; then
    login="$(gh api user --jq .login)"
    id="$(gh api user --jq .id)"
  fi
  [[ $login =~ $LOGIN_RE ]] || asf_die "the owner login is unknown: run setup first (or set ASF_OWNER_LOGIN)"
  # Decision 47: the factory works only on repositories in the owner's own account.
  [ "$(lower "${slug%%/*}")" = "$(lower "$login")" ] || asf_die "$slug is not in your account ($login): the PoC works only on your own repositories"
  asf_ok "$slug, owner $login"

  repo_private=unknown
  default_branch=''
  if [ "$no_github" = 0 ]; then
    out="$(gh api "repos/$slug" --jq '"\(.private) \(.default_branch) \(.permissions.admin)"')" || asf_die "gh cannot read $slug"
    repo_private="$(printf '%s' "$out" | awk '{ print $1 }')"
    default_branch="$(printf '%s' "$out" | awk '{ print $2 }')"
    [ "$(printf '%s' "$out" | awk '{ print $3 }')" = true ] || asf_die "you are not an admin of $slug"
    step "Rulesets (plan §11)"
    if rulesets_plan_ok; then show_and_apply_rulesets; fi
    if [ "$url_mode" = 1 ]; then
      repo_dir="$work_dir/clone.git"
      rm -rf "$repo_dir"
      git init -q --bare "$repo_dir"
      g remote add origin "https://github.com/$slug"
      # An asf-init an earlier run pushed, so running again reuses it rather than forking it.
      g fetch -q origin "+refs/heads/asf-init:refs/heads/asf-init" >/dev/null 2>&1 || true
    fi
    g fetch -q origin "+refs/heads/$default_branch:refs/remotes/origin/$default_branch" ||
      asf_die "git fetch origin failed (a private repo over https needs your git credentials: gh auth setup-git)"
    base="$(g rev-parse --verify -q "refs/remotes/origin/$default_branch^{commit}")"
  else
    default_branch="$(g symbolic-ref -q --short refs/remotes/origin/HEAD 2>/dev/null | sed 's#^origin/##')" || true
    if [ -n "$default_branch" ] && base="$(g rev-parse --verify -q "refs/remotes/origin/$default_branch^{commit}")"; then
      :
    else
      default_branch="$(g symbolic-ref -q --short HEAD || echo main)"
      base="$(g rev-parse --verify -q "HEAD^{commit}")" || asf_die "$repo_dir has no commit"
    fi
  fi

  step "Branch asf-init (from $default_branch at ${base:0:12})"
  ver="$(claude_version)"
  [[ $ver =~ $CLAUDE_VERSION_RE ]] || asf_die "the harness version is unknown: run setup (VM step) first, or pass --claude-version"
  app="$(app_name_for "${slug#*/}")"

  tmp="$work_dir/init"
  mkdir -p "$tmp"
  index="$tmp/index"
  GIT_INDEX_FILE="$index" g read-tree "$base"
  base_tree="$(g rev-parse "$base^{tree}")"

  # .factory/: only on the control repo, and only where its default branch has none; an existing
  # one is yours. Another repo is listed in the control repo by onboarding (plan-v0.3 §3.4).
  local control lane pack pack_url pack_ref pack_path autopilot
  control="$(asf_state_get control-repo)"
  is_control=1
  if [ -n "$control" ] && [ "$(lower "$control")" != "$(lower "$slug")" ]; then
    is_control=0
    asf_ok "the control repo is $control: no .factory/ here; factory onboard lists this repo there by a pull request"
    lane_not_applied "$control"
  elif blob_at "$base" .factory/factory.yaml >/dev/null; then
    asf_ok ".factory/ exists on $default_branch: left as it is"
    # plan-ofs WP8b: an OFS tree there needs host.yaml on this machine (apply refuses it without).
    blob_at "$base" .factory/factory.yaml >"$tmp/factory-yaml.existing"
    if asf_js ofs-factory-yaml "$tmp/factory-yaml.existing"; then
      asf_ok ".factory/ there is an OFS tree: this install gets host.yaml"
      asf_state_set factory-format ofs
    fi
    lane_not_applied "$slug"
    if ! blob_at "$base" .factory/factory.lock >/dev/null; then
      todo "pin the core pack in $slug: factory install --update, then merge the lock by a pull request (README §5.6); until then every run fails start check lock"
    fi
  else
    lane="$(pick_lane_number)"
    lane_number_ok "$lane" || asf_die "the session lane number is not a whole number from 0 to $CEILING_MAX_OPEN_PRS"
    pack="$(pick_pack nostate)"
    pack_url="${pack%% *}"
    pack_ref="${pack#* }"
    pack_ref="${pack_ref%% *}"
    pack_path="${pack##* }"
    [ "$pack_path" != - ] || pack_path=
    autopilot="$(pick_autopilot)"
    # Called bare (not under `if`), so set -e holds inside it: an error stops setup, never a
    # partial .factory/. It says by init_tree_wrote whether it wrote the tree.
    init_tree "$app" "$login" "$ver" "$lane" "$pack_url" "$pack_ref" "$pack_path" "$autopilot"
    if [ "$init_tree_wrote" = 0 ]; then keep_earlier_factory; fi
  fi

  # CODEOWNERS: the file GitHub uses must say `* @<owner>` and nothing else.
  picked=''
  for p in .github/CODEOWNERS CODEOWNERS docs/CODEOWNERS; do
    if blob_at "$base" "$p" >"$tmp/codeowners" 2>/dev/null; then
      picked=$p
      break
    fi
  done
  if [ -n "$picked" ] && asf_js codeowners "$login" "$picked" "$tmp/codeowners" >/dev/null; then
    asf_ok "$picked already holds * @$login"
  else
    [ -n "$picked" ] || picked=CODEOWNERS
    printf '# Every path needs the owner'"'"'s code-owner review (plan §11). Written by poc-setup.sh --init-repo.\n* @%s\n' "$login" >"$tmp/codeowners.new"
    stage_file "$picked" "$tmp/codeowners.new"
    asf_ok "$picked: * @$login"
  fi

  if [ "$is_control" = 0 ]; then
    asf_ok "AGENTS.md: not written here; the onboarding run's pull request writes it (plan-v0.3 §3.4)"
  elif blob_at "$base" AGENTS.md >/dev/null; then
    asf_ok "AGENTS.md exists: left as it is"
  else
    agents_stub >"$tmp/agents.md"
    stage_file AGENTS.md "$tmp/agents.md"
    asf_ok "AGENTS.md stub (fill in your build and test commands)"
  fi

  workflows=()
  while IFS= read -r p; do
    case "$p" in .github/workflows/*.yml | .github/workflows/*.yaml) workflows+=("$p") ;; esac
  done < <(g ls-tree --name-only "$base" -- .github/workflows/ 2>/dev/null || true)
  for p in "${workflows[@]+"${workflows[@]}"}"; do
    blob_at "$base" "$p" >"$tmp/wf.in" || continue
    if [ "$(asf_js workflow-permissions "$tmp/wf.in" "$tmp/wf.out")" = added ]; then
      stage_file "$p" "$tmp/wf.out"
      asf_ok "$p: added a read-only permissions block"
    fi
  done

  tree="$(GIT_INDEX_FILE="$index" g write-tree)"
  old="$(g rev-parse --verify -q refs/heads/asf-init || true)"
  if [ "$tree" = "$base_tree" ]; then
    asf_ok "nothing to change on $default_branch: no asf-init needed"
  else
    if [ -n "$old" ]; then
      parent="$(g rev-parse --verify -q "$old^" || true)"
      if [ "$(g rev-parse "$old^{tree}")" = "$tree" ] && [ "$parent" = "$base" ]; then
        commit=$old
      elif ! g log -1 --format=%B "$old" | grep -qx 'Asf-Setup: init' || [ "$(g rev-list --count "$base..$old")" -gt 1 ]; then
        rm -rf "$tmp"
        asf_die "branch asf-init exists with commits setup did not write: rename or delete it, then run again"
      fi
    fi
    if [ -z "${commit:-}" ]; then
      # Your git identity authors the commit; without one, your GitHub noreply address.
      if [ -z "$(g config user.email || true)" ]; then
        export GIT_AUTHOR_NAME="$login" GIT_COMMITTER_NAME="$login"
        export GIT_AUTHOR_EMAIL="${id:-0}+$login@users.noreply.github.com" GIT_COMMITTER_EMAIL="${id:-0}+$login@users.noreply.github.com"
      fi
      commit="$(printf 'Set up the factory (asf-init)\n\nAdds .factory/, CODEOWNERS, AGENTS.md and read-only workflow permissions\nwhere missing (docs/poc/plan.md §1, §9, §11).\n\nAsf-Setup: init\n' | g commit-tree "$tree" -p "$base")"
      g update-ref refs/heads/asf-init "$commit" "${old:-}"
    fi
    if [ "$url_mode" = 1 ]; then
      asf_ok "asf-init at ${commit:0:12} (in a temporary clone)"
    else
      asf_ok "asf-init at ${commit:0:12} (your working tree and current branch are untouched)"
    fi
  fi

  # What the CI credential check will see once asf-init is merged (local files only).
  step "CI credential check (plan §11)"
  local ref="${commit:-$base}" lf=0
  for p in .github/CODEOWNERS CODEOWNERS docs/CODEOWNERS; do
    if blob_at "$ref" "$p" >"$tmp/co" 2>/dev/null; then
      asf_js codeowners "$login" "$p" "$tmp/co" || lf=1
      break
    fi
  done
  for p in "${workflows[@]+"${workflows[@]}"}"; do
    blob_at "$ref" "$p" >"$tmp/wf" || continue
    asf_js workflow-check "$p" "$tmp/wf" || lf=1
  done
  if [ "$lf" = 0 ]; then asf_ok "files after asf-init: no failure"; else todo "fix the file failures above (file:line rule fix) in $slug"; fi

  if [ "$no_github" = 1 ]; then
    asf_skip "live check (--no-github): installation, rulesets and the probe are checked by factory status"
  else
    local app_id client key
    app_id="$(asf_state_get app-id)"
    client="$(asf_state_get client-id)"
    key="$(asf_state_get app-key-path)"
    if [ -z "$app_id" ] || [ ! -f "$key" ]; then
      asf_skip "live check: the GitHub App is not set up yet"
    else
      rc=0
      asf_js ci-check "$slug" "$login" "${id:-$(asf_state_get owner-id)}" "$app_id" "$client" "$key" "$tmp/mirrors" || rc=$?
      if [ "$rc" = 0 ]; then
        asf_ok "live check passed"
      else
        asf_say "   (failures on CODEOWNERS or workflows clear once asf-init is merged; factory status re-runs the check)"
        todo "make the CI credential check pass for $slug (factory status shows it)"
      fi
    fi

    if [ -n "${commit:-}" ]; then
      if [ "$push" = 1 ] || confirm "Push asf-init to origin?"; then
        # An asf-init setup wrote before (checked above) is replaced only if origin still has it.
        if [ -n "$old" ] && [ "$old" != "$commit" ]; then
          g push -q --force-with-lease="refs/heads/asf-init:$old" origin refs/heads/asf-init:refs/heads/asf-init ||
            asf_die "git push failed (origin's asf-init is not the one setup wrote: delete it there, then run again)"
        else
          g push -q origin refs/heads/asf-init:refs/heads/asf-init || asf_die "git push failed"
        fi
        asf_ok "pushed: open https://github.com/$slug/compare/$default_branch...asf-init?expand=1"
        todo "open the asf-init pull request and merge it as repository admin"
      elif [ "$url_mode" = 1 ]; then
        todo "asf-init was written in a temporary clone and is gone: run --init-repo $init_path --push (or give a local checkout)"
      else
        todo "push asf-init (git push origin asf-init), open the pull request and merge it as admin"
      fi
    fi
  fi
  rm -rf "$tmp"

  if [ -z "$(asf_state_get control-repo)" ]; then
    asf_state_set control-repo "$slug"
    asf_ok "control repo: $slug"
  fi
  if [ "$is_control" = 0 ]; then
    todo "onboard $slug once the factory App is installed on it and asf-init is merged: factory onboard https://github.com/$slug --name $app, then factory accept <key> (README §5.5)"
  fi
  step_service_config
}

# plan-ofs WP8b: the owner's own daily run cap for the init pull request (x-asf.operations.dailyRunCap),
# or nothing (the service's default for its mode): ASF_DAILY_RUN_CAP, else a `dailyRunCap: N # yours`
# line of service.yaml. Setup's old state file (daily-run-cap) is not read.
init_daily_run_cap() {
  local v='' line
  if [ -n "${ASF_DAILY_RUN_CAP:-}" ]; then
    v=$ASF_DAILY_RUN_CAP
  elif [ -f "$ASF_SERVICE_YAML" ] && line="$(grep -E '^dailyRunCap:[[:space:]]*[0-9]+.*# yours' "$ASF_SERVICE_YAML" | head -n 1)" &&
    [ -n "$line" ]; then
    v="$(printf '%s\n' "$line" | sed -E 's/^dailyRunCap:[[:space:]]*([0-9]+).*$/\1/')"
  fi
  if [ -n "$v" ] && ! daily_run_cap_ok "$v"; then
    asf_die "the daily run cap ($v) must be a whole number from 0 to $MAX_DAILY_RUN_CAP"
  fi
  printf '%s' "$v"
}

# plan-ofs WP8b (§4.2, §7.1 row 39): a new control repo's .factory/ is an OFS tree (profile 1),
# written by `factory init --from-answers` with your own git (the core pack is fetched, vendored and
# locked). The answers that are settings go into the tree, so into the asf-init pull request you
# merge: the model ID, the core pack pin, the session lane number, autopilot, your daily run cap,
# your run.maxLiveSteps (as operations.liveSteps) with your deploy.mode and deploy.clientWork, and
# the date you confirmed extra usage is off.
# Setup no longer keeps model-id or the pack pin in its state. Without GitHub, or when init refuses
# (a pack it cannot fetch or lock), asf-init goes without .factory/ (or keeps an earlier asf-init's,
# keep_earlier_factory) and a to-do says how to finish. Sets init_tree_wrote to 1 when it wrote
# the tree, 0 when not.
# WP8b: init_tree wrote nothing (--no-github, or init refused). An earlier asf-init that setup wrote
# (its trailer, one commit) and that holds .factory/ keeps that .factory/, so a rerun never replaces
# the open pull request's tree with one that has none. Without one, asf-init goes without .factory/.
keep_earlier_factory() {
  local old
  old="$(g rev-parse --verify -q refs/heads/asf-init || true)"
  [ -n "$old" ] || return 0
  g log -1 --format=%B "$old" | grep -qx 'Asf-Setup: init' || return 0
  [ "$(g cat-file -t "$old:.factory" 2>/dev/null)" = tree ] || return 0
  GIT_INDEX_FILE="$index" g read-tree --prefix=.factory/ "$old:.factory"
  asf_ok ".factory/ of the earlier asf-init (${old:0:12}) kept"
  blob_at "$old" .factory/factory.yaml >"$tmp/factory-yaml.kept" 2>/dev/null || return 0
  if asf_js ofs-factory-yaml "$tmp/factory-yaml.kept"; then asf_state_set factory-format ofs; fi
}

init_tree() { # app, owner login, harness version, lane number, pack URL, pack ref, pack folder, autopilot
  local model cap live mode client extra out where="$5 $6" f
  init_tree_wrote=0
  if [ -n "$7" ]; then where="$7 of $5 at $6"; fi
  if [ "$no_github" = 1 ]; then
    asf_skip ".factory/ (--no-github: factory init fetches and locks the core pack, $where)"
    todo "write .factory/: run --init-repo $init_path again without --no-github (factory init fetches the core pack)"
    return 0
  fi
  model="$model_id_arg"
  if [ -z "$model" ]; then
    if [ "$interactive" = 1 ]; then model="$(ask "Model ID for tier/coding-mid (write-once)" "$DEFAULT_MODEL_ID")"; else model=$DEFAULT_MODEL_ID; fi
  fi
  [[ $model =~ $MODEL_RE ]] || asf_die "that is not a model ID"
  cap="$(init_daily_run_cap)"
  live="$(asf_js service-field "$ASF_SERVICE_YAML" run.maxLiveSteps)"
  mode="$(asf_js service-field "$ASF_SERVICE_YAML" deploy.mode)"
  client="$(asf_js service-field "$ASF_SERVICE_YAML" deploy.clientWork)"
  extra="$(asf_state_get extra-usage-off)"
  asf_js init-answers "$(app_name_for "$2")" "$slug" "$1" "$3" "$model" "$4" "$8" "$5" "$6" "${7:--}" \
    "${cap:--}" "${live:--}" "${extra:--}" "${mode:--}" "${client:--}" >"$tmp/answers.json"
  if ! out="$(node "$ASF_CORE_DIR/packages/cli/dist/bin.js" init "$tmp/check" --from-answers "$tmp/answers.json" 2>&1)"; then
    printf '%s\n' "$out" | sed 's/^/   /' >&2
    rm -rf "$tmp/check"
    asf_warn "factory init refused (above): asf-init goes without .factory/"
    if [ -n "$7" ]; then
      todo "push $6 to $5 (factory init locks what GitHub has), then run --init-repo $init_path again"
    else
      todo "publish the core pack at $5 $6 (README §5.6), then run --init-repo $init_path again"
    fi
    return 0
  fi
  # The same validation the service runs at apply (profile 1), before anything is staged.
  if ! out="$(cd "$tmp/check" && node "$ASF_CORE_DIR/packages/cli/dist/bin.js" validate . 2>&1)"; then
    printf '%s\n' "$out" >&2
    rm -rf "$tmp"
    asf_die "the generated .factory/ does not validate (findings above)"
  fi
  while IFS= read -r -d '' f; do
    f="${f#./}"
    stage_file ".factory/$f" "$tmp/check/.factory/$f"
  done < <(cd "$tmp/check/.factory" && find . -type f -print0)
  # Which host file this install binds (a binding answer): host.yaml is written with service.yaml.
  asf_state_set factory-format ofs
  if [ -n "$7" ] && [ "$(lower "${5#https://github.com/}")" != "$(lower "$slug")" ]; then
    todo "install the factory App on ${5#https://github.com/} too (only that repository is read): the service fetches the core pack from it"
  fi
  asf_ok ".factory/ (OFS profile 1: app '$1', claude $3, tier/coding-mid → $model, session lane number $4, core pack $6, factory.lock) validates"
  if [ -z "$extra" ]; then
    todo "confirm that extra usage is off (setup --redo extra-usage), then set x-asf.models.seat.extraUsageOffConfirmedAt in $slug's .factory/factory.yaml by a pull request you merge (no run starts until then)"
  fi
  if [ "$4" = 0 ]; then
    asf_warn "session lane number 0: no session pull request gets a review brief until you raise it"
  fi
  if [ "$8" = 1 ]; then
    asf_ok "autopilot on: low-risk requests start on their own and get the review agent"
    todo "for low-risk work on $slug to merge by itself: the code-health and diff-coverage jobs, a required status check, then reviews: optional on the app (guide 08 §2); until then each pull request waits for your approval"
  fi
  init_tree_wrote=1
}

# Legacy (until WP9): the lock for a legacy .factory/. --init-repo now writes an OFS tree with
# factory init, which locks it itself; nothing here calls this any more.
# The lock for a new .factory/ (plan-v0.3 §3.5): `factory install --update`, local, with your own
# git (the pack is fetched into a temporary bare repo and hashed; nothing from it runs). Without
# GitHub, or when the pack is not published yet, no lock is written: the .factory/ still validates,
# and every run fails start check lock until a lock pull request is merged.
write_lock() { # check dir, pack URL, pack ref[, pack folder]
  local out where="$2 $3"
  if [ -n "${4:-}" ]; then where="$4 of $2 at $3"; fi
  if [ "$no_github" = 1 ]; then
    asf_skip "factory.lock (--no-github fetches no pack)"
    todo "pin the core pack ($where): run factory install --update in the control repo and merge the lock (README §5.6)"
    return 0
  fi
  if out="$(cd "$1" && node "$ASF_CORE_DIR/packages/cli/dist/bin.js" install --update . 2>&1)"; then
    asf_ok "factory.lock: core $3 locked (commit and content hash${4:+ of $4 only})"
  else
    rm -f "$1/.factory/factory.lock"
    printf '%s\n' "$out" | sed 's/^/   /' >&2
    asf_warn "the core pack ($where) could not be locked: asf-init goes without factory.lock"
    if [ -n "${4:-}" ]; then
      todo "push $3 to $2 (the lock is made from what GitHub has), then factory install --update in the control repo and merge the lock"
    else
      todo "publish the core pack at $2 $3 (README §5.6), then factory install --update in the control repo and merge the lock"
    fi
  fi
}

# ---- main ----

work_dir="$(mktemp -d "${TMPDIR:-/tmp}/asf-setup.XXXXXX")"
trap 'rm -rf "$work_dir"' EXIT
asf_js_source >"$work_dir/helpers.mjs"

main() {
  if [ -n "$init_path" ]; then
    asf_private_dir "$ASF_CONFIG_DIR"
    asf_private_dir "$ASF_STATE_DIR"
    if [ "$no_github" = 0 ]; then
      command -v gh >/dev/null 2>&1 || asf_die "the GitHub CLI (gh) is required (or --no-github)"
      gh auth status >/dev/null 2>&1 || asf_die "gh is not logged in: run gh auth login"
    fi
    init_repo
    summary
    return 0
  fi
  step_tools
  step_vm
  step_postgres
  step_github
  step_oauth
  step_login
  step_extra_usage
  step_slack
  step_telemetry
  step_service_config
  step_user_service
  step_status
  summary
}

# AU-11: sourcing (the setup tests) defines the steps and runs none of them.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  main
fi
