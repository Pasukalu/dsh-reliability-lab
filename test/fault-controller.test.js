import test from 'node:test'
import assert from 'node:assert/strict'
import { createFaultController, InjectedFaultError, faultCodes } from '../src/fault-controller.js'
import { validateScenario } from '../src/contracts.js'

function scenario(effect) {
  return validateScenario({
    version: 1,
    name: 'controller test',
    faults: [{ target: 'tool', tool: 'fs_write', occurrence: 1, effect }],
  })
}

test('injects timeout only at the selected occurrence then delegates', async () => {
  const controller = createFaultController(scenario({ type: 'timeout', durationMs: 0 }))
  let delegated = 0
  const exec = { name: 'fs_write', signal: new AbortController().signal }

  const first = await controller.intercept(exec, async () => {
    delegated += 1
    return { content: [], isError: false }
  })
  const second = await controller.intercept(exec, async () => {
    delegated += 1
    return { content: [{ type: 'text', text: 'ok' }], isError: false }
  })

  assert.equal(first.isError, true)
  assert.equal(first.error.info.code, faultCodes.timeout)
  assert.equal(second.isError, false)
  assert.equal(delegated, 1)
  assert.equal(controller.snapshot().injectedFaults.length, 1)
})

test('injects a structured exception without invoking the tool', async () => {
  const controller = createFaultController(scenario({ type: 'throw', message: 'boom' }))
  let delegated = false

  await assert.rejects(
    controller.intercept(
      { name: 'fs_write', signal: new AbortController().signal },
      async () => {
        delegated = true
      },
    ),
    (error) => error instanceof InjectedFaultError && error.code === faultCodes.throw,
  )
  assert.equal(delegated, false)
})
