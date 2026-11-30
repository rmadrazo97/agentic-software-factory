# Review r1: technical solo founder

Persona: runs a small SaaS alone, uses Claude Code daily, weighing $1,500–3,500 a month.

## 1. Verdict

I would read to the end, because the limits are stated and the prices are public. I would not buy yet: the paper never says what the fee buys that my own Claude Code plus branch rules do not, nor what my whole monthly bill is.

## 2. Top 5 changes

1. **§8, after the table: add the full bill.** "Besides the fee you pay: model spend (default first-month cap for a team of 1–5: $300, ours) and one always-on Linux host with KVM in your own cloud account." Source: `docs/cost/README.md`, `docs/runtime/README.md`.
2. **§8, "The fair comparison is a contractor or a hire, not AI tool spend."** Replace with what a person does for the fee: "The fee pays for a person who writes your merge policy, reviews factory changes before they reach you, and answers for the factory." Confirm the middle clause first: the operator model counts "changes we review per operator per week", but the paper never says we review anything.
3. **§3, "If we left tomorrow, the client would lose nothing."** Replace: "If we left tomorrow, the client keeps everything and may run it. Factory releases stop until someone operates it." §10 already says releases stop.
4. **§4, "The PoC, stated honestly" paragraph and table row 3.** Cut both. They are the owner's risk, not the buyer's, and §10 already carries it in three lines.
5. **§7, Shadowing paragraph.** Cut. A solo founder has nobody to shadow and no second owner to merge it. One line under "Later" in §8 is enough.

## 3. Wrong or unsupported claims

- **§6 verdict table, "Cannot tell: terms rest on plain process facts."** Vague. Docs say: a credit only if an agreed plain fact fails (reverts, spend against the reference, exit checks) (`docs/value/README.md` §5). For me this is the expected verdict, so it is the refund term. State it.
- **§6, "at most eight numbers per app."** At Solo two are hidden (review wait, review minutes); I get six (`docs/delivery/README.md`).
- **§8, "we acknowledge within two working days."** Docs add: a factory fault only, and "we promise no resolution time" (`docs/operator-model/README.md`). Say so.
- **§8, Operate "from $1,500".** Docs tier it by readiness level; the paper does not say what moves the price.
- **§2, "92%".** Source figure is 91.58%; fine, but "about 92%" is safer.
- **§1, "sized to the client's reviewers."** For a solo client that is one person. Unsupported that one slot at $3,500 fits me; say what a slot yields per week, or that you do not know yet.

## 4. Keep exactly as is

§6: "'Cannot tell' is a valid result. For a solo founder or a team with no history it is the expected one, and we say so before the sale."
