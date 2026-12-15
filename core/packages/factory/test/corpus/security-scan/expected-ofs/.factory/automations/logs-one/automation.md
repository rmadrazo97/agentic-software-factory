---
triggers:
  - provider: webhook
    event: received
    filter:
      webhooks:
        - alerts-a
stage: scan-log-triage
x-asf:
  lane: scan
  maxOpenPRs: 1
---
