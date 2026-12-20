#!/bin/bash
# Tests for vm/asf-runner (plan §3; invariants 2, 4, 5, 7 of §13).
#
# Unprivileged cases always run: argument checks, the ssh path's refusals, user mode.
# Root cases run only with ASF_ROOT_TESTS=1 as root. They create a throwaway account
# `asf-t<random>` with its home in a temporary folder, point the runner at it with a
# temporary configuration, and remove both at the end. No existing user is touched.
#
#   bash vm/asf-runner.test.sh                       # unprivileged cases
#   sudo ASF_ROOT_TESTS=1 bash vm/asf-runner.test.sh # all cases
set -uo pipefail
export LC_ALL=C

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
RUNNER=$here/asf-runner
passed=0
failed=0
TMP=$(mktemp -d)
chmod 0755 "$TMP"
U=''
LISTENER_PID=''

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

# NUL-terminated exec header: header <cwd> <argv...> -- <NAME=VALUE...>
header() {
  local cwd=$1
  shift
  local -a argv=() envv=()
  while [ "$#" -gt 0 ] && [ "$1" != -- ]; do
    argv+=("$1")
    shift
  done
  [ "$#" -gt 0 ] && shift
  envv=("$@")
  printf 'ASF-EXEC-1\0%s\0%d\0' "$cwd" "${#argv[@]}"
  printf '%s\0' "${argv[@]}"
  printf '%d\0' "${#envv[@]}"
  [ "${#envv[@]}" -gt 0 ] && printf '%s\0' "${envv[@]}"
  return 0
}

status_of() { # the runner's status line from a stderr file
  tail -n 1 "$1" | sed -n 's/^ASF-RUNNER-STATUS //p'
}

tar_of() { # tar_of <dir> <files...>: a tar of files relative to dir on stdout
  local d=$1
  shift
  tar -C "$d" -cf - "$@"
}

# ---- unprivileged ----

user_runner() { ASF_RUNNER_MODE=user ASF_RUNNER_CONF=$TMP/user.conf bash "$RUNNER" "$@"; }

