# Direct payments between customers and suppliers — design

Date: 2026-11-20 · Status: draft for the owner's approval

## Intent and why

The factory often buys aluminium for a specific customer. Today the money has to pass through the owner's vault twice
(customer pays the factory, factory pays the supplier). In real life the customer frequently pays the supplier
directly. The owner wants to record that as **one event**: the cash never touches a factory vault, but both balances
move — the customer owes the factory less, and the factory owes the supplier less. That is "a game changer" for them.

The rarer mirror case must also be possible: a supplier who holds an advance from the factory pays a customer who has
credit with the factory, settling both without cash passing through the factory.

Above all, **the history must be impossible to misread** — written in plain words a beginner understands, in English and
Kurdish (Sorani), showing exactly who paid whom and what each balance was before and after.

## Goals

- A new owner-only page, **Direct payments**, with a form on top and the history of direct payments below.
- Two directions:
  - **Customer → supplier** ("Customer X paid Supplier Y directly").
  - **Supplier → customer** ("Supplier Y paid Customer X for you").
- One document per event, with its own number (`DIR-00001`), that changes **two party balances and no vault**.
- Plain-language history everywhere the document appears (page list, detail pop-up, both parties' statements, print).

## Non-goals

- Replacing or moving the existing payment forms (customer payment/refund on Customers, supplier payment/refund on
  Suppliers). They stay exactly as they are. (Owner's choice: option B.)
- Linking a direct payment to specific invoices. Payments in this app settle the overall party balance, not invoices;
  direct payments do the same.
- Staff access. Staff can't see or record direct payments. (Owner's choice: owner only.)
- A general "move any amount between any balances" tool.

## Anti-goals (it would be a failure even if it technically works)

- Fake vault movements, or two documents for one event. Any vault report showing a direct payment is wrong.
- A direct payment that quietly creates a credit or advance nobody meant to create.
- History text that needs accounting knowledge to understand ("Dr/Cr", raw signed amounts, internal kind names).

## How balances work today (constraints)

- Party balances live in `PartyEntry.amountUsd` (USD, signed):
  - customer: **+ = customer owes the factory**, − = customer has credit;
  - supplier (beneficiary): **+ = factory owes the supplier**, − = supplier holds an advance from the factory.
- Dashboard "customers owe you", "you owe", factory worth, party lists and alerts are all sums over `PartyEntry`,
  so they update automatically once the new document writes its entries.
- Cash-flow and vault reports read `VaultEntry`. A direct payment writes **no** `VaultEntry`, so they are unaffected.
- Existing payments (`savePayment` in `src/lib/server/txns.ts`) take an amount + currency (USD or IQD), convert to USD at
  the current exchange rate, and snapshot the rate on the document. Direct payments follow the same convention.
- Documents are numbered per kind via `ledger.ts` prefixes; edits are allowed within the edit window
  (`RULES.editWindowHours`, `src/lib/lock.ts`); deletion is a soft delete with reversal entries (existing helpers).
- Rule changes must be reflected on the About page (`src/lib/about.ts` + `ABOUT_CHANGELOG`, then `npm run rules:sync`).

## Approaches considered

1. **New document type "Direct payment" — chosen.** One `Txn` with a direction, both parties, amount, currency, rate,
   two `PartyEntry` rows and no `VaultEntry`; it also stores both balances *before* the payment for the history.
   Reads exactly like the real event; dashboard figures follow automatically. Cost: a small migration (new enum value +
   snapshot columns) and teaching every per-kind list about the new kind (TypeScript `Record<TxnKind, …>` maps flag
   each one).
2. Two linked ordinary payments through a hidden pass-through vault. Reuses code, but shows two documents and fake vault
   movements — exactly the confusion the owner wants to avoid; deleting one half can orphan the other. Rejected.
3. A generic "balance adjustment" tool. Too open-ended; the history can't speak in "paid on your behalf" terms and the
   no-surprise-credit limits are hard to enforce. Rejected.

The owner picked 1 ("looks more valid and easy").

## Decisions made with the owner

| Topic | Decision |
|---|---|
| Scope of the page | Only the two direct types and their history (existing forms unchanged). |
| Limit | **Block** any amount above the smaller of the two balances it settles (no surprise credits/advances). |
| Reverse direction | Supported (rare in practice, must be possible). |
| Who can record | **Owner only.** |
| History | Very accurate, beginner-friendly: who paid whom, before → after for both balances, "vaults not touched". |
| Build approach | Option 1 (new document type). |

## The design

### Data

- New `TxnKind` value **`DIRECT_PAYMENT`**, number prefix **`DIR`**.
- A direct payment is one `Txn` with:
  - `customerId` **and** `beneficiaryId` both set;
  - a direction field: new nullable column `direction` (enum or short string) with values
    `CUSTOMER_TO_SUPPLIER` | `SUPPLIER_TO_CUSTOMER`;
  - `currency` (USD/IQD), `total` (amount in that currency), `rate` (snapshot), `totalUsd`;
  - `vault = null`, `vaultAmount = 0`, no `VaultEntry` rows, no dues;
  - `date`, optional `notes`, the usual created/updated stamps;
  - **balance snapshots** (new nullable `Decimal(18,2)` columns on `Txn`): `custBalBeforeUsd`, `benBalBeforeUsd` — each
    party's `PartyEntry` balance immediately before this document's own entries, taken inside the transaction.
    "After" values are derived: before − amountUsd (customer→supplier) or before + amountUsd (supplier→customer).
- Two `PartyEntry` rows, `sourceType = DIRECT_PAYMENT`, same `amountUsd` magnitude:

  | Direction | Customer entry | Supplier entry | Meaning |
  |---|---|---|---|
  | Customer → supplier | **− amountUsd** (owes less) | **− amountUsd** (factory owes less) | customer settled part of their debt by paying the supplier |
  | Supplier → customer | **+ amountUsd** (credit used up) | **+ amountUsd** (advance used up) | supplier used the factory's advance to pay the customer's credit |

- One additive migration (`ALTER TYPE "TxnKind" ADD VALUE 'DIRECT_PAYMENT'` + the new nullable columns). No changes to
  existing rows.

### Rules (enforced on the server, inside the transaction, after locking)

- Owner only (`route({ owner: true })` for every endpoint).
- Both a customer and a supplier must be chosen; amount > 0; currency USD or IQD; valid date.
- Let `C` = customer balance and `B` = supplier balance, both **excluding this document's own entries** (so editing works).
  - Customer → supplier: requires `C > 0` and `B > 0`; `amountUsd ≤ min(C, B)`.
  - Supplier → customer: requires `C < 0` (customer has credit) and `B < 0` (supplier holds an advance);
    `amountUsd ≤ min(−C, −B)`.
  - Over the limit → field error on `amount`, with a plain message that states the maximum
    (e.g. "At most $3,000 — that's all you owe Karwan.").
- Edit within the normal edit window; delete = soft delete with reversal `PartyEntry` rows (same helpers as other
  documents). Both are audited like other documents. Editing re-checks the limit and refreshes the snapshots.

### The page

- Route `/direct-payments`, owner-only, in the sidebar near **Vault** (owner sees it; staff never do). Mobile: reachable
  from the "More" menu.
- Same visual language as the redesigned Expenses page: hero banner (`PageHeader`), a form card on top, the history table
  below (banded rows, search, date range, paging, CSV export like other lists).
- **Form** (in this order):
  1. **Direction** — a two-way switch: "Customer pays supplier" / "Supplier pays customer".
  2. **Who pays** and **who receives** — the existing searchable pickers (`Combobox`) for customer and supplier, placed
     in the order of the chosen direction.
  3. Under each picker, a live balance line in plain words: "Ahmad owes you $10,000" / "You owe Karwan $8,000"
     (or "Ahmad has $3,000 credit with you" / "Karwan holds $5,000 of your advance").
  4. **Amount** with USD/IQD switch (same amount field style as the expense form), showing
     "Maximum $X" computed from the two balances; a USD equivalent when IQD is chosen.
  5. **Date** (today by default), **Notes** (optional).
  6. A **preview box** before saving, written exactly like the history entry (see below), so the owner sees the outcome
     before recording it.
  7. Actions: Cancel · **Record direct payment**.
- If either balance doesn't allow the chosen direction (e.g. the customer owes nothing), the form says so plainly and
  the button stays disabled.

### History — the plain-language format (the heart of this feature)

Every place the document appears uses the same sentences (EN + Kurdish), built from the stored snapshot:

```
DIR-00001 · 20/11/2026 · recorded by BLBAS
Customer Ahmad paid Supplier Karwan directly ........ $5,000
  What Ahmad owes you:     $10,000  →  $5,000
  What you owe Karwan:      $8,000  →  $3,000
  Your vaults:              not touched
```

```
DIR-00002 · 22/11/2026
Supplier Karwan paid Customer Ahmad for you ......... $3,000
  Ahmad's credit with you:   $3,000  →  $0
  Karwan's advance from you: $5,000  →  $2,000
  Your vaults:               not touched
```

- IQD payments show the IQD amount with its USD equivalent and the rate used: "IQD 7,425,000 (= $5,000 at 1,485)".
- **Page history table**: date · number · the one-line sentence · amount · before → after for both (compact on desktop,
  stacked on phones); click opens the detail pop-up.
- **Detail pop-up** (`TxnPanel`): the full block above, notes, created/updated by, and print / PDF. A deleted direct
  payment shows as deleted with a reversal note like other documents.
- **Customer statement** line: "Paid Supplier Karwan for you (DIR-00001)" −$5,000; reverse direction:
  "Received $3,000 from Supplier Karwan for your credit (DIR-00002)" +$3,000.
- **Supplier statement** line: "Received from Customer Ahmad on our behalf (DIR-00001)" −$5,000; reverse:
  "Paid Customer Ahmad from our advance (DIR-00002)" +$3,000.
- **Transaction history / dashboard recent activity**: kind label "Direct payment", same one-line sentence.
- **Print / PDF**: a simple two-party receipt with the same block (both parties, before → after,
  "no cash passed through the factory's vault").

### Everything else that must learn the new kind

- `src/lib/kinds.ts` (`Kind`, `KINDS`, `KIND_PAGE`, view pages — owner-only), number prefix in `src/lib/server/ledger.ts`,
  every `Record<TxnKind, …>` map (TypeScript will flag them: `txns.ts`, `sql.ts`, `scope.ts`, `ledger.ts`, labels in
  `dict.ts`), reverse/erase (`erase.ts`), backup/restore (`backup.ts`), document rendering (`docs/txn-doc.ts`),
  edit/delete permission and `editHref` (link to `/direct-payments?edit=<id>`).
- Reports: P&L and cash flow unchanged (no revenue, cost or cash). Customer/supplier aging and statements include the
  entries automatically via `PartyEntry`; verify their labels.
- About page: a new "Direct payments — DIR" section (EN + Sorani) with the rules above, a changelog entry, then
  `npm run rules:sync`.

## Calls made during review (not discussed with the owner — flagged for checking)

- **Rate**: the current exchange rate at save time, exactly like `savePayment` (no manual rate field). Kept on edit,
  like other documents keep their original rate.
- **Rounding**: the limit is compared in USD rounded to cents, so an IQD amount that converts to the exact maximum is
  accepted (no 1-cent rejections).
- **Snapshots on edit**: "before" balances are re-taken at edit time, excluding this document's own entries, so the
  before → after lines always describe what this document changed.
- **Delete**: allowed for the owner like other payments (reversal entries, audited). Deleting may push a balance back
  above what it would be under the limit rule — that's correct, it just undoes the settlement.
- **Notifications**: none (owner-only, so there's no staff activity to notify about).
- **Locked documents**: after the edit window a direct payment is read-only like other payments.

## Left to the builder

- Exact column/enum names, component split, and API shape (suggested: `GET/POST /api/direct-payments`,
  `PUT /api/direct-payments/[id]`; delete through the existing `/api/txns/[id]`).
- Exact Kurdish wording (match the tone of existing `dict.ts` strings).
- Whether the before/after amounts use the party's current balance at edit time (recommended) — must stay consistent
  between list, pop-up, statement and print.
- Testing approach (server rules for both directions and all limit edges; edit and delete reversal; statements show
  the right sentences; dashboard totals change by exactly the amount; no `VaultEntry` rows written).
