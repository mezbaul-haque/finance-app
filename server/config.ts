import path from 'node:path'

export type Config = {
  dbPath: string
  host: string
  port: number
  /** Origins allowed to make state-changing requests, e.g. https://finance.mezbaul.bd */
  allowedOrigins: string[]
  cookieSecure: boolean
  staticDir: string | null
  vapid: { publicKey: string; privateKey: string; subject: string } | null
  jobsIntervalSeconds: number
  production: boolean
  /** FINANCE_MEMBERS=on: the owner can invite members, who get their own accounts in this database. */
  membersEnabled: boolean
  /** A private listener for managing members from another copy. Never route it through the tunnel. */
  admin: { port: number; tokenSha256: string } | null
  /** Manage another copy's members from this copy's owner account, through that copy's admin listener. */
  remoteAdmin: { url: string; token: string } | null
}

const root = path.resolve(import.meta.dirname, '..')

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const production = env.NODE_ENV === 'production'
  const port = Number(env.PORT ?? 8787)
  const host = env.HOST ?? '127.0.0.1'
  const dbPath = env.FINANCE_DB_PATH ?? (production ? '' : path.join(root, '.data', 'finance-dev.sqlite'))
  if (!dbPath) throw new Error('FINANCE_DB_PATH is required in production. Keep the database outside the checkout.')
  const allowedOrigins = (env.APP_ORIGIN ?? `http://127.0.0.1:${port},http://localhost:${port},http://127.0.0.1:5173,http://localhost:5173`)
    .split(',').map(origin => origin.trim()).filter(Boolean)
  const vapid = env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY
    ? { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT ?? 'mailto:owner@localhost' }
    : null
  const membersEnabled = env.FINANCE_MEMBERS === 'on'
  let admin: Config['admin'] = null
  if (env.FINANCE_ADMIN_PORT || env.FINANCE_ADMIN_TOKEN_SHA256) {
    const adminPort = Number(env.FINANCE_ADMIN_PORT)
    const tokenSha256 = (env.FINANCE_ADMIN_TOKEN_SHA256 ?? '').trim().toLowerCase()
    if (!membersEnabled) throw new Error('FINANCE_ADMIN_PORT needs FINANCE_MEMBERS=on.')
    if (!Number.isInteger(adminPort) || adminPort < 1 || adminPort > 65535 || adminPort === port) throw new Error('FINANCE_ADMIN_PORT must be a free port, different from PORT.')
    if (!/^[0-9a-f]{64}$/.test(tokenSha256)) throw new Error('FINANCE_ADMIN_TOKEN_SHA256 must be the 64-character hash printed by `admin-token`.')
    admin = { port: adminPort, tokenSha256 }
  }
  let remoteAdmin: Config['remoteAdmin'] = null
  if (env.FINANCE_REMOTE_ADMIN_URL || env.FINANCE_REMOTE_ADMIN_TOKEN) {
    const url = (env.FINANCE_REMOTE_ADMIN_URL ?? '').trim().replace(/\/+$/, '')
    const token = (env.FINANCE_REMOTE_ADMIN_TOKEN ?? '').trim()
    if (!/^https?:\/\/[^/]+$/.test(url)) throw new Error('FINANCE_REMOTE_ADMIN_URL must be like http://127.0.0.1:8792.')
    if (token.length < 32) throw new Error('FINANCE_REMOTE_ADMIN_TOKEN must be the token printed by `admin-token`.')
    remoteAdmin = { url, token }
  }
  return {
    dbPath,
    host,
    port,
    allowedOrigins,
    cookieSecure: env.COOKIE_SECURE ? env.COOKIE_SECURE === 'true' : production,
    staticDir: env.FINANCE_STATIC_DIR ?? path.join(root, 'dist'),
    vapid,
    jobsIntervalSeconds: Number(env.FINANCE_JOBS_INTERVAL_SECONDS ?? 0),
    production,
    membersEnabled,
    admin,
    remoteAdmin,
  }
}
