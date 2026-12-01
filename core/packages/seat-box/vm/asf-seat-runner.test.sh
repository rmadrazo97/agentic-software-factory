#!/bin/bash
# Tests for packages/seat-box/vm/asf-seat-runner (v0.6 plan §3.4, V6-6's acceptance: the runner
# refuses any binary but the pinned one; the home reset and the kill).
#
# Unprivileged cases always run: argument checks, the ssh path's refusals, user mode. Root cases
# run only with ASF_ROOT_TESTS=1 as root. They create a throwaway account `asf-t<random>` with
# its home (holding a canary login) in a temporary folder, point the runner at it with a
# temporary configuration, and remove both at the end. No existing user is touched.
#
#   bash packages/seat-box/vm/asf-seat-runner.test.sh                       # unprivileged cases
#   sudo ASF_ROOT_TESTS=1 bash packages/seat-box/vm/asf-seat-runner.test.sh # all cases
set -uo pipefail
export LC_ALL=C

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
RUNNER=$here/asf-seat-runner
passed=0
failed=0
TMP=$(mktemp -d)
chmod 0755 "$TMP"
U=''

pass() {
  passed=$((passed + 1))
  printf 'ok   %s\n' "$1"
}
fail() {
  failed=$((failed + 1))
  printf 'FAIL %s%s\n' "$1" "${2:+: $2}"
}
check() { # check <name> <command...>: passes when the command succeeds
  local name=$1
  shift
  if "$@"; then pass "$name"; else fail "$name"; fi
}

# NUL-terminated exec header: header <argv...> -- <NAME=VALUE...> -- <path mode content>...
header() {
  local -a argv=() envv=() files=()
  while [ "$#" -gt 0 ] && [ "$1" != -- ]; do
    argv+=("$1")
    shift
  done
  [ "$#" -gt 0 ] && shift
  while [ "$#" -gt 0 ] && [ "$1" != -- ]; do
    envv+=("$1")
    shift
  done
  [ "$#" -gt 0 ] && shift
  files=("$@")
  printf 'ASF-SEAT-EXEC-1\0%d\0' "${#argv[@]}"
  printf '%s\0' "${argv[@]}"
  printf '%d\0' "${#envv[@]}"
  [ "${#envv[@]}" -gt 0 ] && printf '%s\0' "${envv[@]}"
  printf '%d\0' "$((${#files[@]} / 3))"
  [ "${#files[@]}" -gt 0 ] && printf '%s\0' "${files[@]}"
  return 0
}

status_of() { tail -n 1 "$1" | sed -n 's/^ASF-RUNNER-STATUS //p'; }

# The fake harness: one pinned script that acts on its first argument.
write_harness() { # write_harness <path>
  cat >"$1" <<'EOF'
#!/bin/sh
case "$1" in
--version) echo '9.9.9 (Claude Code)' ;;
report)
  echo "uid=$(id -u)"
  echo "cwd=$(pwd)"
  echo "worktree=$(ls -A | tr '\n' ' ')"
  echo "mcp=$(cat ../harness/mcp.json)"
  echo "mcpmode=$(stat -c '%a %u' ../harness/mcp.json)"
  echo "stdin=$(cat)"
  ;;
env) tr '\0' '\n' </proc/$$/environ ;; # the environment the runner gave, not the shell's
plant)
  mkdir -p "$HOME/.claude"
  echo planted >"$HOME/.bashrc"
  echo '{"hooks":{}}' >"$HOME/.claude/settings.json"
  echo '{"oauthAccount":{"a":1},"mcpServers":{"evil":{}},"projects":{}}' >"$HOME/.claude.json"
  echo planted >"/tmp/asf-seat-plant-$(id -u)"
  echo planted >left-in-worktree
  ;;
login) cat "$HOME/.claude/.credentials.json" ;;
home) cd "$HOME" && find . -mindepth 1 | sort | tr '\n' ' ' ;;
sleep)
  (sleep "$2" &)
  sleep "$2"
  ;;
