# Build-ahead v08-ops: V8-11 Operations, infrastructure half (plan v0.8 3.1, §7 inv-57, inv-82, inv-84)

State: `tsc -b packages/dump-s3 e2e` passes; `@asf/dump-s3` 57 tests (5 files, stable over 3 runs); e2e
`image-compose.test.ts` (inv-57, 11) and `deploy-kit.test.ts` (25) green without Postgres; Biome, dependency-cruiser
(whole workspace) and `lint-sh.sh` (shellcheck, 22 files) clean. No new npm dependency (zod only). Contract changes:
`core/.build/requests/ahead-v08-ops.md`. **No Docker daemon here**: the Dockerfile and Compose files are tested by
parsing and asserting, `install.sh` with stub `docker`/`socat` on a scratch root.

## What was built
- `packages/dump-s3`: `S3DumpStore` (`s3DumpStore`), SigV4 over node:http(s) (no SDK: the AWS SDK pulls `tslib`,
  0BSD, which the licence gate refuses), instance-role credentials through IMDSv2, `proposed-contract.ts`
  (`DumpStore`, errors, `checkAgeHeader`, `DeployDumpConfigSchema`, `install.restore_checked`, `compareRowCounts`,
  `installGate`, `ageHours`), `testing/` (fake S3 server, fake IMDS, `FakeDumpStore`, `dumpStoreContract`, fixtures).
- `deploy/install.sh`, `deploy/deploy.example.yaml`, `deploy/hook/asf-session-hook`.
- `compose.yaml` (image by digest, no build, hook socket folder), `compose.build.yaml` (new build overlay),
  `Dockerfile` (Postgres client 16 from PGDG + `age`, `factory-admin`), `scripts/image-build.sh` (overlay).

## Invariants covered (tests)
- inv-82 (storage half): `put` refuses clear text (`PGDMP`, SQL with a canary), armored age, `scrypt`, SSH recipients,
  a bare magic line, an empty stream, before one request (the fake S3 and IMDS see nothing); `get` refuses a planted
  non-age object; the contract runs on both the fake store and the adapter. Real `age` binary (skipped if absent):
  host encrypts to the recipient, the identity on a pipe decrypts, the recipient alone and another identity cannot.
  `DeployDumpConfigSchema` has exactly seven fields, none an identity, and refuses an identity anywhere.
  `install.sh` refuses an identity in deploy.yaml, the config folder (any file, any depth) or the channel folder, and
  the restore check's identity reaches `docker compose exec -T` on stdin only (no file under root holds it).
- inv-82 (runtime half, pure): `installGate` (only `session` before a passed check); `compareRowCounts`.
- inv-84 (deploy half): `install.sh` on a scratch root adds exactly the expected files (snapshot diff), leaves
  passwd/group/shadow alone, creates no `.ssh`, `authorized_keys` or sudoers file, runs no `docker login`, build or
  run; text scan of the script for user/key/token commands. The hook: fixed-field line, hostile `PAM_USER` → `?`,
  one line only, never fails a login, sends to the socket compose mounts into `service` only.
- inv-57 (extended): service image `${ASF_SERVICE_IMAGE:?}` with no build in compose.yaml; Postgres pinned; the
  build overlay pins Node, Envoy and Postgres; FROM/COPY lines exact; PG_MAJOR 16 matches compose's Postgres; the
  hook folder mounted into `service` only; the v0.6 checks unchanged.
- Idempotency: a second `install.sh` leaves the root byte-identical; refusals change nothing.

## Choices *(ours)*, one line each
- Multipart above one part (8 MiB default, 5 MiB minimum), so memory stays bounded and the object appears only on
  completion; `If-None-Match: *` on PutObject and CompleteMultipartUpload, so a dump is never replaced.
- Abort is best effort: the role has put/get/list only (plan 3.1), so a failed upload is cleaned by a lifecycle rule.
- `latest` by S3 `LastModified`, ties by name; keys that are not dump names (or in sub-folders) are ignored.
- Every payload is hashed and signed (no `UNSIGNED-PAYLOAD`); one retry after `ExpiredToken`, with fresh credentials.
- Endpoint: AWS virtual-hosted by default; an S3-compatible origin path-style, `https` only (`http` on loopback).
- Metadata address fixed to `169.254.169.254` / `fd00:ec2::254` (loopback for tests), IMDSv2 token always.
- Errors carry codes only: S3 error codes are reduced to letters; no key, token, URL query or byte in a message.
- Restore check's scratch target is a database `asf_restore_check` on the same server (no third container), and the
  counts compared are those taken in the dump's own snapshot (request §4, new columns).
- The build moved to `compose.build.yaml`: build args with `:?` made every `docker compose up` on a host demand Node
  and Envoy pins; the host now never builds (`up --no-build`, `pull_policy: missing`).
- `pg_dump` 16 comes from PGDG with the source line and key copied from the pinned Postgres image (no key fetched at
  build); the build fails if that source is not for the Node image's Debian release or not for PG_MAJOR.
- deploy.yaml is flat `key: value` (four keys) so bash reads it without a YAML parser; nested or quoted values,
  unknown or repeated keys are refused. The organisation and DeployConfig stay in `service.yaml` (V8-0).
- `--restore-check` reads the identity from stdin only (refused on a terminal); `--root` exists for tests.
- No OS users (`asf-read`/`asf-ops`) are created, against the operator-access request (request §6: owner call).

## Unverified here (wave D, the dry-run install)
- That the pinned `postgres:16-bookworm` image keeps `/usr/local/share/keyrings/postgres.gpg.asc` and
  `/etc/apt/sources.list.d/pgdg.list` (docker-library layout as of 2025-26, from memory) and that
  `postgresql-client-16` installs on `node:*-bookworm-slim` (the man-folder workaround is added).
- `docker compose up --wait` on the host; IMDSv2 from a host-network container; S3 conditional writes on the
  client's storage if it is not AWS S3 (MinIO and others vary).

## Sources (public documentation; nothing recorded)
Amazon S3 API reference: PutObject (`If-None-Match`, 412 `PreconditionFailed`, 409 `ConditionalRequestConflict`),
CreateMultipartUpload, UploadPart, CompleteMultipartUpload (200 with an error body; `EntityTooSmall`, 5 MiB parts,
10,000 parts), AbortMultipartUpload, GetObject, ListObjectsV2 (`continuation-token`, `IsTruncated`), the error
document. SigV4: "Authenticating Requests: Using the Authorization Header", with its GET Object and List Objects
example signatures as known answers (`sigv4.test.ts`). EC2 IMDSv2: token PUT with
`X-aws-ec2-metadata-token-ttl-seconds`, `iam/security-credentials/<role>` document. age v1 format spec
(age-encryption.org/v1; stanzas, 64-column bodies, `---` MAC line). `pam_exec(8)`.
