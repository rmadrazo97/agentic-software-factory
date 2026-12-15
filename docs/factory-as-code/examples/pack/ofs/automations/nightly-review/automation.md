---
# Refused at install: a pack cannot ship automations (pack-cannot-govern). Only a person turns a
# pack's stage on, with an automation in the control repo.
triggers:
  - provider: schedule
    event: cron_fired
    schedule:
      name: nightly-review
      cron: "0 2 * * *"
stage: scan-second-review
x-asf:
  lane: scan
---
