# r1 review: CTO, 60-person company (12 engineers, GitHub, CI, Copilot/Cursor)

## 1. Verdict

I would read §2, §5, §8 and §10, then stop: the limits are honest and the gates are what I lack, but at about 3,100 words it never tells me what this costs my reviewers, what the all-in monthly bill is, or whether GDPR rules me out.

## 2. Top 5 changes

1. **§9 "Clients already under GDPR…"** → move to the top of "Not for" and to the status block: "Not yet for any company that handles EU personal data." Most 60-person firms do.
2. **§8 Evolve row, "Review slot"** → add one sentence: "Your engineers do the review; a slot is one pull request waiting on them." Then cut "The fair comparison is a contractor or a hire, not AI tool spend": a contractor does not consume my review time.
3. **§8 terms, "Model spend sits on the client's own account"** → "Model spend and the host sit on your own accounts; we do not yet know the typical monthly cost (spike)." §10 lists host sizing as unproven.
4. **§3 "If we left tomorrow, the client would lose nothing."** → cut. §10 says "Releases stop when we stop". Replace with: "If we leave, you keep and may run everything; nobody updates the factory."
5. **Cut §7 (Context, Learning, Shadowing) to three sentences**, and cut the §3 levels table to one sentence. Neither affects my decision. Also cut "The gap is a service gap, not a software gap" (assertion).

## 3. Wrong or unsupported claims

- **"rose 56%"** [1]: correct (source: 56.1%), but I found the number only in `research/sources/papers/chen-stratton-…`, not in the cited F-003. Cite the source directly.
- **"Releases stop when we stop; a broken factory queues work and fails closed"** [21]: I could not find this wording in `docs/operator-model/README.md`. It is also unclear whether "releases" means factory updates or my product's deploys.
- **"sized to the client's reviewers"** (§1): no method is given for the sizing; §8 just sells one slot.
- **"we"**: only §10 says one person. Say it in the status block.
- Checked and correct: nine values, twelve components in five zones, all four prices, 64.8%, the 30-minute grant, two working days, GDPR exclusion.

## 4. Keep exactly as is

§5: "this limits the blast radius; it does not prevent an agent from being fooled", with the proxy *(spike)* flag.