unprivileged_cases() {
  printf 'base=%s\n' "$TMP/user-runs" >"$TMP/user.conf"
  local out rc

  out=$(SSH_ORIGINAL_COMMAND='list' ASF_RUNNER_CONF=/x bash "$RUNNER" 2>&1)
  rc=$?
  check 'ssh: an override variable is refused' test "$rc" = 2 -a "${out#*overrides are refused}" != "$out"

  out=$(SSH_ORIGINAL_COMMAND='list; id' bash "$RUNNER" 2>&1)
  rc=$?
  check 'ssh: shell metacharacters are refused' test "$rc" = 2 -a "${out#*bad characters}" != "$out"

  out=$(SSH_ORIGINAL_COMMAND='list' bash "$RUNNER" list 2>&1)
  rc=$?
  check 'ssh: arguments beside the ssh command are refused' test "$rc" = 2

  out=$(ASF_RUNNER_MODE=bogus bash "$RUNNER" list 2>&1)
  check 'unknown mode is refused' test $? = 2

  user_runner create '../x' s >/dev/null 2>&1
  check 'an id with a path is refused' test $? = 2
  user_runner create -x s >/dev/null 2>&1
  check 'an id starting with a dash is refused' test $? = 2
  user_runner frobnicate a b >/dev/null 2>&1
  check 'an unknown verb is refused' test $? = 2
  user_runner exec a b 0 </dev/null >/dev/null 2>&1
  check 'zero seconds is refused' test $? = 2

  user_runner create r1 s1
  check 'user mode: create' test $? = 0
  user_runner create r1 s1 >/dev/null 2>&1
  check 'user mode: create refuses an existing step' test $? = 2
  user_runner put r1 s1 ../x </dev/null >/dev/null 2>&1
  check 'user mode: put refuses an escaping destination' test $? = 2

  mkdir -p "$TMP/src"
  printf 'one\n' >"$TMP/src/a.txt"
  printf 'ignored.txt\n' >"$TMP/src/.gitignore"
  tar_of "$TMP/src" a.txt .gitignore | user_runner put r1 s1 worktree
  check 'user mode: put into the worktree' test $? = 0
  check 'user mode: put made a base commit' test -d "$TMP/user-runs/r1/s1/worktree/.git"

  local marker="sleep 9771$RANDOM"
  { header worktree /bin/sh -c "($marker &) ; cat a.txt; cat; echo u > u.txt; echo i > ignored.txt; ln -s a.txt l" \
    -- PATH=/usr/bin:/bin 'X=a b'
    printf 'from stdin'; } | user_runner exec r1 s1 30 >"$TMP/out" 2>"$TMP/err"
  check 'user mode: exec exits 0' test $? = 0
  check 'user mode: exec stdout and stdin' test "$(cat "$TMP/out")" = "$(printf 'one\nfrom stdin')"
  check 'user mode: exec status line' test "$(status_of "$TMP/err")" = '0 0'
  check 'user mode: no process left after a clean exit' test -z "$(pgrep -f "$marker")"

  { header worktree /usr/bin/env -- PATH=/usr/bin:/bin 'X=a b'; } | user_runner exec r1 s1 30 >"$TMP/out" 2>/dev/null
  check 'user mode: exec sees exactly the given environment' test "$(sort "$TMP/out")" = "$(printf 'PATH=/usr/bin:/bin\nX=a b')"

  marker="sleep 9772$RANDOM"
  { header worktree /bin/sh -c "($marker &) ; $marker" -- PATH=/usr/bin:/bin; } |
    user_runner exec r1 s1 1 >/dev/null 2>"$TMP/err"
  check 'user mode: timeout sets the timed-out flag' test "$(status_of "$TMP/err")" = '124 1'
  check 'user mode: timeout leaves no process (double fork)' test -z "$(pgrep -f "$marker")"

  { header worktree /bin/sh -c 'exit 0' -- PATH=/usr/bin:/bin 'BAD NAME=x'; } | user_runner exec r1 s1 5 >/dev/null 2>&1
  check 'user mode: a bad environment name is refused' test $? = 2
  { header ../x /bin/sh -c 'exit 0' --; } | user_runner exec r1 s1 5 >/dev/null 2>&1
  check 'user mode: an escaping cwd is refused' test $? = 2
  { header worktree sh -c 'exit 0' --; } | user_runner exec r1 s1 5 >/dev/null 2>&1
  check 'user mode: a relative argv[0] is refused' test $? = 2

  user_runner get r1 s1 >"$TMP/get.tar"
  check 'user mode: get exits 0' test $? = 0
  local listing
  listing=$(tar -tf "$TMP/get.tar" | sort | tr '\n' ' ')
  check 'user mode: get has tracked and untracked files, no ignored ones, no .git' \
    test "$listing" = '.gitignore a.txt l u.txt '
  check 'user mode: get keeps a symlink a link' test -n "$(tar -tvf "$TMP/get.tar" | grep '^l.* l -> a.txt$')"

  check 'user mode: list' test "$(user_runner list)" = 'r1 s1'
  check 'user mode: list of another run is empty' test -z "$(user_runner list r2)"
  # AU-7: the toolchain manifest read takes no argument and prints only validated lines.
  user_runner toolchains extra >/dev/null 2>&1
  check 'AU-7: toolchains takes no argument' test $? = 2
  out=$(user_runner toolchains 2>&1)
  check 'AU-7: toolchains exits 0 and prints only node/rust version lines' \
    test "$?" = 0 -a -z "$(printf '%s\n' "$out" | grep -Ev '^((node|rust) [0-9]+\.[0-9]+\.[0-9]+)?$')"
  # The machines screen: the stats read takes no argument, prints only validated key=value lines,
  # takes no lock and kills nothing (a live step's process survives it).
  user_runner stats extra >/dev/null 2>&1
  check 'stats takes no argument' test $? = 2
  out=$(user_runner stats 2>/dev/null)
  check 'stats exits 0 and prints only validated key=value lines' \
    test "$?" = 0 -a -z "$(printf '%s\n' "$out" |
      grep -Ev '^(os=[A-Za-z0-9][A-Za-z0-9 ._()/+,:-]{0,99}|(mem_total|mem_available|disk_total|disk_used)_bytes=[0-9]+|uptime_seconds=[0-9]+)?$')"
  if [ -r /proc/meminfo ] && [ -r /proc/uptime ]; then
    check 'stats reports memory, disk and uptime on Linux' \
      test -n "$(printf '%s\n' "$out" | grep -E '^mem_total_bytes=[1-9]')" \
      -a -n "$(printf '%s\n' "$out" | grep -E '^mem_available_bytes=[0-9]')" \
      -a -n "$(printf '%s\n' "$out" | grep -E '^disk_total_bytes=[1-9]')" \
      -a -n "$(printf '%s\n' "$out" | grep -E '^uptime_seconds=[0-9]')"
  fi
  sleep 60 &
  local live=$!
  user_runner stats >/dev/null 2>&1
  check 'stats kills nothing' kill -0 "$live"
  kill "$live" 2>/dev/null
  wait "$live" 2>/dev/null
  if command -v flock >/dev/null 2>&1; then
    (
      exec 9>>"$TMP/user-runs.lock"
      flock 9
      sleep 3
    ) &
    local holder=$!
    sleep 0.5
    ASF_RUNNER_MODE=user ASF_RUNNER_CONF=$TMP/user.conf timeout 2 bash "$RUNNER" stats >/dev/null 2>&1
    check 'stats answers while the runner lock is held' test $? = 0
    wait "$holder" 2>/dev/null
  fi
  user_runner destroy r1 s1 && user_runner destroy r1 s1
  check 'user mode: destroy is idempotent' test $? = 0
  check 'user mode: destroy removes the folder' test ! -e "$TMP/user-runs/r1/s1"
  { header worktree /bin/true --; } | user_runner exec r1 s1 5 >/dev/null 2>&1
  check 'user mode: exec after destroy is not found' test $? = 4

  # Isolation review, finding 3: a tracked file that matches .gitignore stays in the worktree
  # export (it used to be left out, so export read it as deleted); new ignored files stay out.
  mkdir -p "$TMP/src3"
  printf '*.env\nignored.txt\n' >"$TMP/src3/.gitignore"
  printf 'EXAMPLE=1\n' >"$TMP/src3/example.env"
  user_runner create r3 s1 && tar_of "$TMP/src3" .gitignore example.env | user_runner put r3 s1 worktree
  { header worktree /bin/sh -c 'echo x > new.env; echo i > ignored.txt' -- PATH=/usr/bin:/bin; } |
    user_runner exec r3 s1 30 >/dev/null 2>&1
  listing=$(user_runner get r3 s1 | tar -tf - | sort | tr '\n' ' ')
  check 'user mode: a tracked file matching .gitignore is exported; new ignored files are not' \
    test "$listing" = '.gitignore example.env '
  user_runner destroy r3 s1

  # V3-11 request 2: ignored harness config written by the step is exported (publish refuses
  # it), at any depth and in any case; other ignored files stay out.
  mkdir -p "$TMP/src5"
  printf '.claude/\n.CLAUDE/\n.mcp.json\nignored.txt\n' >"$TMP/src5/.gitignore"
  user_runner create r5 s1 && tar_of "$TMP/src5" .gitignore | user_runner put r5 s1 worktree
  { header worktree /bin/sh -c 'mkdir -p .claude a/.claude .CLAUDE; echo {} > .claude/settings.json;
      echo {} > a/.claude/settings.local.json; echo {} > .CLAUDE/x.json; echo {} > .mcp.json; echo i > ignored.txt' \
    -- PATH=/usr/bin:/bin; } | user_runner exec r5 s1 30 >/dev/null 2>&1
  listing=$(user_runner get r5 s1 | tar -tf - | sort | tr '\n' ' ')
  check 'user mode: get exports ignored .claude/** and .mcp.json, no other ignored file' \
    test "$listing" = '.CLAUDE/x.json .claude/settings.json .gitignore .mcp.json a/.claude/settings.local.json '
  user_runner destroy r5 s1

  # Isolation review, finding 6: the verbs are serialised. An exec waiting for the lock while a
  # destroy removes its step finds no step; it never starts a child in a deleted folder.
  user_runner create r4 s1
  exec 8>>"$TMP/user-runs.lock"
  flock 8
  { header worktree /bin/sh -c 'echo started' -- PATH=/usr/bin:/bin; } |
    user_runner exec r4 s1 30 >"$TMP/lock.out" 2>/dev/null 8>&- &
  local waiter=$!
  sleep 0.5
  rm -rf "$TMP/user-runs/r4/s1"
  exec 8>&-
  wait "$waiter"
  rc=$?
  check 'user mode: an exec that waited for the lock finds its step destroyed' test "$rc" = 4 -a ! -s "$TMP/lock.out"
}

