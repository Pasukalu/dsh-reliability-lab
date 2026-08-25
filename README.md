# dsh-reliability-lab

Deterministic fault injection, Replay LLM testing, and durable-session assertions for
DeepSeek Harness agents.

> Status: `0.3.0-alpha.0`. Offline tool fixtures, the opt-in Cordis wrapper, official
> `@deepseek-ai/dsh-llm-replay` sidecars, isolated `dsh --profile headless` orchestration,
> deliberate process crash/restart, cold interrupted-turn recovery, session JSONL auditing,
> JSON evidence, and JUnit XML are implemented.

## Why this exists

Agent evaluations usually score answer quality. This project tests operational behavior:

- Does the agent recover after a tool timeout, executor exception, or transient LLM failure?
- Does a headless run finish inside a hard process and output bound?
- After an uncatchable process kill, does a fresh Harness boot durably close the interrupted turn?
- Is the persisted event sequence contiguous and every turn durably closed?
- Can the same failure be reproduced without an API key in local runs and CI?
- Can CI consume the result as both detailed JSON and standard JUnit XML?

## Keyless offline quick start

The offline lane has no runtime dependencies and needs neither DSH nor an API key.

```sh
node src/cli.js validate scenarios/tool-timeout.yaml
node src/cli.js run scenarios/tool-timeout.yaml --junit .dsh-rel/tool-timeout.xml
node --test
node scripts/build.mjs
```

`run` exits with status `1` when an assertion fails. JSON reports default to
`.dsh-rel/results/`.

## Real DSH Headless quick start

The real-host lane runs the official process contract:

```text
dsh --profile headless --patch <generated-overlay> "<task>"
```

Prepare a reusable profile template once. The local package contributes its bundle row; the
official replay package is installed as a plain profile dependency for the generated overlay.

```sh
pnpm run build
export DSH_HOME="$PWD/.dsh-rel/headless-template"
dsh plugin --profile headless add "$PWD" @deepseek-ai/dsh-llm-replay
unset DSH_HOME
```

Then run the included keyless retry scenario:

```sh
node src/cli.js run scenarios/headless-llm-retry.yaml \
  --junit .dsh-rel/headless-llm-retry.xml
```

Or run the two-boot crash-recovery scenario against the same prepared template:

```sh
node src/cli.js run scenarios/crash-recovery.yaml \
  --junit .dsh-rel/crash-recovery.xml
```

