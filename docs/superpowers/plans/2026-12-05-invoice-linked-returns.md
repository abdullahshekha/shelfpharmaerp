# Invoice-linked Returns Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Sales and purchase returns start from a real invoice (checklist of its lines, capped quantities); SALESMAN can create sales returns, and theirs on invoices older than 15 days wait for manager approval.

**Architecture:** Additive nullable/defaulted columns link returns to invoice lines; `SalesReturn.status` (`PENDING_APPROVAL | APPROVED | REJECTED`) gates every stock/balance/ledger effect. Pure rules live in `lib/returns/rules.ts` (unit-tested); routes enforce them server-side; one shared checklist UI serves both return screens.

**Tech Stack:** Next.js 14 App Router, TypeScript, Prisma (interactive `$transaction` only; array form is refused by the audited client), node:test via `npx tsx --test`.

**Spec:** `docs/superpowers/specs/2026-12-05-invoice-linked-returns-design.md`

## Global Constraints

- Production DB is shared, no staging: schema push is additive only; run row counts first (`SalesReturn`, `SalesReturnItem`, `SupplierReturn`, `SupplierReturnItem`); if `prisma db push` cannot reach the direct host, use `DIRECT_URL` pointed at the pooler session port `...pooler.supabase.com:5432`.
- Existing return rows keep null links and `status = 'APPROVED'`; nothing is backfilled.
- Salesman returns on an invoice whose delivery is not theirs (or has no delivery) always need approval, regardless of age.
- Approval threshold: invoice older than **15 days** from `Invoice.invoiceDate` (`now - invoiceDate > 15 * 86_400_000` ms). Exactly 15 days auto-approves.
- Pending/rejected returns: no stock change, no customer-balance credit, no ledger entry.
- Use `Decimal`/paisa-safe rounding (`Math.round(x*100)/100`) for money; Asia/Karachi for dates.
- Never `git push` (push deploys to production); commit locally on branch `invoice-linked-returns`. Commit messages end with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
- QA scripts write to the live DB: `QA `-prefixed records only, cleaned in `finally`, run against a dev server on :3100 started with `DELIVERY_TEST_SKIP_SYNC=1 PDC_TEST_SKIP_SYNC=1 AUDIT_ALLOW_PURGE=1`.
- New post-commit ledger syncs use `syncAfterCommit` from `lib/deliveries/sync.ts` (honours the QA skip switch), not bare `syncSafe`.

## Review Focus

1. Two simultaneous returns each within the returnable qty but together over it → second gets 409 (per-order advisory lock `SRET_ORDER:<orderId>`).
2. SALESMAN returning against another salesman's invoice, even a 1-day-old one → `PENDING_APPROVAL`, no stock/credit change.
2b. Approving a pending return after the order was cancelled or more was returned meanwhile → 409, status stays pending.
3. SALESMAN sends an inflated/edited `unitPrice` → ignored; credit uses the order line's net price.
4. Request lines that are zero, fractional, negative, duplicate the same `orderItemId`, or belong to another order → 400, nothing written.
5. Purchase return qty above the batch's remaining `currentQty` (stock already sold) → 400 with the batch's remaining qty in the message.

---

### Task 1: Pure return rules

**Files:**
- Create: `lib/returns/rules.ts`
- Test: `tests/returns/rules.test.ts`

**Interfaces:**
- Produces:
  - `export const APPROVAL_AGE_DAYS = 15`
  - `export function returnableQty(invoicedQty: number, alreadyReturned: number[]): number` → `max(0, invoicedQty − sum)`
  - `export function salesReturnStatus(role: string, invoiceDate: Date, ownDelivery: boolean, now?: Date): 'APPROVED' | 'PENDING_APPROVAL'` (`SALESMAN` and (age strictly > 15 days or `!ownDelivery`) → pending; every other role → approved)
  - `export function validateReturnLines(lines: { id: string; qty: number }[], returnable: Map<string, number>): string | null` → error message or null (rejects non-integer, ≤ 0, duplicate id, unknown id, qty above returnable)

