#!/usr/bin/env bash
# poc-setup.sh: the owner's one-time setup of the factory PoC (plan §1 "Once", §3, §11; WP-16;
# plan-v0.3 §4: --init-repo <url>, the OAuth step, --no-oauth; plan-v0.4 §4: the telemetry step,
# --no-telemetry).
#
#   scripts/poc-setup.sh [--no-github] [--no-slack] [--no-oauth] [--no-telemetry] [--redo <step>]
#                        [--claude-version <v>]
#   scripts/poc-setup.sh --init-repo <path | https://github.com/<you>/<repo>> [--no-github] [--yes] [--push]
#                        [--repo <owner/name>] [--model-id <id>] [--lane-number <n>] [--claude-version <v>]
#                        [--pack-url <https URL>] [--pack-ref <vX.Y.Z>]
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
# it without asking. It pins the core pack (packs.core, default https://github.com/<you>/asf-pack-core
# at v0.5.0; --pack-url, --pack-ref) and allows that URL in the local policy (packs.allow), then
# writes .factory/factory.lock with `factory install --update` (your own git; not with --no-github).
# A .factory/ that already exists is left as it is: change it by a pull request.
#
# --no-github touches no GitHub at all (CI and offline runs): no `gh`, no App page, no rulesets,
# no clone, no push, no pack fetch, no live CI check. Values a step needs may come from the
# environment instead: ASF_OWNER_LOGIN, ASF_OWNER_ID, ASF_GITHUB_APP_ID, ASF_GITHUB_CLIENT_ID,
# ASF_GITHUB_APP_KEY (a key file path), ASF_IDENTITY_CLIENT_ID (the sign-in App;
# ASF_IDENTITY_CLIENT_KIND is github-app or oauth-app), ASF_CLAUDE_VERSION, ASF_MODEL_ID,
# ASF_LANE_NUMBER, ASF_PACK_URL, ASF_PACK_REF. Without a terminal every question is skipped and
# listed at the end as still to do.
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
readonly PACK_REF_RE='^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$'
readonly DEFAULT_PACK_REF=v0.5.0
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
pack_flag=0
pending=()
step_no=0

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
  asf_die "--pack-url and --pack-ref apply only with --init-repo"
fi
if [ -n "$pack_url_arg" ] && ! [[ $pack_url_arg =~ $PACK_URL_RE ]]; then
  asf_die "--pack-url (or ASF_PACK_URL) must be a plain https URL such as https://github.com/<you>/asf-pack-core"
fi
if [ -n "$pack_ref_arg" ] && ! [[ $pack_ref_arg =~ $PACK_REF_RE ]]; then
  asf_die "--pack-ref (or ASF_PACK_REF) must be a release tag such as $DEFAULT_PACK_REF"
fi

interactive=0
if [ -t 0 ] && [ -t 1 ] && [ -z "${ASF_NONINTERACTIVE:-}" ]; then interactive=1; fi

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
  read -r -p "   $1${2:+ [$2]}: " a </dev/tty || a=''
  printf '%s\n' "${a:-${2:-}}"
}

confirm() { # prompt → 0 on y/yes
  local a
  if [ "$assume_yes" = 1 ]; then return 0; fi
  [ "$interactive" = 1 ] || return 1
  read -r -p "   $1 [y/N]: " a </dev/tty || a=''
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

step_tools() {
  local v missing=0 wrapper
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

  mkdir -p "$HOME/.local/bin"
  wrapper="$(printf '#!/bin/sh\n# Written by core/scripts/poc-setup.sh.\nexec node "%s" "$@"\n' "$ASF_CORE_DIR/packages/cli/dist/bin.js")"
  if [ ! -f "$HOME/.local/bin/factory" ] || [ "$(cat "$HOME/.local/bin/factory")" != "$wrapper" ]; then
    printf '%s\n' "$wrapper" >"$HOME/.local/bin/factory"
    chmod 0755 "$HOME/.local/bin/factory"
  fi
  asf_ok "factory → $HOME/.local/bin/factory"
  case ":$PATH:" in
    *":$HOME/.local/bin:"*) ;;
    *) todo "add ~/.local/bin to your PATH (e.g. in ~/.zshrc or ~/.bashrc)" ;;
  esac

  # The loopback API's bearer tokens, one per door (review m2): random, never printed.
  local tok
  for tok in "$ASF_API_TOKEN" "$ASF_SLACK_API_TOKEN"; do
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

  [ -z "${ASF_API_PORT:-}" ] || asf_state_set api-port "$ASF_API_PORT"
  [ -z "${ASF_MCP_PORT:-}" ] || asf_state_set mcp-port "$ASF_MCP_PORT"
  [ -z "${ASF_DAILY_RUN_CAP:-}" ] || asf_state_set daily-run-cap "$ASF_DAILY_RUN_CAP"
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

