# Security model

`dsh-reliability-lab` deliberately injects failures into agent tool calls. Treat it as test
infrastructure, not as a production enhancement.

- Injection is disabled unless `enabled: true` is explicitly configured.
- Wildcard tool matching requires the separate `allowWildcard: true` switch.
- `allowTools` can restrict the exact tools eligible for injection.
- Injected delays are capped by `maxDelayMs` and by the Scenario v1 30-second limit.
- Reports are confined to `reportRoot`; path traversal outside that root is rejected.
- Use an isolated DSH profile and disposable workspace for every experiment.
- Never run destructive or non-idempotent real tools in an injected test unless their effects
  are independently sandboxed and recoverable.

Please report security issues privately to the repository owner before public disclosure.
