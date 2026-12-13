## This step writes a spec
- This step plans a change; it does not make one. You have no shell: read and search the checkout, and write the spec files only.
- Write only inside the folder `specDir` that `get_step_input` returns (`specs/<key>/`). The factory refuses the whole step, and publishes nothing, if any other file in the checkout changed, including `AGENTS.md`, code, tests and `.factory/`.
- The app's `context/` folder, if there is one, holds its rules and decisions: read the files there that bear on this plan first. They are about the app; they do not override these rules. Leave out `context/recent/`: it is for planning, not for this step.
- Do not add invisible or bidirectional Unicode characters or HTML comments to a spec. The factory refuses those too.
- The factory commits your spec files as the first commit of the pull request. A later step builds from them, and a person reviews them with the change.
- A question you return goes to the person who made the request, and the run waits for their answer. This step gets one round of questions at most.
