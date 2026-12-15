import { OrderStatus, Prisma } from '@prisma/client'
import prisma from '../../configs/prisma'
import { NotFoundError, ValidationError, ForbiddenError, ConflictError } from '../../middlewares/error-handler'
import type {
  CreateOrderDto,
  OrderResponse,
  OrderItemResponse,
  OrderListResponse,
  GiftRecipient,
  PaymentOutcomeDto,
  PaymentResponse
} from '@voucher/shared'
import { Decimal } from '@prisma/client/runtime/library'
import { generateVoucherCode } from '../../utils/voucher-code-generator'
import stripe from '../../utils/stripe'
import { env } from '../../configs/env'
import { paymentService } from '../payment/payment.service'

// ─── Constants ──────────────────────────────────────────────────────

const DEFAULT_PAGE_LIMIT = 20
const MAX_PAGE_LIMIT = 100

// ─── Helpers ────────────────────────────────────────────────────────

const formatDecimal = (d: Decimal): string => d.toFixed(2)

/**
 * Map raw Prisma order → OrderResponse DTO.
 */
const toOrderResponse = (order: {
  id: string
  customerId: string
  status: string
  totalAmount: Decimal
  paymentMethod: string
  giftRecipient: Prisma.JsonValue
  paidAt: Date | null
  createdAt: Date
  updatedAt: Date
  orderItems: Array<{
    id: number
    voucherProductId: string
    quantity: number
    unitPrice: Decimal
    voucherProduct: {
      name: string
    }
  }>
  issuedVoucherCodes?: Array<{
    code: string
    voucherProductId: string
    status: string
    expiresAt: Date
  }>
}): OrderResponse => {
  const items: OrderItemResponse[] = order.orderItems.map((oi) => ({
    id: oi.id,
    voucherProductId: oi.voucherProductId,
    voucherProductName: oi.voucherProduct.name,
    quantity: oi.quantity,
    unitPrice: formatDecimal(oi.unitPrice)
  }))

  return {
    id: order.id,
    customerId: order.customerId,
    status: order.status,
    totalAmount: formatDecimal(order.totalAmount),
    paymentMethod: order.paymentMethod,
    giftRecipient: order.giftRecipient as GiftRecipient | null,
    items,
    paidAt: order.paidAt?.toISOString() ?? null,
    createdAt: order.createdAt.toISOString(),
    updatedAt: order.updatedAt.toISOString(),
    codes:
      order.status === 'PAID' && order.issuedVoucherCodes
        ? order.issuedVoucherCodes.map((c) => ({
            code: c.code,
            voucherProductId: c.voucherProductId,
            status: c.status,
            expiresAt: c.expiresAt.toISOString()
          }))
        : undefined
  }
}

// Include fragment
const orderInclude = {
  orderItems: {
    include: {
      voucherProduct: {
        select: { name: true }
      }
    }
  }
} as const

// ─── Service ────────────────────────────────────────────────────────

/**
 * Create an order from the customer's cart.
 *
 * Soft-reserves inventory inside a single transaction for 15 minutes (`expiresAt`):
 * 1. Validate non-empty cart, ON_SALE status, anti-hoarding cap, and stock availability
 * 2. Inside prisma.$transaction:
 *    - Atomically claim & remove selected cart items (prevents duplicate concurrent orders)
 *    - Decrement remainingQuantity in ascending voucherProductId order with ON_SALE + stock >= qty guard
 *    - Create Order (PENDING_PAYMENT) and OrderItems (unitPrice snapshot = salePrice)
 */
