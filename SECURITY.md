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
- Replay `readyFile` values are relative paths and are confined beneath the run root.
- Runtime environment values never override the runner-owned `DSH_HOME`, permission mode,
  telemetry opt-out, or Replay fixture paths.
- The child inherits the caller's remaining environment so real-provider scenarios can resolve
  credentials. Prefer Replay mode for CI, and launch from a scrubbed environment when credentials
  are unnecessary.
- JSON and JUnit evidence can contain the task text, child stdout/stderr, tool names, error
  messages, and local artifact paths. Apply the same retention and access controls as session logs.
- Treat `runtime.homeTemplate` as executable dependency state. Build it only from packages and local
  checkouts you trust; `dsh plugin add` can run package lifecycle scripts.
- Use an isolated DSH profile and disposable workspace for every experiment. A supplied
  `workspaceTemplate` is copied; the source template is not used as the child process cwd.
- Never run destructive or non-idempotent real tools in an injected test unless their effects
  are independently sandboxed and recoverable.

Please report security issues privately to the repository owner before public disclosure.
