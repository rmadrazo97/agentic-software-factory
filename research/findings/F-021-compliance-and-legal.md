# F-021: Compliance and legal — a small kit built from how the factory works; SOC 2 only on request

> **Finding** · **ID:** F-021 · **Status:** draft · **Date:** 2026-11-30
> **Question:** Q18, Q7 · **Sources:** S-356 to S-362, S-436 to S-449 · **Feeds:** [compliance design](../../docs/compliance/README.md) · *Research, not legal advice; counsel reviews the kit before first use.*

## Conclusion
Small vendors pass SMB procurement with a public DPA, named sub-processors, plain security facts and one standard questionnaire before any SOC 2 [S-439, S-441]. Buyers ask the same AI questions: training on their data, retention, which models and Nth parties, human review [S-436, S-437]. Standard CC BY services contracts exist; their AI addenda give the client the output "if any", without promising non-infringement, and cap liability at fees [S-443, S-444]. Licence scanners miss copied snippets, and models rarely give correct licence information for copyleft code [S-447, S-448]. Disclosing AI use late is costly [S-449].

So the kit is:
- one sheet, filled in by hand from how the factory is configured
- two Common Paper cover pages (services contract and DPA)
- one licence-check CI template, with its policy file on an always-human path; the snippet scan is off by default, and when on it runs after merge and opens an item for a person
- one letter from the insurance broker

SOC 2 starts only when a named buyer asks. Counsel questions are listed in the design.

## Changelog
- 2026-11-30: created from the compliance and legal research and three Fable reviews, checked against the framework values (ADR-0005).
