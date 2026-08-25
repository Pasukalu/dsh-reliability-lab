function nonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== ''
}

function validDepth(value) {
  return Number.isSafeInteger(value) && value >= 0
}

function canonicalCycle(ids) {
  if (ids.length === 0) return ''
  const rotations = ids.map((_, index) => [...ids.slice(index), ...ids.slice(0, index)].join('\u0000'))
  return rotations.sort()[0]
}

/** Fold persisted SessionHeader lineage into a deterministic graph audit. */
export function analyzeSessionGraph(sessions) {
  const nodes = sessions.map((session) => {
    const rawParentSession = session.header?.parentSession
    return {
      id: nonEmptyString(session.header?.id) ? session.header.id : null,
      parentSession: nonEmptyString(rawParentSession) ? rawParentSession : null,
      parentSessionInvalid: rawParentSession !== undefined && !nonEmptyString(rawParentSession),
      origin: session.header?.origin,
      delegationDepth: session.header?.delegationDepth,
      file: session.file,
    }
  }).sort((a, b) => {
    const leftDepth = validDepth(a.delegationDepth) ? a.delegationDepth : Number.MAX_SAFE_INTEGER
    const rightDepth = validDepth(b.delegationDepth) ? b.delegationDepth : Number.MAX_SAFE_INTEGER
    if (leftDepth !== rightDepth) return leftDepth - rightDepth
    const left = `${String(a.id)}\u0000${a.file}`
    const right = `${String(b.id)}\u0000${b.file}`
    return left < right ? -1 : left > right ? 1 : 0
  })

  const byId = new Map()
  const duplicateIds = []
  const headerIssues = []
  for (const node of nodes) {
    if (node.id === null) {
      headerIssues.push({
        file: node.file,
        field: 'id',
        message: 'session header id must be a non-empty string',
      })
      continue
    }
    const siblings = byId.get(node.id) ?? []
    siblings.push(node)
    byId.set(node.id, siblings)
    if (siblings.length === 2) duplicateIds.push(node.id)
    if (!validDepth(node.delegationDepth)) {
      headerIssues.push({
        id: node.id,
        file: node.file,
        field: 'delegationDepth',
        message: 'delegationDepth must be a non-negative safe integer',
      })
    }
    if (node.parentSessionInvalid) {
      headerIssues.push({
        id: node.id,
        file: node.file,
        field: 'parentSession',
        message: 'parentSession must be a non-empty string when provided',
      })
    }
    if (node.origin !== undefined && node.origin !== 'subagent') {
      headerIssues.push({
        id: node.id,
        file: node.file,
        field: 'origin',
        message: 'origin must equal "subagent" when provided',
      })
    } else if (node.origin === 'subagent' && node.parentSession === null && !node.parentSessionInvalid) {
      headerIssues.push({
        id: node.id,
        file: node.file,
        field: 'parentSession',
        message: 'parentSession is required when origin equals "subagent"',
      })
    }
  }

  const primary = new Map([...byId].map(([id, matches]) => [id, matches[0]]))
  const edges = []
  const orphans = []
  const depthMismatches = []
  for (const node of nodes) {
    if (node.id === null) continue
    if (node.parentSession === null) {
      if (node.parentSessionInvalid) continue
      if (validDepth(node.delegationDepth) && node.delegationDepth !== 0) {
        depthMismatches.push({ id: node.id, expected: 0, actual: node.delegationDepth })
      }
      continue
    }
    const parent = primary.get(node.parentSession)
    edges.push({
      parent: node.parentSession,
      child: node.id,
      kind: node.origin === 'subagent' ? 'subagent' : 'lineage',
      resolved: parent !== undefined,
    })
    if (parent === undefined) {
      orphans.push({ id: node.id, parentSession: node.parentSession })
      continue
    }
    if (
      node.origin === 'subagent' &&
      validDepth(node.delegationDepth) &&
      validDepth(parent.delegationDepth) &&
      node.delegationDepth !== parent.delegationDepth + 1
    ) {
      depthMismatches.push({
        id: node.id,
        parentSession: node.parentSession,
        expected: parent.delegationDepth + 1,
        actual: node.delegationDepth,
      })
    }
  }

  const state = new Map()
  const cycles = new Map()
  const visit = (id, stack, positions) => {
    if (state.get(id) === 2) return
    if (state.get(id) === 1) {
      const start = positions.get(id)
      if (start !== undefined) {
        const members = stack.slice(start)
        cycles.set(canonicalCycle(members), members)
      }
      return
    }
    state.set(id, 1)
    positions.set(id, stack.length)
    stack.push(id)
    const parent = primary.get(id)?.parentSession
    if (parent !== null && parent !== undefined && primary.has(parent)) visit(parent, stack, positions)
    stack.pop()
    positions.delete(id)
    state.set(id, 2)
  }
  for (const id of [...primary.keys()].sort()) visit(id, [], new Map())

  const validDepths = nodes.map((node) => node.delegationDepth).filter(validDepth)
  const depthConsistent = !headerIssues.some((issue) => issue.field === 'delegationDepth') &&
    depthMismatches.length === 0
  const graphValid = headerIssues.length === 0 && depthConsistent && duplicateIds.length === 0 &&
    orphans.length === 0 && cycles.size === 0
  return {
    nodeCount: nodes.length,
    rootCount: nodes.filter(
      (node) => node.id !== null && node.parentSession === null && !node.parentSessionInvalid,
    ).length,
    edgeCount: edges.length,
    resolvedEdgeCount: edges.filter((edge) => edge.resolved).length,
    subagentCount: nodes.filter((node) => node.origin === 'subagent').length,
    orphanCount: orphans.length,
    duplicateIdCount: duplicateIds.length,
    cycleCount: cycles.size,
    maxDepth: validDepths.length === 0 ? 0 : Math.max(...validDepths),
    depthMismatchCount: depthMismatches.length,
    depthConsistent,
    valid: graphValid,
    nodes: nodes.map(({ parentSessionInvalid: _parentSessionInvalid, ...node }) => node),
    edges,
    orphans,
    duplicateIds: duplicateIds.sort(),
    cycles: [...cycles.values()].sort((a, b) => {
      const left = a.join('\u0000')
      const right = b.join('\u0000')
      return left < right ? -1 : left > right ? 1 : 0
    }),
    depthMismatches,
    headerIssues,
  }
}