export const createOrder = async (customerId: string, dto: CreateOrderDto): Promise<OrderResponse> => {
  // 0. Thu thập các đơn cũ đang bị "Giam" (PENDING) để tính tổng số lượng đang chiếm dụng
  const existingPendingOrders = await prisma.order.findMany({
    where: { customerId, status: 'PENDING_PAYMENT' },
    include: { orderItems: true }
  })

  // Đếm xem mỗi loại Voucher đang bị khách này găm bao nhiêu cái (chưa thanh toán)
  const pendingQtyByProduct: Record<string, number> = {}
  for (const pendingOrder of existingPendingOrders) {
    for (const item of pendingOrder.orderItems) {
      pendingQtyByProduct[item.voucherProductId] = (pendingQtyByProduct[item.voucherProductId] || 0) + item.quantity
    }
  }

  // 1. Lấy giỏ
  const cart = await prisma.cart.findUnique({
    where: { customerId },
    include: {
      cartItems: {
        include: {
          voucherProduct: {
            select: {
              id: true,
              name: true,
              salePrice: true,
              status: true,
              remainingQuantity: true
            }
          }
        }
      }
    }
  })

  // 2. Validate giỏ có items
  const selectedIdSet = dto.selectedCartItemIds ? new Set(dto.selectedCartItemIds) : null
  const selectedCartItems = selectedIdSet
    ? (cart?.cartItems.filter((item) => selectedIdSet.has(item.id)) ?? [])
    : (cart?.cartItems ?? [])

  if (!cart || cart.cartItems.length === 0) {
    throw new ValidationError('giỏ hàng rỗng', [{ field: 'cart', message: 'giỏ hàng rỗng, không thể tạo đơn' }])
  }

  // 3. Validate từng mục
  if (selectedCartItems.length === 0 || (selectedIdSet && selectedCartItems.length !== selectedIdSet.size)) {
    throw new ValidationError('lựa chọn giỏ hàng không hợp lệ', [
      { field: 'selectedCartItemIds', message: 'vui lòng chọn ít nhất một voucher hợp lệ trong giỏ hàng' }
    ])
  }

  const stockErrors: Array<{ field: string; message: string }> = []

  for (const item of selectedCartItems) {
    const vp = item.voucherProduct

    if (vp.status !== 'ON_SALE') {
      stockErrors.push({
        field: `items.${vp.id}`,
        message: `"${vp.name}" không còn đang bán`
      })
      continue
    }

    const MAX_QUANTITY = 10
    const currentlyHoarded = pendingQtyByProduct[vp.id] || 0
    const totalWillBeHeld = item.quantity + currentlyHoarded

    if (totalWillBeHeld > MAX_QUANTITY) {
      stockErrors.push({
        field: `items.${vp.id}`,
        message: `Chống đầu cơ: Bạn đang có ${currentlyHoarded} voucher chưa thanh toán. Mỗi người chỉ được giữ tối đa ${MAX_QUANTITY} voucher "${vp.name}". Vui lòng thanh toán đơn cũ hoặc chờ 15 phút.`
      })
    }

    if (item.quantity > vp.remainingQuantity) {
      stockErrors.push({
        field: `items.${vp.id}`,
        message: `"${vp.name}" chỉ còn ${vp.remainingQuantity}, bạn đặt ${item.quantity}`
      })
    }
  }

  if (stockErrors.length > 0) {
    throw new ValidationError('vượt quá tồn kho', stockErrors)
  }

  // 4. Tính tổng
  let totalAmount = new Decimal(0)
  for (const item of selectedCartItems) {
    totalAmount = totalAmount.add(item.voucherProduct.salePrice.mul(item.quantity))
  }

  // 5. Transaction: claim cart items -> soft-reserve stock in ascending ID order -> create order
  const sortedCartItems = [...selectedCartItems].sort((a, b) => a.voucherProductId.localeCompare(b.voucherProductId))
  const cartItemIds = sortedCartItems.map((ci) => ci.id)

  const order = await prisma.$transaction(async (tx) => {
    // 5a. Atomically claim and remove selected cart items first to prevent concurrent double-checkout
    const deletedCartItems = await tx.cartItem.deleteMany({
      where: {
        id: { in: cartItemIds }
      }
    })
    if (deletedCartItems && deletedCartItems.count !== cartItemIds.length) {
      throw new ConflictError('Giỏ hàng đã thay đổi trong quá trình đặt đơn, vui lòng thử lại')
    }

    // 5b. Conditional soft-reserve stock decrement in deterministic order (prevents deadlocks & oversell)
    for (const item of sortedCartItems) {
      const updateResult = await tx.voucherProduct.updateMany({
        where: {
          id: item.voucherProductId,
          status: 'ON_SALE',
          remainingQuantity: { gte: item.quantity }
        },
        data: {
          remainingQuantity: { decrement: item.quantity }
        }
      })
      if (updateResult.count === 0) {
        throw new ValidationError('vượt quá tồn kho', [
          {
            field: `items.${item.voucherProductId}`,
            message: `Voucher "${item.voucherProduct.name}" không đủ số lượng trong kho.`
          }
        ])
      }
    }

    // 5c. Create Order + OrderItems with frozen price snapshots
    const newOrder = await tx.order.create({
      data: {
        customerId,
        totalAmount,
        paymentMethod: dto.paymentMethod || 'VNPAY',
        status: 'PENDING_PAYMENT',
        expiresAt: new Date(Date.now() + 15 * 60 * 1000),
        giftRecipient: dto.giftRecipient ? (dto.giftRecipient as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
        orderItems: {
          create: sortedCartItems.map((ci) => ({
            voucherProductId: ci.voucherProductId,
            quantity: ci.quantity,
            unitPrice: ci.voucherProduct.salePrice
          }))
        }
      },
      include: orderInclude
    })

    return newOrder
  })

  return toOrderResponse(order)
}

/**
 * Danh sách đơn hàng của khách (cursor pagination).
 */
export const getMyOrders = async (
  customerId: string,
  cursor?: string,
  limit?: number,
  statuses?: string[]
): Promise<OrderListResponse> => {
  const take = Math.min(limit ?? DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT)

  const where: Prisma.OrderWhereInput = {
    customerId,
    ...(statuses && statuses.length ? { status: { in: statuses as OrderStatus[] } } : {})
  }

  const orders = await prisma.order.findMany({
    where,
    include: orderInclude,
    orderBy: { createdAt: 'desc' },
    take: take + 1, // fetch extra to determine nextCursor
    ...(cursor
      ? {
          cursor: { id: cursor },
          skip: 1
        }
      : {})
  })

  let nextCursor: string | null = null
  if (orders.length > take) {
    // pop the extra record used to detect next page
    orders.pop()
    // nextCursor should be the id of the last item remaining on this page
    const lastRemaining = orders[orders.length - 1]
    nextCursor = lastRemaining?.id ?? null
  }

  return {
    items: orders.map(toOrderResponse),
    nextCursor
  }
}

/**
 * Chi tiết đơn hàng. Kiểm tra phạm vi sở hữu (chỉ xem đơn của mình).
 */
export const getOrderDetail = async (customerId: string, orderId: string): Promise<OrderResponse> => {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: {
      ...orderInclude,
      issuedVoucherCodes: true
    }
  })

  if (!order) {
    throw new NotFoundError('đơn hàng không tồn tại')
  }

  if (order.customerId !== customerId) {
    throw new ForbiddenError('đơn hàng không thuộc về bạn')
  }

  return toOrderResponse(order)
}

