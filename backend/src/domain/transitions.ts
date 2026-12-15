import { OrderStatus, VoucherCodeStatus, VoucherStatus } from '@voucher/shared'
import type { StateMachine } from './state-machine'

// DRAFT -> PENDING_REVIEW -> APPROVED -> ON_SALE <-> PAUSED -> DISCONTINUED
// REJECTED -> DRAFT (revise & resubmit); APPROVED -> REJECTED (revoke approval)
export const voucherTransitions: StateMachine<VoucherStatus> = {
  [VoucherStatus.DRAFT]: [VoucherStatus.PENDING_REVIEW],
  [VoucherStatus.PENDING_REVIEW]: [VoucherStatus.APPROVED, VoucherStatus.REJECTED],
  [VoucherStatus.APPROVED]: [VoucherStatus.ON_SALE, VoucherStatus.REJECTED],
  [VoucherStatus.REJECTED]: [VoucherStatus.DRAFT],
  [VoucherStatus.ON_SALE]: [VoucherStatus.PAUSED, VoucherStatus.DISCONTINUED],
  [VoucherStatus.PAUSED]: [VoucherStatus.ON_SALE, VoucherStatus.DISCONTINUED],
  [VoucherStatus.DISCONTINUED]: [] // terminal — permanently retired; create a new record to relist
}

// PENDING_PAYMENT -> PAID -> REFUNDED; PENDING_PAYMENT -> CANCELLED
export const orderTransitions: StateMachine<OrderStatus> = {
  [OrderStatus.PENDING_PAYMENT]: [OrderStatus.PAID, OrderStatus.CANCELLED],
  [OrderStatus.PAID]: [OrderStatus.REFUNDED],
  [OrderStatus.CANCELLED]: [], // terminal
  [OrderStatus.REFUNDED]: [] // terminal
}

// UNUSED -> USED / EXPIRED / CANCELLED / LOCKED
// LOCKED -> UNUSED (unlock) / EXPIRED (expired while locked) / CANCELLED (direct cancel)
export const voucherCodeTransitions: StateMachine<VoucherCodeStatus> = {
  [VoucherCodeStatus.UNUSED]: [
    VoucherCodeStatus.USED,
    VoucherCodeStatus.EXPIRED,
    VoucherCodeStatus.CANCELLED,
    VoucherCodeStatus.LOCKED
  ],
  [VoucherCodeStatus.LOCKED]: [VoucherCodeStatus.UNUSED, VoucherCodeStatus.EXPIRED, VoucherCodeStatus.CANCELLED],
  [VoucherCodeStatus.USED]: [], // terminal
  [VoucherCodeStatus.EXPIRED]: [], // terminal
  [VoucherCodeStatus.CANCELLED]: [] // terminal
}