- [ ] **Step 1: Write failing tests** in `tests/returns/rules.test.ts`: `returnableQty(10,[3,2])===5`, `returnableQty(5,[7])===0`; `salesReturnStatus('SALESMAN', daysAgo(15), true)==='APPROVED'`, 15 days + 1 ms old with `true` → `'PENDING_APPROVAL'`, 1 day old with `ownDelivery=false` → `'PENDING_APPROVAL'`, `'ADMIN'`/`'MANAGER'` at 400 days → `'APPROVED'`; `validateReturnLines` returns non-null for qty `0`, `1.5`, `-1`, duplicate id, unknown id, qty over limit, and `null` for a valid set.
- [ ] **Step 2: Run** `npx tsx --test tests/returns/rules.test.ts` — expect FAIL (module missing).
- [ ] **Step 3: Implement** the three functions above in `lib/returns/rules.ts` (no imports from Prisma; keep Edge/unit-test friendly).
- [ ] **Step 4: Run** the same command — expect PASS.
- [ ] **Step 5: Commit** (`feat(returns): pure return rules`).

---

### Task 2: Additive schema push

**Files:**
- Modify: `prisma/schema.prisma` (models `SalesReturn` ~597, `SalesReturnItem` ~617, `SupplierReturn` ~45, `SupplierReturnItem` ~59)

**Interfaces:**
- Produces fields: `SalesReturn.status String @default("APPROVED")`, `requestedById String?`, `reviewedById String?`, `reviewedAt DateTime?`, `reviewNote String?`, plus `@@index([status])`; `SalesReturnItem.orderItemId String?`; `SupplierReturn.purchaseInvoiceId String?` (+`@@index`); `SupplierReturnItem.purchaseInvoiceItemId String?` (+`@@index`). No relations required (plain string ids, like `orderId`/`deliveryId` today).

- [ ] **Step 1: Row counts** with a small `node` + `pg` + `dotenv` script (scratchpad dir) for the four tables; record them.
- [ ] **Step 2: Edit schema** with the fields above.
- [ ] **Step 3: Run** `npx prisma db push` (additive, no `--accept-data-loss`), then `npx prisma generate`.
- [ ] **Step 4: Verify** with a query that `SalesReturn` counts are unchanged and `SELECT DISTINCT status FROM "SalesReturn"` returns only `APPROVED`; `npx tsc --noEmit` passes.
- [ ] **Step 5: Commit** (`feat(returns): additive schema for invoice-linked returns`).

---

### Task 3: Exclude non-approved sales returns from every balance and the ledger

**Files:**
- Modify: `lib/utils/outstanding.ts:58`, `lib/accounting/parties.ts:60`, `app/api/reports/aging/route.ts:56`, `app/api/reports/sale-returns/route.ts:15`, `lib/accounting/sync.ts` (`SALES_RETURN` case ~104 returns `null` unless `r.status === 'APPROVED'`; `findIds`/where for `SALES_RETURN` ~365/382 add `status: 'APPROVED'`)
- Test: `tests/returns/exclusion.test.ts`

**Interfaces:**
- Consumes: `SalesReturn.status` (Task 2).
- Produces: every aggregate/groupBy/findMany over `salesReturn` above filters `status: 'APPROVED'`.

- [ ] **Step 1: Write failing test**: `loadReceivableOutstanding` with a stub `db` whose `salesReturn.aggregate` records its args — assert `args.where.status === 'APPROVED'` (stub pattern is already supported by the `InvoiceDb` interface). Add a second assertion that the `SALES_RETURN` sync `where` for rebuild (export a tiny `salesReturnRebuildWhere(from: Date)` from `lib/accounting/sync.ts` if not already testable) contains `status: 'APPROVED'`.
- [ ] **Step 2: Run** `npx tsx --test tests/returns/exclusion.test.ts` — FAIL.
- [ ] **Step 3: Apply the filter** at each listed site (grep `salesReturn\.` across `lib` and `app` again to catch any site not listed, including dashboard stats and the customer/order pages that include `salesReturns`; delivery-linked returns are already `APPROVED` by default).
- [ ] **Step 4: Run** the new test plus `npx tsx --test tests/accounting/*.test.ts` — PASS.
- [ ] **Step 5: Commit** (`fix(returns): ignore pending/rejected returns in balances and ledger`).

---

### Task 4: Eligible-invoice lookup (sales + purchase)

