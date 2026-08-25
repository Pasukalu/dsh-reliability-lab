import { mkdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { basename, dirname, isAbsolute, relative, resolve } from 'node:path'
import { REPORT_VERSION } from './contracts.js'
import { reportEnvironment } from './version.js'

export const name = 'dsh-rel-recovery-probe'
export const inject = ['sessionPersistence']

function reportPath(config) {
  if (typeof config.reportPath !== 'string' || config.reportPath.trim() === '') {
    throw new Error('recovery-probe reportPath must be a non-empty string')
  }
  if (config.requireSessions !== undefined && typeof config.requireSessions !== 'boolean') {
    throw new Error('recovery-probe requireSessions must be a boolean')
  }
  const root = resolve(config.reportRoot ?? process.cwd())
  const target = isAbsolute(config.reportPath)
    ? resolve(config.reportPath)
    : resolve(root, config.reportPath)
  const rel = relative(root, target)
  if (rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`recovery-probe reportPath must stay inside reportRoot: ${root}`)
  }
  mkdirSync(root, { recursive: true })
  mkdirSync(dirname(target), { recursive: true })
  const realRoot = realpathSync(root)
  const realParent = realpathSync(dirname(target))
  const realRel = relative(realRoot, realParent)
  if (realRel.startsWith('..') || isAbsolute(realRel)) {
    throw new Error(`recovery-probe reportPath resolves outside reportRoot: ${root}`)
  }
  return resolve(realParent, basename(target))
}

function writeReport(target, report) {
  const temporary = `${target}.${randomUUID()}.tmp`
  writeFileSync(temporary, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  renameSync(temporary, target)
}

function loadedSession(inspection) {
  const events = Array.isArray(inspection?.events) ? inspection.events : []
  return {
    id: String(inspection?.meta?.id ?? ''),
    eventCount: events.length,
    lastSeq: events.length === 0 ? null : events.at(-1)?.seq ?? null,
    interruptedTurns: events.filter(
      (event) => event?.type === 'turn/end' && event.data?.reason?.kind === 'interrupted',
    ).length,
  }
}

/** List and cold-load every durable session, committing official interrupted-tail repair. */
export async function recoverPersistedSessions(ctx, config = {}) {
  await ctx.get('loader')?.await()
  const persistence = ctx.get('sessionPersistence')
  if (persistence === undefined) throw new Error('recovery-probe requires ctx.sessionPersistence')

  const headers = [...await persistence.list()].sort((a, b) => String(a.id).localeCompare(String(b.id)))
  if ((config.requireSessions ?? true) && headers.length === 0) {
    throw new Error('recovery-probe found no materialized sessions')
  }

  const sessions = []
  const errors = []
  for (const header of headers) {
    try {
      sessions.push(loadedSession(await persistence.load(header.id)))
    } catch (error) {
      errors.push({
        id: String(header.id),
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }
  const interruptedTurns = sessions.reduce((sum, session) => sum + session.interruptedTurns, 0)
  return {
    schemaVersion: REPORT_VERSION,
    source: 'dsh-recovery-probe',
    generatedAt: new Date().toISOString(),
    status: errors.length === 0 ? 'passed' : 'failed',
    environment: reportEnvironment(),
    summary: {
      listed: headers.length,
      loaded: sessions.length,
      interruptedTurns,
      errors: errors.length,
    },
    sessions,
    errors,
  }
}

async function execute(ctx, config, target, exit) {
  let report
  try {
    report = await recoverPersistedSessions(ctx, config)
  } catch (error) {
    report = {
      schemaVersion: REPORT_VERSION,
      source: 'dsh-recovery-probe',
      generatedAt: new Date().toISOString(),
      status: 'failed',
      environment: reportEnvironment(),
      summary: { listed: 0, loaded: 0, interruptedTurns: 0, errors: 1 },
      sessions: [],
      errors: [{ message: error instanceof Error ? error.message : String(error) }],
    }
  }
  writeReport(target, report)
  if (report.status !== 'passed') {
    process.stderr.write(`dsh-recovery-probe: ${report.errors.map((error) => error.message).join('; ')}\n`)
  }
  exit(report.status === 'passed' ? 0 : 1)
}

/** Mount the one-shot recovery probe and request bounded launcher shutdown. */
export function apply(ctx, config = {}) {
  const target = reportPath(config)
  const exit = ctx.get('appExit')
  if (exit === undefined) {
    throw new Error('recovery-probe: the launcher must provide ctx.appExit before the tree mounts')
  }
  void execute(ctx, config, target, exit).catch((error) => {
    process.stderr.write(`dsh-recovery-probe: ${error instanceof Error ? error.message : String(error)}\n`)
    exit(1)
  })
}
