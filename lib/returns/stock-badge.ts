interface ReturnBadgeInput { deliveryId?: string | null; status?: string | null; stockAcknowledgedAt?: string | Date | null }

/** "Stock not yet acknowledged": only for approved returns recorded at delivery that a manager has not yet acknowledged. */
export function showStockAckBadge(r: ReturnBadgeInput): boolean {
  return !!r.deliveryId && r.status === 'APPROVED' && !r.stockAcknowledgedAt
}

/** "Stock received": the delivery-linked approved return whose stock was acknowledged. */
export function showStockReceivedBadge(r: ReturnBadgeInput): boolean {
  return !!r.deliveryId && r.status === 'APPROVED' && !!r.stockAcknowledgedAt
}