**Files:**
- Create: `lib/returns/sales-lines.ts`, `lib/returns/purchase-lines.ts`, `app/api/returns/sales/invoices/route.ts`, `app/api/returns/sales/invoices/[orderId]/route.ts`, `app/api/returns/purchase/invoices/route.ts`, `app/api/returns/purchase/invoices/[id]/route.ts`
- Test: `tests/returns/lines.test.ts` (pure helpers only)

**Interfaces:**
- Produces (pure, in `sales-lines.ts`): `export function salesReturnedByLine(lines: {id: string; medicineId: string}[], returnItems: {orderItemId: string | null; medicineId: string; quantity: number; status: string}[]): Map<string, number>` — a return item counts toward a line when `orderItemId === line.id`, or when `orderItemId` is null and `medicineId` matches (legacy delivery-linked returns); `REJECTED` items are ignored; `PENDING_APPROVAL` counts.
- Produces (pure, in `purchase-lines.ts`): `export function purchaseReturnedByLine(returnItems: {purchaseInvoiceItemId: string | null; quantity: number}[]): Map<string, number>`.
- Routes:
  - `GET /api/returns/sales/invoices?q=` → `{ data: { orderId, invoiceNumber, invoiceDate, retailerName, total }[] }`, max 20, search by invoice number / customer name (case-insensitive); excludes CANCELLED orders and orders without an invoice. ADMIN/MANAGER/SALESMAN: all; each row also has `ownDelivery: boolean` (`delivery.driverId === user.id`); any other role 403.
  - `GET /api/returns/sales/invoices/[orderId]` → `{ data: { order header, lines: { orderItemId, medicineId, medicineName, invoicedQty, returnableQty, netUnitPrice }[] } }` with the same roles; the response header includes `ownDelivery`.
  - `GET /api/returns/purchase/invoices?q=&supplierId=` (roles ADMIN/MANAGER/ACCOUNTANT) and `GET /api/returns/purchase/invoices/[id]` → lines `{ purchaseInvoiceItemId, medicineId, medicineName, batchId, batchNumber, invoicedQty (quantity + bonusQuantity), returnableQty = min(invoiced − returned, batch.currentQty), purchasePrice }`; a line whose batch cannot be resolved (null `batchId` and no `(medicineId, batchNumber, expiryDate)` match) is returned with `returnableQty: 0` and `blockedReason: 'Stock batch not found'`.
  - `netUnitPrice = round2(unitPrice * (1 − offerPercent/100))`.

- [ ] **Step 1: Write failing tests** for both pure helpers: legacy null-`orderItemId` item matches by medicine; `REJECTED` ignored; `PENDING_APPROVAL` counted; purchase map sums per line id and skips null ids.
- [ ] **Step 2: Run** `npx tsx --test tests/returns/lines.test.ts` — FAIL.
- [ ] **Step 3: Implement** the helpers and the four routes (use `getUserFromRequest`; reuse `returnableQty` from Task 1).
- [ ] **Step 4: Run** the unit test (PASS) and `npx tsc --noEmit`.
- [ ] **Step 5: Commit** (`feat(returns): eligible-invoice lookup endpoints`).

---

### Task 5: Sales return create / list / review (server)

**Files:**
- Modify: `app/api/sales-returns/route.ts` (POST and GET rewritten; `ALLOWED_ROLES` becomes `['ADMIN','MANAGER','SALESMAN']`)
- Create: `app/api/sales-returns/[id]/review/route.ts`, `lib/returns/sales-return-service.ts`
- Modify: wherever the Notification bell maps `type` to an icon/label (grep `DELETE_APPROVAL_REQUEST` in `components` and `app`) to add the three new types.
- Test: `tests/returns/service.test.ts` (pure parts), integration in Task 9

**Interfaces:**
- Consumes: `salesReturnStatus`, `validateReturnLines` (Task 1), `salesReturnedByLine` (Task 4), `syncAfterCommit` from `lib/deliveries/sync.ts`.
- Produces in `sales-return-service.ts`:
  - `export async function createSalesReturn(input: { orderId: string; items: { orderItemId: string; quantity: number; batchId?: string | null; restocked?: boolean; reason?: string; unitPrice?: number }[]; notes?: string; returnDate?: string }, actor: { id: string; role: string; name: string }): Promise<{ id: string; status: string }>` — throws an error carrying `{ status: number, message }` (reuse `AccountingError` if it fits, otherwise a local `ReturnError`).
  - `export async function reviewSalesReturn(id: string, action: 'approve' | 'reject', note: string | undefined, actor: { id: string; role: string; name: string }): Promise<{ status: string }>`
