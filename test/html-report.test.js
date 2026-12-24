import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { buildCompatibilityMatrix } from '../src/compatibility.js'
import { compatibilityMatrixToHtml, reportToHtml, writeHtmlReport } from '../src/html-report.js'

function evidenceReport() {
  return {
    schemaVersion: 5,
    source: 'session-audit',
    scenario: { name: 'danger <script>alert("x")</script>' },
    status: 'failed',
    environment: {
      producer: 'dsh-reliability-lab',
      producerVersion: '0.6.0-alpha.0',
      harnessVersion: '0.1.0-rc.5',
      harnessVersionSource: 'declared',
      nodeVersion: '22.14.0',
      platform: 'linux',
      arch: 'x64',
    },
    summary: { sessions: 1, failedAssertions: 1 },
    assertions: [{
      index: 0,
      type: 'session.graph.valid',
      passed: false,
      expected: true,
      actual: false,
      message: '<img src=x onerror=alert(1)>',
    }],
    sessions: {
      eventTimeline: [
        {
          sessionId: 's1',
          seq: 0,
          type: 'turn/start',
          relativeTimeMs: 0,
          delegationDepth: 0,
          turn: 1,
          step: null,
          payload: 'top-secret-payload',
        },
        {
          sessionId: 's1',
          seq: 1,
          type: 'tool/result',
          relativeTimeMs: 4,
          delegationDepth: 0,
          turn: 1,
          step: 1,
        },
      ],
    },
    infrastructureErrors: [],
  }
}

test('renders escaped, script-free evidence and omits timeline payload fields', () => {
  const html = reportToHtml(evidenceReport(), { includeRawJson: false, maxTimelineEvents: 1 })

  assert.match(html, /Content-Security-Policy/)
  assert.match(html, /default-src 'none'/)
  assert.doesNotMatch(html, /<script/i)
  assert.doesNotMatch(html, /<img src=x/)
  assert.match(html, /danger &lt;script&gt;alert\(&quot;x&quot;\)&lt;\/script&gt;/)
  assert.match(html, /Showing 1 of 2 events/)
  assert.match(html, /turn\/start/)
  assert.doesNotMatch(html, /top-secret-payload/)
})

test('renders missing matrix cells and writes the self-contained document atomically', async (t) => {
  const matrix = buildCompatibilityMatrix([
    evidenceReport(),
    {
      ...evidenceReport(),
      scenario: { name: 'safe' },
      environment: { ...evidenceReport().environment, harnessVersion: '0.1.0-rc.6' },
      status: 'passed',
      summary: { sessions: 1, failedAssertions: 0 },
      assertions: [{ index: 0, type: 'session.graph.valid', passed: true }],
    },
  ], { generatedAt: '2026-08-25T00:00:00.000Z' })
  const html = compatibilityMatrixToHtml(matrix, { includeRawJson: false })
  assert.match(html, /badge-missing/)
  assert.match(html, /Missing cells are not inferred/)
  assert.match(html, /danger &lt;script&gt;/)

  const directory = await mkdtemp(join(tmpdir(), 'dsh-rel-html-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const target = await writeHtmlReport(join(directory, 'matrix.html'), html)
  assert.equal(await readFile(target, 'utf8'), html)
})
