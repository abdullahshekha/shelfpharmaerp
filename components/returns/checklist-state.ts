// Pure state helpers for the return checklist (shared by the sales and purchase "New return" screens).

export interface ChecklistLine {
  id: string
  medicineName: string
  invoicedQty: number
  returnableQty: number
  /** Why the line cannot be returned (shown when returnableQty is 0). */
  blockedReason?: string
  /** Extra detail shown under the medicine name (e.g. batch number). */
  detail?: string
  /** Informational unit price (net sale price or purchase price). */
  unitPrice?: number
  /** Sales mode only: medicine id, used to load batches for the batch selector. */
  medicineId?: string
}

export interface ChecklistRow {
  checked: boolean
  qty: number
  reason: string
  batchId?: string
  restocked?: boolean
  /** ADMIN/MANAGER credit override per unit (sales mode, empty = server default). */
  unitPrice?: string
}

export type ChecklistValue = Record<string, ChecklistRow>

/** Whole number between 0 and returnable (NaN -> 0). */
export function clampQty(qty: number, returnable: number): number {
  const max = Math.max(0, Math.floor(Number.isFinite(returnable) ? returnable : 0))
  if (Number.isNaN(qty)) return 0
  return Math.min(max, Math.max(0, Math.floor(qty)))
}

/** Checked lines with qty > 0, in line order; reason trimmed and omitted when blank. */
export function checklistToItems(
  value: ChecklistValue,
  lines: Pick<ChecklistLine, 'id'>[],
): { id: string; qty: number; reason?: string }[] {
  const out: { id: string; qty: number; reason?: string }[] = []
  for (const line of lines) {
    const row = value[line.id]
    if (!row || !row.checked || !(row.qty > 0)) continue
    const reason = (row.reason ?? '').trim()
    out.push(reason ? { id: line.id, qty: row.qty, reason } : { id: line.id, qty: row.qty })
  }
  return out
}