# ---- root ----

root_runner() { ASF_RUNNER_CONF=$TMP/root.conf bash "$RUNNER" "$@"; }

as_u() { setpriv --reuid="$U" --regid="$U" --clear-groups -- "$@"; }

# Live processes of the run user (a zombie has already ended; reaping is PID 1's job).
u_processes() { ps -u "$U" -U "$U" -o stat=,pid= | awk '$1 !~ /^Z/'; }

# SysV IPC objects the run user owns or created, one line each.
u_ipc() {
  local f u
  u=$(id -u "$U")
  for f in /proc/sysvipc/msg /proc/sysvipc/sem /proc/sysvipc/shm; do
    awk -v u="$u" 'NR == 1 { for (i = 1; i <= NF; i++) { if ($i == "uid") a = i; if ($i == "cuid") b = i }; next }
      $a == u || $b == u' "$f"
  done
}

start_listener() { # prints the port of a TCP listener on 127.0.0.1
  python3 -c '
import socket, sys, time
s = socket.socket(); s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
s.bind(("127.0.0.1", int(sys.argv[1]))); s.listen(16)
print(s.getsockname()[1], flush=True)
while True:
    c, _ = s.accept(); c.close()
' "$1" >"$TMP/listener.port" &
  LISTENER_PID=$!
  local i
  for ((i = 0; i < 50; i++)); do
    [ -s "$TMP/listener.port" ] && break
    sleep 0.1
  done
}
stop_listener() {
  [ -n "$LISTENER_PID" ] && kill "$LISTENER_PID" 2>/dev/null && wait "$LISTENER_PID" 2>/dev/null
  LISTENER_PID=''
}

