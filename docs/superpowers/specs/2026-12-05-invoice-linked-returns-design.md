# Invoice-linked Sales & Purchase Returns — Design

Date: 2026-12-05. Covers client feedback items 1, 4, 11, 12 (group B of 12). Groups A (UI polish), C (supplier drug licenses), D (bank accounts under 1010) are separate designs.

## Intent
Staff create returns today by searching the whole inventory. Returns must instead start from a real invoice, show only that invoice's lines as a checklist with a quantity box each, and be reachable in one step. Salesmen must be able to create sales returns, but on invoices older than 15 days the return waits for a manager.

## Goals
- A return can only contain lines of the chosen invoice; quantity capped at invoiced qty minus qty already returned against that invoice.
- One "New return" screen on each Returns page: pick invoice (search by invoice no. / customer / supplier), then tick lines and enter quantities. "Return" buttons on invoice list/detail open the same screen with the invoice preselected.
- The return form stands out when it opens (coloured header, scrolled into view).
- SALESMAN can create sales returns and see their own.
- A Salesman return is saved `PENDING_APPROVAL` when the invoice is > 15 days old (from `Invoice.invoiceDate`) **or the invoice belongs to another salesman's delivery** (own-delivery invoices ≤ 15 days are approved immediately): no stock, balance or ledger effect until an ADMIN/MANAGER approves it in the Approvals screen; reject leaves everything untouched.

## Non-goals / anti-goals
- No change to returns recorded through the delivery outcome flow (Phase 18) or their acknowledgement.
- No change to credit/ledger math (`SALES_RETURN`, `SUPPLIER_RETURN` builders), except skipping non-approved returns.
- Old standalone returns stay as they are (readable, counted in balances). Nothing is backfilled or re-linked.
- A pending return must never change stock, outstanding balance or the ledger.

## Approaches (chosen in conversation)
- Start point: **A** — one "New return" screen on the Returns page, plus Return buttons on invoices (rejected B: button on invoice only, still forces finding the invoice first).
- Approval: **A** — a status on `SalesReturn` (rejected B: separate approvals table, duplicates data).

## Design
**Schema (additive, nullable/defaulted; push to production per the safety checklist: row counts first, no backup needed for additive columns):**
- `SalesReturn`: `status String @default("APPROVED")` (`PENDING_APPROVAL | APPROVED | REJECTED`), `requestedById`, `reviewedById`, `reviewedAt`, `reviewNote`.
- `SalesReturnItem`: `orderItemId String?` (links a line to the invoice line; also removes the by-medicine ambiguity for new returns).
- `SupplierReturn`: `purchaseInvoiceId String?`; `SupplierReturnItem`: `purchaseInvoiceItemId String?`.
- Existing rows keep null links and APPROVED status.

**Sales returns:**
- New `GET /api/returns/eligible-invoices?q=&retailerId=` (ADMIN/MANAGER and SALESMAN can search every invoice; each row carries `ownDelivery`, true when the order's delivery driver is the caller) and `GET /api/returns/invoice/[orderId]` returning lines with `returnableQty`. SALESMAN has no access to `/api/orders`, so these are new routes.
- `POST /api/sales-returns` requires `orderId`; items reference `orderItemId`; server validates each line belongs to the order and qty <= returnable (invoiced qty − sum of non-rejected returns on that line), blocks CANCELLED orders and orders without an invoice. Unit price defaults to the order line's net unit price (not editable by SALESMAN).
- Status rule, server-side: role SALESMAN and (`now − invoiceDate > 15 days` or the order's delivery is not theirs) → `PENDING_APPROVAL`; else `APPROVED`. Admin/Manager always `APPROVED`.
- When `PENDING_APPROVAL`: no batch increment, no `syncSafe`. A Notification goes to ADMIN/MANAGER users.
- `POST /api/sales-returns/[id]/review { action: approve|reject, note }` (ADMIN/MANAGER): conditional claim `PENDING_APPROVAL → APPROVED/REJECTED` in one transaction (double click = one 200 + one 409); approve applies the restock increments and calls `syncSafe` after commit; reject changes nothing else. Notify the requester. Re-check returnable qty at approval time (409 if now exceeded).
- Balances: pending/rejected returns are excluded from `outstanding.ts` return credits, the Sale Returns report, aging credit and the accounting builder (builder must return no entries unless `status = APPROVED`).
- GET list: ADMIN/MANAGER all; SALESMAN only returns they requested. Status column + filter in the list; Approvals screen (`/settings/approvals`) gets a "Sales returns" section.

**Purchase returns:**
- `POST /api/suppliers/[id]/returns` requires `purchaseInvoiceId`; lines reference `purchaseInvoiceItemId`; batch = that line's `batchId` (fallback: the existing best-effort match); qty <= min(returnable on the line, batch `currentQty`); price = batch purchase price as today. No approval step.

**UI/navigation:**
- `/purchase/returns` and `/sales/returns` get a "New return" button opening `/purchase/returns/new` and the existing `/sales/returns/new`, both reworked into: invoice picker → checklist (checkbox + qty + reason per line, Select all) → submit. The invoice picker is keyboard-friendly (arrow keys + Enter).
- `?invoice=<id>` preselects the invoice; add "Return" buttons on `/orders/[id]`, `/invoices`, `/purchase-invoices/[id]` and remove the old in-supplier-page return form (`suppliers/[id]`).
- The new-return form panel has a highlighted header and scrolls into view on open.
- Nav: add `/sales/returns` for SALESMAN in `lib/nav.ts`.

## Tests
Unit: returnable-qty calculation, 15-day rule (boundary: exactly 15 days is approved), status rules by role. Integration QA (QA-prefixed rows, cleaned in `finally`, same safeguards as other QA scripts): over-return refused, pending has no stock/ledger effect, approve once, reject, salesman scoping.

## Calls I made (please check)
1. 15 days measured from `Invoice.invoiceDate`; exactly 15 days still auto-approves.
2. (Revised by the client) A salesman may return against any invoice; if it is not from his own delivery the return always needs manager approval.
3. A salesman cannot edit the credit unit price.
4. Salesman returns auto-approved (<= 15 days) restock immediately like a manager's.
5. Notifications reuse the existing `Notification` model with new types.

## Left to the builder
Exact component layout, wording, the picker's debounce, and the Approvals section's placement.
