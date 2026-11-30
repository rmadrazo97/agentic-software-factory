# F-015: Security and isolation — assume breach; a compromised run holds nothing, reaches little and leaves nothing trusted

> **Finding** · **ID:** F-015 · **Status:** draft · **Date:** 2026-11-29
> **Question:** Q28, Q17, Q5, Q18, Q7 · **Sources:** S-333 to S-362, with S-305 · **Feeds:** [security design](../../docs/security/README.md), factory-as-code guardrails, [telemetry](../../docs/telemetry/README.md)

## Conclusion
Flaws in kernels, runtimes and libraries are now found faster than they are patched [S-343, S-344]. Container escapes are triggered by the image and mount configuration that agents write [S-342]. Injected text spreads between agents and into shared memory [S-339], and every recent agent incident combined injection with over-broad access [S-340]. The sources agree that defence must be **architectural**: detection is probabilistic [S-337, S-338], so isolation, least privilege and closed exfiltration paths carry the weight [S-333, S-334, S-336, S-341].

The factory therefore assumes breach. A run holds no credentials, reaches the network only through its proxy, runs in a microVM by default, and writes nothing that outlives its sandbox except its pull request or a raised request. Memory and caches come only from the protected branch. Packs, skills and MCP servers are pinned. The design adds no new component and no manifest field. It adds eight service invariants and one list of security events, which the service emits through OpenTelemetry to Langfuse. Compliance is a short consulting sheet: commercial model terms, sub-processors, the EU AI Act deployer role, licence scanning, and insurance [S-356 to S-362].

## Revision (2026-11-30): proactive defence
At the owner's request, Kyle Mistele's "Proactive Defense" concepts are included [S-510 to S-516]. They ship as an optional security pack: a CI sensor template plus a triage skill.
- **Sensor:** it runs in the client's CI and hashes third-party scripts against a baseline under `.github/script-monitor/`. It is the only writer of that baseline, through its own pull request.
- **Factory run:** it reads only fixed fields and raises a request. Suspected-malicious results are private and page the code owner.
- **"Benign"** is counted, never auto-closed. This guards against reviewers deferring to the verdict [S-515].
- **A person makes any quarantine change.**
- **Alerts are deduplicated by script and hash,** and caps never drop an alert silently.
- **PCI DSS 6.4.3 and 11.6.1** are supported, not satisfied.

## Changelog
- 2026-11-30: revised with proactive defence after three Fable reviews.
- 2026-11-29: created from the security research (4 groups) and three Fable reviews.
