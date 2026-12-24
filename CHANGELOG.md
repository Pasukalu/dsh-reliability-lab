# Changelog

All notable changes to `dsh-reliability-lab` are documented here. Versions follow Semantic
Versioning; prereleases may still change Scenario and report contracts.

## Unreleased

- Keep both JUnit exports parseable when text contains XML-forbidden Unicode characters.

- Reject coincident CLI input and output paths or reused report destinations before writing,
  instead of silently replacing evidence with a different format.

- Let matrix callers name expected scenarios (repeatable `--expect-scenario` or the
  `expectedScenarios` API option), so a wholly absent scenario is visible to CI.
- Do not mark passing evidence verified when its Node version, platform or architecture is unknown.

## 0.7.0-alpha.0 — 2026-08-25

- Add Adapter Manifest v1 and adapter protocol v2 with exact contract-pack fingerprint binding,
  stable capabilities, fixture directions, and explicit capability coverage.
- Add the code-free `conformance` CLI and programmatic API for confined Scenario, Report, and Matrix
  JSON fixtures.
- Bound fixture input size, reject path and symlink escapes, omit fixture payloads from results, and
  distinguish malformed manifests from failed conformance checks.
- Add Adapter Conformance Result v1 Schema and strict summary, status, check/evidence, and capability
  consistency validation through the generic `verify` command and API.
- Emit payload-free adapter conformance JUnit with `conformance --junit` for standard CI ingestion.
- Ship a passing adapter example and run it across every Node/OS CI lane.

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
