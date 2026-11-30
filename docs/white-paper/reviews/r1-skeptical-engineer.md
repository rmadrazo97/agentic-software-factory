# r1 · Skeptical senior engineer

## Verdict

Keeps reading: it admits nothing is built and cites its numbers. Would not act: it never says who reviews the code, and some safety claims read as fact while the docs mark them unproven.

## Top 5 changes

1. **Say who reviews (§6 Merge tiers).** §1 sizes the queue "to the client's reviewers"; the docs count "changes we review per operator per week" (operator model; business H3). Add: "Our operator reviews every factory pull request first. The client's Ship-level person approves the merge." If wrong, state the true split.
2. **§3 "If we left tomorrow, the client would lose nothing."** Contradicts §10 ("Releases stop when we stop"). Replace: "If we left, the client keeps code, factory definition, host and log, and can run them. It loses our reviews and upkeep."
3. **§5 table reads as built.** Replace the two closing notes with one line above the table: "Design targets, none tested. Three rest on spikes: no key in the sandbox, the microVM runtime, the operator grant. This limits the blast radius; it does not stop an agent being fooled."
4. **§2, cut** "The gap is a service gap, not a software gap." (slogan) and "Non-technical founders hold AI-built apps that nobody has made safe." (no reference).
5. **§6** "the factory learns how to verify from the codebase" → "a skill reads the codebase and drafts how to verify; a person accepts the draft."

## Wrong or unsupported claims

- **§5 "expires in 30 minutes"**: operator model says "by default", marked *(spike)*; writes need an approver, at a solo firm the client's contact.
- **§5 "Without the needed isolation, a run fails closed"**: docs allow `gvisor` by reviewed Policy where there is no KVM; the microVM default holds only "if it passes spike 1".
- **§2, task class**: source limits it to repos with 100+ stars.
- **§2, private code**: source adds that about 30% of the benchmark's tasks were later found broken.
- **§3 "The contract adds a perpetual licence"**: compliance lists it as terms for counsel to draft. Say "will add".
- **§6 verdicts**: omits "week 12 can only count against us" (value doc).

Checked, correct: 655 firms/56%, 80%, 64.8%, prices, pilot terms, heartbeat cap, 20-line limit.

## Keep exactly as is

§4 "The PoC, stated honestly." It names the terms risk, the broken value and who carries the loss.
