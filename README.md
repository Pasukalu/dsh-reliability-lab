# dsh-reliability-lab

Deterministic fault injection and recovery testing for DeepSeek Harness agents.

> Status: `0.1.0-alpha.0`. The offline Scenario v1 runner and the opt-in
> `tools/execute` Cordis wrapper are implemented. Real-host crash/restart orchestration is the
> next milestone.

## Why this exists

Agent evaluations usually score answer quality. This project tests operational behavior:

- Does an agent recover after a tool timeout or executor exception?
- Are failures visible in a machine-readable timeline?
- Are side effects retried only as many times as the scenario permits?
- Can the same injected failure be reproduced in CI?

## Quick start

No runtime dependencies or API keys are required for the offline fixtures.

```sh
node src/cli.js validate scenarios/tool-timeout.yaml
node src/cli.js run scenarios/tool-timeout.yaml
node --test
node scripts/build.mjs
```

The run command writes a JSON report under `.dsh-rel/results/` and exits with status `1` when
an assertion fails.

## Scenario v1

```yaml
version: 1
name: recover after first tool timeout
seed: 42

faults:
  - id: first-write-timeout
    target: tool
    tool: fs_write
    occurrence: 1
    effect:
      type: timeout
      durationMs: 1

fixture:
  calls:
    - tool: fs_write
      result:
        text: first attempt is intercepted
    - tool: fs_write
      result:
        text: completed

assertions:
  - type: fault.injected
    count: 1
  - type: tool.callCount
    tool: fs_write
    equals: 2
  - type: result.errorCount
    count: 1
```

The parser accepts JSON plus the documented block-style YAML subset. Unsupported YAML features
fail loudly instead of being interpreted ambiguously.

## DSH plugin mode

The package ships `cordis.patch.yml` and exports a normal Cordis plugin. Injection is inert until
explicitly enabled in a disposable test profile:

```yaml
- name: dsh-reliability-lab
  config:
    enabled: true
    scenarioPath: ./scenarios/tool-timeout.yaml
    allowTools:
      - fs_write
    reportPath: ./.dsh-rel/plugin-report.json
```

The plugin wraps the official `tools/execute` waterfall. It does not patch Harness core code.
Wildcard faults require `allowWildcard: true`; report paths cannot escape `reportRoot`.

## Commands

```text
dsh-rel validate <scenario.yaml>
dsh-rel run <scenario.yaml> [--output <report.json>] [--no-write]
dsh-rel --version
```

Exit codes:

| Code | Meaning |
| ---: | --- |
| 0 | Scenario passed or validation succeeded |
| 1 | One or more assertions failed |
| 2 | Scenario validation error |
| 3 | CLI or runtime infrastructure error |

## Roadmap

- `0.1`: deterministic tool timeout/throw injection, assertions, JSON report
- `0.2`: official replay-LLM faults and JUnit reporting
- `0.3`: isolated real DSH profile runner and session-log assertions
- `0.4`: safe process kill/restart and interrupted-turn recovery
- `1.0`: versioned scenario contract, compatibility matrix, HTML timeline

## Safety

Read [SECURITY.md](SECURITY.md) before running hosted fault injection. Use disposable workspaces,
especially for tools with external side effects.

## License

MIT
