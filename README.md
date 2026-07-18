# User Payout Management System — LLD

A low-level design + working implementation of an affiliate-sales payout system:
advance payouts, reconciliation-based final settlement, withdrawal with a 24h
cooldown, and failed-payout recovery.

**Stack:** Node.js + Express, in-memory persistence (repository pattern — swappable for a real DB, see below).

```
src/
  models/entities.js              Sale, LedgerEntry, Withdrawal (+ enums)
  repositories/inMemoryRepositories.js   Persistence layer (swappable)
  services/
    ledgerService.js              The only place money moves
    saleService.js                Sale creation, advance payout job, reconciliation
    withdrawalService.js          Withdrawal initiation, cooldown, failure recovery
  routes/                         Express route handlers (HTTP layer only — no business logic)
  app.js                          Dependency wiring
  server.js                       Entry point
tests/scenario.test.js            Node's built-in test runner — replicates the brief's exact example + edge cases
schema.sql                        Relational schema (documentation of the target DB design)
```

Run it:
```
npm install
npm start          # server on :3000
npm test           # runs tests/scenario.test.js via node --test
```

---

## 1. Core design decision: an append-only ledger, not a mutable balance field

Every rupee that moves for a user is recorded as an immutable `LedgerEntry`
(`ADVANCE_CREDIT`, `FINAL_SETTLEMENT_CREDIT`, `REJECTION_ADJUSTMENT_DEBIT`,
`WITHDRAWAL_DEBIT`, `WITHDRAWAL_REVERSAL_CREDIT`). A user's balance is always
`SUM(ledger entries for that user)` — never a field that gets directly
mutated.

**Why this over `user.balance += x`:**
- **Idempotency for free.** "Has this sale already received its advance?" is
  `EXISTS(ledger WHERE saleId = X AND type = ADVANCE_CREDIT)` — a fact you can
  check, not a flag you have to trust survived every crash/retry correctly.
- **Auditability.** Support/finance can always answer "why is this user's
  balance what it is?" by reading history. A mutated field can't answer that.
- **Safe reversals.** Failed Payout Recovery (Q2) is just *another* entry
  (`WITHDRAWAL_REVERSAL_CREDIT`) — never an in-place "undo" of a previous
  row, so there's no risk of double-reversing or corrupting a previous
  transaction.

This is the standard approach real payment/ledger systems (Stripe Connect,
most fintech payout engines) use, and it directly solves two of the brief's
explicit requirements (idempotent advance payout, failed-payout recovery)
as a side effect of the data model rather than as special-cased logic.

## 2. Database schema (target relational design)

See [`schema.sql`](./schema.sql) for full DDL. Summary:

```
users(id PK, name)

sales(id PK, user_id FK -> users, brand, earning, status, advance_paid_amount,
      created_at, reconciled_at)
  INDEX(user_id, status)             -- fast "pending sales for user" lookups
  INDEX(status, advance_paid_amount) -- fast "all eligible-for-advance" job query

ledger_entries(id PK, user_id FK, sale_id FK NULLABLE, withdrawal_id FK NULLABLE,
                type, amount, note, created_at)
  INDEX(user_id)                        -- balance calculation
  UNIQUE(sale_id, type) WHERE sale_id IS NOT NULL
                                         -- DB-level idempotency backstop:
                                         -- a sale can physically never get two
                                         -- ADVANCE_CREDIT rows, even under a race.

withdrawals(id PK, user_id FK, amount, status, created_at, updated_at)
  INDEX(user_id, status)             -- 24h cooldown lookup, fast
```

**Why a `UNIQUE(sale_id, type)` constraint on the ledger table:** the
application-layer idempotency check (query-then-insert) has a theoretical
race window under concurrent job runs. A DB-level unique constraint makes
double-crediting *impossible*, not just unlikely — the second insert simply
fails and the job skips that sale. This is the kind of belt-and-suspenders
choice worth calling out in an LLD review.

## 3. Class design

- **`Sale`** — a single affiliate sale. Holds a denormalized
  `advancePaidAmount` for O(1) eligibility checks (source of truth is still
  the ledger — see §1).
- **`LedgerEntry`** — one signed money movement. Immutable once created.
- **`Withdrawal`** — one withdrawal attempt, with a status lifecycle
  `initiated → completed | failed | cancelled | rejected`.
- **`LedgerService`** — the only class allowed to create `LedgerEntry` rows.
  Everything else asks it for a balance or asks it to credit/debit.
- **`SaleService`** — sale creation, the advance payout job, reconciliation.
- **`WithdrawalService`** — withdrawal initiation (with cooldown + balance
  checks) and status transitions (with reversal-on-failure).
- **Repositories** (`SaleRepository`, `LedgerRepository`,
  `WithdrawalRepository`) — the *only* code that knows data is currently
  stored in-memory. Swap these three files for Postgres/Mongo-backed
  versions and nothing in `services/` changes — this is Dependency
  Inversion applied directly (services depend on repository *interfaces*
  they call methods on, not on `Map` internals).

