import { mkdir, rename, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { dirname, resolve } from 'node:path'

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function valueText(value) {
  if (value === null) return 'null'
  if (value === undefined) return '—'
  if (Array.isArray(value)) return value.join(', ')
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

function statusName(value) {
  return ['passed', 'failed', 'incomplete', 'partial', 'unattributed', 'mixed', 'missing', 'unknown', 'running']
    .includes(value) ? value : 'unknown'
}

function badge(value) {
  const status = statusName(value)
  return `<span class="badge badge-${status}">${escapeHtml(status)}</span>`
}

function raw(html) {
  return { html }
}

function table(headers, rows, className = '') {
  if (rows.length === 0) return '<p class="empty">No evidence recorded.</p>'
  return `<div class="table-scroll"><table class="${escapeHtml(className)}"><thead><tr>${headers
    .map((header) => `<th>${escapeHtml(header)}</th>`).join('')}</tr></thead><tbody>${rows.map((row) =>
    `<tr>${row.map((cell) => `<td>${cell?.html !== undefined ? cell.html : escapeHtml(valueText(cell))}</td>`).join('')}</tr>`,
  ).join('')}</tbody></table></div>`
}

function cards(object) {
  const entries = Object.entries(object ?? {}).filter(([, value]) => (
    value === null || ['string', 'number', 'boolean'].includes(typeof value)
  ))
  if (entries.length === 0) return '<p class="empty">No summary values recorded.</p>'
  return `<div class="cards">${entries.map(([key, value]) =>
    `<article class="card"><span>${escapeHtml(key)}</span><strong>${escapeHtml(valueText(value))}</strong></article>`,
  ).join('')}</div>`
}

function section(title, content, open = false) {
  return `<details class="section"${open ? ' open' : ''}><summary>${escapeHtml(title)}</summary><div class="section-body">${content}</div></details>`
}

function processEvidence(report) {
  const processes = [
    ['process', report.process],
    ['crash', report.crash?.process],
    ['recovery', report.recovery?.process],
  ].filter(([, processResult]) => processResult !== undefined)
  if (processes.length === 0) return '<p class="empty">No child process was launched.</p>'
  const rows = processes.map(([phase, processResult]) => [
    phase,
    processResult.command,
    Array.isArray(processResult.args) ? processResult.args.join(' ') : '',
    processResult.exitCode,
    processResult.signal,
    processResult.durationMs,
    processResult.timedOut,
    processResult.terminationReason,
  ])
  const outputs = processes.map(([phase, processResult]) => section(
    `${phase} output`,
    `<h4>stdout</h4><pre>${escapeHtml(processResult.stdout ?? '')}</pre><h4>stderr</h4><pre>${escapeHtml(processResult.stderr ?? '')}</pre>`,
  )).join('')
  return table(
    ['Phase', 'Command', 'Arguments', 'Exit', 'Signal', 'Duration ms', 'Timed out', 'Termination'],
    rows,
  ) + outputs
}

function assertionEvidence(report) {
  const assertions = Array.isArray(report.assertions) ? report.assertions : []
  return table(
    ['#', 'Assertion', 'Effect', 'Status', 'Expected', 'Actual', 'Message'],
    assertions.map((assertion) => [
      Number.isSafeInteger(assertion.index) ? assertion.index + 1 : '—',
      assertion.type,
      assertion.effect,
      raw(badge(assertion.passed ? 'passed' : 'failed')),
      assertion.expected,
      valueText(assertion.actual),
      assertion.message,
    ]),
  )
}

function graphEvidence(report) {
  const graph = report.sessions?.graph
  if (graph === undefined) return '<p class="empty">No session graph recorded.</p>'
  const nodeRows = (graph.nodes ?? []).map((node) => [
    node.id,
    node.parentSession,
    node.origin,
    node.delegationDepth,
    node.file,
  ])
  const edgeRows = (graph.edges ?? []).map((edge) => [
    edge.parent,
    edge.child,
    edge.kind,
    edge.resolved,
  ])
  return `${cards({
    nodes: graph.nodeCount,
    roots: graph.rootCount,
    edges: graph.edgeCount,
    subagents: graph.subagentCount,
    maxDepth: graph.maxDepth,
    valid: graph.valid,
  })}<h3>Nodes</h3>${table(['Session', 'Parent', 'Origin', 'Depth', 'File'], nodeRows)}<h3>Edges</h3>${table(['Parent', 'Child', 'Kind', 'Resolved'], edgeRows)}`
}

function sideEffectEvidence(report) {
  const ledgers = Object.values(report.sessions?.sideEffects?.byId ?? {})
  if (ledgers.length === 0) return '<p class="empty">No side-effect rules recorded.</p>'
  return ledgers.map((ledger) => {
    const summary = cards(ledger.summary)
    const keys = table(
      ['Key hash', 'Attempts', 'Succeeded', 'Failed', 'Unsettled'],
      (ledger.keys ?? []).map((key) => [
        key.keyHash,
        key.attempts,
        key.succeeded,
        key.failed,
        key.unsettled,
      ]),
    )
    const unkeyed = table(
      ['Session', 'Source', 'Call', 'Seq', 'Status', 'Error / missing paths'],
      (ledger.unkeyedCalls ?? []).map((call) => [
        call.sessionId,
        call.source,
        call.callId,
        call.seq,
        call.status,
        call.argumentError ?? call.missingPaths,
      ]),
    )
    return `<article class="ledger"><h3>${escapeHtml(ledger.id)} · ${escapeHtml(ledger.tool)}</h3>${summary}<h4>Keyed executions</h4>${keys}<h4>Unkeyed executions</h4>${unkeyed}</article>`
  }).join('')
}

function eventCategory(type) {
  if (type.startsWith('turn/')) return 'turn'
  if (type.startsWith('step/')) return 'step'
  if (type.startsWith('tool/')) return 'tool'
  if (type.includes('fault')) return 'fault'
  return 'other'
}

function timelineEvidence(report, options) {
  const sessionEvents = Array.isArray(report.sessions?.eventTimeline)
    ? report.sessions.eventTimeline.map((event) => ({
      lane: event.sessionId,
      position: `seq ${event.seq}`,
      relative: event.relativeTimeMs === null ? '—' : `+${event.relativeTimeMs} ms`,
      type: event.type,
      detail: [
        event.delegationDepth === null ? undefined : `depth ${event.delegationDepth}`,
        event.turn === null ? undefined : `turn ${event.turn}`,
        event.step === null ? undefined : `step ${event.step}`,
      ].filter(Boolean).join(' · '),
    }))
    : []
  const controllerEvents = Array.isArray(report.timeline) ? report.timeline.map((event) => ({
    lane: 'fault-controller',
    position: `event ${event.sequence ?? '—'}`,
    relative: '—',
    type: event.kind ?? 'event',
    detail: [event.tool, event.faultId, event.code].filter(Boolean).join(' · '),
  })) : []
  const events = sessionEvents.length > 0 ? sessionEvents : controllerEvents
  if (events.length === 0) return '<p class="empty">No timeline events recorded.</p>'
  const configuredLimit = options.maxTimelineEvents ?? 5_000
  const limit = Number.isSafeInteger(configuredLimit) && configuredLimit > 0 ? configuredLimit : 5_000
  const visible = events.slice(0, limit)
  const omitted = events.length - visible.length
  return `${omitted > 0 ? `<p class="notice">Showing ${limit} of ${events.length} events; ${omitted} omitted from HTML only.</p>` : ''}<ol class="timeline">${visible.map((event) => {
    const category = eventCategory(String(event.type))
    return `<li class="timeline-${category}"><div class="timeline-marker"></div><div class="timeline-content"><div class="timeline-heading"><strong>${escapeHtml(event.type)}</strong><span>${escapeHtml(event.relative)}</span></div><p>${escapeHtml(event.lane)} · ${escapeHtml(event.position)}${event.detail ? ` · ${escapeHtml(event.detail)}` : ''}</p></div></li>`
  }).join('')}</ol>`
}

function infrastructureEvidence(report) {
  const errors = Array.isArray(report.infrastructureErrors) ? report.infrastructureErrors : []
  return table(
    ['Kind', 'File', 'Message'],
    errors.map((error) => [error.kind, error.file, error.message ?? valueText(error)]),
  )
}

function rawJson(value) {
  return `<pre>${escapeHtml(JSON.stringify(value, null, 2))}</pre>`
}

function documentPage(title, eyebrow, status, content) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
  <title>${escapeHtml(title)}</title>
  <style>
    :root{color-scheme:dark;--bg:#08111f;--surface:#0f1b2d;--surface2:#14243a;--line:#263a55;--text:#e8f0fb;--muted:#91a4bd;--blue:#65a9ff;--green:#46d39a;--red:#ff7186;--amber:#ffc36b;--violet:#b69cff}*{box-sizing:border-box}body{margin:0;background:radial-gradient(circle at 85% -10%,#18345d 0,transparent 35%),var(--bg);color:var(--text);font:14px/1.55 ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}main{width:min(1220px,calc(100% - 32px));margin:0 auto;padding:48px 0 80px}header{display:flex;justify-content:space-between;gap:24px;align-items:flex-start;margin-bottom:30px}.eyebrow{text-transform:uppercase;letter-spacing:.14em;color:var(--blue);font-weight:700;font-size:12px}h1{font-size:clamp(30px,5vw,54px);line-height:1.05;margin:7px 0 10px;max-width:900px}h2,h3,h4{line-height:1.25}header p,.empty,.notice{color:var(--muted)}.badge{display:inline-flex;border:1px solid currentColor;border-radius:999px;padding:5px 10px;font-weight:750;text-transform:uppercase;font-size:11px;letter-spacing:.08em}.badge-passed{color:var(--green)}.badge-failed{color:var(--red)}.badge-incomplete,.badge-partial,.badge-mixed{color:var(--amber)}.badge-unattributed,.badge-missing,.badge-unknown,.badge-running{color:var(--violet)}.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}.card{background:var(--surface2);border:1px solid var(--line);border-radius:12px;padding:14px}.card span{display:block;color:var(--muted);font-size:12px;overflow-wrap:anywhere}.card strong{display:block;margin-top:5px;font-size:18px;overflow-wrap:anywhere}.section{background:color-mix(in srgb,var(--surface) 94%,transparent);border:1px solid var(--line);border-radius:16px;margin:12px 0;overflow:hidden}.section>summary{cursor:pointer;padding:17px 20px;font-weight:750;font-size:16px;list-style:none}.section>summary::-webkit-details-marker{display:none}.section>summary:after{content:"+";float:right;color:var(--muted)}.section[open]>summary:after{content:"−"}.section-body{border-top:1px solid var(--line);padding:18px 20px}.table-scroll{overflow:auto;border:1px solid var(--line);border-radius:11px}table{width:100%;border-collapse:collapse;min-width:680px}th,td{text-align:left;vertical-align:top;padding:10px 12px;border-bottom:1px solid var(--line);overflow-wrap:anywhere}th{position:sticky;top:0;background:var(--surface2);color:var(--muted);font-size:11px;text-transform:uppercase;letter-spacing:.07em}tr:last-child td{border-bottom:0}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#07101d;border:1px solid var(--line);padding:14px;border-radius:10px;color:#c9daee;max-height:520px;overflow:auto}.ledger{padding:4px 0 20px;border-bottom:1px solid var(--line)}.ledger:last-child{border-bottom:0}.timeline{list-style:none;margin:0;padding:2px 0}.timeline li{position:relative;display:grid;grid-template-columns:20px 1fr;gap:12px;padding:0 0 16px}.timeline li:before{content:"";position:absolute;left:7px;top:14px;bottom:-2px;width:2px;background:var(--line)}.timeline li:last-child:before{display:none}.timeline-marker{width:16px;height:16px;border-radius:50%;margin-top:4px;background:var(--muted);border:3px solid var(--surface)}.timeline-turn .timeline-marker{background:var(--blue)}.timeline-step .timeline-marker{background:var(--violet)}.timeline-tool .timeline-marker{background:var(--green)}.timeline-fault .timeline-marker{background:var(--red)}.timeline-content{background:var(--surface2);border:1px solid var(--line);border-radius:10px;padding:10px 12px}.timeline-heading{display:flex;justify-content:space-between;gap:14px}.timeline-heading span,.timeline-content p{color:var(--muted);margin:3px 0 0}.matrix th:first-child,.matrix td:first-child{position:sticky;left:0;background:var(--surface2);z-index:1}.matrix-cell{min-width:130px}.matrix-cell small{display:block;color:var(--muted);margin-top:4px}@media(max-width:650px){main{width:min(100% - 20px,1220px);padding-top:28px}header{display:block}header>.badge{margin-top:10px}.section-body{padding:14px 12px}}
  </style>
</head>
<body><main><header><div><div class="eyebrow">${escapeHtml(eyebrow)}</div><h1>${escapeHtml(title)}</h1></div>${badge(status)}</header>${content}</main></body>
</html>`
}

/** Render one self-contained, script-free evidence report. */
export function reportToHtml(report, options = {}) {
  const title = report.scenario?.name ?? report.source ?? 'Reliability evidence'
  const environment = report.environment ?? {}
  const metadata = {
    source: report.source,
    reportSchema: report.schemaVersion,
    producer: environment.producer,
    producerVersion: environment.producerVersion,
    harnessVersion: environment.harnessVersion,
    harnessVersionSource: environment.harnessVersionSource,
    nodeVersion: environment.nodeVersion,
    platform: environment.platform,
    arch: environment.arch,
    startedAt: report.startedAt,
    finishedAt: report.finishedAt,
    durationMs: report.durationMs,
  }
  const content = [
    section('Run metadata', cards(metadata), true),
    section('Summary', cards(report.summary), true),
    section('Assertions', assertionEvidence(report), true),
    section('Evidence timeline', timelineEvidence(report, options), true),
    section('Process phases', processEvidence(report)),
    section('Session graph', graphEvidence(report)),
    section('Side-effect ledgers', sideEffectEvidence(report)),
    section('Infrastructure errors', infrastructureEvidence(report), (report.infrastructureErrors?.length ?? 0) > 0),
    options.includeRawJson === false ? '' : section('Raw JSON evidence', rawJson(report)),
  ].join('')
  return documentPage(title, 'dsh-reliability-lab evidence', report.status, content)
}

/** Render a cross-version matrix whose blank cells remain explicitly unverified. */
export function compatibilityMatrixToHtml(matrix, options = {}) {
  const headers = ['Harness / runtime', ...matrix.scenarios]
  const rows = matrix.lanes.map((lane) => [
    raw(`<strong>${escapeHtml(lane.harnessVersion)}</strong><br><small>${escapeHtml(`source ${lane.harnessVersionSource} · Node ${lane.nodeVersion} · ${lane.platform}/${lane.arch}`)}</small><br>${badge(lane.status)}`),
    ...lane.cells.map((cell) => raw(`<div class="matrix-cell">${badge(cell.status)}<small>${escapeHtml(`${cell.reportCount} report(s) · ${cell.sources.join(', ') || 'no source'}`)}</small></div>`)),
  ])
  const laneDetails = matrix.lanes.map((lane) => section(
    lane.id,
    `${cards({ status: lane.status, verified: lane.verified, reports: lane.reportCount, versionSource: lane.harnessVersionSource })}<p class="notice">Attribution issues: ${escapeHtml(lane.attributionIssues.join(', ') || 'none')}</p><p class="notice">Capabilities: ${escapeHtml(lane.capabilities.join(', ') || 'none')}</p>`,
  )).join('')
  const content = [
    '<p class="notice">Only cells backed by supplied evidence are marked passed or failed. Missing cells are not inferred.</p>',
    section('Matrix metadata', cards({
      matrixVersion: matrix.matrixVersion,
      generatedAt: matrix.generatedAt,
      source: matrix.source,
    }), true),
    section('Matrix summary', cards(matrix.summary), true),
    section('Version × scenario', table(headers, rows, 'matrix'), true),
    section('Lane details', laneDetails),
    options.includeRawJson === false ? '' : section('Raw matrix JSON', rawJson(matrix)),
  ].join('')
  return documentPage('DeepSeek Harness compatibility matrix', 'observed compatibility only', matrix.status, content)
}

export async function writeHtmlReport(file, html) {
  const target = resolve(file)
  await mkdir(dirname(target), { recursive: true })
  const temporary = `${target}.${randomUUID()}.tmp`
  await writeFile(temporary, html, 'utf8')
  await rename(temporary, target)
  return target
}