free_port() {
  python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1])'
}

root_setup() {
  U="asf-t$(od -An -N4 -tx1 /dev/urandom | tr -d ' \n')"
  R=$TMP/root
  H=$R/harness/v1
  HOME_DIR=$R/home/$U
  install -d -m 0755 "$R" "$R/home" "$R/harness" "$H" "$R/skel" "$R/skel/.claude"
  useradd --system --no-create-home --home-dir "$HOME_DIR" --shell /usr/sbin/nologin --user-group "$U" ||
    return 1
  install -d -m 0700 -o "$U" -g "$U" "$HOME_DIR"
  printf '#!/bin/sh\necho "9.9.9 (Claude Code)"\n' >"$H/claude"
  cp /bin/sh "$H/sh"
  cp /usr/bin/env "$H/env"
  chmod 0755 "$H/claude" "$H/sh" "$H/env"
  printf '{"permissions":{}}\n' >"$R/skel/.claude/settings.json"
  API_PORT=$(free_port)
  MCP_PORT=$(free_port)
  cat >"$TMP/root.conf" <<EOF
# throwaway configuration for asf-runner.test.sh
run_user=$U
base=$R/runs
harness_dir=$R/harness
skel=$R/skel
keep=.claude/.credentials.json .claude.json
api_port=$API_PORT
mcp_port=$MCP_PORT
EOF
  chmod 0644 "$TMP/root.conf"
  # The runner needs both link protections (isolation review, finding 4); set them for the run
  # and put back what was there.
  local f
  for f in protected_hardlinks protected_symlinks; do
    SYSCTL_SAVED[$f]=$(cat "/proc/sys/fs/$f")
    printf '1\n' >"/proc/sys/fs/$f" || return 1
  done
}

declare -A SYSCTL_SAVED=()
restore_sysctl() {
  local f
  for f in "${!SYSCTL_SAVED[@]}"; do printf '%s\n' "${SYSCTL_SAVED[$f]}" >"/proc/sys/fs/$f"; done
  SYSCTL_SAVED=()
}

