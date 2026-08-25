import { readFile, readFileSync } from 'node:fs'
import { promisify } from 'node:util'
import { parseYamlLite } from './yaml-lite.js'
import { validateScenario } from './contracts.js'

const readFileAsync = promisify(readFile)

export function parseScenario(text, source = 'scenario') {
  return validateScenario(parseYamlLite(text), source)
}

export async function loadScenario(file) {
  const text = await readFileAsync(file, 'utf8')
  return parseScenario(text, file)
}

export function loadScenarioSync(file) {
  return parseScenario(readFileSync(file, 'utf8'), file)
}
