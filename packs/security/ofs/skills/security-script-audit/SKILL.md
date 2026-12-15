---
name: security-script-audit
description: Audits once, at onboarding, how the app's pages load third-party scripts and which security headers they send, and raises one baseline request a person acts on - integrity on static scripts, a report-only integrity policy, a narrow report-only content security policy, and the monitor's inventory text. It changes nothing itself.
---
# Script audit

The structural controls come first; the script monitor is the backstop. A restrictive script
policy is what stops a hostile script, and integrity pins what can be pinned. Scripts a vendor
reconfigures cannot be pinned: those are what the monitor watches. You run once, at onboarding, and
raise one request a person turns into changes.

## What to read
In the app's checkout at its protected branch:
- Every page template, layout and HTML file that loads a script by address (`<script src=...>`),
  and code that adds script elements at run time.
- Where security headers are set: server or framework configuration, middleware, the hosting
  provider's configuration file. A header set in a provider console is outside the repository:
  say so, do not guess its value.

## What to find
For each third-party script: its address, which pages load it, whether the address names a fixed
version (it can take `integrity`) or a moving one (it cannot), and whether it handles payment,
login or 3-D Secure (critical). For each page with a form that takes cards or passwords: the
content security policy it sends today, or that it sends none.

## The one request
Raise once, `private: false`, under the `core:raise` rules. `title`: `Script loading and headers:
baseline`. `dedupeKey`: `script-audit:baseline`. `evidence`: a quote of one `<script src` line that
lacks `integrity`, when there is one. The `text`, in this order:
1. **Integrity.** Each static script that should carry `integrity` and `crossorigin`, by page.
2. **Report-only integrity policy.** That the pages send `Integrity-Policy-Report-Only` for
   scripts, to list loads that are not pinned.
3. **A narrow script policy, report-only first.** The `Content-Security-Policy-Report-Only` text
   to add, naming only the hosts the pages need. An enforcing policy can break inline scripts, so
   it comes after a person has read the reports. Where the header lives outside the repository,
   the request carries the header text for a person to paste.
4. **The monitor's inventory.** One line per script a vendor reconfigures, for a person to put in
   the monitor's `inventory.json`: `id` (lower case, digits and dashes, at most 40), the address,
   the owner, why the page loads it, what breaks without it, `critical`, and `hash: off` only for
   one you know differs on every fetch. Plus each card or login page under `pages`.
5. **No policy today.** If a page sends no script policy, say so plainly: the client's compliance
   sheet records it until one is in place.

## What you never do
- Change a template, a header or the inventory. A person makes every change; the forge's
  configuration folder is theirs alone.
- Fetch a script or a page from the network. You read the repository only.
- Mark a script safe or name it malicious: you audit how scripts are loaded, not what they do.
- Raise more than once.