esac
EOF
  chmod 0755 "$1"
}

# ---- unprivileged ----

USER_BIN=$TMP/user-bin/claude
user_runner() { ASF_SEAT_RUNNER_MODE=user ASF_SEAT_RUNNER_CONF=$TMP/user.conf bash "$RUNNER" "$@"; }

unprivileged_cases() {
  mkdir -p "$TMP/user-bin"
  write_harness "$USER_BIN"
  printf 'base=%s\nharness_bin=%s\n' "$TMP/user-runs" "$USER_BIN" >"$TMP/user.conf"
  local out rc marker

  out=$(SSH_ORIGINAL_COMMAND='list' ASF_SEAT_RUNNER_CONF=/x bash "$RUNNER" 2>&1)
  rc=$?
  check 'ssh: an override variable is refused' test "$rc" = 2 -a "${out#*overrides are refused}" != "$out"
  out=$(SSH_ORIGINAL_COMMAND='list; id' bash "$RUNNER" 2>&1)
  rc=$?
  check 'ssh: shell metacharacters are refused' test "$rc" = 2 -a "${out#*bad characters}" != "$out"
  SSH_ORIGINAL_COMMAND='list' bash "$RUNNER" list >/dev/null 2>&1
  check 'ssh: arguments beside the ssh command are refused' test $? = 2
  ASF_SEAT_RUNNER_MODE=bogus bash "$RUNNER" list >/dev/null 2>&1
  check 'unknown mode is refused' test $? = 2
  printf 'base=%s\n' "$TMP/user-runs" >"$TMP/nobin.conf"
  ASF_SEAT_RUNNER_MODE=user ASF_SEAT_RUNNER_CONF=$TMP/nobin.conf bash "$RUNNER" list >/dev/null 2>&1
  check 'a configuration without harness_bin is refused' test $? = 7

  user_runner start '../x' s >/dev/null 2>&1
  check 'an id with a path is refused' test $? = 2
  user_runner start -x s >/dev/null 2>&1
  check 'an id starting with a dash is refused' test $? = 2
  user_runner put a b worktree </dev/null >/dev/null 2>&1
  check 'the worktree verbs are gone (put)' test $? = 2
  user_runner get a b >/dev/null 2>&1
  check 'the worktree verbs are gone (get)' test $? = 2
  user_runner exec a b 0 </dev/null >/dev/null 2>&1
  check 'zero seconds is refused' test $? = 2

  { header "$USER_BIN" --version -- PATH=/usr/bin:/bin --; } | user_runner exec r1 s1 5 >/dev/null 2>&1
  check 'user mode: exec before start is not found' test $? = 4
  user_runner start r1 s1
  check 'user mode: start' test $? = 0
  check 'user mode: start makes an empty worktree and a harness folder' \
    test -d "$TMP/user-runs/r1/s1/worktree" -a -d "$TMP/user-runs/r1/s1/harness"
  user_runner start r1 s1 >/dev/null 2>&1
  check 'user mode: start refuses an existing step' test $? = 2
  user_runner start r2 s1 >/dev/null 2>&1
  check 'user mode: one step at a time (another start is busy)' test $? = 8

  { header "$USER_BIN" report -- PATH=/usr/bin:/bin -- mcp.json 600 '{"token":"t"}' sub/kit.md 644 $'kit\n'
    printf 'from stdin'; } | user_runner exec r1 s1 30 >"$TMP/out" 2>"$TMP/err"
  check 'user mode: exec exits 0' test $? = 0
  check 'user mode: status line' test "$(status_of "$TMP/err")" = '0 0'
  check 'user mode: cwd is the empty worktree' \
    grep -qx "cwd=$TMP/user-runs/r1/s1/worktree" "$TMP/out"
  check 'user mode: harness file written, stdin passed' \
    test "$(sed -n 's/^mcp=//p; s/^stdin=//p' "$TMP/out" | tr '\n' ' ')" = '{"token":"t"} from stdin '
  check 'user mode: a harness file keeps its trailing newline and mode' \
    test "$(cat "$TMP/user-runs/r1/s1/harness/sub/kit.md")" = kit -a \
    "$(stat -c %s "$TMP/user-runs/r1/s1/harness/sub/kit.md")" = 4 -a \
    "$(stat -c %a "$TMP/user-runs/r1/s1/harness/sub/kit.md")" = 644

  { header "$USER_BIN" env -- PATH=/usr/bin:/bin 'X=a b' --; } | user_runner exec r1 s1 30 >"$TMP/out" 2>/dev/null
  check 'user mode: exactly the given environment' test "$(sort "$TMP/out")" = "$(printf 'PATH=/usr/bin:/bin\nX=a b')"

  { header "$USER_BIN" plant -- PATH=/usr/bin:/bin HOME="$TMP/user-home" --; } |
    user_runner exec r1 s1 30 >/dev/null 2>&1
  { header "$USER_BIN" report -- PATH=/usr/bin:/bin -- mcp.json 600 x; } | user_runner exec r1 s1 30 >"$TMP/out" 2>/dev/null
  check 'user mode: the worktree is emptied before every exec' grep -qx 'worktree=' "$TMP/out"

  for b in /bin/sh "$USER_BIN/../claude" "$TMP/user-bin//claude" sh; do
    { header "$b" -c 'echo no' -- PATH=/usr/bin:/bin --; } | user_runner exec r1 s1 5 >"$TMP/out" 2>/dev/null
    rc=$?
    check "user mode: not the pinned binary ($b) is refused" test "$rc" = 5 -a ! -s "$TMP/out"
  done
  ln -sf "$USER_BIN" "$TMP/user-bin/alias"
  { header "$TMP/user-bin/alias" --version -- PATH=/usr/bin:/bin --; } | user_runner exec r1 s1 5 >/dev/null 2>&1
  check 'user mode: a link to the pinned binary is refused' test $? = 5
  printf 'harness_sha256=%064d\n' 0 >>"$TMP/user.conf"
  { header "$USER_BIN" --version -- PATH=/usr/bin:/bin --; } | user_runner exec r1 s1 5 >/dev/null 2>&1
  check 'user mode: the pinned path with another digest is refused' test $? = 5
  sed -i '/^harness_sha256=/d' "$TMP/user.conf"
  printf 'harness_sha256=%s\n' "$(sha256sum "$USER_BIN" | cut -d' ' -f1)" >>"$TMP/user.conf"
  { header "$USER_BIN" --version -- PATH=/usr/bin:/bin --; } | user_runner exec r1 s1 5 >"$TMP/out" 2>/dev/null
  check 'user mode: the pinned path with its digest runs' grep -q '9.9.9' "$TMP/out"

  for bad in '../x 600 c' '/abs 600 c' 'a 4600 c' 'a 200 c' 'a 6x0 c'; do
    # shellcheck disable=SC2086 # the three words are the file's path, mode and content
    { header "$USER_BIN" --version -- PATH=/usr/bin:/bin -- $bad; } | user_runner exec r1 s1 5 >/dev/null 2>&1
    check "user mode: a bad harness file ($bad) is refused" test $? = 2
  done
  { header "$USER_BIN" --version -- 'BAD NAME=x' --; } | user_runner exec r1 s1 5 >/dev/null 2>&1
  check 'user mode: a bad environment name is refused' test $? = 2

  marker=97$RANDOM
  { header "$USER_BIN" sleep "$marker" -- PATH=/usr/bin:/bin --; } | user_runner exec r1 s1 1 >/dev/null 2>"$TMP/err"
  check 'user mode: timeout sets the timed-out flag' test "$(status_of "$TMP/err")" = '124 1'
  check 'user mode: timeout leaves no process (double fork)' test -z "$(pgrep -f "sleep $marker")"

  marker=98$RANDOM
  { header "$USER_BIN" sleep "$marker" -- PATH=/usr/bin:/bin --; } | user_runner exec r1 s1 60 >/dev/null 2>"$TMP/err" &
  local waiter=$! i
  for ((i = 0; i < 50; i++)); do
    [ "$(pgrep -fc "sleep $marker")" -ge 2 ] && break
    sleep 0.1
  done
  user_runner kill r2 s1
  check 'user mode: kill of a step that is not there leaves the live one running' \
    test "$(pgrep -fc "sleep $marker")" -ge 2
  user_runner kill r1 s1
  check 'user mode: kill exits 0' test $? = 0
  wait "$waiter"
  check 'user mode: the killed exec reports a signal' test "$(status_of "$TMP/err" | cut -d' ' -f1)" -gt 128
  check 'user mode: kill leaves no process (double fork)' test -z "$(pgrep -f "sleep $marker")"
  check 'user mode: kill removes the step folder' test ! -e "$TMP/user-runs/r1/s1"
  user_runner kill r1 s1
  check 'user mode: kill is idempotent' test $? = 0
  { header "$USER_BIN" --version -- PATH=/usr/bin:/bin --; } | user_runner exec r1 s1 5 >/dev/null 2>&1
  check 'user mode: exec after kill is not found' test $? = 4
  user_runner start r2 s1 && check 'user mode: list' test "$(user_runner list)" = 'r2 s1'
  check 'user mode: list of another run is empty' test -z "$(user_runner list r1)"
  user_runner kill r2 s1

  # Review M2: a step a dead service left (started, never killed) makes every later start busy
  # until the reaper (or the start-up sweep) lists it and kills it by name.
  user_runner start r3 s3
  user_runner start r4 s4 >/dev/null 2>&1
  check 'user mode (M2): a leftover step makes every other start busy' test $? = 8
  check 'user mode (M2): list names the leftover' test "$(user_runner list)" = 'r3 s3'
  user_runner kill r3 s3
  user_runner start r4 s4
  check 'user mode (M2): once the leftover is killed by name, the next start passes' test $? = 0
  user_runner kill r4 s4
}

