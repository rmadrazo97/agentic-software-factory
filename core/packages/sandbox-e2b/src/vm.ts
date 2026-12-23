// What the adapter assumes of the microVM (built from `template/`), and the fixed scripts it runs
// there. Scripts take every variable part as a positional argument: nothing is interpolated.

/** The unprivileged run user: owns the worktree, runs every agent command. No sudo in the template. */
export const RUN_USER = 'asf' as const;
export const RUN_HOME = '/home/asf';
/** The step folder; `STEP_DIRS.worktree` lives under it. The harness folder never does (inv-51). */
export const STEP_ROOT = `${RUN_HOME}/step`;
/** Transfer files (tars, stdin). Every run-user process is dead whenever the adapter uses it. */
export const IO_DIR = `${RUN_HOME}/.asf-io`;
/**
 * Root-only script baked into the template (`template/asf-lockdown`): installs the per-sandbox
 * CA, removes the resolver, and firewalls the VM to the proxy's address and port. The only
 * command the adapter runs as root.
 */
export const LOCKDOWN_BIN = '/usr/local/sbin/asf-lockdown';

export const VM_PATH = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';

/** The environment of the adapter's own scripts (never the agent's). */
export const SCRIPT_ENV: Readonly<Record<string, string>> = {
  PATH: VM_PATH,
  HOME: RUN_HOME,
  LANG: 'C.UTF-8',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_TERMINAL_PROMPT: '0',
  GIT_AUTHOR_NAME: 'asf',
  GIT_AUTHOR_EMAIL: 'asf@invalid',
  GIT_COMMITTER_NAME: 'asf',
  GIT_COMMITTER_EMAIL: 'asf@invalid',
};

/**
 * `sh -c WRAP sh <stdin-file> <stdout-file> <stderr-file> argv...`: stdin from a file (or
 * /dev/null), output to files, then `exec` of the argv, which the adapter builds as
 * `env -i <exact env> timeout -k 5 <secs> <command...>`. Output goes to files, not envd's pipes,
 * so a background process the command left behind cannot hold the stream open after it exits.
 */
export const WRAP = 'i=$1; o=$2; e=$3; shift 3; exec "$@" <"$i" >"$o" 2>"$e"';

/** Kills every process the run user owns except itself (`kill(-1)`), then removes the given files. */
export const KILL_ALL = 'kill -9 -1 2>/dev/null; rm -f -- "$@"; exit 0';

/**
 * After an exec: `$1` stdout cap, `$2` stderr cap, `$3` stdout file, `$4` stderr file, the rest
 * files to remove. Kills every run-user process first, so nothing writes while it reads; prints
 * the capped output files on its own stdout and stderr.
 */
export const COLLECT = [
  'kill -9 -1 2>/dev/null',
  '[ -f "$3" ] && head -c "$1" -- "$3"',
  '[ -f "$4" ] && head -c "$2" -- "$4" >&2',
  'shift 2; rm -f -- "$@"; exit 0',
].join('\n');

/** Exit codes of PUT. */
export const PUT_EXIT = { checksum: 41, extract: 42, git: 43 } as const;

/**
 * `$1` tar file, `$2` destination folder, `$3` sha256 of the tar as sent, `$4` 1 to `git init`
 * and commit the base. A checksum mismatch (a half-uploaded tar) extracts nothing.
 */
export const PUT = [
  'f=$1; d=$2; s=$3; i=$4',
  `printf '%s  %s\\n' "$s" "$f" | sha256sum -c --status - || { rm -f -- "$f"; exit ${PUT_EXIT.checksum}; }`,
  `mkdir -p -- "$d" && tar -x -f "$f" -C "$d" --no-same-owner || { rm -f -- "$f"; exit ${PUT_EXIT.extract}; }`,
  'rm -f -- "$f"',
  '[ "$i" = 1 ] || exit 0',
  'cd -- "$d" || exit 43',
  'g() { git -c core.hooksPath=/dev/null -c core.fsmonitor=false "$@"; }',
  `{ [ -d .git ] || g init -q -b main; } && g add -A && g commit -q --allow-empty --no-verify -m base || exit ${PUT_EXIT.git}`,
].join('\n');

/**
 * `$1` source folder, `$2` output tar. Tracked and untracked files, not ignored ones, never
 * `.git` (`git ls-files -co --exclude-standard`); names are read verbatim (a file named
 * `--checkpoint-action=...` stays a name). Missing tracked files are skipped.
 */
export const GET = [
  'cd -- "$1" || exit 44',
  'git -c core.hooksPath=/dev/null -c core.fsmonitor=false ls-files -z -co --exclude-standard > "$2.list" || exit 45',
  'tar --null --verbatim-files-from --ignore-failed-read -c -f "$2" -T "$2.list" 2>/dev/null || exit 46',
  'rm -f -- "$2.list"',
].join('\n');

/** The line PROBE prints when the VM's own proxy answers (the one allowed destination). */
export const PROBE_PROXY_OK = 'proxy-answers';

/** The line PROBE ends with; a probe without it failed (fail closed). */
export const PROBE_DONE = 'probe-done';

/**
 * Bash. `$1` space-separated ports to try on the default gateway (the KVM host), `$2` the proxy's
 * `ip:port` (the one allowed destination, never counted as reached), the rest `host:port` targets.
 * Prints `reachable <host>:<port>` for each that answers, PROBE_PROXY_OK when the proxy does (the
 * connection carries no byte), then PROBE_DONE.
 */
export const PROBE = [
  'gwports=$1; allowed=$2; shift 2',
  'answers() { timeout 3 bash -c \'exec 3<>"/dev/tcp/$0/$1"\' "$1" "$2" 2>/dev/null; }',
  'try() { [ "$1:$2" = "$allowed" ] && return; if answers "$1" "$2"; then echo "reachable $1:$2"; fi; }',
  `{ if answers "\${allowed%:*}" "\${allowed##*:}"; then echo ${PROBE_PROXY_OK}; fi; } &`,
  // biome-ignore lint/suspicious/noTemplateCurlyInString: shell parameter expansion
  'for t in "$@"; do try "${t%:*}" "${t##*:}" & done',
  'gw=$(awk \'$2=="00000000" && $3!="00000000" {print $3; exit}\' /proc/net/route 2>/dev/null)',
  'if [ -n "$gw" ]; then',
  // biome-ignore lint/suspicious/noTemplateCurlyInString: shell parameter expansion
  '  ip=$(printf "%d.%d.%d.%d" "0x${gw:6:2}" "0x${gw:4:2}" "0x${gw:2:2}" "0x${gw:0:2}")',
  '  for p in $gwports; do try "$ip" "$p" & done',
  'fi',
  'wait',
  `echo ${PROBE_DONE}`,
].join('\n');

/**
 * Targets the probe must fail to reach (plan §3.2: "the host, the metadata address and a public
 * IP"). The host is the VM's default gateway, on `DEFAULT_HOST_PROBE_PORTS`; the same ports are
 * tried on the proxy's address, except the proxy's own port (the seat listener is another port
 * there, inv-48).
 */
export const DEFAULT_PROBES: readonly { host: string; port: number }[] = [
  { host: '169.254.169.254', port: 80 },
  { host: '1.1.1.1', port: 443 },
  { host: '8.8.8.8', port: 53 },
  { host: '2606:4700:4700::1111', port: 443 },
];
export const DEFAULT_HOST_PROBE_PORTS: readonly number[] = [22, 80, 443, 2375, 5432, 8080];
