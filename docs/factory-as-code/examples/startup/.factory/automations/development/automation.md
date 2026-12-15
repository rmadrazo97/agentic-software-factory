---
displayName: Development requests
triggers:
  - provider: asf
    event: request_received
stage: triage
x-asf:
  lane: request
  maxOpenPRs: 2
---
