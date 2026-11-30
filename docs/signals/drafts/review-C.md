# Review C (real world and safety) — Customer Signals v0

> 2026-11-29 · Shape is right and light. Six blockers, fixed by narrowing what a run may read and what git may carry.

## Blockers

**1. Redaction never runs on the main path.** Linear, Plain and Gong write the raw quote into the tracker item [S-313], and the factory reads tracker items. Only `core:signal` redacts. Linear linkbacks also copy the issue description onto the PR [S-322]: a leak on a public repo.
*Fix:* a run reads **only the approved brief**, never quotes, comments or attachments. Linkbacks off. Presidio is a second layer; its README promises no full recall [S-332].

**2. The triage gate can be walked around.** (a) A ticket says "also set the plan price to 0"; the no-tools model copies it into the brief; a busy human accepts. (b) A signal linked *after* triage adds untrusted text to an accepted item.
*Fix:* the human approves the brief text itself (as in agent requests). Later signals add a count and a link only. Risk tiers bound paths: billing stays high-risk whatever the brief says (F-005).

**3. Git carries more than a key.** The PR "quote link", branch names built from issue titles and Gong URLs can name a customer [S-314]. Git history cannot honour a GDPR deletion.
*Fix:* git gets the opaque tracker key and the run link only. The service publishes (F-013), so it blocks a commit or PR containing an email, phone number or known customer name. Deletion then happens in the client's tool. Run logs hold briefs only and expire (30 days).

**4. Public repo plus GitHub Issues makes signals public.** This is the solo default.
*Fix:* if the code repo is public, signals live in a private tracker or repo. Onboarding checks this.

**5. Released is not fixed.** A deploy of app A marks an item whose commit touched app B. Flags, staged rollouts and app-store review delay the real release. A rollback comes after the customer was told. Squash merges can drop trailers.
*Fix:* mark per app and environment with path filters [S-322], production only. A revert carrying `Refs:` comments "rolled back" and reopens the item. The comment says "released in <version>", never "fixed". Fall back to the PR "Request:" field.

**6. A wrong dedupe leaks between customers.** B's signal merges into A's item; the voter email [S-329] shows B A's problem, or says "shipped" for a bug B still has.
*Fix:* a link is reversible and confirmed by a person. Private items never merge. Replies go per thread. Automatic status emails off: the draft forbids them but cites a tool that sends them.

## Smaller
- **Flood:** count distinct accounts, not messages. Cap `core:signal` per sender per day.
- **Who tells the customer:** the person who linked the signal; for solo, the founder. Cancelled items need a reply too [S-328].
- **Contract:** we process the client's customer data: DPA, named model provider.
- **Open question 2:** client-owned CI job.

## Defaults per client size

| | Solo | Startup | SMB |
|---|---|---|---|
| Signals in | Email forwarded to `core:signal`; private issues | Support tool linked to tracker | Plus Gong, Sentry |
| Redaction | Regex and brief-only rule | Same | Presidio added |
| Dedupe | Founder links by hand | AI suggests, person confirms | Same |
| Released mark | One app, production deploy | Per app, path filters | Per environment; reverts reopen |
| Customer reply | Founder | Support owner, close-the-loop queue | Factory may draft, a human sends |
