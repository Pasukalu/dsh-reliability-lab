# Security model

`dsh-reliability-lab` deliberately injects failures into agent tool calls. Treat it as test
infrastructure, not as a production enhancement.

- Injection is disabled unless `enabled: true` is explicitly configured.
- Wildcard tool matching requires the separate `allowWildcard: true` switch.
- `allowTools` can restrict the exact tools eligible for injection.
- Injected delays are capped by `maxDelayMs` and by the Scenario v1 30-second limit.
- Reports are confined to `reportRoot`; path traversal outside that root is rejected.
- Headless runs copy a profile template into an isolated `DSH_HOME`, create a disposable workspace,
  invoke the launcher without a shell, cap captured output, and terminate the exact POSIX process
  group when the configured bound expires.
- Crash-recovery mode intentionally performs forceful termination after an adapter-owned ready
  marker. It does not run graceful shutdown hooks. Never point its session root or `DSH_HOME` at a
  production profile; both boots must remain inside the disposable run root.
- The recovery boot reuses only that disposable home and session root, disables the ordinary
  Headless startup/runner and model rows, invokes `sessionPersistence.load(id)` for every listed
  session, writes its evidence report, then requests bounded shutdown through `appExit`.
- Replay `readyFile` values are relative paths and are confined beneath the run root.
- `audit.sessionRoot` is read-only: audit mode parses session files and does not launch DSH, invoke
  models, or execute tools. It still processes untrusted JSONL, so retain normal filesystem and
  resource isolation around externally supplied artifacts.
- CLI artifact paths are checked before writing against declared input evidence, including aliases
  resolved through existing parents and hardlinks. Audit roots and runtime template directories
  are protected from output writes. This is a preflight against accidental evidence replacement,
  not containment or protection from concurrent filesystem changes.
- Adapter conformance reads JSON fixtures only and never imports adapter code. Fixture paths must
  remain beneath the real manifest directory, including after symlink resolution, and each input is
  bounded to 4 MiB by default. JSON and JUnit conformance results retain adapter identity, manifest
  and fixture paths, validation issues, and contract fingerprints, but not fixture payloads.
- Side-effect ledgers never copy raw tool arguments or selected key values. They retain tool names,
  call IDs, result state, local paths, and SHA-256 key hashes. Low-entropy identifiers remain
  susceptible to dictionary guessing; hashing is data minimization, not anonymization.
- Idempotency assertions are observational. They detect duplicate durable call records but cannot
  prevent, reverse, or prove the external outcome of a partially completed operation.
- Runtime environment values never override the runner-owned `DSH_HOME`, permission mode,
  telemetry opt-out, phase markers, recovery report path, or Replay fixture paths.
- The child inherits the caller's remaining environment so real-provider scenarios can resolve
  credentials. Prefer Replay mode for CI, and launch from a scrubbed environment when credentials
  are unnecessary.
- JSON, JUnit, and HTML evidence can contain the task text, child stdout/stderr, tool names, call IDs,
  hashed idempotency keys, error messages, and local artifact paths. Apply the same retention and
  access controls as session logs.
- HTML output is self-contained, script-free, and ships a restrictive Content Security Policy.
  Its visual timeline omits event payloads, but the default expandable raw-JSON section preserves
  the complete input report. Generate through the JavaScript API with `includeRawJson: false` when
  reviewers should receive only the projected evidence views.
- `harnessVersion` and `--harness-version` are user-declared evidence labels. They do not inspect the
  installed package or checkout. A false label produces a false matrix attribution; pin the tested
  dependency independently and retain the lockfile or build provenance with CI artifacts.
- Treat `runtime.homeTemplate` as executable dependency state. Build it only from packages and local
  checkouts you trust; `dsh plugin add` can run package lifecycle scripts.
- Use an isolated DSH profile and disposable workspace for every experiment. A supplied
  `workspaceTemplate` is copied; the source template is not used as the child process cwd.
- Never run destructive or non-idempotent real tools in an injected test unless their effects
  are independently sandboxed and recoverable.

Please report security issues privately to the repository owner before public disclosure.
