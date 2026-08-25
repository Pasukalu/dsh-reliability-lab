import { readdir } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'

const sourceRoot = resolve(import.meta.dirname, '..', 'src')

async function javascriptFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true })
  const files = []
  for (const entry of entries) {
    const path = resolve(directory, entry.name)
    if (entry.isDirectory()) files.push(...await javascriptFiles(path))
    else if (entry.isFile() && entry.name.endsWith('.js')) files.push(path)
  }
  return files.sort()
}

for (const file of await javascriptFiles(sourceRoot)) {
  const checked = spawnSync(process.execPath, ['--check', file], { stdio: 'inherit' })
  if (checked.status !== 0) process.exit(checked.status ?? 1)
}
