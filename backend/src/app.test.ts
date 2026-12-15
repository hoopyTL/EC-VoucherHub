import { describe, it, expect, vi, afterEach } from 'vitest'
import request from 'supertest'
import app from '~/app'
import prisma from '~/configs/prisma'
import { badRequest, conflict, notFound } from '~/errors/http-error'
import { errorHandler } from '~/middlewares/error-handler'
import express from 'express'

describe('GET /health', () => {
  it('returns 200 with success shape', async () => {
    const res = await request(app).get('/health')

    expect(res.status).toBe(200)
    expect(res.body).toEqual({
      success: true,
      data: { status: 'ok' }
    })
  })
})

describe('GET /health/ready', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('returns 200 with postgres up check when database responds', async () => {
    vi.spyOn(prisma, '$queryRaw').mockResolvedValueOnce([{ '?column?': 1 }] as never)

    const res = await request(app).get('/health/ready')

    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({
      success: true,
      data: {
        status: 'ok',
        checks: {
          postgres: {
            status: 'up',
            latencyMs: expect.any(Number)
          }
        }
      }
    })
  })

  it('returns 503 SERVICE_UNAVAILABLE when database query fails', async () => {
    vi.spyOn(prisma, '$queryRaw').mockRejectedValueOnce(new Error('connection refused'))

    const res = await request(app).get('/health/ready')

    expect(res.status).toBe(503)
    expect(res.body).toEqual({
      success: false,
      error: {
        code: 'SERVICE_UNAVAILABLE',
        message: 'Service not ready: PostgreSQL unavailable'
      }
    })
  })
})

describe('HttpError integration with errorHandler', () => {
  it('maps badRequest/notFound/conflict to 400/404/409 instead of 500', async () => {
    const testApp = express()
    testApp.get('/400', () => {
      throw badRequest('Invalid input')
    })
    testApp.get('/404', () => {
      throw notFound('Order not found')
    })
    testApp.get('/409', () => {
      throw conflict('Order conflict', { orderId: 'o1' })
    })
    testApp.use(errorHandler)

    const r400 = await request(testApp).get('/400')
    expect(r400.status).toBe(400)
    expect(r400.body.error.code).toBe('BAD_REQUEST')

    const r404 = await request(testApp).get('/404')
    expect(r404.status).toBe(404)
    expect(r404.body.error.code).toBe('RESOURCE_NOT_FOUND')

    const r409 = await request(testApp).get('/409')
    expect(r409.status).toBe(409)
    expect(r409.body.error).toEqual({
      code: 'CONFLICT',
      message: 'Order conflict',
      details: { orderId: 'o1' }
    })
  })
})

describe('GET /', () => {
  it('returns 200 with welcome message', async () => {
    const res = await request(app).get('/')

    expect(res.status).toBe(200)
    expect(res.body).toEqual({
      success: true,
      data: { message: 'Welcome VoucherHub' }
    })
  })
})

describe('admin routes', () => {
  it('mounts the dashboard API behind authentication', async () => {
    const res = await request(app).get('/api/admin/dashboard/stats')

    expect(res.status).toBe(401)
    expect(res.body).toMatchObject({
      success: false,
      error: { code: 'UNAUTHORIZED' }
    })
  })
})

describe('404 handler', () => {
  it('returns NOT_FOUND for unknown routes', async () => {
    const res = await request(app).get('/nonexistent-route')

    expect(res.status).toBe(404)
    expect(res.body.success).toBe(false)
    expect(res.body.error.code).toBe('NOT_FOUND')
    expect(res.body.error.message).toContain('/nonexistent-route')
  })

  it('returns NOT_FOUND for unregistered HTTP methods', async () => {
    const res = await request(app).delete('/health')

    expect(res.status).toBe(404)
    expect(res.body.success).toBe(false)
    expect(res.body.error.code).toBe('NOT_FOUND')
  })
})

describe('error handler', () => {
  it('returns BAD_REQUEST for malformed JSON body', async () => {
    const res = await request(app).post('/health').set('Content-Type', 'application/json').send('{ invalid json }')

    expect(res.status).toBe(400)
    expect(res.body.success).toBe(false)
    expect(res.body.error.code).toBe('BAD_REQUEST')
  })
})
