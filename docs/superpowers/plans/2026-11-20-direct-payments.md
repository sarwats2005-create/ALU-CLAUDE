# Direct Payments Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An owner-only "Direct payments" page that records customer → supplier and supplier → customer payments as one `DIR` document changing both party balances and no vault, with plain-language history everywhere it appears.

**Architecture:** New `TxnKind` `DIRECT_PAYMENT` stored as one `Txn` with both `customerId` and `beneficiaryId`, a `direction`, and two balance snapshots; it writes two `PartyEntry` rows and no `VaultEntry`. One server module (`direct-payments.ts`) owns the rules; one pure text module builds every sentence (page, pop-up, statements, print) so wording never drifts.

**Tech Stack:** Next.js 15 (App Router), React 19, Prisma + PostgreSQL, Tailwind v4, end-to-end flow tests in `tests/*.mjs` run with `node` against a running server.

**Spec:** `docs/superpowers/specs/2026-11-20-direct-payments-design.md`

## Global Constraints

- Owner only: every endpoint `route({ owner: true, … })`; the page `guardPage('vault', { owner: true })`; staff never see the nav entry.
- Number prefix `DIR` (e.g. `DIR-00001`); kind label "Direct payment" / "پارەدانی ڕاستەوخۆ".
- Limit: customer → supplier needs C > 0 and B > 0, `amountUsd ≤ min(C, B)`; supplier → customer needs C < 0 and B < 0, `amountUsd ≤ min(−C, −B)`; C and B exclude this document's own entries; compare after `round2`.
- PartyEntry signs: customer → supplier: customer −amountUsd, supplier −amountUsd. Supplier → customer: customer +amountUsd, supplier +amountUsd.
- No `VaultEntry`, no dues, `vault = null`, `vaultAmount = 0`. Rate = `currentRate(tx)` on create, kept on edit.
- Every user-facing string in `src/lib/i18n/dict.ts` with English + Kurdish (Sorani); history says "Your vaults: not touched".
- Rule change → `src/lib/about.ts` section + `ABOUT_CHANGELOG` entry (EN + Sorani) → `npm run rules:sync`.
- Never run flow tests against Neon. Tests run against the local DB (`localhost:54339`, see `.env` in the worktree; the shell's own `DATABASE_URL` points at Neon and must be overridden).

## Review Focus

1. **Statement double-counting** — `statementRows` sums *all* `PartyEntry` of a txn; a DIR has two, so each statement would show 2× the effect. Expected: each party's statement shows only its own entry. (Task 3 test.)
2. **Editing up to the maximum** — editing a DIR to exactly its current max must pass because its own entries are excluded from C and B. (Task 2 test.)
3. **IQD that converts to exactly the max** — accepted, not rejected by a cent. (Task 2 test.)
4. **Delete after later activity** — deleting restores both balances exactly by the document's amount, even if other payments happened since. (Task 2 test.)
5. **Wrong-way or empty balances** — choosing "customer pays supplier" when the customer owes nothing (or the supplier is owed nothing) returns 422 with a plain message naming the reason, never a 500. (Task 2 test.)

---

### Task 1: Data model and the new kind

**Files:**
- Modify: `prisma/schema.prisma` (enum `TxnKind`; model `Txn` after `time`)
- Create: `prisma/migrations/20261120090000_direct_payments/migration.sql`
- Modify: `src/lib/kinds.ts`, `src/lib/server/ledger.ts` (`COUNTER_FOR`), every other `Record<TxnKind, …>` / `Record<Kind, …>` map the compiler flags (`src/lib/server/txns.ts`, `src/lib/server/q/sql.ts`, `src/lib/server/scope.ts`, …), `src/lib/i18n/dict.ts`

**Interfaces:**
- Produces: `TxnKind.DIRECT_PAYMENT`; `Txn.direction: string | null` (`'CUSTOMER_TO_SUPPLIER' | 'SUPPLIER_TO_CUSTOMER'`), `Txn.custBalBeforeUsd: Decimal | null`, `Txn.benBalBeforeUsd: Decimal | null`; `COUNTER_FOR.DIRECT_PAYMENT = 'DIR'`; `KIND_PAGE.DIRECT_PAYMENT = 'vault'`; dict key `kind.DIRECT_PAYMENT`; `export type DirectDirection = 'CUSTOMER_TO_SUPPLIER' | 'SUPPLIER_TO_CUSTOMER'` in `src/lib/kinds.ts`.

- [ ] **Step 1:** Add the enum value and three nullable columns: `direction String? @db.VarChar(24)`, `custBalBeforeUsd Decimal? @db.Decimal(18, 2)`, `benBalBeforeUsd Decimal? @db.Decimal(18, 2)` (doc comments in the schema's style).
- [ ] **Step 2:** Write the migration: `ALTER TYPE "TxnKind" ADD VALUE 'DIRECT_PAYMENT';` plus `ALTER TABLE "Txn" ADD COLUMN …` for the three columns. Additive only.
- [ ] **Step 3:** Run `DATABASE_URL=<local> npx prisma migrate deploy && npx prisma generate`. Expected: "All migrations have been successfully applied."
- [ ] **Step 4:** Add the kind to `kinds.ts` (`Kind`, `KINDS`, `KIND_PAGE`), `COUNTER_FOR` (`'DIR'`), the dict label, and every map `npx tsc --noEmit -p .` reports. Direct payments carry no stock and no vault: map them like `CUSTOMER_PAYMENT` minus vault effects wherever a map asks "what does this kind touch".
- [ ] **Step 5:** Run `npx tsc --noEmit -p .`. Expected: no errors.
- [ ] **Step 6:** Commit `feat(direct-payments): DIRECT_PAYMENT kind, direction and balance snapshots`.

### Task 2: Server rules and API

**Files:**
- Create: `src/lib/server/direct-payments.ts`
- Create: `src/app/api/direct-payments/route.ts` (GET list, POST create), `src/app/api/direct-payments/[id]/route.ts` (PUT edit), `src/app/api/direct-payments/limit/route.ts` (GET)
- Modify: the delete path behind `src/app/api/txns/[id]/route.ts` — refuse `DIRECT_PAYMENT` for non-owners (403)
- Test: `tests/direct-payments-flows.mjs`

**Interfaces:**
- Consumes: Task 1 columns/kind; `customerBalance`, `beneficiaryBalance`, `partyMove`, `reverseEffects`, `nextNumber` (`ledger.ts`); `lockParties`, `loadForEdit`, `snapshotTxn`, `stamp`, `currentRate` (`txns.ts` — export `lockParties`, `loadForEdit`, `stamp` if not already exported).
- Produces:
  - `type DirectPaymentInput = { direction?: string; customerId?: string; beneficiaryId?: string; date?: string; amount?: string; currency?: string; notes?: string }`
  - `saveDirectPayment(input: DirectPaymentInput, actor: Actor, editId?: string): Promise<{ id: string; number: string }>`
  - `directLimit(customerId: string, beneficiaryId: string, direction: DirectDirection, excludeTxnId?: string): Promise<{ customerUsd: string; beneficiaryUsd: string; maxUsd: string; reason: null | 'customerOwesNothing' | 'youOweNothing' | 'customerNoCredit' | 'supplierNoAdvance' }>` — balances exclude `excludeTxnId`'s entries.
  - `listDirectPayments(p: { q?: string; from?: string; to?: string; size: number; offset: number; dir: 'asc' | 'desc' }): Promise<{ total: number; rows: DirectPaymentRow[] }>` with `DirectPaymentRow = { id, number, date, direction, customerId, customerName, beneficiaryId, beneficiaryName, currency, amount, amountUsd, rate, custBalBeforeUsd, benBalBeforeUsd, notes, createdByName, createdAt }` (strings for money).
  - Error codes (dict keys, EN + Sorani): `dp.needCustomer`, `dp.needSupplier`, `dp.customerOwesNothing`, `dp.youOweNothing`, `dp.customerNoCredit`, `dp.supplierNoAdvance`, `dp.tooHigh` (with `{ max }`, e.g. "At most {max} — the most both balances allow.").

- [ ] **Step 1: Write the failing flow test** `tests/direct-payments-flows.mjs` (copy the `check` / `call` helpers and env vars from `tests/dues-flows.mjs`). Setup: one supplier owed 2,000 (credit purchase `state: 'FINISHED'`, `kg: '1000'`, `unitPrice: '2'`, `cashPaid: '0'`), one customer owing 1,500 (credit sale 500 kg × 3, `cashPaid: '0'`); a second customer with 300 credit (`CUSTOMER_PAYMENT` 300 with no debt) and a second supplier holding 500 advance (`BENEFICIARY_PAYMENT` 500 with no debt). Record USD vault cash at start via `GET /api/vault/dues?vault=USD` → `cash.USD`. Checks:
  - `limit` C→S returns `maxUsd: '1500'`; POST 1,500.01 → 422 `fieldErrors.amount`; POST 600 → 200, number matches `/^DIR-\d{5}$/`.
  - customer balance `'900'`, supplier balance `'1400'` (`GET /api/customers/:id` / `/api/beneficiaries/:id` → `cards.balance`); USD vault cash unchanged.
  - `GET /api/txns/:id` returns `custBalBeforeUsd: '1500'`, `benBalBeforeUsd: '2000'`, `direction: 'CUSTOMER_TO_SUPPLIER'`.
  - Review Focus 2: PUT the same doc to amount `'1500'` → 200; balances `'0'` / `'500'`.
  - Review Focus 3: a fresh pair, IQD amount equal to `maxUsd × rate` → 200.
  - Review Focus 5: C→S with the credit customer → 422 `dp.customerOwesNothing`; S→C with the owed supplier → 422 `dp.supplierNoAdvance`; missing supplier → 422 `dp.needSupplier`.
  - S→C: credit customer + advance supplier, 300 → 200; balances `'0'` and `'-200'`.
  - Review Focus 4: record a normal `CUSTOMER_PAYMENT` 100 for customer 1, then DELETE the first DIR → customer balance rises by exactly 1,500 and supplier by 1,500 relative to just before the delete.
  - Staff: a staff user (create via the users API as in `api-flows.mjs`) gets 403 on GET/POST `/api/direct-payments`.
- [ ] **Step 2:** Run `BASE=http://localhost:3001 OWNER_EMAIL=… OWNER_PASSWORD=… node tests/direct-payments-flows.mjs`. Expected: FAIL (404 on `/api/direct-payments`).
- [ ] **Step 3:** Implement `direct-payments.ts`. Inside `withTx`: `lockParties` both; load `old` with `loadForEdit(tx, editId, ['DIRECT_PAYMENT'], actor)` on edit, then `reverseEffects(old)` *before* reading balances (that is how C and B exclude its own entries); compute C, B; enforce the Global Constraints limit; store snapshots C and B; `partyMove` twice with the signs from Global Constraints; audit with `module: 'vault'`; no `notifyOwner`. Editing may change amount, currency, date, notes, direction and parties (all re-validated).
- [ ] **Step 4:** Implement the three routes (all `owner: true`) and the non-owner refusal on delete.
- [ ] **Step 5:** Run the flow test. Expected: every line PASS.
- [ ] **Step 6:** Commit `feat(direct-payments): server rules, API and flow tests`.

### Task 3: Statements and plain-language text

**Files:**
- Create: `src/lib/direct-payment-text.ts` (pure, shared by server and client)
- Create: `tests/direct-payment-text.test.ts` (run with `npx tsx`)
- Modify: `src/lib/server/q/parties.ts` (`statementRows`), `src/lib/server/q/history.ts` (`txnDetail` returns the new fields + counterpart names)
- Modify: `tests/direct-payments-flows.mjs` (statement checks)

**Interfaces:**
- Produces: `describeDirectPayment(d: { direction: DirectDirection; customerName: string; beneficiaryName: string; currency: 'USD' | 'IQD'; amount: string; amountUsd: string; rate: string; custBalBeforeUsd: string; benBalBeforeUsd: string }, t: TFn): { headline: string; lines: { label: string; before: string; after: string }[]; vaults: string; amountText: string }` and `statementText(side: 'customer' | 'supplier', d: same, t: TFn): string`. `TFn` is the app's translate signature (`t(key, vars)`).

- [ ] **Step 1: Write the failing test** `tests/direct-payment-text.test.ts` with `node:assert` and an English `t`: C→S 5,000 from before 10,000 / 8,000 → headline `"Customer Ahmad paid Supplier Karwan directly"`, lines `"What Ahmad owes you" 10,000 → 5,000` and `"What you owe Karwan" 8,000 → 3,000`, vaults `"Your vaults: not touched"`; S→C 3,000 from −3,000 / −5,000 → `"Supplier Karwan paid Customer Ahmad for you"`, `"Ahmad's credit with you" 3,000 → 0`, `"Karwan's advance from you" 5,000 → 2,000`; IQD amountText `"IQD 7,425,000 (= $5,000 at 1,485)"`; `statementText('customer', C→S)` = `"Paid Supplier Karwan for you"`, `('supplier', C→S)` = `"Received from Customer Ahmad on our behalf"`, `('customer', S→C)` = `"Received from Supplier Karwan for your credit"`, `('supplier', S→C)` = `"Paid Customer Ahmad from our advance"`.
- [ ] **Step 2:** Run `npx tsx tests/direct-payment-text.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3:** Implement `direct-payment-text.ts` with dict keys `dp.head.c2s`, `dp.head.s2c`, `dp.line.custOwes`, `dp.line.youOwe`, `dp.line.custCredit`, `dp.line.supAdvance`, `dp.vaults`, `dp.iqdAmount`, `dp.stmt.c2s.customer`, `dp.stmt.c2s.supplier`, `dp.stmt.s2c.customer`, `dp.stmt.s2c.supplier` (EN + Sorani). Before/after use absolute values (credit/advance shown positive); after = before − amountUsd (C→S) or before + amountUsd (S→C).
- [ ] **Step 4:** Run it. Expected: PASS.
- [ ] **Step 5:** Fix `statementRows`: the `PartyEntry` subquery filters by the same party column (`WHERE ${fk} = ${id}`) so a DIR contributes only that party's entry (Review Focus 1); for `DIRECT_PAYMENT` rows return `details` = `statementText(side, …)` with the counterpart's name. Extend `txnDetail` with `direction`, `custBalBeforeUsd`, `benBalBeforeUsd`, customer and beneficiary names.
- [ ] **Step 6:** Add flow checks: customer statement row for the DIR has `effectUsd: '-600'` (not `-1200`) and supplier statement `effectUsd: '-600'`; running balances match `cards.balance`. Run both tests. Expected: PASS.
- [ ] **Step 7:** Commit `feat(direct-payments): plain-language text and correct statements`.

### Task 4: The Direct payments page

**Files:**
- Create: `src/app/(app)/direct-payments/page.tsx` (`guardPage('vault', { owner: true })`), `src/app/(app)/direct-payments/DirectPaymentsView.tsx`, `src/app/(app)/direct-payments/DirectPaymentForm.tsx`, `src/components/AmountBox.tsx` (moved out of `ExpenseForm.tsx`)
- Modify: `src/app/(app)/expenses/ExpenseForm.tsx` (import `AmountBox`), `src/components/shell/nav-config.ts` (`NavLeaf.ownerOnly?: boolean`; child `{ id: 'vault-direct', href: '/direct-payments', label: 'nav.directPayments', page: 'vault', ownerOnly: true, icon: ArrowLeftRight, match: prefix('/direct-payments') }` under the Vault group), `src/components/shell/SidebarNav.tsx` (hide `ownerOnly` leaves for non-owners), `src/components/shell/AppShell.tsx` (owner-only "Direct payments" row in the phone More menu)

**Interfaces:**
- Consumes: `GET /api/direct-payments`, `POST`, `PUT /api/direct-payments/:id`, `GET /api/direct-payments/limit?customerId&beneficiaryId&direction[&exclude]`; `describeDirectPayment` (Task 3); existing `PageHeader`, `Card`, `Combobox`, `DataTable`, `DateInput`, `Field`, `Segmented`, `Button`, `EditingBanner`, `useTxnPanel`.

- [ ] **Step 1:** Build the form in the spec's order: direction switch → payer/receiver pickers in direction order → live balance line under each (from `limit`) → amount with USD/IQD and "Maximum $X" (+ USD equivalent for IQD) → date (today) and notes → preview box rendering `describeDirectPayment` → Cancel · **Record direct payment**. Disable the button and show the `reason` sentence when `limit.reason` is set. Edit via `?edit=<id>` with the `EditingBanner`.
- [ ] **Step 2:** Build the history table below: date · number · headline · amount · both before → after lines; search, date range, paging, CSV like Expenses; row click opens `useTxnPanel().open(id)`.
- [ ] **Step 3:** Nav: owner sees "Direct payments" under Vault and in the phone More menu; a staff user with the Vault page does not.
- [ ] **Step 4:** Verify in the browser (local server, test owner): record one each way; the preview matches the saved history row; light/dark, 375 px, Kurdish RTL; no horizontal scroll. `npx tsc --noEmit -p .` clean.
- [ ] **Step 5:** Commit `feat(direct-payments): owner-only page with form, preview and history`.

### Task 5: Detail pop-up, print, labels, About page

**Files:**
- Modify: `src/components/TxnPanel.tsx` (DIR body: the full `describeDirectPayment` block, notes, created/updated), `src/lib/kinds.ts` (`editHref` → `/direct-payments?edit=<id>`), `src/lib/server/docs/txn-doc.ts` (printable two-party receipt with the same block and "No cash passed through the factory's vault"), history/recent-activity labels if they render per-kind text, `src/lib/about.ts` (new section "Direct payments — DIR" + `ABOUT_CHANGELOG` entry, EN + Sorani), `rules.lock.json` (via sync)

**Interfaces:**
- Consumes: `txnDetail` fields (Task 3), `describeDirectPayment`.

- [ ] **Step 1:** Implement the pop-up body and print document.
- [ ] **Step 2:** Add the About section (owner only; one document, two balances, no vault; the limit in both directions; edit window and delete like other payments) and changelog entry; run `npm run rules:sync`. Expected: "rules.lock.json updated".
- [ ] **Step 3:** Verify in the browser: pop-up from the page, from the customer's and supplier's statements, and from transaction history; PDF/print opens and reads correctly in EN and Kurdish. Run both test files once more. Expected: all PASS; `npx tsc --noEmit -p .` clean.
- [ ] **Step 4:** Commit `feat(direct-payments): pop-up, print and About page`, then push to `main` (the migration applies on Railway start).
