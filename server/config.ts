import path from 'node:path'

export type Config = {
  dbPath: string
  host: string
  port: number
  /** Origins allowed to make state-changing requests, e.g. https://finance.mezbaul.bd */
  allowedOrigins: string[]
  cookieSecure: boolean
  staticDir: string | null
  production: boolean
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
  return {
    dbPath,
    host,
    port,
    allowedOrigins,
    cookieSecure: env.COOKIE_SECURE ? env.COOKIE_SECURE === 'true' : production,
    staticDir: env.FINANCE_STATIC_DIR ?? path.join(root, 'dist'),
    production,
  }
}
