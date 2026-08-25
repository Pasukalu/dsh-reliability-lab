import { chmod, cp, mkdir, rm } from 'node:fs/promises'
import { resolve } from 'node:path'

const projectRoot = resolve(import.meta.dirname, '..')
const source = resolve(projectRoot, 'src')
const output = resolve(projectRoot, 'lib')

await rm(output, { recursive: true, force: true })
await mkdir(output, { recursive: true })
await cp(source, output, {
  recursive: true,
  filter: (path) => path === source || path.endsWith('.js') || path.endsWith('.d.ts'),
})
await chmod(resolve(output, 'cli.js'), 0o755)

console.log(`built ${output}`)
