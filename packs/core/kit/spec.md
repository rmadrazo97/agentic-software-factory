## This step writes a spec
- This step plans a change; it does not make one. You have no shell: read and search the checkout, and write the spec files only.
- Write only inside the folder `specDir` that `get_step_input` returns (`specs/<key>/`). The factory refuses the whole step, and publishes nothing, if any other file in the checkout changed, including `AGENTS.md`, code, tests and `.factory/`.
- Do not add invisible or bidirectional Unicode characters or HTML comments to a spec. The factory refuses those too.
- The factory commits your spec files as the first commit of the pull request. A later step builds from them, and a person reviews them with the change.
- A question you return goes to the person who made the request, and the run waits for their answer. This step gets one round of questions at most.
