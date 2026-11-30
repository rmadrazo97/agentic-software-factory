# r1 · Security and compliance officer

## 1. Verdict

Keep reading, yes: limits and the PoC exception are plain. Approve, not yet: the paper never says where our code and personal data go.

## 2. Top 5 changes

1. **Add a data-handling paragraph to §5** (source: `docs/compliance/README.md`): "Client code and briefs go to the model provider under commercial terms that, per our sources, bar training. Zero retention is not promised. Brief text in the run log is masked and expires after 30 days; nightly dumps can keep it 30 days longer. We process staff names, emails and customer text in issues, and act as a processor under a standard DPA. Breach notices: 72 hours."
2. **§5, "The proxy adds short-lived keys per endpoint."** → "The proxy, outside the sandbox, holds the model key and test credentials and adds each only on its registered endpoint. The model key is one per client, capped at the provider." Both are long-lived (identity 56).
3. **§4 PoC, "bounds the loss with a dedicated machine user that holds nothing else."** → "Agent commands can read the login; this is not contained. A dedicated VM or OS user holding only that login bounds the loss. The proxy's dollar cap does not apply; only the plan's limits do."
4. **§5, "Nothing of ours reaches two clients."** → "No credential of ours acts on two clients. Our updates reach a client only as a pinned pull request the client merges."
5. **§10, "A written 'no' ends that route."** → "We have not asked the provider in writing; asking is the owner's choice. A 'no' would end the route."

## 3. Wrong or unsupported claims

- "expires in 30 minutes": a default, issued by a cloud feature marked *(spike)* (operator-model 52).
- "Runaway spend … hard dollar cap per run": false for the PoC (model-access 111).
- "Media is … redacted on the person's own machine before any model sees it": the compliance sheet allows recorders that mask server-side or not at all, flagged.
- "every account" in the client's name: Langfuse (US parent) and the our-account exception (not offered at launch) go unmentioned.

## 4. Keep exactly as is

"We assume every agent will be fooled and every runtime has an unpatched bug. So safety comes from what an agent cannot reach, never from what a prompt asks it to avoid."
