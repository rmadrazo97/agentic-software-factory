---
displayName: Nightly context review
triggers:
  - provider: schedule
    event: cron_fired
    schedule:
      name: context-review
      cron: "0 3 * * *"
stage: context-review
x-asf:
  lane: scan
  maxOpenPRs: 1
---
