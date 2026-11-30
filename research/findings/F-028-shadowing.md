# F-028: Shadowing — learn one named task from a person's own recordings and sessions; output only a reviewed draft skill

> **Finding** · **ID:** F-028 · **Status:** draft · **Date:** 2026-11-30
> **Question:** Q33 · **Sources:** S-544 to S-557 · **Feeds:** [shadowing design](../../docs/shadowing/README.md)

## Conclusion
- **Context makes procedures work.** Drafted from intent plus screenshots or key frames and an action log, they work far better than from a description alone. Run unattended, they work far worse [S-544].
- **Models invent steps and can't check exact click paths,** so checks must test the end result [S-545].
- **Learned routines need outside validation** [S-546, S-553].
- **Industry practice is consented recording of one named task,** redacted before it leaves the device and reviewed by an expert [S-548 to S-550, S-554].
- **The best developer-work observation is the person's own agent session:** "turn this into a skill", then the person confirms [S-551, S-552].
- **Workplace monitoring law is strict:**
  - consent rarely holds at work
  - logging screens or keystrokes is usually disproportionate
  - systematic monitoring needs a data-protection impact assessment
  - German works councils co-decide on monitoring tools
  - inferring emotions at work is banned [S-556, S-557]

So shadowing is one skill, `core:shadow`, which the person runs themselves on one named task:
- **Inputs:** videos, screenshots, documents and sessions.
- **On the person's machine:** a fixed script turns video into key frames and a transcript and redacts them before any model call. The raw media never leaves the client.
- **Output:** a draft skill with an outcome check, sent as a pull request. The person shadowed and a second owner certify it.
- **Validation:** against a no-skill baseline and in shadow runs.
- **Never:** scoring people or inferring emotion.
- **Fallbacks:** session-only or documents-only if a works council or privacy assessment refuses.

## Changelog
- 2026-11-30: created from the Q33 research and three Fable reviews, checked against the framework values (ADR-0005).
