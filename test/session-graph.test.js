import test from 'node:test'
import assert from 'node:assert/strict'
import { analyzeSessionGraph } from '../src/session-graph.js'

function session(id, delegationDepth, parentSession, origin) {
  return {
    file: `/${id}.jsonl`,
    header: {
      id,
      delegationDepth,
      ...(parentSession === undefined ? {} : { parentSession }),
      ...(origin === undefined ? {} : { origin }),
    },
  }
}

test('builds a valid nested-agent graph from persisted headers', () => {
  const graph = analyzeSessionGraph([
    session('root', 0),
    session('research', 1, 'root', 'subagent'),
    session('verify', 2, 'research', 'subagent'),
  ])

  assert.equal(graph.nodeCount, 3)
  assert.equal(graph.rootCount, 1)
  assert.equal(graph.edgeCount, 2)
  assert.equal(graph.resolvedEdgeCount, 2)
  assert.equal(graph.subagentCount, 2)
  assert.equal(graph.maxDepth, 2)
  assert.equal(graph.depthConsistent, true)
  assert.equal(graph.valid, true)
})

test('reports duplicate ids, orphan parents, cycles, and depth mismatches deterministically', () => {
  const graph = analyzeSessionGraph([
    session('a', 0, 'b'),
    session('b', 0, 'a'),
    session('b', 0),
    session('orphan', 3, 'missing', 'subagent'),
    session('bad-root-depth', 2),
  ])

  assert.equal(graph.duplicateIdCount, 1)
  assert.deepEqual(graph.duplicateIds, ['b'])
  assert.equal(graph.orphanCount, 1)
  assert.equal(graph.cycleCount, 1)
  assert.equal(graph.depthMismatchCount, 1)
  assert.equal(graph.valid, false)
})

test('rejects malformed lineage header fields without misclassifying depth', () => {
  const graph = analyzeSessionGraph([{
    file: '/malformed.jsonl',
    header: { id: 'malformed', parentSession: '', origin: 'fork', delegationDepth: 0 },
  }])

  assert.equal(graph.valid, false)
  assert.equal(graph.rootCount, 0)
  assert.equal(graph.depthConsistent, true)
  assert.deepEqual(graph.headerIssues.map((issue) => issue.field), ['parentSession', 'origin'])
})