root_cleanup() {
  [ -n "$U" ] || return 0
  stop_listener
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

new_step() { # new_step <run> <step>: create and put one file
  root_runner create "$1" "$2" >/dev/null && printf 'one\n' >"$TMP/src/a.txt" &&
    tar_of "$TMP/src" a.txt .gitignore | root_runner put "$1" "$2" worktree
}

run_exec() { # run_exec <run> <step> <seconds> <argv...> [-- env...]: stdout to $TMP/out, stderr $TMP/err
  local run=$1 step=$2 secs=$3
  shift 3
  header worktree "$@" | root_runner exec "$run" "$step" "$secs" >"$TMP/out" 2>"$TMP/err"
}

root_cases() {
  root_setup || {
    fail 'root setup'
    return
  }
  local out rc t0 marker step_dir

  root_runner create r1 s1
  check 'root: create' test $? = 0
  step_dir=$R/runs/r1/s1
  check 'root: the step folder belongs to the run user, 0700' test "$(stat -c '%U %a' "$step_dir")" = "$U 700"
  check 'root: the run folder is root-owned, 0711' test "$(stat -c '%U %a' "$R/runs/r1")" = 'root 711'

  printf 'one\n' >"$TMP/src/a.txt"
  printf 'ignored.txt\n' >"$TMP/src/.gitignore"
  tar_of "$TMP/src" a.txt .gitignore | root_runner put r1 s1 worktree
  check 'root: put' test $? = 0
  check 'root: put files belong to the run user' test "$(stat -c '%U' "$step_dir/worktree/a.txt")" = "$U"
  check 'root: put made a base commit' test -d "$step_dir/worktree/.git"

  run_exec r1 s1 30 "$H/env" -- PATH=/usr/bin:/bin 'X=a b'
  check 'root: exec sees exactly the given environment' \
    test "$(sort "$TMP/out")" = "$(printf 'PATH=/usr/bin:/bin\nX=a b')"
  run_exec r1 s1 30 "$H/sh" -c 'id -u; cat' -- PATH=/usr/bin:/bin
  check 'root: exec runs as the run user' test "$(head -n 1 "$TMP/out")" = "$(id -u "$U")"

  # Invariant 4: only the pinned, root-owned binary.
  run_exec r1 s1 30 /bin/sh -c true --
  check 'root: a binary outside the harness folder is refused' test $? = 5
  ln -s /bin/sh "$H/link"
  run_exec r1 s1 30 "$H/link" -c true --
  check 'root: a harness symlink leading outside is refused' test $? = 5
  cp /bin/sh "$H/user-owned" && chown "$U" "$H/user-owned"
  run_exec r1 s1 30 "$H/user-owned" -c true --
  check 'root: a harness file the run user owns is refused' test $? = 5
  run_exec r1 s1 30 "$H/../v1/claude" --version --
  check 'root: the pinned binary runs' test "$(cat "$TMP/out")" = '9.9.9 (Claude Code)'

  # Invariant 5: home reset; the keep-list survives unopened.
  install -d -o "$U" -g "$U" "$HOME_DIR/.claude" "$HOME_DIR/.config"
  printf 'test-login-placeholder\n' >"$HOME_DIR/.claude/.credentials.json"
  printf '{}\n' >"$HOME_DIR/.claude.json"
  printf 'planted\n' >"$HOME_DIR/.claude/planted.json"
  printf 'planted\n' >"$HOME_DIR/.claude/settings.json"
  printf 'planted\n' >"$HOME_DIR/.bashrc"
  printf 'planted\n' >"$HOME_DIR/.config/x"
  chown -R "$U:$U" "$HOME_DIR"
  as_u /bin/sh -c "echo t > /tmp/asf-test-$U; echo t > /dev/shm/asf-test-$U; mkdir /var/tmp/asf-test-$U"
  run_exec r1 s1 30 "$H/claude" --version --
  check 'root: a planted file in ~/.claude is gone' test ! -e "$HOME_DIR/.claude/planted.json"
  check 'root: other planted files are gone' test ! -e "$HOME_DIR/.bashrc" -a ! -e "$HOME_DIR/.config"
  check 'root: the keep-list survives unchanged' \
    test "$(cat "$HOME_DIR/.claude/.credentials.json")" = test-login-placeholder -a -f "$HOME_DIR/.claude.json"
  check 'root: the skeleton replaces a planted settings file' \
    test "$(cat "$HOME_DIR/.claude/settings.json")" = '{"permissions":{}}'
  check 'root: the skeleton copy belongs to the run user' \
    test "$(stat -c '%U' "$HOME_DIR/.claude/settings.json")" = "$U"
  check 'root: run-user files in /tmp, /dev/shm and /var/tmp are gone' \
    test ! -e "/tmp/asf-test-$U" -a ! -e "/dev/shm/asf-test-$U" -a ! -e "/var/tmp/asf-test-$U"

  # A keep-list name that is a symlink, or under a symlinked folder, is deleted, never followed.
  install -d -m 0755 "$TMP/outside"
  printf 'outside\n' >"$TMP/outside/.credentials.json"
  rm -rf "$HOME_DIR/.claude" "$HOME_DIR/.claude.json"
  ln -s "$TMP/outside" "$HOME_DIR/.claude"
  ln -s "$TMP/outside/.credentials.json" "$HOME_DIR/.claude.json"
  run_exec r1 s1 30 "$H/claude" --version --
  check 'root: a symlinked keep-list folder is removed, its target untouched' \
    test ! -L "$HOME_DIR/.claude" -a "$(cat "$TMP/outside/.credentials.json")" = outside
  check 'root: a symlinked keep-list file is removed' test ! -L "$HOME_DIR/.claude.json" -a ! -e "$HOME_DIR/.claude.json"

  # Isolation review, finding 4: a kept login file that is a hard link (the kernel would allow
  # it with fs.protected_hardlinks=0) is removed, and root never chowns its inode.
  printf 'root secret\n' >"$TMP/rootfile" && chmod 0600 "$TMP/rootfile"
  install -d -o "$U" -g "$U" -m 0700 "$HOME_DIR/.claude"
  ln "$TMP/rootfile" "$HOME_DIR/.claude/.credentials.json"
  printf '{}\n' >"$HOME_DIR/.claude.json" # root-owned: not the run user's
  run_exec r1 s1 30 "$H/claude" --version --
  check 'root: a hard-linked keep-list file is removed; the linked inode stays root-owned' \
    test "$(stat -c '%U %h' "$TMP/rootfile")" = 'root 1' -a ! -e "$HOME_DIR/.claude/.credentials.json"
  check 'root: a keep-list file the run user does not own is removed' test ! -e "$HOME_DIR/.claude.json"
  printf '0\n' >/proc/sys/fs/protected_hardlinks
  ASF_RUNNER_CONF=$TMP/root.conf bash "$RUNNER" list >/dev/null 2>&1
  rc=$?
  printf '1\n' >/proc/sys/fs/protected_hardlinks
  check 'root: the runner refuses to run with fs.protected_hardlinks=0' test "$rc" = 7
  printf '0\n' >/proc/sys/fs/protected_symlinks
  ASF_RUNNER_CONF=$TMP/root.conf bash "$RUNNER" list >/dev/null 2>&1
  rc=$?
  printf '1\n' >/proc/sys/fs/protected_symlinks
  check 'root: the runner refuses to run with fs.protected_symlinks=0' test "$rc" = 7

  # Finding 7: .claude.json keeps its login keys only; nothing else carries over to a step.
  printf '{"oauthAccount":{"emailAddress":"x"},"userID":"u1","projects":{"/w":{"allowedTools":["Bash"]}},"mcpServers":{"m":{}}}\n' \
    >"$HOME_DIR/.claude.json"
  chown "$U:$U" "$HOME_DIR/.claude.json"
  run_exec r1 s1 30 "$H/claude" --version --
  check 'root: .claude.json keeps the login keys and drops the rest' \
    test "$(jq -cS . "$HOME_DIR/.claude.json")" = '{"oauthAccount":{"emailAddress":"x"},"userID":"u1"}' \
    -a "$(stat -c '%U' "$HOME_DIR/.claude.json")" = "$U"
  printf 'not json\n' >"$HOME_DIR/.claude.json" && chown "$U:$U" "$HOME_DIR/.claude.json"
  run_exec r1 s1 30 "$H/claude" --version --
  check 'root: a .claude.json that is not a JSON object is removed' test ! -e "$HOME_DIR/.claude.json"

  # Finding 7: /run/lock and SysV IPC are swept before every exec.
  as_u /bin/sh -c "echo t > /run/lock/asf-test-$U; ipcmk -M 4096 >/dev/null; ipcmk -Q >/dev/null"
  run_exec r1 s1 30 "$H/claude" --version --
  check 'root: run-user files in /run/lock are gone' test ! -e "/run/lock/asf-test-$U"
  check 'root: run-user SysV IPC objects are gone' test -z "$(u_ipc)"

  # Invariant 7: kill and timeout.
  marker="9781$RANDOM"
  t0=$SECONDS
  run_exec r1 s1 1 "$H/sh" -c "(sleep $marker &) ; sleep $marker" -- PATH=/usr/bin:/bin
  check 'root: timeout sets the timed-out flag' test "$(status_of "$TMP/err")" = '124 1'
  check 'root: timeout leaves no run-user process (double fork)' test -z "$(u_processes)"
  check 'root: timeout returns promptly' test $((SECONDS - t0)) -lt 10

  marker="9782$RANDOM"
  run_exec r1 s1 30 "$H/sh" -c "(setsid sleep $marker &) ; cd / ; echo done" -- PATH=/usr/bin:/bin
  check 'root: a clean exit reports its status' test "$(status_of "$TMP/err")" = '0 0'
  check 'root: a new session outside the folder is killed too' test -z "$(u_processes)"

  t0=$SECONDS
  run_exec r1 s1 1 "$H/sh" -c "trap '' TERM; sleep 9783$RANDOM" -- PATH=/usr/bin:/bin
  check 'root: a child ignoring TERM is killed after the grace' test "$(status_of "$TMP/err")" = '137 1'
  check 'root: ... and nothing is left' test -z "$(u_processes)"
  check 'root: ... within the kill-after window' test $((SECONDS - t0)) -lt 15

  run_exec r1 s1 30 "$H/sh" -c 'exit 3' --
  check 'root: the child exit code is reported' test "$(status_of "$TMP/err")" = '3 0'

  # destroy ends a running exec.
  marker="9784$RANDOM"
  header worktree "$H/sh" -c "(sleep $marker &) ; sleep $marker" -- PATH=/usr/bin:/bin |
    root_runner exec r1 s1 60 >/dev/null 2>"$TMP/err" &
  local exec_pid=$!
  sleep 1
  root_runner destroy r1 s1
  check 'root: destroy during exec' test $? = 0
  wait "$exec_pid"
  check 'root: the running exec ended with no process left' test -z "$(u_processes)"
  check 'root: destroy removed the folder' test ! -e "$step_dir"
  root_runner destroy r1 s1
  check 'root: destroy is idempotent' test $? = 0
  run_exec r1 s1 30 "$H/claude" --version --
  check 'root: exec after destroy is not found' test $? = 4

  # get
  new_step r2 s1
  run_exec r2 s1 30 "$H/sh" -c 'echo u > u.txt; echo i > ignored.txt; ln -s a.txt l; mkdir d; echo n > d/n' \
    -- PATH=/usr/bin:/bin
  root_runner get r2 s1 >"$TMP/get.tar"
  check 'root: get exits 0' test $? = 0
  check 'root: get lists tracked and untracked files only' \
    test "$(tar -tf "$TMP/get.tar" | sort | tr '\n' ' ')" = '.gitignore a.txt d/n l u.txt '
  check 'root: list' test "$(root_runner list r2)" = 'r2 s1'

  # create's fail-closed checks.
  (as_u sleep 9785 || true) 2>/dev/null &
  local leftover=$!
  sleep 0.3
  out=$(root_runner create r3 s1)
  rc=$?
  check 'root: create refuses on a leftover run-user process' test "$rc" = 3 -a "$out" = 'refused leftover-process'
  wait "$leftover" 2>/dev/null
  check 'root: ... and ends it' test -z "$(u_processes)"
  check 'root: ... and makes no folder' test ! -e "$R/runs/r3/s1"

  start_listener "$API_PORT"
  out=$(root_runner create r3 s1)
  rc=$?
  stop_listener
  check 'root: create refuses when the host probe connects' test "$rc" = 3 -a "$out" = 'refused host-reachable'
  root_runner create r3 s1
  check 'root: create passes again once the probe fails' test $? = 0
  root_runner destroy r3 s1

  local linger=/var/lib/systemd/linger made_linger=0
  [ -d "$linger" ] || { mkdir -p "$linger" && made_linger=1; }
  touch "$linger/$U"
  out=$(root_runner create r3 s1)
  rc=$?
  rm -f "$linger/$U"
  [ "$made_linger" = 1 ] && rmdir "$linger"
  check 'root: create refuses while a scheduled job or linger exists' test "$rc" = 3 -a "$out" = 'refused scheduled-job'

  # Isolation review, finding 7: a run-user file in any world-writable folder (not only the
  # swept ones) is removed by create, before the next step can find it.
  install -d -m 1777 "$TMP/ww"
  as_u /bin/sh -c "mkdir $TMP/ww/d && echo t > $TMP/ww/d/f && echo t > $TMP/ww/g"
  root_runner create r3 s1
  rc=$?
  check 'root: create removes stray run-user files anywhere and passes' \
    test "$rc" = 0 -a ! -e "$TMP/ww/d" -a ! -e "$TMP/ww/g"
  root_runner destroy r3 s1

  # Finding 7: destroy resets the home too (the owner may later log in as the run user).
  printf 'planted\n' >"$HOME_DIR/.bashrc" && chown "$U:$U" "$HOME_DIR/.bashrc"
  root_runner create r3 s1 && root_runner destroy r3 s1
  check 'root: destroy resets the home' test ! -e "$HOME_DIR/.bashrc" -a -f "$HOME_DIR/.claude/settings.json"

  # Finding 9: host data the run user can read (Lima's cidata) refuses create.
  install -d -m 0755 "$TMP/cidata" && printf 'LIMA_CIDATA_USER=owner\n' >"$TMP/cidata/param.env"
  { cat "$TMP/root.conf"; printf 'host_data=%s\n' "$TMP/cidata"; } >"$TMP/hd.conf" && chmod 0644 "$TMP/hd.conf"
  out=$(ASF_RUNNER_CONF=$TMP/hd.conf bash "$RUNNER" create r3 s1)
  rc=$?
  check 'root: create refuses while the run user can read host data' test "$rc" = 3 -a "$out" = 'refused host-data'
  chmod 0700 "$TMP/cidata"
  ASF_RUNNER_CONF=$TMP/hd.conf bash "$RUNNER" create r3 s1
  check 'root: ... and passes once it cannot' test $? = 0
  root_runner destroy r3 s1

  # Finding 1: IPv6 probe targets are accepted, and the probe dials IPv6 loopback.
  { cat "$TMP/root.conf"; printf 'probe=[fec0::2]:%s [::1]:1 127.0.0.1:1\n' "$API_PORT"; } >"$TMP/v6.conf"
  chmod 0644 "$TMP/v6.conf"
  ASF_RUNNER_CONF=$TMP/v6.conf bash "$RUNNER" list >/dev/null 2>&1
  check 'root: an IPv6 probe target is accepted' test $? = 0
  if python3 -c 'import socket; socket.socket(socket.AF_INET6).bind(("::1", 0))' 2>/dev/null; then
    python3 -c '
import socket, sys
s = socket.socket(socket.AF_INET6); s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
s.bind(("::1", int(sys.argv[1]))); s.listen(16)
while True:
    c, _ = s.accept(); c.close()
' "$API_PORT" &
    local l6=$!
    sleep 0.3
    out=$(root_runner create r3 s1)
    rc=$?
    kill "$l6" 2>/dev/null
    wait "$l6" 2>/dev/null
    check 'root: create refuses when a host listener on [::1] answers' test "$rc" = 3 -a "$out" = 'refused host-reachable'
  else
    printf 'skip root: IPv6 listener probe (no IPv6 in this kernel)\n'
  fi

  # Finding 1: the nftables rule drops every IPv6 packet of the run user, before any accept.
  if command -v nft >/dev/null && unshare -n true 2>/dev/null; then
    sed "s/\"asf-run\"/\"$U\"/" "$here/nftables.conf" >"$TMP/nft.conf"
    # shellcheck disable=SC2016 # $1 is the inner shell's argument
    out=$(unshare -n /bin/sh -c 'nft -f "$1" && nft list chain inet asf output' sh "$TMP/nft.conf" 2>&1)
    out=$(printf '%s\n' "$out" | sed -n '/skuid/,$p' | sed -n '2p')
    check 'root: nftables drops all IPv6 of the run user right after the owner match' \
      test -n "$(printf '%s' "$out" | grep -E '^[[:space:]]*meta nfproto ipv6 .*drop$')"
  else
    printf 'skip root: nftables rule check (no nft or no network namespaces)\n'
  fi

  # put defence in depth: the run user's tar refuses an escaping member too.
  printf 'x' >"$TMP/esc"
  tar -C "$TMP" -cf "$TMP/esc.tar" --transform 's,^esc$,../esc-out,' esc
  root_runner put r2 s1 worktree <"$TMP/esc.tar" >/dev/null 2>&1
  check 'root: put fails on an escaping tar member' test $? != 0 -a ! -e "$R/runs/r2/esc-out"
  root_runner destroy r2 s1

  # Configuration guards.
  sed "s/^run_user=.*/run_user=root/" "$TMP/root.conf" >"$TMP/bad.conf"
  ASF_RUNNER_CONF=$TMP/bad.conf bash "$RUNNER" list >/dev/null 2>&1
  check 'root: run_user root is refused' test $? = 7
  sed "s/^run_user=.*/run_user=nobody/" "$TMP/root.conf" >"$TMP/bad.conf"
  ASF_RUNNER_CONF=$TMP/bad.conf bash "$RUNNER" list >/dev/null 2>&1
  check 'root: a run_user that is not a dedicated asf-* account is refused' test $? = 7
  cp "$TMP/root.conf" "$TMP/bad.conf" && chmod 0666 "$TMP/bad.conf"
  ASF_RUNNER_CONF=$TMP/bad.conf bash "$RUNNER" list >/dev/null 2>&1
  check 'root: a configuration others can write is refused' test $? = 7
  printf 'evil=1\n' >>"$TMP/bad.conf" && chmod 0644 "$TMP/bad.conf"
  ASF_RUNNER_CONF=$TMP/bad.conf bash "$RUNNER" list >/dev/null 2>&1
  check 'root: an unknown configuration key is refused' test $? = 7
  new_step r4 s1
  printf 'x\n' >"$R/skel/.claude.json"
  run_exec r4 s1 30 "$H/claude" --version --
  check 'root: a skeleton holding a keep-list path is refused' test $? = 7
  rm -f "$R/skel/.claude.json"
  root_runner destroy r4 s1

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
