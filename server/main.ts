import { loadConfig } from './config.ts'
import { openDatabase } from './db.ts'
import { buildApp } from './app.ts'

const config = loadConfig()
const db = openDatabase(config.dbPath)
const app = buildApp({ db, config })

const shutdown = async (signal: string) => {
  app.log.info(`${signal} received, shutting down`)
  await app.close()
  db.close()
  process.exit(0)
}
process.on('SIGTERM', () => void shutdown('SIGTERM'))
process.on('SIGINT', () => void shutdown('SIGINT'))

await app.listen({ host: config.host, port: config.port })
console.log(`Finance is listening on http://${config.host}:${config.port} (database: ${config.dbPath})`)
