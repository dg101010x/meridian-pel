export type SquareEnv = 'sandbox' | 'production'

/** Thrown when required configuration is missing. Carries variable NAMES only, never values. */
export class ConfigError extends Error {
  missing: string[]
  constructor(missing: string[]) {
    super(`Missing configuration: ${missing.join(', ')}`)
    this.name = 'ConfigError'
    this.missing = missing
  }
}

/**
 * Pinned Square API version sent as the Square-Version header on every request.
 * TODO: check this date against Square's API changelog (and the response shapes we rely on) before production.
 */
export const SQUARE_VERSION = '2025-10-16'

export const SQUARE_SCOPES = ['MERCHANT_PROFILE_READ', 'ORDERS_READ', 'ITEMS_READ', 'ITEMS_WRITE'] as const

export function connectEnabled(): boolean {
  return process.env.CONNECT_ENABLED === 'true'
}

export function writebackEnabled(): boolean {
  return process.env.SQUARE_WRITEBACK_ENABLED === 'true'
}

const HOSTS: Record<SquareEnv, string> = {
  production: 'https://connect.squareup.com',
  sandbox: 'https://connect.squareupsandbox.com',
}

export function squareConfig(env: SquareEnv): {
  env: SquareEnv
  applicationId: string
  applicationSecret: string
  apiBase: string
  authorizeBase: string
  redirectUri: string
} {
  const idName = env === 'production' ? 'SQUARE_APPLICATION_ID' : 'SQUARE_SANDBOX_APPLICATION_ID'
  const secretName = env === 'production' ? 'SQUARE_APPLICATION_SECRET' : 'SQUARE_SANDBOX_APPLICATION_SECRET'
  const names = [idName, secretName, 'SQUARE_REDIRECT_URI']
  const missing = names.filter((n) => !process.env[n])
  if (missing.length) throw new ConfigError(missing)
  return {
    env,
    applicationId: process.env[idName]!,
    applicationSecret: process.env[secretName]!,
    apiBase: HOSTS[env],
    authorizeBase: HOSTS[env],
    redirectUri: process.env.SQUARE_REDIRECT_URI!,
  }
}
