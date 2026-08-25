import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PACKAGE_VERSION, reportEnvironment, resolveHarnessVersion } from '../src/version.js'

test('keeps package and evidence producer versions aligned', async () => {
  const packageJson = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(PACKAGE_VERSION, packageJson.version)
  assert.equal(reportEnvironment('0.1.0-rc.5').producerVersion, packageJson.version)
})

test('records whether the Harness version came from declaration or environment', () => {
  const previous = process.env.DSH_REL_HARNESS_VERSION
  process.env.DSH_REL_HARNESS_VERSION = 'environment-lane'
  try {
    assert.deepEqual(
      {
        version: reportEnvironment().harnessVersion,
        source: reportEnvironment().harnessVersionSource,
      },
      { version: 'environment-lane', source: 'environment' },
    )
    assert.equal(reportEnvironment('declared-lane').harnessVersionSource, 'declared')
    assert.equal(reportEnvironment(' declared-lane ').harnessVersion, 'declared-lane')
    assert.equal(resolveHarnessVersion('scenario-lane', 'cli-lane'), 'cli-lane')
    assert.throws(() => resolveHarnessVersion(undefined, '  '), /non-empty string/)
  } finally {
    if (previous === undefined) delete process.env.DSH_REL_HARNESS_VERSION
    else process.env.DSH_REL_HARNESS_VERSION = previous
  }
})