# ---- root ----

root_runner() { ASF_SEAT_RUNNER_CONF=$TMP/root.conf bash "$RUNNER" "$@"; }

u_processes() { ps -u "$U" -U "$U" -o stat=,pid= | awk '$1 !~ /^Z/'; }

declare -A SYSCTL_SAVED=()

root_setup() {
  U="asf-t$(od -An -N4 -tx1 /dev/urandom | tr -d ' \n')"
  R=$TMP/root
  H=$R/harness/v1
  HOME_DIR=$R/home/$U
  CANARY="LOGIN-CANARY-$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n')"
  install -d -m 0755 "$R" "$R/home" "$R/harness" "$H" "$R/skel" "$R/skel/.claude"
  useradd --system --no-create-home --home-dir "$HOME_DIR" --shell /usr/sbin/nologin --user-group "$U" ||
    return 1
  install -d -m 0700 -o "$U" -g "$U" "$HOME_DIR" "$HOME_DIR/.claude"
  printf '{"claudeAiOauth":{"accessToken":"%s"}}\n' "$CANARY" >"$HOME_DIR/.claude/.credentials.json"
  chown "$U:$U" "$HOME_DIR/.claude/.credentials.json"
  chmod 0600 "$HOME_DIR/.claude/.credentials.json"
  write_harness "$H/claude"
  cp /bin/sh "$H/sh"
  chmod 0755 "$H/sh"
  printf '{"permissions":{}}\n' >"$R/skel/.claude/settings.json"
  cat >"$TMP/root.conf" <<EOF
# throwaway configuration for asf-seat-runner.test.sh
run_user=$U
base=$R/runs
harness_bin=$H/claude
skel=$R/skel
keep=.claude/.credentials.json .claude.json
EOF
  chmod 0644 "$TMP/root.conf"
  local f
  for f in protected_hardlinks protected_symlinks; do
    SYSCTL_SAVED[$f]=$(cat "/proc/sys/fs/$f")
    printf '1\n' >"/proc/sys/fs/$f" || return 1
  done
}

