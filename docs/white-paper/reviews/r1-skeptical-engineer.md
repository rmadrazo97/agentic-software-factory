# r1 · Skeptical senior engineer

## Verdict

Would keep reading: it admits nothing is built and cites its numbers. Would not act yet: it never says who reviews the code, and several safety claims are stated as facts while the docs mark them unproven.

## Top 5 changes

1. **Say who reviews (§3, §6, §8).** The abstract sizes the queue "to the client's reviewers"; the docs count "changes we review per operator per week" (operator model; business H3). Add to §6 Merge tiers: "Our operator reviews every factory pull request first. The client's Ship-level person approves the merge." If that is wrong, state the true split. This is my review burden; it cannot be left open.
2. **§3 "If we left tomorrow, the client would lose nothing."** Contradicts §10 ("Releases stop when we stop"). Replace: "If we left, the client keeps code, factory definition, host and log, and can run them. It loses our reviews and upkeep."
3. **§5 table reads as built.** Replace the two closing notes with one line above the table: "Design targets, none tested. Three rest on spikes: no key in the sandbox, the microVM runtime, and the 30-minute operator grant." Cut "Two honest notes."
4. **§2, cut:** "The gap is a service gap, not a software gap." Slogan, not a finding. Also cut "Non-technical founders hold AI-built apps that nobody has made safe" (no reference).
5. **§6 QA gates:** "the factory learns how to verify from the codebase" → "a skill reads the codebase and drafts how to verify; a person accepts the draft." "Learns" is hand-waving. Add what happens when the repo has no tests: Level 1, human sessions only.

## Wrong or unsupported claims

- **§5 "expires in 30 minutes"**: the operator model says "30 minutes by default", marked *(spike)*; writes need an approver, who at a solo firm is the client's contact. Not mentioned.
- **§5 "Without the needed isolation, a run fails closed"**: runtime and security docs allow `gvisor` by reviewed Policy where there is no KVM, and the microVM default holds only "if it passes spike 1".
- **§2 table, task class**: source limits it to repos with 100+ stars and lists test 62%, perf 55%. Add the scope.
- **§2 table, private code**: source adds that about 30% of the benchmark's tasks were later found broken. Without it the 42–44% baseline looks firmer than it is.
- **§3 "The contract adds a perpetual licence"**: compliance lists this as terms for counsel to draft. Say "will add".
- **§6 verdicts**: omits "week 12 can only count against us" (value doc), a point in your favour.
- **§1 "can leave without us"**: untested; no exit has been rehearsed.

Checked and correct: 655 firms/56%, 80% waiting, 64.8%, 3 of 20, all prices and pilot terms, eight heartbeat numbers, 20-line curator limit, twelve components in five zones.

## Keep exactly as is

§4 "The PoC, stated honestly." It names the terms risk, the broken value and who carries the loss. That paragraph is why I believe the rest.
