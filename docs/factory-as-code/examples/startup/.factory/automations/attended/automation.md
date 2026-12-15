---
displayName: Attended sessions
triggers:
  - provider: asf
    event: session_started
stage: session
x-asf:
  lane: session
  maxOpenPRs: 2
---
