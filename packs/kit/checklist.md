# Install checklist

The client's own steps before and at install (plan-v0.8 3.1, 3.3, 3.6, 3.7 and §11). Each line is done by a person of the client, in the client's own accounts. Nothing here is done by the factory, and nothing here hands the factory a credential it does not already hold. Tick a line when it is done.

## 1. The client's own accounts

- [ ] **A GitHub App of the client's own** for the factory, webhook inactive, device flow off, installed on the app repos, the control repo and the tracker repo. Its permissions, and no others:

  | Permission | Level | Use |
  |---|---|---|
  | Contents | Read and write | Mirror; push to `factory/**`; merge |
  | Pull requests | Read and write | Open, update, comment, read reviews |
  | Commit statuses | Read and write | `factory/verify` |
  | Checks, Metadata | Read | CI results; rules |
  | Issues | Read and write, **tracker repo only** | The tracker door: create items, the "Merged" label (v0.8) |
  | Organisation members | Read | Levels from host teams (v0.8) |
  | Dependabot alerts | Read | `sre`'s `security-update` events (v0.8) |
  | Administration, Workflows, Secrets, Actions | **None** | Identity |

- [ ] A second, identity-only App with no permission and device flow on (it only confirms who a person is).
- [ ] If any app repo is private, the tracker repo is private (or internal): the service writes to and polls a public tracker only when every app repo is public, and refuses otherwise (an event item names an open advisory).
- [ ] Teams named in `levels` have no child teams: a level is held by a team's direct members only.
- [ ] The host's API token files are the owner's. Every other person signs in with `factory login` on their own account; the CLI then acts as them, at their level. Never share a door token.
- [ ] The client's own Langfuse project and model key. The key file is 0600 on the host and named once in `DeployConfig.credentials` (`model`).
- [ ] `CODEOWNERS` names a person of the client for `.factory/**`. With nobody named, every merge decision is approve-merge (`no-owner`).

## 2. The image: mirror and update bot

- [ ] `factory-release.yaml` at the root of the repo that runs the mirror job, from `update-bot/factory-release.example.yaml`, with the one image line we give at onboarding: `image: <registry>/<name>:stable@sha256:<64 hex>`.
- [ ] `ci/mirror.yml` committed as `.github/workflows/factory-mirror.yml`, and the repository variable `FACTORY_MIRROR_IMAGE` (`<registry>/<name>`, no tag) set. The job copies the pinned digest into the client's registry with the job's own token.
- [ ] `DeployConfig.image` in `service.yaml`: `repository` is `FACTORY_MIRROR_IMAGE`, `digest` is the digest in `factory-release.yaml`. The host runs `<repository>@<digest>`, never a tag.
- [ ] `update-bot/renovate.json` as the client's own Renovate config (or merged into it). It opens a pull request when our `stable` tag moves; a person of the client merges it. Nothing merges alone.
- [ ] Packs pinned in `.factory/factory.yaml` as `ref: <commit>  # stable`.

## 3. The release step

- [ ] `ci/release-mark.yml` committed as `.github/workflows/release-mark.yml` and `ci/release-mark.mjs` as `.github/release-mark/release-mark.mjs`, by a person (the factory never writes under `.github/`).
- [ ] A GitHub App of the client's own, `release-mark`, installed on the tracker repo only, with one permission: Issues, read and write. Never the factory's App.
- [ ] An environment `release-mark` whose deployment branches are the default branch only, holding the App's private key as the secret `RELEASE_MARK_APP_KEY`.
- [ ] Repository variables: `FACTORY_APP`, `FACTORY_APP_ROOT` (`.` for the whole repo), `FACTORY_TAG_PREFIX`, `FACTORY_TRACKER_REPO` (`owner/name`), `FACTORY_KEY_PREFIX` (`GH` by default), `FACTORY_PRODUCTION_ENVIRONMENT` (`production` when unset), `RELEASE_MARK_APP_ID`.
- [ ] Versions are git tags `<FACTORY_TAG_PREFIX>X.Y.Z` on the deployed commit.
- [ ] The production deploy job declares `environment: <FACTORY_PRODUCTION_ENVIRONMENT>`, or calls `release-mark.yml` as a job with the deployed commit.

## 3b. Deploy on merge (ship v1)

- [ ] An environment `production` in each app repo, deployment branches: the default branch only, holding the host's secret: `CLOUDFLARE_API_TOKEN` (a Cloudflare API token for that Worker only) or `DEPLOY_HOOK_URL` (the host's deploy hook: Render, Vercel, Netlify). Set it **before** the workflow is merged, so the first run is green. Without it the job fails; it never skips.
- [ ] One template committed as `.github/workflows/deploy.yml` by a person: `ci/deploy/cloudflare-workers.yml` or `ci/deploy/deploy-hook.yml`. Keep the job name `deploy`: the factory reads the check of that name on the merge commit and shows it on the item. It never deploys, dispatches or reads the secret.
- [ ] With a deploy hook, the host's own deploy on push is off, so only the `deploy` job deploys.
- [ ] The deploy job declares `environment: production`, so it also feeds the release step above when that is set up.

## 4. The licence check

- [ ] Where the client has no licence check of its own: `ci/licence-check.yml`, `ci/licence-check.mjs` and `ci/licence-policy.yml` committed under `.github/`, and the status name `licence-check` listed in `mergeTiers.*.require`. Where it has one (dependency review, FOSSA), that check's name instead.
- [ ] Counsel has read the licence policy before it is used (K1).

## 5. The compliance sheet

- [ ] `compliance/sheet.md` filled for this deployment and committed as `.factory/sheet.md` (or under `.github/`, spike CS-1). Not used before counsel has read it (K1).

## 6. Operator access

- [ ] Decision 62: our only way onto this host is a 30-minute grant for this one client and work item, made with your cloud's own tool (AWS: the two closed roles `asf/asf-operator-read` and `asf/asf-operator-write`, opened for the grant's window with MFA; a one-minute key pushed by EC2 Instance Connect for this host's own login user, e.g. `ubuntu`). Read and write differ by cloud role, not by OS user. Nothing standing: `install.sh` adds no OS user, SSH key, token or agent of ours.
- [ ] The session hook is in `/etc/pam.d/sshd` and `/etc/pam.d/login` (`session optional pam_exec.so quiet /usr/local/lib/asf/asf-session-hook`): each session's open and close become `operator.access` rows and a line in the weekly digest. `optional`: it never blocks a login, so your break-glass works with the service down.
- [ ] The cloud's audit log is the record of every host session and command. The session hook reports `sshd` and `login` sessions only: `docker compose exec` (every `factory-admin` command), `su`, `sudo` and a session manager that bypasses sshd are not reported by it. Add an `auditd` rule on the Docker socket (`-w /var/run/docker.sock -p rwxa -k asf-docker`) where the cloud's log does not record commands.
- [ ] The restore check's identity is piped on stdin only (`--restore-check < identity file`); `factory-admin` refuses a file path.
