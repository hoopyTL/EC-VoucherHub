import path from 'node:path'

import express from 'express'
import helmet from 'helmet'
import morgan from 'morgan'
import cors from 'cors'

import { env, parseCorsOrigins } from '~/configs/env'
import prisma from '~/configs/prisma'
import { notFoundHandler } from '~/middlewares/not-found'
import { errorHandler } from '~/middlewares/error-handler'
import { ApiResponse } from '~/utils/api-response'
import { ErrorCode } from '~/utils/error-codes'
import apiRouter from '~/modules'
import cartRoutes from '~/modules/cart/cart.routes'
import orderRoutes from '~/modules/order/order.routes'
import paymentRoutes from '~/modules/payment/payment.routes'
import adminRoutes from '~/routes/admin.routes'
import { authenticate } from '~/middlewares/authenticate'
import { authorize } from '~/middlewares/authorize'
import { RoleName } from '@voucher/shared'

const READINESS_TIMEOUT_MS = 2_500

const app = express()

// Reverse-proxy hop count for accurate req.ip rate limiting
app.set('trust proxy', env.TRUST_PROXY)

// Security
app.use(helmet())

// CORS (supports comma-separated origin list in CORS_ORIGIN)
const allowedOrigins = parseCorsOrigins(env.CORS_ORIGIN)
app.use(
  cors({
    origin: allowedOrigins,
    credentials: true
  })
)

// Body parsing
app.use('/api/orders/webhook/stripe', express.raw({ type: 'application/json' }))
app.use(express.json({ limit: '1mb' }))
app.use(express.urlencoded({ extended: true }))
app.use('/uploads', express.static(path.resolve(process.cwd(), 'uploads')))

// Logging
if (env.NODE_ENV !== 'test') {
  app.use(morgan(env.NODE_ENV === 'production' ? 'combined' : 'dev'))
}

// Health & Readiness probes
app.get('/health', (_req, res) => {
  ApiResponse.success(res, { status: 'ok' })
})

app.get('/health/ready', async (_req, res) => {
  const startedAt = Date.now()
  let timeoutId: ReturnType<typeof setTimeout> | undefined

  try {
    const queryPromise = prisma.$queryRaw`SELECT 1`
    queryPromise.catch(() => undefined)

    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => reject(new Error('PostgreSQL readiness check timed out')), READINESS_TIMEOUT_MS)
    })

    await Promise.race([queryPromise, timeoutPromise])

    ApiResponse.success(res, {
      status: 'ok',
      checks: {
        postgres: {
          status: 'up',
          latencyMs: Date.now() - startedAt
        }
      }
    })
  } catch (error) {
    const timedOut = error instanceof Error && error.message.includes('timed out')
    res.status(503).json({
      success: false,
      error: {
        code: ErrorCode.SERVICE_UNAVAILABLE,
        message: timedOut
          ? 'Service not ready: PostgreSQL check timed out'
          : 'Service not ready: PostgreSQL unavailable'
      }
    })
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId)
  }
})

app.get('/', (_req, res) => {
  ApiResponse.success(res, { message: 'Welcome VoucherHub' })
})

// API routes
app.use('/api', apiRouter)
app.use('/api/cart', cartRoutes)
app.use('/api/orders', orderRoutes)
app.use('/api/payments', paymentRoutes)
app.use('/api/admin', authenticate, authorize(RoleName.ADMIN), adminRoutes)

// Error handling must remain after all routes.
app.use(notFoundHandler)
app.use(errorHandler)

export default app