- Routes: `POST /api/sales-returns` body `{ orderId, items, notes?, returnDate? }` (replaces `retailerId`; legacy standalone creation is no longer accepted). `POST /api/sales-returns/[id]/review` body `{ action, note? }`, ADMIN/MANAGER only. `GET /api/sales-returns` unchanged shape plus `status` on each row and a `status` query filter; SALESMAN sees only rows with `requestedById = user.id`.
- Behaviour of `createSalesReturn` (single interactive transaction): take advisory lock `SRET_ORDER:<orderId>`; load order + invoice + lines; refuse CANCELLED/no invoice (409/400); recompute returnable qty from DB inside the lock; `validateReturnLines` → 400; derive `retailerId` from the order (never from the client); unit price = line `netUnitPrice`, and `unitPrice` from the client is honoured only for ADMIN/MANAGER; credit total capped so total returns of the order never exceed `Invoice.totalAmount`; status from `salesReturnStatus(actor.role, invoice.invoiceDate, order.delivery?.driverId === actor.id)`; create the return with `orderId`, `requestedById`, items with `orderItemId`. Only when `APPROVED`: increment `currentQty` on each restocked batch. After commit: if `APPROVED`, `syncAfterCommit([['SALES_RETURN', id]])`; if `PENDING_APPROVAL`, create a `Notification` (type `SALES_RETURN_APPROVAL_REQUEST`, `referenceId` = return id) for every active ADMIN/MANAGER employee.
- Behaviour of `reviewSalesReturn`: ADMIN/MANAGER only (else 403); one transaction under the same advisory lock; claim with `updateMany where { id, status: 'PENDING_APPROVAL' } → APPROVED|REJECTED` (count 0 → 409); on approve re-run returnable validation excluding this return's own items (409 if exceeded or order cancelled) and apply batch increments for restocked lines, then post-commit `syncAfterCommit`; on reject nothing else changes. Notify the requester (`SALES_RETURN_APPROVED` / `SALES_RETURN_REJECTED`).

