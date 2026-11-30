# r2 review: partnerships lead at a model provider

**Verdict.** I would keep reading: the client-owned key, no markup and no client use of subscriptions match how we want the API used. I would not agree to be named while the PoC paragraph says you run a route you read as not allowed and have not asked us.

## Top 5 changes

1. **§4 PoC, "Our sources read this as not allowed on consumer plans and unclear elsewhere; the provider has not been asked."** → "We read Anthropic's published terms as not allowing unattended lanes on Pro or Max, and as unclear on Team or Enterprise. A person running `claude -p` on their own repos is documented as allowed; a factory running lanes is not. We have not asked Anthropic." The reading is yours, not your sources' [S-478(c), S-479]. Better: send the question (K4a) before publishing.
2. **§5 "under commercial terms that our sources say bar training on client content."** → "On the Anthropic API, the commercial terms bar training on client content, if the Development Partner Program stays off. On OpenRouter, training and logging are account settings the client must set; upstream providers' terms apply." [S-464 §E; OpenRouter Enterprise §2.2.3]
3. **§10 "whether passing model usage through counts as resale"** → "We do not resell or re-bill model access: the client contracts with and pays the provider. Counsel has yet to confirm this is not resale." "Passing through" contradicts §8 "no markup … the client's provider account" and K4a.
4. **§4 "on their own plan, uncounted and uncapped"** → "on their own plan, under the plan's limits, outside the factory's count and cap." Plans have session and weekly limits [S-480].
5. **§5, add one sentence:** "The client's provider account answers for what the agents do under the provider's usage policy; a breach can suspend the whole account." [S-464 D.5, I.3]. Add to the status block: "No vendor named here has reviewed or endorsed this paper."

## Wrong or unsupported

- **§8 default caps $1,500 and $5,000.** A new Anthropic organisation starts at a $500 monthly cap (Start), $1,000 on Build [S-465]. Say onboarding requests a tier increase, as the source record does.
- **§5 "Zero retention is not promised."** True but thin: standard commercial retention is 30 days; zero retention needs an Enterprise arrangement [S-356]. That record was read through a summarising fetcher; re-read before quoting.
- **§2 "At one model vendor"** is Anthropic in F-003 [S-065]. Name it or cut it; the table names us two paragraphs later.
- **§2 table, Anthropic row:** matches business §2 [S-530]. Add a retrieval date; betas change.

## Keep exactly as is

"All client work runs on an API key the client owns, per token, under a cap."
