import test from 'node:test'
import assert from 'node:assert/strict'
import { cp, link, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'

const offlineScenario = 'scenarios/tool-timeout.yaml'
const replaySource = 'scenarios/fixtures/replay-success.jsonl'
const auditSource = 'scenarios/fixtures/nested-sessions'

async function workspace(t) {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-rel-path-guard-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return directory
}

function cli(args) {
  // The children use only packaged offline scenarios or the local fake DSH.
  const env = Object.fromEntries(
    ['PATH', 'HOME', 'USERPROFILE', 'SYSTEMROOT', 'SystemRoot', 'WINDIR', 'TMP', 'TEMP', 'TMPDIR']
      .filter((key) => typeof process.env[key] === 'string')
      .map((key) => [key, process.env[key]]),
  )
  return spawnSync(process.execPath, [resolve('src/cli.js'), ...args], {
    cwd: process.cwd(), env, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024,
  })
}

function runOk(args) {
  const result = cli(args)
  assert.equal(result.status, 0, result.stderr)
  return result
}

function conflict(args, message = /same path or file|inside an input evidence directory/) {
  const result = cli(args)
  assert.equal(result.status, 3, result.stderr || result.stdout)
  assert.match(result.stderr, message)
}

async function absent(path) {
  await assert.rejects(stat(path), { code: 'ENOENT' })
}

async function createLink(t, target, alias, directory) {
  try {
    if (directory) await symlink(target, alias, process.platform === 'win32' ? 'junction' : 'dir')
    else await link(target, alias)
    return true
  } catch (error) {
    if (!['EPERM', 'EACCES', 'ENOSYS', 'ENOTSUP', 'EOPNOTSUPP', 'EXDEV'].includes(error?.code)) throw error
    t.skip(`filesystem does not support the requested test link: ${error.code}`)
    return false
  }
}

test('CLI rejects an input reached through a directory-alias destination', async (t) => {
  const directory = await workspace(t)
  const evidence = join(directory, 'evidence')
  await mkdir(evidence)
  const input = join(evidence, 'report.json')
  runOk(['run', offlineScenario, '--output', input])
  const before = await readFile(input)
  const alias = join(directory, 'alias')
  if (!await createLink(t, evidence, alias, true)) return

  conflict(['html', input, '--output', join(alias, 'report.json')])
  assert.deepEqual(await readFile(input), before)
})

test('CLI rejects colliding prospective output files before creating missing parents', async (t) => {
  const directory = await workspace(t)
  const root = join(directory, 'reports')
  const alias = join(directory, 'reports-alias')
  await mkdir(root)
  if (!await createLink(t, root, alias, true)) return
  const output = join(root, 'new-parent', 'result.json')

  conflict(['run', offlineScenario, '--output', output, '--junit', join(alias, 'new-parent', 'result.json')])
  await absent(join(root, 'new-parent'))
})

test('CLI rejects hardlink aliases of inputs and existing output destinations', async (t) => {
  const directory = await workspace(t)
  const input = join(directory, 'report.json')
  const alias = join(directory, 'report-link.json')
  runOk(['run', offlineScenario, '--output', input])
  if (!await createLink(t, input, alias, false)) return
  const before = await readFile(input)

  conflict(['html', input, '--output', alias])
  assert.deepEqual(await readFile(input), before)
  assert.deepEqual(await readFile(alias), before)

  const output = join(directory, 'output.json')
  await writeFile(output, 'unchanged output')
  const junit = join(directory, 'output-link.xml')
  if (!await createLink(t, output, junit, false)) return
  conflict(['run', offlineScenario, '--output', output, '--junit', junit])
  assert.equal(await readFile(output, 'utf8'), 'unchanged output')
  assert.equal(await readFile(junit, 'utf8'), 'unchanged output')
})

async function adapterFixture(directory, fixturePath = 'report.json') {
  const pack = JSON.parse(runOk(['contracts']).stdout)
  const manifest = join(directory, 'adapter-manifest.json')
  await writeFile(manifest, JSON.stringify({
    manifestVersion: 1,
    protocolVersion: pack.adapterProtocol.version,
    adapter: { name: 'fixture-adapter', version: '0.1.0' },
    contractPack: { version: pack.contractPackVersion, fingerprint: pack.fingerprint },
    capabilities: ['tool-faults'],
    fixtures: [{
      id: 'report', path: fixturePath, kind: 'report', direction: 'consumes',
      capabilities: ['tool-faults'], expectedStatus: 'passed',
    }],
  }))
  return manifest
}

test('conformance protects declared fixture files, even when JUnit is the conflict', async (t) => {
  const directory = await workspace(t)
  const fixture = join(directory, 'report.json')
  runOk(['run', offlineScenario, '--output', fixture])
  const before = await readFile(fixture)
  const manifest = await adapterFixture(directory)
  const output = join(directory, 'conformance.json')

  conflict(['conformance', manifest, '--output', fixture])
  conflict(['conformance', manifest, '--output', output, '--junit', fixture])
  await absent(output)
  assert.deepEqual(await readFile(fixture), before)
  runOk(['conformance', manifest, '--output', output])
  assert.deepEqual(await readFile(fixture), before)
})

test('a missing declared fixture must not be created as a conformance result', async (t) => {
  const directory = await workspace(t)
  const manifest = await adapterFixture(directory, 'missing.json')
  const fixture = join(directory, 'missing.json')

  conflict(['conformance', manifest, '--output', fixture])
  await absent(fixture)
  const output = join(directory, 'separate.json')
  const result = cli(['conformance', manifest, '--output', output])
  assert.equal(result.status, 1, result.stderr)
  assert.equal(JSON.parse(await readFile(output, 'utf8')).status, 'failed')
  await absent(fixture)
})

async function replayFixture(directory, hosted = false) {
  const fixture = join(directory, 'replay.jsonl')
  const scenario = join(directory, 'replay-scenario.json')
  await cp(replaySource, fixture)
  const content = {
    version: 1, name: 'temporary replay fixture',
    faults: [{
      id: 'offline-fault', target: 'llm', occurrence: 1,
      effect: { type: 'throw', code: 'RATE_LIMIT' },
    }],
    replay: { fixture: 'replay.jsonl', mode: 'insert' },
    ...(hosted ? {
      runtime: {
        mode: 'headless', task: 'Run the local fake harness.',
        command: process.execPath, commandArgs: [resolve('test-support/fake-dsh.mjs')],
        timeoutMs: 5000, permissionMode: 'read-only',
      },
    } : { fixture: { calls: [{ tool: 'fixture-noop' }] } }),
  }
  await writeFile(scenario, JSON.stringify(content))
  return { fixture, scenario, content }
}

test('replay-override protects the configured replay evidence', async (t) => {
  const directory = await workspace(t)
  const { fixture, scenario } = await replayFixture(directory)
  const before = await readFile(fixture)

  conflict(['replay-override', scenario, '--output', fixture])
  assert.deepEqual(await readFile(fixture), before)
  runOk(['replay-override', scenario, '--output', join(directory, 'override.json')])
  assert.deepEqual(await readFile(fixture), before)
})

test('hosted run rejects replay evidence output before creating runtime files', async (t) => {
  const directory = await workspace(t)
  const { fixture, scenario } = await replayFixture(directory, true)
  const before = await readFile(fixture)
  const runRoot = join(directory, 'run-root')

  conflict(['run', scenario, '--run-root', runRoot, '--output', fixture])
  assert.deepEqual(await readFile(fixture), before)
  await absent(runRoot)
})

test('a hosted run root cannot create artifacts inside a source template', async (t) => {
  const directory = await workspace(t)
  const { scenario, content } = await replayFixture(directory, true)
  const template = join(directory, 'source-template')
  await mkdir(template)
  const sentinel = join(template, 'sentinel')
  await writeFile(sentinel, 'source template data')
  content.runtime.homeTemplate = template
  await writeFile(scenario, JSON.stringify(content))
  const runRoot = join(template, 'new-run')

  conflict(['run', scenario, '--run-root', runRoot, '--no-write'])
  await absent(runRoot)
  assert.equal(await readFile(sentinel, 'utf8'), 'source template data')
})

async function auditFixture(directory) {
  const root = join(directory, 'sessions')
  await cp(auditSource, root, { recursive: true })
  const scenario = join(directory, 'audit.json')
  await writeFile(scenario, JSON.stringify({
    version: 1, name: 'temporary audit evidence', audit: { sessionRoot: 'sessions' },
  }))
  return { root, scenario, log: join(root, 'root', 'session.jsonl') }
}

test('audit rejects writes to its session files and any evidence directory descendant', async (t) => {
  const directory = await workspace(t)
  const { root, scenario, log } = await auditFixture(directory)
  const before = await readFile(log)
  const output = join(directory, 'audit-result.json')
  conflict(['run', scenario, '--output', log])
  conflict(['run', scenario, '--output', output, '--junit', join(root, 'new', 'audit.xml')])
  await absent(output)
  await absent(join(root, 'new'))
  assert.deepEqual(await readFile(log), before)

  // A distinct sibling directory is allowed; --no-write still ignores --output.
  const html = join(directory, 'sessions-separate', 'audit.html')
  runOk(['run', scenario, '--no-write', '--output', log, '--html', html])
  assert.match(await readFile(html, 'utf8'), /Evidence timeline/)
  assert.deepEqual(await readFile(log), before)
})

test('audit rejects a prospective output below an aliased evidence directory', async (t) => {
  const directory = await workspace(t)
  const { root, scenario } = await auditFixture(directory)
  const alias = join(directory, 'session-alias')
  if (!await createLink(t, root, alias, true)) return
  conflict(['run', scenario, '--output', join(alias, 'new', 'result.json')])
  await absent(join(root, 'new'))
})

test('audit protects hardlink aliases of session logs outside the evidence directory', async (t) => {
  const directory = await workspace(t)
  const { scenario, log } = await auditFixture(directory)
  const before = await readFile(log)
  const alias = join(directory, 'linked-session.jsonl')
  if (!await createLink(t, log, alias, false)) return

  conflict(['run', scenario, '--output', alias])
  assert.deepEqual(await readFile(log), before)
  assert.deepEqual(await readFile(alias), before)
})
