# AI use and compliance sheet: `<client>`

> **Template. Not legal advice.** Not used before counsel has read it (K1). A person fills it by hand at signature and hands it over then, not on request. It lives in the client's control repo under `.factory/` (always-human); if `factory validate` does not ignore it there (spike CS-1), under `.github/`. A Policy change that alters a line here (a merge tier, egress, the provider) edits this sheet in the same human-merged pull request.

Filled on `<date>` by `<person>`. Every `<…>` is filled or the line is struck; nothing is left blank.

## Providers and terms

| Provider | Plan | Who holds the contract | Terms version | Date read |
|---|---|---|---|---|
| `<provider>` | `<commercial plan>` | `<client or us>` | `<version>` | `<date>` |

Lanes run on commercial terms only, never a consumer seat. A person's own seat, if used, is listed here with its plan. The terms read on the date above say they bar training on client content; that is enforced by contract only. Runner feedback and non-essential uploads are disabled in runner config.

## Sub-processors

**Ours** (what we contract):

| Name | Country | Task |
|---|---|---|
| `<name, or "none">` | `<country>` | `<task>` |

**The client's own vendors:**

| Name | Country | Task |
|---|---|---|
| `<cloud account holding the host>` | `<country>` | Runs the factory host |
| `<forge>` | `<country>` | Code, pull requests, tracker |
| `<Langfuse organisation, region>` | `<country>` | Traces (no text) |
| `<provider, if the client holds the contract>` | `<country>` | Model calls |

## Review

Merge tiers on: `<tiers>`.

Every change passes the fixed checks. A person approves changes on these tiers: `<tiers with approve-merge>`. On auto-merge tiers (`<tiers, or "none">`) no person reviews before merge. No agent approves or merges. The approver of record is the forge's pull-request review, not the merger field, which may show the App. The requester stamp is in the retained run rows.

## Run boundaries

- Egress: `<none | package-mirrors | open, from the deployment's Policy>`.
- Credentials stay outside the sandbox; a run gets only the credential names listed for its app: `<names, or "none">`.

## Security watches

- **Dependency watch:** `<"On for <apps>" | "Off">`. Once a day the factory service (never a sandbox or a model) sends **OSV** (`api.osv.dev`, Google's public open-source vulnerability database; no account and no contract; its terms read on `<date>`) the ecosystem, name and version of each dependency from a public registry, from the host's own address. Nothing else is sent: no code, file, path, repository or client name. Packages from a private registry and names starting with `<depWatch.privatePrefixes, or "none">` are never sent. `factory explain` names it under the Policy's `dataBoundaries`. `depWatch.osv: false` stops it; the forge's own alerts remain.
- **Log watch:** `<"Off" | per app: the client's monitoring tool and its region>`. The client's own tool sends six fixed fields (app, rule, severity, count, window, alert ID) to the client's install; no log line, link or customer data. The triage run gets no credential and reaches only the model. A suspected attack is a private item; our destination gets only a page kind and a count.

## Redaction before triage

`<"The built-in pattern mask only (secrets, emails, card-like numbers)", or:>` a Presidio Analyzer on the install's internal network (no published port, no egress, logging off; `deploy/compose.presidio.yaml`) also replaces `<entities, e.g. PERSON, PHONE_NUMBER>` in request text before any model reads it; the mask runs as well. While it is down, triage waits; nothing goes on unredacted. Measured recall on `<n>` consented tickets: `<result, date>` (spike; a name it misses reaches the provider).

## Browser scripts

`<"Not applicable: no app loads third-party scripts", or per app:>` CSP state `<enforcing | report-only | none>`; script monitor `<installed | not installed>`, interval `<interval>`; who answers its page and checks it still runs: `<person>`. For pages that take cards: supports the script inventory of PCI DSS 6.4.3; does not by itself meet 6.4.3 or 11.6.1.

## Retention and personal data

| Where | What | Kept | Who deletes |
|---|---|---|---|
| Client's git and tracker | Code, author names and emails, issue text | `<client's choice>`; git history cannot forget | Client |
| Run log | Brief text (masked) | `<decision 27, text>` | Service, by expiry |
| Run log | Text-free rows | `<decision 27, rows>`; dropping the ID-to-person row ends the link | Service; us on request |
| Nightly dumps | A copy of the run log, text included | `<lifecycle rule on the client's storage; kit default 30 days>` | Client's storage |
| Traces | No text | `<decision 28: on Hobby, Core and self-hosted they stay until the client deletes them>` | Client |
| Provider | Prompts and outputs | `<the pinned plan's terms, read on the date above>`; zero retention is not promised | Provider |
| Sandbox | Working copy | Destroyed at run end | Service |

Personal data we process: client staff (names, emails, forge handles, requester stamps) and customers who appear in issue text. A data-subject request goes to the client; we work down this table and report what cannot be erased (git history).

## Shadowing

**Off until this block is filled.** The block and its records (K6) are [shadowing.md](shadowing.md). `<"Off", or: inputs allowed; each recorder, where it masks (before capture | on the device | server-side or not at all: flagged), who views its console, its retention; raw takes stay on the person's machine and are deleted at merge or withdrawal; pasted step text is brief text; the purpose limit (work, never a worker: no scoring, timing or emotion inference); DPO and works-council dates where they apply; who owns a contractor's skill>`

## Incident contacts

- Client security contact: `<name, address>`
- Our mailbox: `<address>`. Provider, host and forge security notices, breach notices included, are forwarded from it unread to the contact above.
- Notice template: `<one paragraph>`

## Licence and snippet checks

- Dependency licences: `<"the kit's licence-check" or the client's own check name>`, required in `mergeTiers.*.require`.
- Snippet scan: `<"Off; the warranty's snippet line is struck", or "On, with the client's written yes of <date>">`.

## EU AI Act

Role: **counsel to confirm** for this client. Working position: we configure others' models and agents and are not a provider of an AI system; no high-risk uses. AI-literacy: onboarding walkthrough on `<date>`.

## Residual

Agents write most of the code. A small share of generated functions can closely match public code; no scanner finds all of it.
