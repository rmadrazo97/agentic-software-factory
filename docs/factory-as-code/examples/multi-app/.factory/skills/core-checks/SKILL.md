---
name: core-checks
description: Never weaken a check. The service adds it to every build and fix step by step kind; it is not attachable.
---
## Never weaken a check
- Make a failing check pass by fixing the code it points at, never by turning the check down.
- Do not pin an older toolchain or compiler, and do not edit CI pipelines, CI scripts, lint, format, type-check or test-runner configuration to get a check green.
- Do not add a suppression where a check fired: no allow or ignore attributes, no disable or ignore comments, no skipped, focused or deleted tests.
- Change files outside the app you were asked to change only when the brief asks for it.
- If the only way you see is to weaken a check, stop: leave the code as it is and say so in your result. The factory flags any such change for a person, and it never merges one by itself.
