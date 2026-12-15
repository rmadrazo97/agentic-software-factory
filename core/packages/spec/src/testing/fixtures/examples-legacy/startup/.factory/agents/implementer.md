---
apiVersion: asf.dev/v1alpha1
kind: Agent
metadata:
  name: implementer
spec:
  extends: core:implementer
  description: Implements approved specs in the Acme web app.
  runner: default
  # The body below is empty, so the prompt is inherited from core:implementer.
  # Lists replace the preset's lists, so the pack skills are restated.
  skills:
    - core:verify
    - core:git-lifecycle
    - stack-nextjs:app-router
    - checkout-flow
  tools: [github, playwright]
---