step_vm() {
  local st stage log out ver line
  step "Lima VM '$ASF_VM_NAME' from vm/lima.yaml, provisioned"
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
    rm -rf "$stage"
    mkdir -p "$stage"
    cp "$ASF_CORE_DIR/vm/provision.sh" "$ASF_CORE_DIR/vm/asf-runner" "$ASF_CORE_DIR/vm/nftables.conf" "$stage/"
    # AU-7: the VM's Node 24 LTS, checked against the pinned table.
    cp "$ASF_CORE_DIR/vm/toolchain.sh" "$ASF_CORE_DIR/vm/toolchains.lock" "$stage/"
    cp -R "$ASF_CORE_DIR/vm/skel" "$stage/skel"
    cp "$ASF_VM_KEY.pub" "$stage/asf-ctl.pub"
    printf 'claude_version=%s\napi_port=%s\nmcp_port=%s\n' "$ver" "$(asf_api_port)" "$(asf_mcp_port)" >"$stage/provision.env"
    log="$ASF_RUN_DIR/provision.log"
    asf_say "   provisioning (users, runner, sshd, nftables, claude ${ver:-latest}); log: $log"
    # No host folder is mounted: the files travel as a tar on stdin.
    # shellcheck disable=SC2016 # the script runs in the VM
    if ! tar -C "$stage" -cf - . | limactl shell --workdir / "$ASF_VM_NAME" sudo bash -c \
      'set -e; d=/var/lib/asf-provision; rm -rf "$d"; install -d -m 0700 "$d"; tar -x -f - -C "$d" --no-same-owner; exec bash "$d/provision.sh" --src "$d"' \
      >"$log" 2>&1; then
      rm -rf "$stage"
      tail -n 20 "$log" >&2
      asf_die "provisioning failed (log: $log)"
    fi
    rm -rf "$stage"
    line="$(grep '^ASF-PROVISION-OK ' "$log" | tail -n 1)"
    [ -n "$line" ] || asf_die "provisioning did not finish (log: $log)"
    ver="$(printf '%s\n' "$line" | awk '{ print $2 }')"
    [[ $ver =~ $CLAUDE_VERSION_RE ]] || asf_die "provisioning reported a bad claude version"
    if [ -n "$(asf_state_get claude-version)" ] && [ "$(asf_state_get claude-version)" != "$ver" ]; then
      todo "change runners.default.harness.version to \"$ver\" in the control repo's .factory/factory.yaml (a human-merged pull request); runs refuse until it matches"
    fi
    asf_state_set claude-version "$ver"
    asf_state_set provisioned "$ver"
    asf_ok "provisioned; claude $ver pinned at /opt/asf/harness/$ver/bin/claude"
  fi

  out="$(limactl shell --workdir / "$ASF_VM_NAME" cat /etc/ssh/ssh_host_ed25519_key.pub)"
  printf '%s\n' "$out" | awk -v h="$ASF_VM_ALIAS" '$1 == "ssh-ed25519" { print h, $1, $2 }' | asf_write_private "$ASF_VM_KNOWN_HOSTS"
  [ -s "$ASF_VM_KNOWN_HOSTS" ] || asf_die "could not read the VM's host key"
  note_old_ssh_include
  if ssh -F "$ASF_SSH_CONFIG" -o BatchMode=yes -o ConnectTimeout=15 "$ASF_VM_TARGET" list >/dev/null 2>&1; then
    asf_ok "the service's ssh login reaches the runner ($ASF_VM_TARGET)"
  else
    asf_warn "ssh -F $ASF_SSH_CONFIG $ASF_VM_TARGET list failed: see the README, troubleshooting"
    todo "make 'ssh -F $ASF_SSH_CONFIG $ASF_VM_TARGET list' succeed (README, troubleshooting)"
  fi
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

store_app_key() { # source path
  local src=$1
  src="${src/#\~/$HOME}"
  [ -f "$src" ] || asf_die "no file at $src"
  # Checked without printing: a PEM private key.
  grep -Eq '^-----BEGIN (RSA )?PRIVATE KEY-----$' "$src" || asf_die "$src is not a PEM private key"
  asf_write_private "$ASF_APP_KEY" <"$src"
  asf_state_set app-key-path "$ASF_APP_KEY"
  asf_ok "App key copied to $ASF_APP_KEY (0600)"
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

  app="$(asf_state_get app-id)"
  client="$(asf_state_get client-id)"
  key="$(asf_state_get app-key-path)"
  if [ -n "$app" ] && [ -n "$client" ] && [ -f "$key" ] && ! redoing github; then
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
  cat <<EOF
   Create the factory's GitHub App. The page opens with these permissions filled in:
     Contents, Pull requests, Commit statuses: read and write. Checks, Metadata: read.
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
  app="$(ask "App ID" "$app")"
  [[ $app =~ ^[1-9][0-9]{0,11}$ ]] || asf_die "an App ID is a number"
  client="$(ask "Client ID" "$client")"
  [[ $client =~ ^[A-Za-z0-9._-]{1,64}$ ]] || asf_die "that is not a client ID"
  key="$(ask "Path of the downloaded .pem key" "")"
  store_app_key "$key"
  asf_state_set app-id "$app"
  asf_state_set client-id "$client"
  asf_ok "App $app (client ID $client)"
  todo "delete the downloaded key file ($key); the factory uses its own copy"
  step_identity_app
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
  ident="$(ask "Identity App Client ID" "")"
  [[ $ident =~ ^[A-Za-z0-9._-]{1,64}$ ]] || asf_die "that is not a client ID"
  [ "$ident" != "$factory_client" ] || asf_die "that is the factory App's client ID; the identity App is a second App"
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
  read -r -s -p "   Bot token (xoxb-…, not shown): " bot </dev/tty
  echo
  [[ $bot =~ ^xoxb-[A-Za-z0-9-]{10,250}$ ]] || asf_die "that is not a bot token"
  read -r -s -p "   App-level token (xapp-…, not shown): " app </dev/tty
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
    read -r -s -p "   Langfuse host [$host] (not shown): " a </dev/tty || a=''
    echo
    host="${a:-$host}"
    read -r -s -p "   Public key (pk-lf-…, not shown): " pk </dev/tty || pk=''
    echo
    read -r -s -p "   Secret key (sk-lf-…, not shown): " sk </dev/tty || sk=''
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

render_service_yaml() { # prints service.yaml; call service_yaml_missing first
  local extra cap
  extra="$(asf_state_get extra-usage-off)"
  cap="$(asf_state_get daily-run-cap)"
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
ports:
  api: $(asf_api_port)
  mcp: $(asf_mcp_port)
dailyRunCap: ${cap:-10}
harnessBinaryPath: "/opt/asf/harness/$(asf_state_get claude-version)/bin/claude"
extraUsageOffConfirmedAt: $(if [ -n "$extra" ]; then printf '"%s"' "$extra"; else printf 'null'; fi)
apiTokenPath: "$ASF_API_TOKEN"
slackApiTokenPath: "$ASF_SLACK_API_TOKEN"
EOF
  oauth_yaml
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
  # Decision 80: keep the owner's hand-written deploy block (setup writes none): every line from a
  # top-level `deploy:` to the next top-level key (comments and blank lines inside it stay).
  if [ -f "$ASF_SERVICE_YAML" ]; then
    deploy="$(awk '/^deploy:/{on=1; print; next} on && /^[^[:space:]#]/{on=0} on' "$ASF_SERVICE_YAML")"
    if [ -n "$deploy" ]; then text="$text"$'\n'"$deploy"; fi
  fi
  if [ -f "$ASF_SERVICE_YAML" ] && [ "$(cat "$ASF_SERVICE_YAML")" = "$text" ]; then
    asf_ok "unchanged"
  else
    printf '%s\n' "$text" | asf_write_private "$ASF_SERVICE_YAML"
    asf_ok "written (0600)"
  fi
  if out="$(asf_js service-config "$ASF_SERVICE_YAML")"; then
    asf_ok "the service accepts it"
    if [ "$out" = "ok local" ]; then
      asf_ok "local mode (decision 80): the Lima VM, open egress, the seat route, your own repos only"
    elif [ "$out" = "ok no-deploy" ]; then
      asf_warn "no deploy block: this v0.6 service refuses to start without one (README §8.1)"
      todo "add the local block (docs/getting-started/01-install-local.md step 6), or the cloud deploy block (README §8.2)"
    fi
  else
    asf_warn "the service refuses it: $out"
    todo "fix service.yaml ($out)"
  fi
}

step_user_service() {
  step "Start at login (user service: $(asf_unit_kind))"
  if asf_unit_installed; then
    asf_ok "installed (poc.sh uninstall-service removes it)"
    return 0
  fi
  if [ "$interactive" = 1 ] && [ -f "$ASF_SERVICE_YAML" ] && confirm "Install a user service so the factory starts when you log in?"; then
    asf_install_service
  else
    asf_skip "not installed: start by hand with factory up (or run scripts/poc.sh install-service)"
  fi
}

step_status() {
  local code=0
  step "factory status"
  node "$ASF_CORE_DIR/packages/cli/dist/bin.js" status || code=$?
  if [ "$code" != 0 ]; then
    asf_say "   (the service is not running; start it with: factory up)"
  fi
}

summary() {
  local p
  printf '\n'
  if [ "${#pending[@]}" -eq 0 ]; then
    asf_say "Setup complete. Every day: factory up; factory status."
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

factory_yaml() { # app name, owner login, harness version, session lane number, pack URL, pack tag
  cat <<EOF
# The factory's configuration (plan §9). Written by core/scripts/poc-setup.sh --init-repo.
# Changes merge only by a human-reviewed pull request; the service reads them at the protected head.
apiVersion: asf.dev/v1alpha1
kind: Factory
metadata: { name: $(app_name_for "$2") }
spec:
  packs: { core: { git: "$5", ref: $6 } }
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

policy_yaml() { # app name, pack URL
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
  # One packs.allow line for a pack outside the official org (plan-v0.3 §13 call 5). A local line
  # replaces the built-in default (official packs only), so exactly that repo is allowed.
  case "$2" in
    "$OFFICIAL_PACK_PREFIX"*) ;;
    *) printf '  packs: { allow: ["%s"] }\n' "$2" ;;
  esac
}

pick_pack() { # → "url tag" of the core pack on stdout (questions on stderr)
  local url ref login
  login="$(asf_state_get owner-login)"
  url="${pack_url_arg:-$(asf_state_get pack-url)}"
  ref="${pack_ref_arg:-$(asf_state_get pack-ref)}"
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
  [[ $ref =~ $PACK_REF_RE ]] || asf_die "the core pack tag must look like $DEFAULT_PACK_REF"
  printf '%s %s\n' "$url" "$ref"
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
  blob_at "$old" .factory/factory.yaml 2>/dev/null |
    sed -E -n 's/^    attended: \{ triggers: \[session\], maxOpenPRs: ([0-9]+) \}$/\1/p' | head -n 1 || true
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
    show_and_apply_rulesets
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
  model="${model_id_arg:-$(asf_state_get model-id)}"
  if [ -z "$model" ]; then
    if [ "$interactive" = 1 ]; then model="$(ask "Model ID for tier/coding-mid (write-once)" "$DEFAULT_MODEL_ID")"; else model=$DEFAULT_MODEL_ID; fi
  fi
  [[ $model =~ $MODEL_RE ]] || asf_die "that is not a model ID"
  app="$(app_name_for "${slug#*/}")"

  tmp="$work_dir/init"
  mkdir -p "$tmp"
  index="$tmp/index"
  GIT_INDEX_FILE="$index" g read-tree "$base"
  base_tree="$(g rev-parse "$base^{tree}")"

  # .factory/: only on the control repo, and only where its default branch has none; an existing
  # one is yours. Another repo is listed in the control repo by onboarding (plan-v0.3 §3.4).
  local control lane pack pack_url pack_ref
  control="$(asf_state_get control-repo)"
  is_control=1
  if [ -n "$control" ] && [ "$(lower "$control")" != "$(lower "$slug")" ]; then
    is_control=0
    asf_ok "the control repo is $control: no .factory/ here; factory onboard lists this repo there by a pull request"
    lane_not_applied "$control"
  elif blob_at "$base" .factory/factory.yaml >/dev/null; then
    asf_ok ".factory/ exists on $default_branch: left as it is"
    lane_not_applied "$slug"
    if ! blob_at "$base" .factory/factory.lock >/dev/null; then
      todo "pin the core pack in $slug: factory install --update, then merge the lock by a pull request (README §5.6); until then every run fails start check lock"
    fi
  else
    lane="$(pick_lane_number)"
    lane_number_ok "$lane" || asf_die "the session lane number is not a whole number from 0 to $CEILING_MAX_OPEN_PRS"
    pack="$(pick_pack)"
    pack_url="${pack% *}"
    pack_ref="${pack#* }"
    mkdir -p "$tmp/check/.factory/policies"
    factory_yaml "$app" "$login" "$ver" "$lane" "$pack_url" "$pack_ref" >"$tmp/check/.factory/factory.yaml"
    policy_yaml "$app" "$pack_url" >"$tmp/check/.factory/policies/local.yaml"
    models_yaml "$model" >"$tmp/check/.factory/models.yaml"
    write_lock "$tmp/check" "$pack_url" "$pack_ref"
    # The same validation the service runs (factory validate), before anything is written.
    if ! out="$(cd "$tmp/check" && node "$ASF_CORE_DIR/packages/cli/dist/bin.js" validate . 2>&1)"; then
      printf '%s\n' "$out" >&2
      rm -rf "$tmp"
      asf_die "the generated .factory/ does not validate (findings above)"
    fi
    stage_file .factory/factory.yaml "$tmp/check/.factory/factory.yaml"
    stage_file .factory/policies/local.yaml "$tmp/check/.factory/policies/local.yaml"
    stage_file .factory/models.yaml "$tmp/check/.factory/models.yaml"
    if [ -f "$tmp/check/.factory/factory.lock" ]; then
      stage_file .factory/factory.lock "$tmp/check/.factory/factory.lock"
    fi
    asf_state_set model-id "$model"
    asf_state_set pack-url "$pack_url"
    asf_state_set pack-ref "$pack_ref"
    asf_ok ".factory/ (app '$app', claude $ver, tier/coding-mid → $model, session lane number $lane, core pack $pack_ref) validates"
    if [ "$lane" = 0 ]; then
      asf_warn "session lane number 0: no session pull request gets a review brief until you raise it"
    fi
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

# The lock for a new .factory/ (plan-v0.3 §3.5): `factory install --update`, local, with your own
# git (the pack is fetched into a temporary bare repo and hashed; nothing from it runs). Without
# GitHub, or when the pack is not published yet, no lock is written: the .factory/ still validates,
# and every run fails start check lock until a lock pull request is merged.
write_lock() { # check dir, pack URL, pack tag
  local out
  if [ "$no_github" = 1 ]; then
    asf_skip "factory.lock (--no-github fetches no pack)"
    todo "pin the core pack: publish it at $2 $3, run factory install --update in the control repo and merge the lock (README §5.6)"
    return 0
  fi
  if out="$(cd "$1" && node "$ASF_CORE_DIR/packages/cli/dist/bin.js" install --update . 2>&1)"; then
    asf_ok "factory.lock: core $3 locked (commit and content hash)"
  else
    rm -f "$1/.factory/factory.lock"
    printf '%s\n' "$out" | sed 's/^/   /' >&2
    asf_warn "the core pack at $2 $3 could not be locked: asf-init goes without factory.lock"
    todo "publish the core pack at $2 $3 (README §5.6), then factory install --update in the control repo and merge the lock"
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

main
