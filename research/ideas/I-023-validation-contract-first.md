# I-023: Validation contract before code

> **Idea** · **ID:** I-023 · **Status:** adopted · **Date:** 2026-11-29
> **Origin:** [S-151](../sources/articles/selfqa-factory-missions-validation-contract.md), [S-152](../sources/articles/selfqa-kiro-spec-property-based-testing.md) · **Related:** [F-007](../findings/F-007-self-built-qa-gates.md), Q23

## The idea
Before building, the factory writes what will be checked, with which tool and what evidence. A human approves it with the plan; a separate validator checks it afterwards.

## Why it matters
Answers who writes acceptance tests (Q3) and stops agents from grading their own work.

## Verdict
Adopted 2026-11-29: answers Q3 (F-007, F-008).
