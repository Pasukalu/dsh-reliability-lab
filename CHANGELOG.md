# Changelog

All notable changes to `dsh-reliability-lab` are documented here. Versions follow Semantic
Versioning; prereleases may still change Scenario and report contracts.

## 0.6.0-alpha.0 — 2026-08-25

- Add a fingerprinted contract pack for Scenario v1, Evidence Report v5, and Compatibility Matrix
  v1.
- Publish Draft 2020-12 JSON Schemas, adapter protocol metadata, official report sources, and stable
  capability identifiers through the package root and `dsh-reliability-lab/contract-pack`.
- Add `contracts` export and `verify` validation commands for plugin and CI integration.
- Validate report provenance and matrix count, lane-status, and verification consistency without a
  runtime JSON Schema dependency.

## 0.5.0-alpha.0 — 2026-08-25

- Add observed Harness/Node/platform/architecture compatibility matrices.
- Add self-contained, script-free HTML reports and payload-free durable-event timelines.
- Add evidence producer and runtime provenance to report schema v5 and JUnit properties.
- Add `html`, `matrix`, `--html`, `--harness-version`, and `--require-complete` CLI surfaces.
- Preserve nested-session graph and side-effect/idempotency evidence from v0.4.
- Verify the keyless real-process Headless retry and cold-recovery lanes against
  `@deepseek-ai/dsh@0.1.1-rc.2` with `@deepseek-ai/dsh-llm-replay@0.0.1-rc.1`.

## 0.4.0-alpha.0 — 2026-08-25

- Add nested-agent session graph validation.
- Add privacy-preserving side-effect and idempotency ledgers.

## 0.3.0-alpha.0 — 2026-08-25

- Add deliberate process kill/restart and cold interrupted-turn recovery verification.

## 0.2.0-alpha.0 — 2026-08-25

- Add Replay LLM faults, isolated Headless orchestration, durable session audits, and JUnit.

## 0.1.0-alpha.0 — 2026-08-25

- Add deterministic tool timeout/throw injection, assertions, and JSON evidence.
