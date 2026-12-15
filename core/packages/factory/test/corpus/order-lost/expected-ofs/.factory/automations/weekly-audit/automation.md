---
enabled: false
triggers:
  - provider: schedule
    event: cron_fired
    schedule:
      name: weekly-audit
      cron: 0 0 1 1 *
stage: scan-scanner
x-asf:
  lane: scan
---
