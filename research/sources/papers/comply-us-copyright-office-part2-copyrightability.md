# Copyright and Artificial Intelligence, Part 2: Copyrightability (+ Thaler v. Perlmutter, Supreme Court docket No. 25-449)

> **Source record**
> - **ID:** S-359
> - **Author / org:** U.S. Copyright Office (Register of Copyrights Shira Perlmutter); Supreme Court of the United States (docket)
> - **Type:** paper (government report)
> - **Date:** January 2025 (report signed 2025-01-29); certiorari denied 2026-03-02
> - **URL:** https://www.copyright.gov/ai/Copyright-and-Artificial-Intelligence-Part-2-Copyrightability-Report.pdf (+ https://www.supremecourt.gov/docket/docketfiles/html/public/25-449.html)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ report text extracted from the PDF; executive conclusions, assistive-uses section, modification passages and Conclusion read directly, other sections skimmed. 🟡 Supreme Court docket read through a summarising fetcher. Parts 1 (digital replicas) and 3 (training) not read.
> - **Cited in:** —
> - **Agenda:** Q7
> - **Content policy:** notes only (US government work; in the public domain in the US, but kept to notes and short quotes for consistency)

## Summary
The U.S. Copyright Office concludes that existing law can answer AI copyrightability questions without new legislation. Using AI as a tool does not remove protection for human expression. Purely AI-generated material, or material where the human lacked control over the expressive elements, is not protected. With current technology, **prompts alone** do not give enough control. Humans can claim copyright in their own expression that is perceptible in the output, in creative selection, coordination or arrangement of outputs, and in creative modifications. Each case is assessed on its facts. The Supreme Court declined to hear *Thaler v. Perlmutter* on 2 March 2026, leaving in place the D.C. Circuit's March 2025 ruling that a work generated entirely by an AI system, with no human author, cannot be registered. For agent-written code, the copyright in a deliverable rests on the human-authored and human-modified parts and on the selection and arrangement of the whole, not on what the agent produced unaided.

## Detailed notes
- **Scope:** Part 2 of the Office's AI report series following its August 2023 Notice of Inquiry; Part 2 deals only with whether outputs are copyrightable.
- **Headline conclusions (executive summary):** existing law is sufficient; assistive use doesn't affect protection; human original expression is protected even inside a work containing AI material; no protection for purely AI-generated material or material with insufficient human control over expressive elements; case-by-case analysis; prompts alone are not enough today; humans are protected for perceptible expressive inputs, creative selection/coordination/arrangement and creative modifications; no case made for new or sui generis protection.
- **Three kinds of human contribution** the Office analyses: prompts; expressive inputs that remain perceptible in the output; modifications or arrangements of AI output (often combined).
- **Assistive uses:** commenters cited long-standing tool use including detecting errors in code; a footnote notes programmers already use automated tools to refactor and translate code between languages. Using AI to assist rather than stand in for human creativity doesn't affect protection.
- **Iterative editing tools:** the report cites interfaces where users edit AI-generated text or code, mark regions, and request in-line changes; unlike prompts alone these can let the user control selection and placement of creative elements, and whether that meets the originality threshold is case by case.
- **Larger works:** including AI-generated elements in a larger human-authored work doesn't affect protection of the work as a whole (the example is a film with AI effects); the AI parts on their own stay unprotected.
- **Future:** the Office will update the Compendium and issue registration guidance; it will revisit if technology gives users more control.
- **Thaler (docket 25-449):** petition from the D.C. Circuit (No. 23-5233, decided 2025-03-18, rehearing denied 2025-05-12); docketed 2025-10-14; certiorari denied 2026-03-02.

## Key quotes
1. "Questions of copyrightability and AI can be resolved pursuant to existing law, without the need for legislative change." (Executive summary)
2. "Copyright does not extend to purely AI-generated material, or material where there is insufficient human control over the expressive elements." (Executive summary)
3. "Based on the functioning of current generally available technology, prompts do not alone provide sufficient control." (Executive summary)
4. "Prompts alone, however, at this stage are unlikely to satisfy those requirements." (V. Conclusion)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| STATUS Q7 frames "ownership ... for agent-written code" as open | US position: unaided AI output has no copyright; human selection, arrangement and modification do; prompts alone don't count | ✅ answers the US half of Q7; other jurisdictions not covered |

## Relevance to our framework
- **(a) Preventing or containing compromise:** not a security source. The analogous "compromise" is a client later finding that parts of its codebase are unprotectable. The fix is evidence of human control: specs written by humans, human review and edits recorded in PRs.
- **(b) Limiting blast radius:** the risk is limited to the parts an agent produced without meaningful human direction. Copyright in the overall work (selection and arrangement) and in human-edited parts remains, and trade secret and contract still protect the code. Note that the provider IP defences (S-356 to S-358) exclude modified output, while copyright protection depends on human modification, so the two pull in opposite directions.
- **(c) Keeping it light:** a vendor does not need a special process. The factory already records the human spec (F-008), the review lane (F-003) and the PR history. A contract clause along the lines of "client owns all deliverables to the extent rights exist; vendor assigns whatever rights it has; vendor makes no warranty that AI-generated portions are copyrightable" plus that existing provenance trail is the lightest adequate answer. This is research, not legal advice; have counsel review the wording.