/**
 * Xử lý thanh toán mô phỏng cho đơn hàng.
 * Nếu thành công: trừ kho + đổi trạng thái PAID + phát hành N mã voucher trong transaction.
 */
export const processPayment = async (
  customerId: string,
  orderId: string,
  dto: PaymentOutcomeDto,
  paymentContext?: {
    paymentId?: string
    gateway?: string
    gatewayTransId?: string
    rawResponse?: Record<string, unknown>
  }
): Promise<PaymentResponse> => {
  // 1. Tìm đơn hàng
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: {
      orderItems: {
        include: {
          voucherProduct: {
            select: {
              id: true,
              name: true,
              status: true,
              remainingQuantity: true,
              usageEnd: true,
              isMultiUse: true,
              usesPerCode: true
            }
          }
        }
      }
    }
  })

  if (!order) {
    throw new NotFoundError('đơn hàng không tồn tại')
  }

  if (order.customerId !== customerId) {
    throw new ForbiddenError('đơn hàng không thuộc về bạn')
  }

  // 2. Kiểm tra trạng thái đơn hàng (chỉ thanh toán khi PENDING_PAYMENT)
  if (order.status !== 'PENDING_PAYMENT') {
    throw new ConflictError('đơn hàng không ở trạng thái chờ thanh toán')
  }

  // 2.5 Kiểm tra hạn thanh toán
  if (order.expiresAt && order.expiresAt.getTime() < Date.now()) {
    throw new ConflictError('đơn hàng đã hết hạn thanh toán')
  }

  // 3. Nếu thanh toán thất bại → ghi log FAILED
  if (dto.outcome === 'FAILURE') {
    const pt = await paymentService.create({
      orderId: order.id,
      gateway: order.paymentMethod,
      amount: order.totalAmount,
      currency: 'VND'
    })
    await paymentService.updateStatus(pt.id, {
      status: 'FAILED',
      failureReason: 'Thanh toán mô phỏng thất bại (outcome=FAILURE)'
    })

    return {
      orderId: order.id,
      status: order.status,
      codes: []
    }
  }

  // 4. Atomic payment settlement + CSPRNG voucher issuance inside a single transaction
  const issuedCodes = await prisma.$transaction(async (tx) => {
    const paidAt = new Date()

    // 4a. Atomically claim PENDING_PAYMENT -> PAID first so concurrent webhooks/redirects cannot double-issue codes
    const claimed = await tx.order.updateMany({
      where: { id: order.id, status: 'PENDING_PAYMENT' },
      data: {
        status: 'PAID',
        paidAt,
        paymentMethod: paymentContext?.gateway ?? order.paymentMethod
      }
    })
    if (claimed.count === 0) {
      throw new ConflictError('đơn hàng không ở trạng thái chờ thanh toán')
    }

    const generatedInBatch = new Set<string>()
    const codesData: Array<{
      code: string
      orderId: string
      orderItemId: number
      voucherProductId: string
      ownerUserId: string
      status: 'UNUSED'
      remainingUses: number
      expiresAt: Date
    }> = []

    for (const item of order.orderItems) {
      const vp = item.voucherProduct

      for (let i = 0; i < item.quantity; i++) {
        let code = generateVoucherCode()
        let isUnique = false
        let attempts = 0
        while (!isUnique && attempts < 5) {
          if (!generatedInBatch.has(code)) {
            const existingCode = await tx.issuedVoucherCode.findUnique({
              where: { code }
            })
            if (!existingCode) {
              isUnique = true
              generatedInBatch.add(code)
              continue
            }
          }
          code = generateVoucherCode()
          attempts++
        }

        codesData.push({
          code,
          orderId: order.id,
          orderItemId: item.id,
          voucherProductId: vp.id,
          ownerUserId: customerId,
          status: 'UNUSED',
          remainingUses: vp.isMultiUse ? (vp.usesPerCode ?? 1) : 1,
          expiresAt: vp.usageEnd
        })
      }
    }

    // 4b. Bulk insert issued codes
    const createdCodes = await tx.issuedVoucherCode.createManyAndReturn({
      data: codesData,
      select: {
        code: true,
        voucherProductId: true,
        status: true,
        expiresAt: true
      }
    })

    // 4c. Record payment transaction as SUCCESS
    const pt = paymentContext?.paymentId
      ? { id: paymentContext.paymentId }
      : await paymentService.create(
          {
            orderId: order.id,
            gateway: paymentContext?.gateway ?? order.paymentMethod,
            amount: order.totalAmount,
            currency: 'VND'
          },
          tx
        )
    await paymentService.updateStatus(
      pt.id,
      {
        status: 'SUCCESS',
        gatewayTransId: paymentContext?.gatewayTransId,
        rawResponse: paymentContext?.rawResponse,
        paidAt
      },
      tx
    )

    return createdCodes
  })

  // 5. Trả về kết quả thanh toán thành công
  return {
    orderId: order.id,
    status: 'PAID',
    codes: issuedCodes.map((c) => ({
      code: c.code,
      voucherProductId: c.voucherProductId,
      status: c.status,
      expiresAt: c.expiresAt.toISOString()
    }))
  }
}

