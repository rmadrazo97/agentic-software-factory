# ahead-v06-seatbox: `packages/seat-box` (v0.6 V6-6, tool half of V6-7), built ahead

Plan: `docs/poc/plan-v0.6.md` §3.1, §3.4, §3.5, inv-48, inv-51, inv-56 (Candidate A, as reviewed).
State: `tsc -b packages/seat-box` passes; Biome clean; dependency-cruiser clean; tests 105 passed,
4 skipped (the simulated boundary group, by design). Contract changes: `core/.build/requests/ahead-v06-seatbox.md`.

## What is in the package
- `src/proposed-contract.ts`: `HarnessHost` (`exec`, `kill`), `SeatListener`, `SEAT_CREATE_RULES`,
  the four tools' IDs, per-kind permissions, caps, zod input schemas, outputs, refusal codes,
  `SandboxToolSink`. Moves to seams/api at V6-0 (request 1, 2).
- `src/tools.ts` `SandboxTools`: the sink. token hash → binding → the step's microVM handle →
  `Sandbox.exec` only. `sh` takes an argv (no env field, no command string); `read`/`write`/`edit`
  run fixed coreutils argvs (`realpath`, `head`/`tail`, `mkdir -p`, `tee`) in the microVM.
- `src/worktree-path.ts`: lexical path rule (no absolute, `..`, `.`, empty, `\`, control
  characters, `.git`; ≤ 1024 bytes).
- `src/seat-isolation.ts` `SeatGuardedSandbox`: a `Sandbox` decorator for the microVM. Refuses
  `create` without a proxy, with a malformed one, or on the seat port; refuses `exec` whose env
  names the seat listener (`host:<seatPort>` in any variable) or whose argv/env/stdin holds a
  protected secret; refuses `putFiles`/`exec` into `harness/`; fails a tar carrying a protected
  secret (streaming scan across chunk edges). `seatHarnessEnv` builds the seat-side proxy vars.
- `src/harness-host.ts` `SeatBoxHarnessHost` (`name: 'seat-box'`, `holdsLogin: true`).
- `src/index.ts` `createSeatBox`: the only wiring entry; refuses the same instance as microVM and
  seat box; `startStep` protects the run token, binds its hash, refuses a step env naming the seat
  listener or holding the token; `end()` undoes both.

## Choices (one line each)
- The seat box is driven through the `Sandbox` seam: the PoC VM's existing `asf-runner` (via the
  `poc-vm` adapter) already does the home reset, keep-list, pinned binary, `env -i`, timeout and
  kill-all that plan §3.4 asks of the seat runner; `HarnessHost.exec` = create (once per step) +
  `putFiles(harness/)` + `exec` in the empty `worktree/`; `kill` = `destroy`. So `vm/asf-seat-runner`
  (the plan's reduced copy) is **not written**: V6-6 may still reduce the runner; the TS host does
  not change if it keeps the verbs.
- `kill` is idempotent, also the normal step end (it removes the harness folder and run token); a
  running `exec` returns with `exitCode: null`; after a restart it finds the step by `list` and
  destroys it. One step at a time in the seat box (v0.1 §12); the same step may exec again
  (`--version`, then the step).
- argv[0] must equal the pinned binary (`refused-binary`); a `LaunchPlan` setting any proxy
  variable is refused: only the host sets them (seat listener; loopback excepted for the MCP door).
- Path rule in the microVM: `realpath -m -- . ./<rel>` must give exactly `<worktree>/<rel>`, so no
  component is a symlink that resolves (escaping or not: an in-worktree link is refused too). A
  link loop is left as-is by `realpath -m`; the kernel will not follow it either, so the operation
  fails (`not-found`/`bad-path`). The check and the operation are separate execs; nothing of the
  agent runs between them (every exec ends by killing every run process: seam invariant) and calls
  of one token are serialised.
- `./<rel>` in every file-tool argv so a name starting with `-` is never an option.
- `edit` refuses files with U+FFFD or NUL (`not-text`): the seam decodes output as UTF-8, so a
  non-UTF-8 file would be rewritten.
- `sh` may name a shell in its argv: inside the microVM that is the agent's business; the tools
  never build a shell string. Output cut at 256 KiB stdout / 64 KiB stderr with flags.
- Any symlink-free path is allowed for `write` (including `.claude/**`, `.mcp.json`): the preflight
  and never-auto-merge classes already govern those.
- A destroyed or ended step reads as `not-running` (`unknown-handle` mapped); other sandbox
  failures are `unavailable`, no detail.

## Tests and what they prove
- `tools.test.ts`: argv not shell-read; exact env, no env input; cwd rule; timeout cap; output cut;
  bad input table; unknown/session/malformed token and ended step → `not-running`; verify reads
  only, triage nothing; a token reaches only its own run's microVM; read/write/edit round trip,
  offset, cap, `too-large`; path table; symlink escape (file, dir, in-worktree alias, loop) with
  the outside file unchanged; edit cases; serialisation (check and write not interleaved with a
  concurrent `sh`); structural: shipped modules import no `fs`, `child_process`, `net`, `http`…
- `seat-isolation.test.ts`: proxy table (seat port on any host refused); env/argv/stdin/tar secret
  refusals; release counting; `sandboxContract` passes through the guard (over FakeSandbox).
- `harness-host.test.ts`: layout (files in `harness/` with modes, empty cwd, argv/stdin kept, env =
  plan + seat proxy vars only); pinned binary; kill ends harness and a detached grandchild, removes
  the folder, is idempotent; timeout; one step at a time; restart recovery.
- `boundary.test.ts` (inv-48/inv-51 for the seat box). Seat box = FakeSandbox with a canary login
  and the harness folder; microVM = another FakeSandbox; two listeners stand in for Envoy.
  - "What we send": the microVM's only proxy is the sandbox listener; a step env naming the seat
    listener or holding the token is refused; hostile tool calls put no token, harness file or
    login into anything sent to or returned from the microVM; the seat box did get them.
  - Boundary (hostile probes through `sh`/`read`): on plain FakeSandbox **skipped, never passed**.
    On Linux as root it runs against `testing/namespaced-sandbox.ts`: fresh net/mount/PID
    namespaces, tmpfs over the seat box's folder, all capabilities dropped, a relay making
    127.0.0.1:<sandbox port> the one destination. Probes: sandbox listener reached (positive
    control); seat listener unreachable on loopback and every host address; `cat`, `find`, `grep`,
    `env`, a planted symlink, `umount` all fail to show the canary. Seat-side positive control:
    the seat box reads the canary and reaches the seat listener. Mutation check: with the seat box
    not hidden the group fails (2 failures), so it can fail.
  - The stand-in is not a sandbox (root without capabilities still owns root's files; raw devices
    are not hidden). It proves this package builds no bridge (tools, host, env, files); the real
    microVM boundary is wave D's `boundary: 'real'` run.

## Honesty (plan §3.4, decision 47)
Agent commands cannot read the login: they run in the microVM, which never gets it, by
construction and as tested above. The model still talks to a `claude` process in the seat box that
holds the login; that it has no tool to read it rests on the pinned CLI honouring an empty
`--tools` list (PoC-3), and a hostile tool result that breaks the CLI itself is not contained.
`holdsLogin: true` says so in code. Decision 47's exception row stays open; nothing here claims a pass.

## Not done / for the coordinator
- `vm/asf-seat-runner` and its shellcheck/sshd tests (see choices); the `mcp` registration of the
  four tools (V6-7, request 3); `harness-claude`'s `--tools ''` argv snapshots (V6-7);
  `Harness.version(host, …)` (V6-0/V6-7). Root `tsconfig.json` reference, dependency-cruiser
  `ADAPTERS`, OWNERS: request 4.
- No external API, so no HTTP fake and no doc sources. No new npm dependency (zod is the catalog's).
- The e2b adapter's fake is not in this worktree; every suite here takes any `Sandbox`, so V6-3's
  fake E2B server can be swapped in for the microVM (`createSeatBox({ microVm })`) unchanged.
