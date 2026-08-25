export interface RecoveryProbeConfig {
  reportPath: string
  reportRoot?: string
  requireSessions?: boolean
}

export const name: 'dsh-rel-recovery-probe'
export const inject: readonly ['sessionPersistence']
export function recoverPersistedSessions(
  ctx: { get(name: string): any },
  config?: RecoveryProbeConfig,
): Promise<Record<string, unknown>>
export function apply(ctx: { get(name: string): any }, config?: RecoveryProbeConfig): void
