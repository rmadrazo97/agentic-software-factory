# Ahead v08-operator: `packages/operator-access` notes

Built ahead for v0.8 (plan `docs/poc/plan-v0.8.md` 3.1, §7 inv-84, §9 (cb), §11, spike OP-1; design
`docs/operator-model/README.md`). Branch `worktree-agent-a0f71fd696ed26aa5`. State: `tsc -b` (package),
113 tests, Biome, dependency-cruiser (whole workspace) and shellcheck on the hook all pass. Contract
request: `core/.build/requests/ahead-v08-operator.md`.

## What it is
`@asf/operator-access`, pure functions, one dependency (`zod`). No clock, file, network, SDK or
credential: callers pass `now` and store what comes back.

| File | Holds |
|---|---|
| `grant.ts` | `requestGrant`, `approveGrant`, `grantStatus`, `requireActive`, `revokeGrant`, `requestDigest` |
| `credentials.ts` | Credential ledger (`bindCredential`), principal and long-lived-secret checks, `validateRegistry` |
| `aws.ts` | `renderAwsGrant`, `renderAwsRoleSetup`, `renderAwsRevoke`, `auditAwsGrant` (IAM JSON as data) |
| `hook.ts` | `parseHookLine`, `toAccessEvent`, `pairSessions`, `sessionsOutsideGrants` |
| `proposed-contract.ts` | `operator.access` data schema, `OperatorSessionRow` (for V8-0) |
| `hook/asf-session-hook` | The `pam_exec` script (reference for V8-11's `deploy/`) |

## Rules implemented (and where tested)
- **Grant**: one client, one work-item key (v0.8 `WorkItemKeySchema` shape), 30 minutes default,
  15 to 60 allowed; read active at once; write pending until approved, window opens at approval
  (`grant.test.ts`). Property test: no grant is active outside `[start, end)`.
- **Approver for writes**: never the requester; at a solo firm (one distinct member) only this
  client's contact; at two or more, a colleague or this client's contact; never another client's
  contact. An approval carries `requestDigest`, so it cannot be moved to another request or survive an
  edit of client, minutes, key or item. Stale after 60 minutes; used once.
- **One client at a time** *(ours)*: an operator with an active or pending grant on one client cannot
  open one on another, so one session never bridges two clients.
- **No credential across clients**: ledger binds each principal ARN and each session SSH key
  fingerprint to one client; registry refuses a shared principal, a principal in another client's
  account, an account root (trusts every principal, so every client), IAM users and wildcards (long-
  lived or broad), shared accounts/hosts/contacts, an operator listed as a client contact. AWS access
  keys, GitHub tokens and private-key blocks are refused wherever they appear.
- **AWS documents** (built for AWS: the plan's dump adapter is `dump-s3` on the instance role; call 2
  says build for one): two roles per client, created closed (trust policy denies all). A grant renders
  a trust policy (this client's principal, MFA, exact window, session name = grant ID, source identity
  = operator opaque ID, `asf-item` session tag = work item) and an inline policy that allows only
  `ec2-instance-connect:SendSSHPublicKey` to the one host as `asf-read`/`asf-ops` plus
  `ec2:DescribeInstances`. Expiry needs no cleanup: Deny `*` before and after the window and when
  `aws:MultiFactorAuthAge` exceeds the grant. Denied always: SSM sessions/commands, serial console,
  EIC tunnel, user data, image/snapshot, key pairs, `iam:*`, `sts:*`, `organizations:*`, `cloudtrail:*`
  (hook bypasses, widening, the audit log). `auditAwsGrant` re-checks every rule plus unknown keys
  (`NotAction`, `NotPrincipal`), the apply list equal to the audited documents, another client's
  account anywhere in the JSON, and AWS size limits; 23 tamper cases in `aws.test.ts`. Expired,
  pending, revoked, other-client and stretched-window grants render nothing.
- **Hook record**: `asf-access v1 <open|close> <time Z> <os user> <service> <ppid>`, printable ASCII,
  ≤ 256 bytes. The user is stored as a class (`operator-read`/`operator-write`/`other`), never the
  login. Anything malformed or > 120 s off the receive time becomes `{kind:'unreadable', at}`, still a
  row (inv-84). 26 hostile lines in `hook.test.ts`; the real script is run with hostile `PAM_USER`
  (newline injection, spaces, `$(id)`) and still emits one line. `pairSessions` gives (cb)'s one line
  per session; `sessionsOutsideGrants` flags operator sessions with no active grant of their scope.

## Choices *(ours)*, one line each
- Max 60 minutes (the draft's figure; AWS role sessions floor at 15 min, `MaxSessionDuration` at 1 h).
- Request TTL 60 minutes; pending write requests count for the one-client-at-a-time rule.
- Hook is PAM `optional`: it never blocks a login (the client's break-glass must work with the
  service down); the cloud audit log is the record, as the design says.
- Hook arguments only from the PAM line (`--socket`, `--print`); no environment switch a user could set.
- Session pairing by the parent PID of `pam_exec` (sshd's monitor runs both open and close).
- A shared contact between two clients is refused (approver identity must map to one client).

## For spike OP-1 (unverified here, from AWS documentation knowledge, no live call)
- Whether MFA context (`aws:MultiFactorAuthPresent`/`Age`) survives role chaining from our per-client
  principal into the client's role; if not, the principal must live in the client's account (the
  registry already allows that) or the MFA checks move to our side.
- FIDO2 hardware keys are not accepted by `sts:AssumeRole` (TOTP only); the hardware-key sign-in may
  need IAM Identity Center or a hardware TOTP token.
- That OpenSSH calls PAM open and close from the same process (pairing by PPID) on the chosen image.
- Sources: AWS IAM JSON policy reference (condition keys `aws:CurrentTime`, `aws:MultiFactorAuthAge`,
  `sts:RoleSessionName`, `sts:SourceIdentity`, `ec2:osuser`), EC2 Instance Connect docs, IAM quotas
  (trust policy 2048 chars, inline 10240), `pam_exec(8)` (`PAM_TYPE`, `PAM_USER`, `PAM_SERVICE`).

## Not done
- No socket listener or store write: `service/src/ops/access.ts` (V8-11) calls `toAccessEvent` per
  connection and writes the row; the digest (V8-6) calls `pairSessions`.
- Root `core/tsconfig.json` reference and `lint-sh.sh` path: in the request (files outside the package).
