import test from 'node:test'
import assert from 'node:assert/strict'
import { reportToJUnit } from '../src/report.js'

test('renders failed assertions and process output as valid JUnit XML text', () => {
  const xml = reportToJUnit({
    schemaVersion: 5,
    source: 'dsh-headless',
    scenario: { name: 'escape <me>' },
    status: 'failed',
    startedAt: '2026-08-25T00:00:00.000Z',
    durationMs: 125,
    environment: {
      producerVersion: '0.5.0-alpha.0',
      harnessVersion: 'rc<5',
      harnessVersionSource: 'declared',
      nodeVersion: '22.14.0',
      platform: 'linux',
      arch: 'x64',
    },
    assertions: [{
      index: 0,
      type: 'process.exitCode',
      passed: false,
      expected: 'equals 0',
      actual: 1,
      message: 'expected <zero> & failed',
    }],
    infrastructureErrors: [],
    process: { stdout: 'hello & goodbye', stderr: '<boom>' },
  })

  assert.match(xml, /tests="1" failures="1"/)
  assert.match(xml, /escape &lt;me&gt;/)
  assert.match(xml, /hello &amp; goodbye/)
  assert.match(xml, /name="harnessVersion" value="rc&lt;5"/)
  assert.doesNotMatch(xml, /<zero>/)
})
