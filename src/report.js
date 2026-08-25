import { mkdir, rename, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { dirname, resolve } from 'node:path'

export async function writeJsonReport(file, report) {
  const target = resolve(file)
  await mkdir(dirname(target), { recursive: true })
  const temporary = `${target}.${randomUUID()}.tmp`
  await writeFile(temporary, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  await rename(temporary, target)
  return target
}
