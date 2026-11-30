# I-028: Judge factory self-improvement on held-out cases

> **Idea** · **ID:** I-028 · **Status:** adopted (modified) · **Date:** 2026-11-29
> **Origin:** [S-165](../sources/social/dair-ai-top-papers-week-2026-11-29.md) · **Related:** Q22

## The idea
Any change the factory makes to itself (skills, rules, routing) is evaluated on cases it wasn't tuned on, and a human approves it.

## Why it matters
LLMs improving their own system stall after one step and grade themselves on their training tasks.

## How it could apply to our factory
Guardrail for observer agents and the shadow-then-promote loop (I-020).

## Verdict
Adopted with changes after three independent Fable reviews, 2026-11-29: for small clients, use shadow agreement on new live decisions instead of a held-out set; observers propose, a human approves. See F-006 implication 5.
