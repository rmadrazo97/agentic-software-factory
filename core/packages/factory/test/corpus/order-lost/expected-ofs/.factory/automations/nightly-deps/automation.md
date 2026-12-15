---
triggers:
  - provider: schedule
    event: cron_fired
    schedule:
      name: nightly-deps
      cron: 0 3 * * *
stage: scan-scanner
x-asf:
  lane: scan
  maxOpenPRs: 1
---
