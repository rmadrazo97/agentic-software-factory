# How Coding Agents Are Reshaping Engineering, Product and Design

> **Source record**
> - **ID:** S-071
> - **Author / org:** Harrison Chase (co-founder and CEO, LangChain), "Harrison's In the Loop" column on the LangChain blog
> - **Type:** article (essay / company blog post)
> - **Date:** 2026-03-10 (blog date; an X post of the same essay is cited elsewhere as 2026-03-09)
> - **URL:** https://www.langchain.com/blog/how-coding-agents-are-reshaping-engineering-product-and-design (old URL blog.langchain.com/… redirects here)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (embedded images/diagrams not inspected)
> - **Cited in:** —
> - **Agenda:** Q9
> - **Content policy:** notes only (copyrighted)

## Summary
Chase argues that because the output of engineering, product and design (EPD) is code, and coding agents make code cheap, the classic PRD → mock → code waterfall is dead and **review becomes the bottleneck in all three functions**. Anyone can now build a prototype, so EPD's job shifts to reviewing whether it is well architected, solves the right problem and is usable. He proposes two archetypes: the **builder** (product sense + coding agents + baseline design intuition, shipping small features end to end inside guardrails such as a test suite and component library) and the **reviewer** (deep systems thinker in one domain, working fast because volume is high). Roles blur, generalists gain, and the bar for pure specialists rises. It is opinion rather than data, but it is a widely shared role model from a company CEO describing what he sees internally.

## Detailed notes
- **The old process.** PRDs were the focal point because building (and mocking) was expensive; specialisation created communication overhead; the PRD waterfalled to design, then engineering.
- **"PRDs are dead" means the process is dead.** Coding agents turn ideas into working software, so anyone can build. That does not make the result well architected, useful or usable. EPD become *reviewers and arbiters* of "great": sound architecture, solves the user's pain, good UX.
- **More prototypes, review bottleneck.** Cheap code means more projects in flight; "We've seen the bottleneck (in all three functions) be review." Prototypes become the focal point of discussion.
- **Requirement docs still matter.** A written intent document must accompany a prototype handed to review, so reviewers can tell accidental code from intended behaviour. He floats "PRDs as structured, versioned prompts".
- **Generalists win.** One person spanning product, design and engineering moves faster than a team of three because communication overhead disappears; they "communicate with agents" instead.
- **Using coding agents is mandatory.** PMs prototype directly, designers iterate in code, engineers move from implementation to system thinking.
- **Product sense matters more.** Bad ideas now arrive as prototypes that eat reviewer time and create merge inertia ("It already exists! Let's just merge it!"), bloating the product. Telling agents to build the wrong thing creates "slop for others to review".
- **Systems thinking is the differentiator** in each domain (architecture; user needs; why a design feels right).
- **Specialisation survives with a higher bar:** must be excellent in the domain, *very fast at review*, and a strong communicator; few such roles per company. "Design engineer" (e.g., Vercel) is cited as an example of blending.
- **Two archetypes.** Builder: product thinking + coding agents + baseline design intuition; with guardrails (test suite, component library) can take small features from idea to production and prototype larger ones. Reviewer: for large, complex features, detailed EPD review by a fantastic systems thinker who works fast.
- **Career advice.** Engineers: become a top systems-design reviewer, or grow product/design skills and become a builder. PMs/designers: become top reviewers in their domain, or learn coding agents.
- Closing: the essay went semi-viral because every role read it as being about them; backgrounds matter less, but true "unicorns" are rare.

## Key quotes
1. "We've seen the bottleneck (in all three functions) be review - taking the prototypes and making sure they are “good”." (More prototypes)
2. "This associated document should be a required companion to the prototype before being handed off for review." (Requirement docs)
3. "If you tell them to build the wrong thing - you are creating more slop for others to review." (Product sense)
4. "With guardrails around them (test suite, component library) they can take small features from idea to production, and prototype functional versions of larger ones." (Builder archetype)
5. "You have to be not only fantastic at your domain, but also incredibly fast at review and an incredible communicator." (Specialisation)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-001 open question 7: roles "product engineer vs factory engineer" (per Warp) | Proposes a different split: *builder* vs *reviewer*, cutting across engineering, product and design | ⚠️ complementary role model, not the same split |
| F-001 principle 11: human attention is the bottleneck | Review is the bottleneck in all of EPD | ✅ consistent |

## Relevance to our framework
- **Human hours:** gives us role vocabulary for the "any employee" mode: *builders* (PMs, designers, engineers who ship small features via agents inside guardrails) and *reviewers* (domain systems thinkers who gate larger changes). The factory can route work by size/risk to builder self-service vs reviewer queues.
- **Intent document as a gate:** require an intent/requirements note (or the versioned prompt) with every prototype or PR entering review, from humans *and* autonomous agents. This makes review faster and is cheap to enforce.
- **Guardrails that enable builders:** test suite and component library are named preconditions; matches epilot (S-067) design system in the prompt.
- **Risk to design for:** cheap prototypes create review load and "just merge it" inertia; the factory should cap work-in-progress per reviewer and let reviewers reject on product grounds.
