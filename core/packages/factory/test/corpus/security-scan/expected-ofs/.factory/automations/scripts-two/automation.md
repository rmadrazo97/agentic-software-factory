---
triggers:
  - provider: webhook
    event: received
    filter:
      webhooks:
        - alerts-b
        - alerts-c
stage: scan-script-triage
x-asf:
  lane: scan
  maxOpenPRs: 2
---
