# Contributing

`dsh-reliability-lab` tests failure and recovery paths. Changes should preserve determinism,
bounded execution, payload minimization, and explicit evidence provenance.

## Local checks

Node.js 22 or newer is required. The default suite is keyless and does not require DSH.

```sh
node scripts/check-syntax.mjs
node --test
node scripts/build.mjs
pnpm pack --dry-run
```

Hosted tests in `test/headless-runner.test.js` use the bounded fake launcher. A compatibility claim
for a real Harness version additionally requires the `publish-next` workflow, which boots the
published DSH package with the official Replay adapter on Node 22 and 24.

## Pull requests

- Add or update tests for every contract change.
- Keep fault injection opt-in and bounded.
- Do not add report fields that copy raw tool arguments, selected side-effect values, credentials,
  or session event payloads.
- Describe schema and CLI changes in `README.md` and `CHANGELOG.md`.
- Do not claim compatibility for missing matrix cells or user-declared versions that were not run.

## Releases

Push a tag matching `v${package.json.version}` only after the ordinary CI workflow passes. The
release workflow re-runs checks, builds both the source ZIP and npm tarball, records SHA-256 sums,
and creates a GitHub prerelease for prerelease versions.

The separate `publish-next` workflow is manually authorized with the exact
`package-name@version`. It resolves and records Harness and Replay as independently versioned npm
packages, then must pass real DSH Headless and crash-recovery scenarios on Node 22 and 24 before
publishing with provenance. Configure the GitHub environment named `npm` and the corresponding npm
trusted publisher before invoking it.

The first publication cannot use a package-level trusted publisher before the package exists. For
that one bootstrap run only, add a short-lived granular npm token as the `NPM_TOKEN` secret on the
`npm` environment, run `publish-next`, then delete the secret immediately. Configure the package's
trusted publisher for `Pasukalu/dsh-reliability-lab`, workflow `publish-next.yml`, environment
`npm`, and allowed action `npm publish` before every later release. When `NPM_TOKEN` is absent, npm
11.5.1 or newer automatically uses the workflow's OIDC identity.