## 4. API design

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/sales` | Create a new pending sale |
| GET | `/sales` / `/sales/:id` | List / fetch sales |
| POST | `/sales/advance-payout-job` | Run the advance payout job (idempotent; optional `{userId}` to scope it) |
| POST | `/sales/:id/reconcile` | Admin reconciles a sale — body `{status: "approved"\|"rejected"}` |
| GET | `/users/:userId/balance` | Current withdrawable balance |
| GET | `/users/:userId/ledger` | Full audit trail (all ledger entries) |
| POST | `/users/:userId/withdrawals` | Initiate a withdrawal — body `{amount}` |
| GET | `/users/:userId/withdrawals` | List a user's withdrawals |
| PATCH | `/withdrawals/:id/status` | Transition a withdrawal — body `{status}` (simulates a payment-gateway callback) |

`advance-payout-job` and `:id/status` are modeled as endpoints a **cron job /
payment-gateway webhook** would call, not something a human user calls
directly — worth saying this out loud if asked in an interview.

## 5. Worked example (from the brief) — verified in `tests/scenario.test.js`

3 sales of ₹40 each → advance job pays 3×₹4 = ₹12.
Reconciliation: 1 rejected, 2 approved.

| Sale | Earning | Advance | Reconciliation entry |
|---|---|---|---|
| Rejected | 40 | 4 | `REJECTION_ADJUSTMENT_DEBIT` −4 |
| Approved | 40 | 4 | `FINAL_SETTLEMENT_CREDIT` +36 |
| Approved | 40 | 4 | `FINAL_SETTLEMENT_CREDIT` +36 |

**Important nuance caught while implementing:** the brief's own example
states *"Final Payout = ₹68"*, computed as `-4 + 36 + 36`. That ₹68 is the
**net amount released during reconciliation** — it is *not* the user's total
cumulative balance. The ₹12 advance was already paid out earlier, in a
separate phase. So:

- Reconciliation-phase net (matches the brief's "Final Payout" number exactly): **₹68**
- Actual cumulative withdrawable balance (₹12 advance + ₹68 reconciliation): **₹80**

Both numbers are asserted explicitly in the test so this distinction is
documented in code, not just in this README.

## 6. Edge cases handled

- **Advance payout job run N times** → only ever one `ADVANCE_CREDIT` per
  sale (checked at both app layer and enforceable at DB layer via the
  unique constraint).
- **Reconciling an already-reconciled sale** → rejected with a clear error;
  a sale can only leave `pending` once.
- **Rejecting a sale that never got an advance** (earning was 0, or job
  hadn't run yet) → no debit is created; `advancePaidAmount` is 0, so the
  clawback amount is 0 — no negative-for-no-reason entries.
- **Withdrawal exceeding available balance** → rejected (`INSUFFICIENT_BALANCE`).
- **Second withdrawal within 24h of an active/completed one** → rejected
  (`COOLDOWN_ACTIVE`) with a `retryAfterMs` hint.
- **Failed / cancelled / rejected withdrawal** → amount is credited back via
  a reversal entry, and — because the cooldown check only looks at
  `initiated`/`completed` withdrawals — the user can immediately try again,
  satisfying Q2's explicit requirement.
- **Withdrawal stuck in a non-terminal state being "updated" twice** →
  rejected; only an `initiated` withdrawal can transition.
- **Negative/invalid amounts** anywhere (sale earning, withdrawal amount) →
  rejected at the service boundary before touching the ledger.

## 7. Key design decisions & trade-offs (things I'd defend in review)

1. **In-memory repositories for this submission, but the seam for a real DB
   already exists.** Given the time-boxed nature of the assignment, I
   prioritized getting the *business logic and its edge cases* provably
   correct (see the 8 passing tests) over wiring up Postgres. The
   repository pattern means that swap is mechanical, not architectural.
2. **24h cooldown is keyed to "still-active-or-completed" withdrawals, not
   "any withdrawal ever."** The brief doesn't explicitly reconcile the 24h
   rule (Q1) with the failed-payout-recovery requirement (Q2: "allow the
   user to initiate another withdrawal"). I resolved this by scoping the
   cooldown to withdrawals that actually held the user's money
   successfully — a failed one shouldn't count against them. This is
   called out explicitly as an assumption, not left implicit.
3. **Debit-on-initiate, not debit-on-complete.** Money is deducted from the
   available balance the moment a withdrawal is *initiated*, not when it's
   confirmed complete. This prevents a user from initiating two withdrawals
   against the same funds while the first is still in flight (a real race
   condition risk if debiting only happened on completion).
4. **Denormalized `advancePaidAmount` on `Sale` + ledger as source of
   truth.** Pure ledger-only would mean summing entries every time you want
   to know "has this sale had an advance." The cached field makes the
   advance-payout job's eligibility query O(1) per row instead of an extra
   ledger scan per sale, while the ledger check remains as a correctness
   backstop.
5. **Rounding:** all monetary math is rounded to 2 decimals (`round2`) at
   the point of ledger-entry creation to avoid floating-point drift
   accumulating across many small entries.

## 8. What I'd add with more time

- Swap in a real DB (schema is already designed — see `schema.sql`) with
  a transaction wrapping each service method that writes >1 row.
- Idempotency keys on the HTTP layer itself (e.g. `POST /sales` with a
  client-supplied `Idempotency-Key` header) to protect against double
  network retries, not just double job runs.
- AuthN/AuthZ (admin-only reconciliation endpoint).
- Pagination on `/sales` and `/users/:id/ledger`.