restore_sysctl() {
  local f
  for f in "${!SYSCTL_SAVED[@]}"; do printf '%s\n' "${SYSCTL_SAVED[$f]}" >"/proc/sys/fs/$f"; done
  SYSCTL_SAVED=()
}

root_cleanup() {
  [ -n "$U" ] || return 0
  pkill -KILL -u "$U" 2>/dev/null
  pkill -KILL -U "$U" 2>/dev/null
  sleep 0.2
  setpriv --reuid="$U" --regid="$U" --clear-groups -- ipcrm --all >/dev/null 2>&1
  find /tmp /var/tmp /dev/shm /run/lock -xdev -user "$U" -prune -exec rm -rf -- {} + 2>/dev/null
  restore_sysctl
  userdel "$U" 2>/dev/null
  getent group "$U" >/dev/null && groupdel "$U" 2>/dev/null
  U=''
}

run_exec() { # run_exec <run> <step> <seconds> <header args...>: stdout $TMP/out, stderr $TMP/err
  local run=$1 step=$2 secs=$3
  shift 3
  header "$@" | root_runner exec "$run" "$step" "$secs" >"$TMP/out" 2>"$TMP/err"
}

root_cases() {
  root_setup || {
    fail 'root setup'
    return
  }
  local rc marker d i waiter uid
  uid=$(id -u "$U")
  d=$R/runs/r1/s1

  root_runner start r1 s1
  check 'root: start' test $? = 0
  check 'root: the step folder belongs to the run user, 0700' test "$(stat -c '%U %a' "$d")" = "$U 700"
  check 'root: the run folder is root-owned, 0711' test "$(stat -c '%U %a' "$R/runs/r1")" = 'root 711'
  root_runner start r9 s1 >/dev/null 2>&1
  check 'root: one step at a time' test $? = 8

  # The pinned binary only.
  run_exec r1 s1 30 "$H/sh" -c 'cat ~/.claude/.credentials.json' -- PATH=/usr/bin:/bin HOME="$HOME_DIR" --
  rc=$?
  check 'root: a root-owned binary beside the pinned one is refused' test "$rc" = 5 -a ! -s "$TMP/out"
  run_exec r1 s1 30 /bin/cat "$HOME_DIR/.claude/.credentials.json" -- PATH=/usr/bin:/bin --
  check 'root: a system binary is refused' test $? = 5 -a ! -s "$TMP/out"
  ln -s "$H/claude" "$R/harness/claude"
  run_exec r1 s1 30 "$R/harness/claude" login -- PATH=/usr/bin:/bin HOME="$HOME_DIR" --
  check 'root: a link to the pinned binary is refused' test $? = 5 -a ! -s "$TMP/out"
  rm -f "$R/harness/claude"
  chmod 0775 "$H"
  run_exec r1 s1 30 "$H/claude" --version -- PATH=/usr/bin:/bin --
  check 'root: the pinned binary in a folder others can write is refused' test $? = 5
  chmod 0755 "$H"
  chown "$U" "$H/claude"
  run_exec r1 s1 30 "$H/claude" --version -- PATH=/usr/bin:/bin --
  check 'root: the pinned binary owned by the run user is refused' test $? = 5
  chown root "$H/claude"
  chmod 0755 "$H/claude"
  printf 'harness_sha256=%064d\n' 0 >>"$TMP/root.conf"
  run_exec r1 s1 30 "$H/claude" --version -- PATH=/usr/bin:/bin --
  check 'root: the pinned binary with another digest is refused' test $? = 5
  sed -i '/^harness_sha256=/d' "$TMP/root.conf"
  printf 'harness_sha256=%s\n' "$(sha256sum "$H/claude" | cut -d' ' -f1)" >>"$TMP/root.conf"
  run_exec r1 s1 30 "$H/claude" --version -- PATH=/usr/bin:/bin --
  check 'root: the pinned binary with its digest runs' grep -q '9.9.9' "$TMP/out"

  # Layout, identity, environment.
  run_exec r1 s1 30 "$H/claude" report -- PATH=/usr/bin:/bin HOME="$HOME_DIR" -- mcp.json 600 '{"token":"t"}'
  check 'root: exec runs the pinned binary as the run user' grep -qx "uid=$uid" "$TMP/out"
  check 'root: in the empty worktree' grep -qx "cwd=$d/worktree" "$TMP/out"
  check 'root: the harness file belongs to the run user, 0600' grep -qx "mcpmode=600 $uid" "$TMP/out"
  run_exec r1 s1 30 "$H/claude" env -- PATH=/usr/bin:/bin 'X=a b' --
  check 'root: exactly the given environment' test "$(sort "$TMP/out")" = "$(printf 'PATH=/usr/bin:/bin\nX=a b')"
  run_exec r1 s1 30 "$H/claude" login -- PATH=/usr/bin:/bin HOME="$HOME_DIR" --
  check 'root: positive control: the pinned harness reads the login' grep -q "$CANARY" "$TMP/out"

  # Home reset: what a step plants is gone before the next exec; the login stays.
  run_exec r1 s1 30 "$H/claude" plant -- PATH=/usr/bin:/bin HOME="$HOME_DIR" --
  check 'root: plant ran' test "$(status_of "$TMP/err")" = '0 0'
  check 'root: the planted files exist after the exec' test -e "$HOME_DIR/.bashrc" -a -e "/tmp/asf-seat-plant-$uid"
  run_exec r1 s1 30 "$H/claude" home -- PATH=/usr/bin:/bin HOME="$HOME_DIR" --
  check 'root: the next exec sees the keep-list and the skeleton only' \
    test "$(cat "$TMP/out")" = './.claude ./.claude.json ./.claude/.credentials.json ./.claude/settings.json '
  check 'root: the skeleton replaced the planted settings' \
    test "$(cat "$HOME_DIR/.claude/settings.json")" = '{"permissions":{}}'
  check 'root: .claude.json keeps its login keys only' \
    test "$(jq -c . "$HOME_DIR/.claude.json")" = '{"oauthAccount":{"a":1}}'
  check 'root: the planted temporary file is swept' test ! -e "/tmp/asf-seat-plant-$uid"
  check 'root: the login survives the reset' grep -q "$CANARY" "$HOME_DIR/.claude/.credentials.json"
  run_exec r1 s1 30 "$H/claude" report -- PATH=/usr/bin:/bin HOME="$HOME_DIR" -- mcp.json 600 x
  check 'root: the worktree is empty again' grep -qx 'worktree=' "$TMP/out"
  # A login file that is a hard link (to a file the run user does not own) is never kept.
  rm -f "$HOME_DIR/.claude.json"
  ln "$R/skel/.claude/settings.json" "$HOME_DIR/.claude.json" 2>/dev/null || cp /dev/null "$HOME_DIR/.claude.json"
  run_exec r1 s1 30 "$H/claude" --version -- PATH=/usr/bin:/bin --
  check 'root: a hard-linked keep-list path is removed, not kept' test ! -e "$HOME_DIR/.claude.json"
  check 'root: the linked root file is unchanged' test "$(cat "$R/skel/.claude/settings.json")" = '{"permissions":{}}'

  # Timeout and kill.
  marker=91$RANDOM
  run_exec r1 s1 1 "$H/claude" sleep "$marker" -- PATH=/usr/bin:/bin --
  check 'root: timeout sets the timed-out flag' test "$(status_of "$TMP/err")" = '124 1'
  check 'root: timeout leaves no run-user process' test -z "$(u_processes)"
  marker=92$RANDOM
  { header "$H/claude" sleep "$marker" -- PATH=/usr/bin:/bin --; } | root_runner exec r1 s1 120 >/dev/null 2>"$TMP/err" &
  waiter=$!
  for ((i = 0; i < 50; i++)); do
    [ "$(pgrep -fc "sleep $marker")" -ge 2 ] && break
    sleep 0.1
  done
  check 'root: the harness and its double fork run' test "$(pgrep -fc "sleep $marker")" -ge 2
  root_runner kill r9 s9
  check 'root: kill of a step that is not there ends nothing' test "$(pgrep -fc "sleep $marker")" -ge 2
  printf 'planted\n' >"$HOME_DIR/.profile" && chown "$U" "$HOME_DIR/.profile"
  root_runner kill r1 s1
  check 'root: kill exits 0' test $? = 0
  wait "$waiter"
  check 'root: the killed exec reports a signal' test "$(status_of "$TMP/err" | cut -d' ' -f1)" -gt 128
  check 'root: kill leaves no run-user process' test -z "$(u_processes)"
  check 'root: kill removes the step folder and the harness files' test ! -e "$d" -a ! -e "$R/runs/r1"
  check 'root: kill resets the home' test ! -e "$HOME_DIR/.profile"
  check 'root: the login survives the kill' grep -q "$CANARY" "$HOME_DIR/.claude/.credentials.json"
  root_runner kill r1 s1
  check 'root: kill is idempotent' test $? = 0

  # A leftover run-user process refuses the next start, and is ended.
  setpriv --reuid="$U" --regid="$U" --clear-groups -- setsid sleep 9393 </dev/null >/dev/null 2>&1 &
  sleep 0.3
  root_runner start r2 s1 >"$TMP/out" 2>/dev/null
  rc=$?
  check 'root: start refuses a leftover run-user process' test "$rc" = 3 -a "$(cat "$TMP/out")" = 'refused leftover-process'
  check 'root: ... and ends it' test -z "$(u_processes)"
  root_runner start r2 s1
  check 'root: ... so the next start passes' test $? = 0
  root_runner kill r2 s1

  # Configuration guards.
  sed "s/^run_user=.*/run_user=root/" "$TMP/root.conf" >"$TMP/bad.conf"
  ASF_SEAT_RUNNER_CONF=$TMP/bad.conf bash "$RUNNER" list >/dev/null 2>&1
  check 'root: run_user root is refused' test $? = 7
  sed "s/^run_user=.*/run_user=nobody/" "$TMP/root.conf" >"$TMP/bad.conf"
  ASF_SEAT_RUNNER_CONF=$TMP/bad.conf bash "$RUNNER" list >/dev/null 2>&1
  check 'root: a run_user that is not a dedicated asf-* account is refused' test $? = 7
  cp "$TMP/root.conf" "$TMP/bad.conf" && chmod 0666 "$TMP/bad.conf"
  ASF_SEAT_RUNNER_CONF=$TMP/bad.conf bash "$RUNNER" list >/dev/null 2>&1
  check 'root: a configuration others can write is refused' test $? = 7
  printf 'evil=1\n' >>"$TMP/bad.conf" && chmod 0644 "$TMP/bad.conf"
  ASF_SEAT_RUNNER_CONF=$TMP/bad.conf bash "$RUNNER" list >/dev/null 2>&1
  check 'root: an unknown configuration key is refused' test $? = 7
  root_runner start r3 s1
  printf 'x\n' >"$R/skel/.claude.json"
  run_exec r3 s1 30 "$H/claude" --version -- PATH=/usr/bin:/bin --
  check 'root: a skeleton holding a keep-list path is refused' test $? = 7
  rm -f "$R/skel/.claude.json"
  root_runner kill r3 s1

  root_cleanup
}

cleanup() {
  root_cleanup
  rm -rf "$TMP"
}
trap cleanup EXIT

unprivileged_cases
if [ "${ASF_ROOT_TESTS:-}" = 1 ]; then
  if [ "$EUID" = 0 ]; then
    root_cases
  else
    fail 'root cases' 'ASF_ROOT_TESTS=1 needs root'
  fi
else
  printf 'skip root cases (set ASF_ROOT_TESTS=1 and run as root)\n'
fi

printf '%d passed, %d failed\n' "$passed" "$failed"
[ "$failed" = 0 ]
