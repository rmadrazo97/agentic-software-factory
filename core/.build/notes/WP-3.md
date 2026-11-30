# WP-3 Sandbox: notes

Owned: `packages/sandbox-poc/src/**`, `vm/asf-runner`, `vm/asf-runner.test.sh`. No manifest, tsconfig, seams or CI file edited. One request: `.build/requests/WP-3.md`.
State: tsc, Biome, dependency-cruiser and shellcheck (`scripts/lint-sh.sh`) pass. Vitest: 48 pass + 2 skipped unprivileged; 82 pass with `ASF_ROOT_TESTS=1` as root plus a local sshd (all three channels). `vm/asf-runner.test.sh`: 31 unprivileged cases, 80 with `ASF_ROOT_TESTS=1` as root.

## How to use (WP-10 wiring, WP-12, WP-16)
- `new PocVmSandbox({ channel: sshChannel({ target: 'asf-ctl@<vm>', identityFile, configFile?, knownHostsFile?, port?, mcpPort }) })`. `exec` alone adds `-o ExitOnForwardFailure=yes -R 127.0.0.1:<mcp>:127.0.0.1:<mcp>`; other verbs `ClearAllForwardings=yes`. The channel process gets only PATH, HOME, LANG (nothing for ssh to send).
- The adapter is stateless: handle ID = first 32 hex of sha256(`run\nstep`); `list()` asks the VM, so restart recovery sees what is there.
- Errors: exit 4 → `unknown-handle`, 5 → `refused-binary`, 255/spawn failure/backstop → `transport`, others → `internal` (message carries the runner's fixed reason). Refused create → `SandboxRefused` with every rule.
- `exec`: `exitCode` is null on timeout or when the child died by a signal (status > 128; `timeout` cannot tell a voluntary 130 from SIGINT). Host backstop = seconds + 5 + `execGraceMs` (120 s); it throws `transport`, never fakes a result.
- `getFiles` exports `worktree` only (the seam's only kind), buffered in memory up to the publish caps plus tar overhead (`maxWorktreeTarBytes`).

## Runner (`vm/asf-runner`), for WP-16 provisioning
- Install root-owned at `/usr/local/lib/asf/asf-runner`; forced command `sudo /usr/local/lib/asf/asf-runner` with `env_keep SSH_ORIGINAL_COMMAND` (as CI does). Shebang `/bin/bash`; needs bash 5, coreutils `env -C`, util-linux `setpriv`/`setsid`, GNU tar, git ≥ 2.31, procps not required.
- Defaults (override only in `/etc/asf/runner.conf`, root-owned, keys `run_user base harness_dir skel keep api_port mcp_port probe sweep`): `asf-run`, `/srv/asf/runs` (created by the runner, root 0711; missing parents root 0755), `/opt/asf/harness`, skeleton `/usr/local/lib/asf/skel` (root-owned; must exist, else exec fails closed), keep-list `.claude/.credentials.json .claude.json` (S0 q3 may widen it), ports 7461/7462 (= `DEFAULT_PORTS`), sweep `/tmp /var/tmp /dev/shm`.
- WP-16: in `authorized_keys` add `restrict` (or `no-pty,no-agent-forwarding,no-X11-forwarding`) and `permitlisten="127.0.0.1:7462"` so the key can forward only the MCP port; `asf-run` must not be in sudoers or any group with access to anything.

## Choices (one line each)
- Exec request rides on stdin as a NUL-terminated header (argv and env can hold any byte but NUL; the ssh command line carries only `[A-Za-z0-9 ._/-]` words). bash `read -d ''` reads pipes byte by byte, so the child's stdin starts right after the header.
- Status comes back as the last stderr line `ASF-RUNNER-STATUS <rc> <timed out>`, written after every run-user process is dead, so a child cannot forge the last line; the adapter keeps the stderr head (64 KiB) and a 256-byte tail.
- timedOut = `timeout` returned 124/137 and the elapsed time reached the limit (a child exiting 124 on its own early is not a timeout).
- IDs: stricter than the seam's `[A-Za-z0-9-]+`: no leading dash (no ID can read as an option), ≤ 128 chars; the adapter refuses before sending.
- Added verb `list [<run>]` (the seam needs `list`; the plan's verb table had none).
- `create` refusal codes: `leftover-process`, `host-reachable`, `host-mount`, plus new `scheduled-job` (cron table, at job or linger flag of the run user). A refused create still kills the leftover (it can do no more harm; the refusal stays visible); the probe is skipped while a leftover exists.
- Host probe as the run user, in parallel, 3 s each: default IPv4 gateway(s) and `host.lima.internal` on the API and MCP ports, `127.0.0.1:<api>` (the API must never be forwarded), plus `probe=` targets. IPv6 gateways are not probed (Lima user-mode net is IPv4).
- Host-mount types: 9p, virtiofs, sshfs, nfs, cifs/smb, vboxsf, vmhgfs, prl_fs, Docker Desktop's fakeowner/grpcfuse/osxfs.
- Identity: `setpriv --reuid --regid --clear-groups --no-new-privs --inh-caps=-all --bounding-set=-all` (no PAM, no session, so no `/run/user`). no_new_privs also stops setuid `crontab`/`at`/`sudo` for the agent.
- Kill: as the run user, `kill -KILL -1` (one sweep, atomic against fork; a guard checks EUID/UID ≠ 0 first, so a failed switch can never kill as root), then a /proc scan of real/effective/saved UID, killed again as the run user (a reused PID of anyone else is safe), up to 100 rounds; survivors → exit 6. Zombies are ignored (PID 1 reaps them).
- `timeout -k 5 <s>` runs as root outside `setpriv`, under `setsid -w`, so the run user cannot end it.
- Home reset deletes by walking `find -depth` without following links; a keep-list entry survives only as a regular file whose every parent is a real directory (a symlink is deleted, its target untouched). The skeleton must be root-owned and must not hold a keep-list path; the copy is chowned to the run user.
- Sweep skips the base and the home when they lie under a swept folder (tests do this); find errors from other users' vanishing files are ignored, then the sweep re-checks nothing of the run user is left.
- `get` lists with `git ls-files --cached --others --exclude-standard` instead of `git add -A` + `ls-files`: same list, but no clean filter the agent configured in `.git/config` runs. Hooks and fsmonitor off, no system/global config. Deleted tracked files are skipped; a nested repo is exported whole (with its `.git`, as the fake does) so publish refuses it.
- `put`: the adapter re-packs the tar and refuses absolute/escaping paths, `.git`, hard links, devices, FIFOs (streaming; a refusal fails the call); the runner extracts as the run user with `--no-same-owner --no-same-permissions` (GNU tar also refuses `..`).
- Overrides (`ASF_RUNNER_MODE`, `ASF_RUNNER_CONF`) are honoured on direct invocation only; through ssh any of them is refused, and so are extra arguments and characters outside `[A-Za-z0-9 ._/-]`.
- Root mode refuses a `run_user` that is not `asf-*`, is `asf-ctl`, is the sudo caller, or has UID/GID 0, and a home whose parent is not root-owned: the home is emptied before every exec.
- `user` mode (`ASF_RUNNER_MODE=user`): runs as the caller, no home reset, no pin, no probe; kills by session ID and working directory. It exists so `sandboxContract` runs unprivileged (CI `test` job); it isolates nothing.
- Pin: `realpath` of argv[0] under `realpath(harness_dir)`, a regular executable, every path component root-owned and not group/other-writable (a root-owned sticky dir such as /tmp is allowed as an ancestor). The resolved path is executed.
- Not added: a lock between concurrent execs (the service has one slot; two execs would kill each other's processes, which is the safe direction); SysV IPC cleanup.
- Proxy: `create` with `opts.proxy` throws (`poc-vm` cannot enforce one; seat route has none).

## Tests
- `src/poc-vm.test.ts`: `sandboxContract` through the direct channel, user mode (always).
- `src/poc-vm.root.test.ts` (ASF_ROOT_TESTS=1, root): `sandboxContract` with the pin on (contract binaries copied into a temp harness folder by `testing/fixtures.ts`, argv[0] rewritten by `PinnedArgvSandbox`) and `sandboxVmContract`, on a throwaway account `asf-t<hex>` created and removed by the fixture.
- `src/poc-vm.ssh.test.ts` (ASF_ROOT_TESTS=1, root, `ASF_SSH_TARGET=<user>@localhost`, `ASF_SSH_KEY`, optional `ASF_SSH_KNOWN_HOSTS`, `ASF_SSH_PORT`): both suites over ssh against the runner's defaults (`asf-run`); the fixture installs `/opt/asf/harness/asf-test-<hex>/`, a skeleton if none, placeholder keep files if none, and removes what it made. Local-only target, because plant/probe hooks act on this machine.
- Verified locally over a real sshd (127.0.0.1:2222, root key forced to the runner, temporary `asf-run`), then removed. `openssh-server` was apt-installed in this container for that and left installed (daemon stopped).
- `src/protocol.test.ts`, `src/tar-guard.test.ts`, `src/poc-vm.unit.test.ts`: framing, status, refusals, ssh argv, hostile tar entries, exit mapping, backstop, caps.