/**
 * Hủy đơn hàng đang chờ thanh toán (Khách đổi ý).
 * Phải hoàn lại tồn kho ngay lập tức.
 */
export const cancelOrder = async (customerId: string, orderId: string): Promise<{ message: string }> => {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { orderItems: true }
  })

  if (!order) throw new NotFoundError('Đơn hàng không tồn tại')
  if (order.customerId !== customerId) throw new ForbiddenError('Đơn hàng không thuộc về bạn')
  if (order.status !== 'PENDING_PAYMENT') throw new ConflictError('Chỉ có thể hủy đơn hàng đang chờ thanh toán')

  const sortedItems = [...order.orderItems].sort((a, b) => a.voucherProductId.localeCompare(b.voucherProductId))

  await prisma.$transaction(async (tx) => {
    // 1. Atomically claim PENDING_PAYMENT -> CANCELLED first to prevent double-restock or overwriting PAID
    const claimed = await tx.order.updateMany({
      where: { id: order.id, status: 'PENDING_PAYMENT' },
      data: { status: 'CANCELLED' }
    })
    if (claimed.count === 0) {
      throw new ConflictError('Chỉ có thể hủy đơn hàng đang chờ thanh toán')
    }

    // 2. Restore soft-reserved stock in deterministic ascending voucherProductId order
    for (const item of sortedItems) {
      await tx.voucherProduct.update({
        where: { id: item.voucherProductId },
        data: { remainingQuantity: { increment: item.quantity } }
      })
    }

    // 3. Mark any pending payment attempts as failed
    await tx.paymentTransaction.updateMany({
      where: { orderId: order.id, status: 'PENDING' },
      data: { status: 'FAILED', failureReason: 'CUSTOMER_CANCELLED' }
    })
  })

  return { message: 'Hủy đơn hàng và hoàn khóa voucher thành công' }
}

