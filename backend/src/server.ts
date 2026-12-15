import { env } from './configs/env'
import prisma from './configs/prisma'
import app from './app'
import { startOrderCleanupCron, type OrderCleanupCronHandle } from './modules/order/order.cron'

let cronHandle: OrderCleanupCronHandle | null = null
let shuttingDown = false

const server = app.listen(env.PORT, () => {
  console.log(`Server is running on ${env.PORT} (${env.NODE_ENV})`)
  cronHandle = startOrderCleanupCron()
})

const shutdown = (signal: NodeJS.Signals) => {
  if (shuttingDown) return
  shuttingDown = true

  console.log(`\nReceived ${signal}, shutting down gracefully...`)
  cronHandle?.stop()

  const forceTimer = setTimeout(() => {
    console.error('Graceful shutdown timed out; forcing exit')
    process.exit(1)
  }, 10_000)
  forceTimer.unref()

  server.close(async (closeErr) => {
    if (closeErr) {
      console.error('Error closing HTTP server:', closeErr)
    }
    try {
      await prisma.$disconnect()
    } catch (disconnectErr) {
      console.error('Error disconnecting Prisma client:', disconnectErr)
    } finally {
      clearTimeout(forceTimer)
      process.exit(closeErr ? 1 : 0)
    }
  })
}

process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))
