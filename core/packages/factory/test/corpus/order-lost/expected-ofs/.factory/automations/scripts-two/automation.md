---
triggers:
  - provider: webhook
    event: received
    filter:
      webhooks:
        - alerts-c
        - alerts-b
stage: scan-script-triage
x-asf:
  lane: scan
  maxOpenPRs: 2
---
