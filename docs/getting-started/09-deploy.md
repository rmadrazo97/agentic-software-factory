# 09. Deploy on merge

> **In short.** The factory merges and stops: it never deploys. To put each merge live, a person commits one deploy workflow from the kit into the app repo, and saves the host's secret in the repo's GitHub environment `production`. Then the merge you already approve is the deploy. A redeploy is GitHub's own "Run workflow" button. About 10 minutes per app repo.

## 1. How it works

| Part | Who owns it | Where |
|---|---|---|
| The workflow `deploy` | You (a person commits it) | `.github/workflows/deploy.yml` in the app repo |
| The host's secret | You | The app repo's environment `production`, default branch only |
| The trigger | The merge you approve | A push to the default branch, or "Run workflow" by hand |
| The result | GitHub | The check `deploy` on the merge commit |

The factory never writes under `.github/`, holds no production credential and has no Actions or Workflows permission (decision 7, `context/security.md`). So it cannot add, run or read this workflow's secret. It only reads the check named `deploy`, as it reads every other check.

The workflow runs on a push to a literal branch name and on `workflow_dispatch` only. A pull request, a fork or a `factory/**` branch never runs it, and the environment gives the secret to the default branch only.

## 2. Pick the template

| Host | Template in `packs/kit/ci/deploy/` | Secret in `production` |
|---|---|---|
| Cloudflare Workers (static assets or a Worker) | `cloudflare-workers.yml` | `CLOUDFLARE_API_TOKEN`: an API token with "Edit Cloudflare Workers" on that account only |
| Render, Vercel, Netlify (a deploy hook) | `deploy-hook.yml` | `DEPLOY_HOOK_URL`: the host's deploy hook URL |

Both install the app's dependencies (`pnpm install --frozen-lockfile` or `npm ci`, from the lockfile; nothing without one) and run its tests (`npm test` on Node 24) first, then deploy. Edit the `Install` or `Test` step if the app does either another way, and `branches: [main]` if the default branch has another name. Keep the job name `deploy`.

The Cloudflare template takes the account and routes from the app's own wrangler config. Nothing account-specific goes in the workflow.

With a deploy hook, turn off the host's own deploy on push, so that only the `deploy` job deploys. The job is green when the host accepts the hook; the host then builds on its own, and a failed build there shows on the host's page, not on the check.

## 3. Set it up

Do these in order. The secret goes first, so the first run is green.

1. **Create the secret at the host.** For Cloudflare, a token limited to the one Worker's account and to "Edit Cloudflare Workers". For a hook, copy the hook URL from the host's settings.
2. **Add the environment.** On GitHub: the app repo, **Settings**, **Environments**, **New environment**, name `production`. Under **Deployment branches and tags**, choose **Selected branches and tags** and add the default branch only. Under **Environment secrets**, add the secret from step 1 under its exact name. Never paste it anywhere else, and never into a chat.
3. **Add the workflow.** Open the template, copy it whole, and on GitHub choose **Add file**, **Create new file**, name `.github/workflows/deploy.yml`, paste, and **Commit changes** on a new branch with a pull request.
4. **Merge that pull request.** Its own merge is the first deploy: open **Actions**, **deploy**, and check the run is green.

If the secret is missing, the `Deploy` step fails red with `<NAME> is not set in the environment production`. The template never skips a step and passes.

## 4. Every day

- **A factory change merges:** the `deploy` job runs on the merge commit. Green is "deploy passed". The factory reports the check; it does not test the live site.
- **Redeploy:** **Actions**, **deploy**, **Run workflow** on the default branch.
- **Merges close together:** one deploy runs at a time and a running deploy is never cancelled. GitHub keeps only the newest waiting run: an older waiting run is cancelled and shows as cancelled on its merge commit, while the newer run deploys the later commit, which contains it.
- **A red deploy:** the check shows red on the merge commit. Fix forward with a new request, or revert the change on GitHub; the revert's merge deploys again.

## 5. What it does not do

- The factory never deploys, dispatches the workflow or sees the secret.
- No previews, staging, rollback button or approval gate on the environment.
- One deploy target per repo. Other hosts (Firebase, Fly) keep their own workflow; name its job `deploy`, give it `environment: production`, and let it fail, never skip, when its secret is missing.

The install checklist's "Deploy on merge" section (`packs/kit/checklist.md`) lists the same steps as tick boxes.