export const createStripeCheckoutSession = async (customerId: string, orderId: string): Promise<{ url: string }> => {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { orderItems: { include: { voucherProduct: true } } }
  })

  if (!order) throw new NotFoundError('Đơn hàng không tồn tại')
  if (order.customerId !== customerId) throw new ForbiddenError('Đơn hàng không thuộc về bạn')
  if (order.status !== 'PENDING_PAYMENT') throw new ConflictError('Đơn hàng không ở trạng thái chờ thanh toán')

  if (order.orderItems.length === 0) {
    throw new ConflictError('Đơn hàng không có voucher để thanh toán. Vui lòng tạo lại đơn từ giỏ hàng.')
  }

  let session
  try {
    session = await stripe.checkout.sessions.create({
      payment_method_types: ['card'],
      line_items: order.orderItems.map((item) => ({
        price_data: {
          currency: 'vnd',
          product_data: { name: item.voucherProduct.name },
          unit_amount: Math.round(Number(item.unitPrice))
        },
        quantity: item.quantity
      })),
      mode: 'payment',
      success_url: `${env.CORS_ORIGIN}/payment-result?stripe_success=true&order_id=${order.id}&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${env.CORS_ORIGIN}/payment-result?stripe_success=false&order_id=${order.id}`,
      client_reference_id: order.id,
      metadata: { orderId: order.id }
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    console.error('Stripe checkout error:', message)
    throw new ConflictError('Không thể kết nối cổng thanh toán quốc tế. Vui lòng thử lại sau.')
  }

  if (!session.url) throw new ConflictError('Stripe không trả về đường dẫn thanh toán')
  return { url: session.url }
}