- [ ] **Step 1: Write failing tests** for the pure helper `capCredit(lines: { lineTotal: number }[], invoiceTotal: number, earlierReturns: number): number[]` exported from `sales-return-service.ts` (never lets cumulative credit exceed the invoice total; trims the last lines first) — three cases: under cap unchanged, over cap trimmed, already-at-cap → all zero.
- [ ] **Step 2: Run** `npx tsx --test tests/returns/service.test.ts` — FAIL.
- [ ] **Step 3: Implement** `capCredit`, `createSalesReturn`, `reviewSalesReturn`, rewrite the route handlers as thin wrappers, add the review route and the notification type mapping. Use interactive `prisma.$transaction(async tx => …)` only; take the lock with `tx.$executeRaw` + `pg_advisory_xact_lock(hashtext(...))` like `PDC_PARTY` does (copy that call's form from `lib/pdc/clear.ts`).
- [ ] **Step 4: Run** the unit test (PASS) and `npx tsc --noEmit`.
- [ ] **Step 5: Commit** (`feat(returns): invoice-linked sales returns with manager approval`).

---

### Task 6: Purchase return create (server)

**Files:**
- Modify: `app/api/suppliers/[id]/returns/route.ts` (POST)
- Test: `tests/returns/purchase.test.ts` (pure cap helper)

**Interfaces:**
- Consumes: `validateReturnLines`, `purchaseReturnedByLine`, `syncAfterCommit`.
- Produces: `POST /api/suppliers/[id]/returns` body `{ purchaseInvoiceId, items: { purchaseInvoiceItemId, quantity, reason? }[], notes?, returnDate? }`; roles ADMIN/MANAGER/ACCOUNTANT (add `getUserFromRequest` check, 403 otherwise). Rejects a `purchaseInvoiceId` whose `supplierId` differs from `[id]`. Inside one interactive transaction: lock `PRET_INVOICE:<invoiceId>`, resolve each line's batch (stored `batchId`, else best-effort match), `batchLimit = batch.currentQty`, error `400 "Only N left in batch X; cannot return M"` if above; sets `SupplierReturn.purchaseInvoiceId` and each item's `purchaseInvoiceItemId`; price = `batch.purchasePrice`; decrements batches in the same transaction; post-commit `syncAfterCommit([['SUPPLIER_RETURN', id]])`. Legacy body without `purchaseInvoiceId` → 400.

- [ ] **Step 1: Write failing test** for pure `purchaseLineLimit(invoiced: number, alreadyReturned: number, batchCurrentQty: number): number` (`min(max(0, invoiced − returned), batchCurrentQty)`), exported from `lib/returns/purchase-lines.ts`: cases 10/3/50→7, 10/3/4→4, 10/12/50→0.
- [ ] **Step 2: Run** `npx tsx --test tests/returns/purchase.test.ts` — FAIL.
- [ ] **Step 3: Implement** `purchaseLineLimit` and the reworked POST; keep `GET` unchanged.
- [ ] **Step 4: Run** the test (PASS) and `npx tsc --noEmit`.
- [ ] **Step 5: Commit** (`feat(returns): invoice-linked purchase returns`).

---

### Task 7: Shared checklist UI and the two "New return" screens

**Files:**
- Create: `components/returns/InvoicePicker.tsx`, `components/returns/ReturnChecklist.tsx`, `app/(erp)/purchase/returns/new/page.tsx`
- Modify: `app/(erp)/sales/returns/new/page.tsx` (rewritten around the same components)
- Test: `tests/returns/checklist-state.test.ts` (pure reducer)

**Interfaces:**
- Produces:
  - `InvoicePicker` props `{ fetchUrl: (q: string) => string; render: (row) => ReactNode; onPick: (row) => void; autoFocus?: boolean }` — debounced search; ArrowUp/ArrowDown move the highlighted row, Enter picks it, Escape closes; highlighted row scrolls into view.
  - `ReturnChecklist` props `{ lines: ChecklistLine[]; value: Record<string, { checked: boolean; qty: number; reason: string; batchId?: string; restocked?: boolean }>; onChange: (next) => void; priceEditable: boolean; mode: 'sales' | 'purchase' }`. A ticked line focuses its qty input; Select all; qty clamped to `returnableQty`; lines with `returnableQty === 0` are disabled and show `blockedReason` or "Fully returned".
  - Pure `export function checklistToItems(value, lines): { id: string; qty: number; reason?: string }[]` in `components/returns/checklist-state.ts` (only checked lines with qty > 0).
  - Both pages: a header card with a coloured accent bar (`border-l-4 border-blue-600 bg-blue-50`) and `scrollIntoView({ behavior: 'smooth', block: 'start' })` on mount; `?invoice=<id>` skips the picker; submit posts to Task 5 / Task 6 routes; a sales return created as pending shows a toast "Sent to a manager for approval".
  - Sales page shows a per-line batch selector (from existing `GET /api/inventory/[id]` batches, defaulting to the earliest-expiring in-stock batch) and a "Not restocked" toggle; the price input is hidden unless `priceEditable` (ADMIN/MANAGER).

- [ ] **Step 1: Write failing test** for `checklistToItems` (unchecked and zero-qty lines dropped; reason trimmed; order preserved).
- [ ] **Step 2: Run** `npx tsx --test tests/returns/checklist-state.test.ts` — FAIL.
- [ ] **Step 3: Implement** the state helper, the two components, and both pages.
- [ ] **Step 4: Run** the test (PASS), `npx tsc --noEmit`, `npx next build`.
- [ ] **Step 5: Browser check** (Chrome tools, signed in as ADMIN locally): open both screens, pick an invoice with the keyboard only, confirm only that invoice's lines appear, over-quantity is clamped, header stands out. Record what was and was not checked.
- [ ] **Step 6: Commit** (`feat(returns): checklist screens for sales and purchase returns`).

---

### Task 8: Entry points, lists, nav, approvals

**Files:**
- Modify: `lib/nav.ts` (the `/sales/returns` tab roles → `['ADMIN','MANAGER','SALESMAN']`), `app/(erp)/purchase/returns/page.tsx`, `app/(erp)/sales/returns/page.tsx`, `app/(erp)/orders/[id]/page.tsx`, `app/(erp)/invoices/page.tsx`, `app/(erp)/purchase-invoices/[id]/page.tsx`, `app/(erp)/suppliers/[id]/page.tsx` (remove the old return form state/handlers at ~174-321 and the button at ~420, replace with a link to `/purchase/returns/new?supplier=…`), `app/(erp)/settings/approvals/page.tsx`
- Test: `tests/returns/nav.test.ts`

**Interfaces:**
- Consumes: Task 5 review route, Task 7 pages.
- Produces: "New return" buttons on both Returns list pages → `/sales/returns/new` / `/purchase/returns/new`; "Return" buttons (hidden for roles that cannot return) on the sales invoice detail/list rows → `/sales/returns/new?invoice=<orderId>` and on the purchase invoice detail → `/purchase/returns/new?invoice=<id>`; Sales Returns list shows a Status badge (Approved / Pending approval / Rejected) and a status filter; the Approvals page gets a "Sales returns pending" section (ADMIN/MANAGER) listing pending returns (return no., customer, invoice no., requester, age, total, lines) with Approve / Reject (+ optional note) buttons calling `POST /api/sales-returns/[id]/review`, showing 409 messages as toasts.

- [ ] **Step 1: Write failing test** in `tests/returns/nav.test.ts` using `lib/nav` helpers already used by `tests/deliveries/nav-scope.test.ts`: SALESMAN sees the `/sales/returns` tab; DRIVER, TEAM_LEAD, SALES_REP and ACCOUNTANT do not.
- [ ] **Step 2: Run** `npx tsx --test tests/returns/nav.test.ts` — FAIL.
- [ ] **Step 3: Implement** the nav change, buttons, list status column/filter, removal of the supplier-page return form, and the Approvals section.
- [ ] **Step 4: Run** the test (PASS), `npx tsc --noEmit`, `npx next build`.
- [ ] **Step 5: Browser check** the flows: Purchase Returns tab → New return in one click; Return button on an invoice preselects it; as MANAGER approve and reject a pending return (create one via the QA script in Task 9 first).
- [ ] **Step 6: Commit** (`feat(returns): entry points, status list, approvals section, salesman nav`).

---

### Task 9: Integration QA and docs

**Files:**
- Create: `tests/returns/qa-returns.ts`
- Modify: `CLAUDE.md` (new "Phase 19 — Invoice-linked returns" section, update the Role-Based Access SALESMAN row and the Sales Returns/Supplier Return notes)

**Interfaces:**
- Consumes: helpers in `tests/deliveries/qa-flow-helpers.ts` (`requireLedgerSyncOff`, QA assignee creation, assign/outcome wrappers) and the preflight pattern from `tests/deliveries/qa-deliveries.ts`.

- [ ] **Step 1: Write `qa-returns.ts`** following the `qa-deliveries.ts` preflight/cleanup conventions (`QA RET ...` customer, supplier, medicine, batches, orders, employees; cleanup + AuditLog rows removed in `finally`; prints `Leftover QA rows`, must be 0). Checks: over-return refused (sales and purchase); two parallel returns that together exceed → one 201 + one 409; SALESMAN on a ≤ 15-day own-delivery invoice → APPROVED with stock incremented once; SALESMAN on an invoice back-dated 16 days → `PENDING_APPROVAL` with no stock/credit change and `GET /api/retailers/[id]` outstanding unchanged; SALESMAN forged `unitPrice` ignored; SALESMAN on another salesman's recent invoice → 201 with `PENDING_APPROVAL` and no stock/credit change; approve once (second approve 409), stock incremented once; reject leaves stock/credit unchanged; approve after the order was cancelled → 409; purchase return above batch `currentQty` → 400; a manager's return unaffected by the 15-day rule.
- [ ] **Step 2: Run** unit suites `npx tsx --test tests/returns/*.test.ts tests/accounting/*.test.ts tests/deliveries/*.test.ts` — all PASS.
- [ ] **Step 3: Start the dev server** on :3100 with the three QA env switches and run `AUDIT_ALLOW_PURGE=1 npx tsx tests/returns/qa-returns.ts` — expect all checks pass and `Leftover QA rows: 0`.
- [ ] **Step 4: Update CLAUDE.md** as listed, including the known limits: legacy returns are unlinked; sales tax is not reversed on returns (existing); pending returns reserve returnable qty.
- [ ] **Step 5: Commit** (`test(returns): live QA; docs: phase 19`). Do not push; tell the owner it is ready for review/merge.
