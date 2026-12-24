import { loadConfig } from './config.ts'
import { openDatabase } from './db.ts'
import { buildApp } from './app.ts'
import { createPushSender } from './push.ts'
import { runJobs } from './jobs.ts'
import { buildAdminApp } from './admin.ts'

const config = loadConfig()
const db = openDatabase(config.dbPath)
const push = createPushSender(config)
const app = buildApp({ db, config, push })
// Loopback only, and never in the tunnel's config: see server/admin.ts.
const adminApp = config.admin ? buildAdminApp({ db, config }) : null

let timer: NodeJS.Timeout | undefined
if (config.jobsIntervalSeconds > 0) {
  // Optional in-process scheduler for development. Production uses the systemd timer.
  timer = setInterval(() => {
    runJobs(db, push).catch(error => app.log.error(error, 'Scheduled jobs failed'))
  }, config.jobsIntervalSeconds * 1000)
}

const shutdown = async (signal: string) => {
  app.log.info(`${signal} received, shutting down`)
  clearInterval(timer)
  await app.close()
  await adminApp?.close()
  db.close()
  process.exit(0)
}
process.on('SIGTERM', () => void shutdown('SIGTERM'))
process.on('SIGINT', () => void shutdown('SIGINT'))

await app.listen({ host: config.host, port: config.port })
console.log(`Finance is listening on http://${config.host}:${config.port} (database: ${config.dbPath})`)
if (adminApp && config.admin) {
  await adminApp.listen({ host: '127.0.0.1', port: config.admin.port })
  console.log(`Admin listener for managing members is on http://127.0.0.1:${config.admin.port} (keep it out of the tunnel)`)
}
if (config.membersEnabled) console.log('Members are on: the owner can invite people to their own accounts.')
if (!push.configured) console.log('Web Push is off: set VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY to enable reminders.')
