---
enabled: false
triggers:
  - provider: webhook
    event: received
    filter:
      webhooks: []
stage: scan-log-triage
x-asf:
  lane: scan
  maxOpenPRs: 1
---
