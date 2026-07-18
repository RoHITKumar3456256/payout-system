-- Target relational schema. The current submission runs on in-memory
-- repositories (see src/repositories/) for speed of delivery within the
-- assignment window, but this is the schema those repositories are
-- designed to be swapped onto without any service-layer changes.

CREATE TABLE users (
  id          VARCHAR(64) PRIMARY KEY,
  name        VARCHAR(255) NOT NULL
);

CREATE TABLE sales (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id              VARCHAR(64) NOT NULL REFERENCES users(id),
  brand                VARCHAR(64) NOT NULL,
  earning              NUMERIC(12,2) NOT NULL CHECK (earning >= 0),
  status               VARCHAR(16) NOT NULL DEFAULT 'pending'
                         CHECK (status IN ('pending','approved','rejected')),
  advance_paid_amount  NUMERIC(12,2) NOT NULL DEFAULT 0,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  reconciled_at        TIMESTAMPTZ
);
CREATE INDEX idx_sales_user_status ON sales(user_id, status);
-- speeds up the advance-payout job's "all pending, not-yet-advanced" scan
CREATE INDEX idx_sales_eligible_advance ON sales(status, advance_paid_amount);

CREATE TABLE ledger_entries (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        VARCHAR(64) NOT NULL REFERENCES users(id),
  sale_id        UUID REFERENCES sales(id),
  withdrawal_id  UUID,  -- FK added below once withdrawals exists
  type           VARCHAR(32) NOT NULL CHECK (type IN (
                     'ADVANCE_CREDIT',
                     'FINAL_SETTLEMENT_CREDIT',
                     'REJECTION_ADJUSTMENT_DEBIT',
                     'WITHDRAWAL_DEBIT',
                     'WITHDRAWAL_REVERSAL_CREDIT'
                   )),
  amount         NUMERIC(12,2) NOT NULL,  -- signed: +credit / -debit
  note           TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_ledger_user ON ledger_entries(user_id);
-- DB-level idempotency backstop: a sale can never end up with two
-- ADVANCE_CREDIT (or two of any single type) rows, even under a race
-- between two concurrent job runs.
CREATE UNIQUE INDEX uq_ledger_sale_type
  ON ledger_entries(sale_id, type)
  WHERE sale_id IS NOT NULL;

CREATE TABLE withdrawals (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     VARCHAR(64) NOT NULL REFERENCES users(id),
  amount      NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  status      VARCHAR(16) NOT NULL DEFAULT 'initiated'
                CHECK (status IN ('initiated','completed','failed','cancelled','rejected')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- fast lookup for the 24h cooldown check
CREATE INDEX idx_withdrawals_user_status_created ON withdrawals(user_id, status, created_at DESC);

ALTER TABLE ledger_entries
  ADD CONSTRAINT fk_ledger_withdrawal FOREIGN KEY (withdrawal_id) REFERENCES withdrawals(id);
