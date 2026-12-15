import prisma from '../../configs/prisma'

export interface OrderCleanupCronHandle {
  stop: () => void
}

/**
 * Background sweeper for expired pending-payment orders (runs every 1 minute).
 *
 * Inside each per-order transaction, the order is atomically claimed with
 * `updateMany({ where: { id, status: 'PENDING_PAYMENT', expiresAt: { lt: now } } })`
 * BEFORE restoring inventory or cart items, preventing double-restock and
 * eliminating races against concurrent payment webhooks or manual cancellations.
 */
export const startOrderCleanupCron = (): OrderCleanupCronHandle => {
  const ONE_MINUTE = 60 * 1000
  let isRunning = false

  const timer = setInterval(async () => {
    if (isRunning) return
    isRunning = true

    try {
      const now = new Date()

      const expiredOrders = await prisma.order.findMany({
        where: {
          status: 'PENDING_PAYMENT',
          expiresAt: { lt: now }
        },
        include: {
          orderItems: {
            include: {
              voucherProduct: {
                select: { id: true, salePrice: true }
              }
            }
          }
        }
      })

      if (expiredOrders.length === 0) return

      console.log(`[OrderCron] Found ${expiredOrders.length} expired order(s). Cleaning up...`)

      for (const order of expiredOrders) {
        try {
          const cancelled = await prisma.$transaction(async (tx) => {
            // 1. Atomically claim PENDING_PAYMENT -> CANCELLED first
            const claimed = await tx.order.updateMany({
              where: {
                id: order.id,
                status: 'PENDING_PAYMENT',
                expiresAt: { lt: now }
              },
              data: { status: 'CANCELLED' }
            })
            if (claimed.count === 0) return false

            // 2. Restore soft-reserved inventory in deterministic ascending ID order
            const sortedItems = [...order.orderItems].sort((a, b) =>
              a.voucherProductId.localeCompare(b.voucherProductId)
            )
            for (const item of sortedItems) {
              await tx.voucherProduct.update({
                where: { id: item.voucherProductId },
                data: {
                  remainingQuantity: { increment: item.quantity }
                }
              })
            }

            // 3. Return items to the customer's cart
            let cart = await tx.cart.findUnique({
              where: { customerId: order.customerId }
            })
            if (!cart) {
              cart = await tx.cart.create({
                data: { customerId: order.customerId }
              })
            }

            for (const item of sortedItems) {
              const existingCartItem = await tx.cartItem.findUnique({
                where: {
                  cartId_voucherProductId: {
                    cartId: cart.id,
                    voucherProductId: item.voucherProductId
                  }
                }
              })

              if (existingCartItem) {
                await tx.cartItem.update({
                  where: { id: existingCartItem.id },
                  data: {
                    quantity: existingCartItem.quantity + item.quantity
                  }
                })
              } else {
                await tx.cartItem.create({
                  data: {
                    cartId: cart.id,
                    voucherProductId: item.voucherProductId,
                    quantity: item.quantity
                  }
                })
              }
            }

            // 4. Mark pending payment attempts as timed out
            await tx.paymentTransaction.updateMany({
              where: {
                orderId: order.id,
                status: 'PENDING'
              },
              data: {
                status: 'FAILED',
                failureReason: 'PAYMENT_TIMEOUT'
              }
            })

            return true
          })

          if (cancelled) {
            console.log(
              `[OrderCron] Expired order ${order.id} -> inventory restored, items returned to cart, order cancelled.`
            )
          }
        } catch (txError) {
          console.error(`[OrderCron] Failed to clean up order ${order.id}:`, txError)
        }
      }
    } catch (error) {
      console.error('[OrderCron] Error running cleanup cron:', error)
    } finally {
      isRunning = false
    }
  }, ONE_MINUTE)

  console.log('[OrderCron] Order cleanup cron job started (interval: 1 min).')

  return {
    stop: () => clearInterval(timer)
  }
}