The first boot enters an official Replay `hang`, waits for its ready marker, and receives a direct
`SIGKILL` (or the platform's forceful child termination). After inspecting the still-open durable
turn, the runner starts a second process against the same isolated `DSH_HOME` and session root. A
small `dsh-reliability-lab/recovery-probe` plugin calls `sessionPersistence.list()` and then
`load(id)` for every session, causing the Harness persistence backend itself to commit cold repair.
The runner audits the on-disk log again and proves the before/after transition.

This deliberately uses `load(id)`, not `inspect(id)`: the upstream
[persistence contract](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/persistence.md#crash-recovery-preserves-an-interrupted-turn)
defines cold `load` as the operation that commits synthetic closing events, while `inspect` is
non-mutating. The probe follows the official Headless driver's lifecycle shape by awaiting Loader
settlement and requesting shutdown through launcher-owned `appExit`.

Each invocation copies `runtime.homeTemplate` into a fresh run directory, creates a disposable
workspace, forces raw/unpacked session persistence, disables native model adapters when Replay is
enabled, and captures stdout/stderr without a shell. The report prints its `runRoot`, which contains
the exact patch, normalized scenario, Replay override, DSH home, workspace, and session artifacts.

The current machine must provide `dsh` on `PATH`. Use `runtime.command` and `runtime.commandArgs`
when testing another launcher build.

## Scenario v1

### Tool failure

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

### Replay LLM failure with preserved retry

```yaml
version: 1
name: recover after transient model failure

faults:
  - id: first-rate-limit
    target: llm
    occurrence: 1
    effect:
      type: throw
      code: RATE_LIMIT
      message: injected rate limit

runtime:
  mode: headless
  task: Answer with the recorded response.
  homeTemplate: ../.dsh-rel/headless-template
  permissionMode: read-only

replay:
  fixture: ./fixtures/replay-success.jsonl
  mode: insert
  provider: deepseek-official
  model: deepseek-v4-flash

assertions:
  - type: replay.patchCount
    count: 1
  - type: process.exitCode
    equals: 0
  - type: session.eventCount
    eventType: llm/retry
    equals: 1
  - type: session.turnReasonCount
    reason: completed
    count: 1
```

Replay modes:

| Mode | Output | Behavior |
| --- | --- | --- |
| `insert` | Bare official `ReplayEntry[]` | Inserts failures at live call positions and preserves recorded calls as retry results |
| `patch` | Official `{ patches: [{ at, entry }] }` | Replaces the recorded call at each zero-based position exactly as the upstream sidecar contract specifies |

`throw` supports optional prefix `chunks`, `message`, and `code`. `hang` supports an optional safe
relative `readyFile`; during a hosted run it is confined beneath the run root.

`insert` derives ordinary `assistant/chunk` rows from the fixture and accepts complete or projected
(seq/time-scrubbed) envelopes. Packed chunk rows are intentionally rejected by this dependency-free
lane; record the fixture with `packChunks: false`, or use `patch` mode with the upstream loader.

The parser accepts JSON plus the documented block-style YAML subset. Unsupported YAML features
fail loudly rather than being interpreted ambiguously.

### Two-boot crash recovery

```yaml
version: 1
name: cold recovery closes a killed LLM turn

faults:
  - id: first-model-hang
    target: llm
    occurrence: 1
    effect:
      type: hang
      readyFile: markers/first-model-hang.ready

runtime:
  mode: crash-recovery
  task: Enter the deterministic model hang and wait.
  homeTemplate: ../.dsh-rel/headless-template
  crashFaultId: first-model-hang
  crashDelayMs: 250
  timeoutMs: 60000
  recoveryTimeoutMs: 30000

replay:
  fixture: ./fixtures/replay-success.jsonl
  mode: insert

assertions:
  - type: crash.readyObserved
    equals: true
  - type: crash.openTurnCount
    equals: 1
  - type: recovery.loadedSessionCount
    equals: 1
  - type: session.openTurnCount
    equals: 0
  - type: session.interruptedTurnCount
    equals: 1
```

`crashFaultId` defaults to the first LLM `hang` rule. `crashDelayMs` gives the append-only backend a
short deterministic durability window after the adapter publishes its marker; it defaults to
250 ms and is bounded to 10 seconds. `recoveryTimeoutMs` bounds the independent second boot.

## Session evidence

Headless runs generate a final overlay that sets the JSONL backend to `compression: none` and
`packChunks: false`. The dependency-free auditor verifies:

- `events[index].seq === index` across every session;
- turn and step enclosure;
- open and interrupted turn counts;
- event-type and turn-reason counts;
- malformed or unexpectedly packed rows.

Headless scenarios receive implicit safety assertions unless they override the same type:

- process did not time out;
- process exited with `0`;
- at least one session exists;
- all sequences are contiguous;
- no turn remains open.

Crash-recovery scenarios instead receive implicit transition assertions unless overridden:

- the hang marker was observed and the crash process has no numeric exit code;
- at least one turn is open before recovery;
- the recovery process exits with `0` before its bound;
- the probe cold-loads at least one session;
- final sequences are contiguous, no turn remains open, and at least one turn is `interrupted`.

Available hosted assertions include `process.exitCode`, `process.timedOut`, `session.count`,
`session.sequenceContiguous`, `session.openTurnCount`, `session.interruptedTurnCount`,
`session.turnReasonCount`, and `session.eventCount`. Two-boot runs additionally expose
`crash.readyObserved`, `crash.exitCode`, `crash.openTurnCount`, `recovery.exitCode`,
`recovery.timedOut`, and `recovery.loadedSessionCount`.

Audit a standalone raw artifact with:

```sh
node src/cli.js inspect-session path/to/session.jsonl
```

## DSH plugin mode

The package ships `cordis.patch.yml` and exports a normal Cordis plugin. Tool injection is inert
until explicitly enabled in a disposable test profile:

```yaml
- id: dsh-reliability-lab
  config:
    enabled: true
    scenarioPath: ./scenarios/tool-timeout.yaml
    allowTools: [fs_write]
    reportRoot: ./.dsh-rel
    reportPath: ./plugin-report.json
```

The plugin wraps the official `tools/execute` waterfall and never patches Harness core code.
Wildcard faults require `allowWildcard: true`; report paths cannot escape `reportRoot`.

## Commands

```text
dsh-rel validate <scenario.yaml>
dsh-rel run <scenario.yaml> [--output <report.json>] [--junit <report.xml>]
            [--run-root <empty-directory>] [--no-write]
dsh-rel replay-override <scenario.yaml> [--output <replay.override.json>]
dsh-rel inspect-session <session.jsonl> [--output <inspection.json>]
dsh-rel --version
```

Exit codes:

| Code | Meaning |
| ---: | --- |
| 0 | Scenario passed or validation succeeded |
| 1 | One or more assertions failed |
| 2 | Scenario validation error |
| 3 | CLI, process-launch, or runtime infrastructure error |

## Roadmap

- `0.1`: deterministic tool timeout/throw injection, assertions, JSON report — complete
- `0.2`: Replay LLM faults, isolated Headless runner, session audit, JUnit — complete
- `0.3`: deliberate process kill/restart and interrupted-turn recovery across two boots — current
- `0.4`: nested-agent session graphs and side-effect/idempotency assertions
- `1.0`: stable scenario contract, compatibility matrix, and HTML timeline

## Safety

Read [SECURITY.md](SECURITY.md) before running hosted fault injection. Use disposable workspaces,
especially for tools with external side effects.

## License

MIT
