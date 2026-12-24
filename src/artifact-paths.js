import { lstat, realpath, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path'

// Treat case-only differences conservatively on common case-insensitive platforms.
function pathKey(path) {
  return process.platform === 'win32' || process.platform === 'darwin'
    ? path.toLowerCase()
    : path
}

// Resolve existing aliases without creating parent directories for missing outputs.
// If a path exists but realpath cannot resolve it (e.g. a dangling symlink), fail
// closed rather than guessing where a write would go.
async function pathIdentity(file) {
  const lexical = resolve(file)
  let ancestor = lexical
  const suffix = []
  while (true) {
    let real
    try {
      real = await realpath(ancestor)
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
      try {
        await lstat(ancestor)
        throw new Error(`cannot resolve artifact path: ${lexical}`)
      } catch (statError) {
        if (statError?.code !== 'ENOENT') throw statError
      }
      const parent = dirname(ancestor)
      if (parent === ancestor) throw error
      suffix.unshift(basename(ancestor))
      ancestor = parent
      continue
    }

    const canonical = resolve(real, ...suffix)
    const metadata = suffix.length === 0 ? await stat(real, { bigint: true }) : undefined
    return {
      lexical,
      paths: [pathKey(lexical), pathKey(canonical)],
      exists: metadata !== undefined,
      directory: metadata?.isDirectory() ?? false,
      // A hardlink has a different realpath but references the same inode.
      inode: metadata && metadata.ino !== 0n ? `${metadata.dev}:${metadata.ino}` : undefined,
    }
  }
}

function aliases(left, right) {
  return left.paths.some((path) => right.paths.includes(path)) ||
    (left.inode !== undefined && left.inode === right.inode)
}

function inside(root, target) {
  const child = relative(root, target)
  return child === '' || (child !== '..' && !child.startsWith(`..${sep}`) && !isAbsolute(child))
}

// Preflight all destinations before the first output is written. Preserve
// lexical and filesystem identities, including real parents of missing paths.
export async function checkArtifactPaths(inputs, destinations, inputDirectories = []) {
  const outputs = Object.entries(destinations).filter(([, file]) => file !== undefined)
  if (outputs.length === 0) return

  const paths = []
  for (const file of inputs) {
    const identity = await pathIdentity(file)
    paths.push({ label: 'input', identity, protectedDirectory: identity.directory })
  }
  for (const directory of inputDirectories) {
    const identity = await pathIdentity(directory)
    paths.push({ label: 'input evidence directory', identity, protectedDirectory: true })
  }

  for (const [label, file] of outputs) {
    const identity = await pathIdentity(file)
    for (const previous of paths) {
      if (aliases(previous.identity, identity)) {
        throw new Error(`${label} and ${previous.label} use the same path or file: ${identity.lexical}`)
      }
      if (
        previous.protectedDirectory &&
        previous.identity.paths.some((root) => identity.paths.some((path) => inside(root, path)))
      ) {
        throw new Error(`${label} is inside an input evidence directory: ${identity.lexical}`)
      }
    }
    if (label !== '--run-root' && identity.directory) {
      throw new Error(`${label} must be a file, not a directory: ${identity.lexical}`)
    }
    if (label === '--run-root' && identity.exists && !identity.directory) {
      throw new Error(`${label} must be a directory: ${identity.lexical}`)
    }
    paths.push({ label, identity, protectedDirectory: false })
  }
}
