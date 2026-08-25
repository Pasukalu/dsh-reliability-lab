export const PACKAGE_VERSION = '0.6.0-alpha.0'

export function resolveHarnessVersion(scenarioVersion, overrideVersion) {
  const value = overrideVersion ?? scenarioVersion
  if (value !== undefined && (typeof value !== 'string' || value.trim() === '')) {
    throw new TypeError('harnessVersion must be a non-empty string when provided')
  }
  return value?.trim()
}

/** Stable producer/runtime metadata shared by every evidence report. */
export function reportEnvironment(declaredHarnessVersion) {
  const declared = resolveHarnessVersion(undefined, declaredHarnessVersion)
  const environmentHarnessVersion = process.env.DSH_REL_HARNESS_VERSION?.trim() || undefined
  const harnessVersion = declared ?? environmentHarnessVersion ?? 'unknown'
  const harnessVersionSource = declared !== undefined
    ? 'declared'
    : environmentHarnessVersion !== undefined
      ? 'environment'
      : 'unknown'
  return {
    producer: 'dsh-reliability-lab',
    producerVersion: PACKAGE_VERSION,
    harnessVersion,
    harnessVersionSource,
    nodeVersion: process.version.replace(/^v/, ''),
    platform: process.platform,
    arch: process.arch,
  }
}
