import test from 'node:test'
import assert from 'node:assert/strict'
import { adapterConformanceToJUnit, reportToJUnit } from '../src/report.js'

test('renders failed assertions and process output as valid JUnit XML text', () => {
  const xml = reportToJUnit({
    schemaVersion: 5,
    source: 'dsh-headless',
    scenario: { name: 'escape <me>' },
    status: 'failed',
    startedAt: '2026-08-25T00:00:00.000Z',
    durationMs: 125,
    environment: {
      producerVersion: '0.6.0-alpha.0',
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

test('both JUnit renderers preserve supplementary characters and replace XML-forbidden ones', () => {
  const raw = '🚂𠮷\u0000/\ud800/\udc00/\ufffe/\uffff'
  const safe = '🚂𠮷�/�/�/�/�'
  const scenario = reportToJUnit({
    scenario: { name: raw }, status: 'passed', process: { stdout: raw },
  })
  const adapter = adapterConformanceToJUnit({
    adapter: { name: raw, version: '1' },
    checks: [{ id: raw, status: 'failed', message: raw }], summary: {},
  })
  for (const xml of [scenario, adapter]) {
    assert.ok(xml.includes(safe))
    assert.doesNotMatch(xml, /[\u0000\ud800-\udfff\ufffe\uffff]/u)
  }
  assert.ok(scenario.includes(`<system-out>${safe}</system-out>`))
  assert.ok(adapter.includes(`<failure message="${safe}">`))
})
