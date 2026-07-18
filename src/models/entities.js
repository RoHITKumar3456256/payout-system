/**
 * Domain entities. Plain classes (not tied to any ORM) so the same
 * shapes can later be persisted to Postgres/Mongo without touching
 * service-layer business logic (see repositories/ for the swappable
 * persistence boundary).
 */

const { randomUUID } = require('crypto');

const SaleStatus = Object.freeze({
  PENDING: 'pending',
  APPROVED: 'approved',
  REJECTED: 'rejected',
});

const WithdrawalStatus = Object.freeze({
  INITIATED: 'initiated',
  COMPLETED: 'completed',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
  REJECTED: 'rejected',
});

// Every rupee that ever moves for a user is one of these ledger entry types.
// This is the core design decision of the whole system — see README "Why a ledger".
const LedgerEntryType = Object.freeze({
  ADVANCE_CREDIT: 'ADVANCE_CREDIT',                       // +10% on a pending sale
  FINAL_SETTLEMENT_CREDIT: 'FINAL_SETTLEMENT_CREDIT',     // +(earning - advance) on approval
  REJECTION_ADJUSTMENT_DEBIT: 'REJECTION_ADJUSTMENT_DEBIT', // -advance on rejection
  WITHDRAWAL_DEBIT: 'WITHDRAWAL_DEBIT',                   // -amount when a withdrawal is initiated
  WITHDRAWAL_REVERSAL_CREDIT: 'WITHDRAWAL_REVERSAL_CREDIT', // +amount when that withdrawal fails/cancels/rejects
});

class Sale {
  constructor({ id, userId, brand, earning, status = SaleStatus.PENDING, advancePaidAmount = 0 }) {
    this.id = id || randomUUID();
    this.userId = userId;
    this.brand = brand;
    this.earning = earning;
    this.status = status;
    this.advancePaidAmount = advancePaidAmount; // denormalized cache; ledger is still source of truth
    this.createdAt = new Date();
    this.reconciledAt = null;
  }
}

class LedgerEntry {
  constructor({ userId, saleId = null, withdrawalId = null, type, amount, note = '' }) {
    this.id = randomUUID();
    this.userId = userId;
    this.saleId = saleId;
    this.withdrawalId = withdrawalId;
    this.type = type;
    this.amount = amount; // signed: positive = credit, negative = debit
    this.note = note;
    this.createdAt = new Date();
  }
}

class Withdrawal {
  constructor({ userId, amount }) {
    this.id = randomUUID();
    this.userId = userId;
    this.amount = amount;
    this.status = WithdrawalStatus.INITIATED;
    this.createdAt = new Date();
    this.updatedAt = new Date();
  }
}

module.exports = { Sale, LedgerEntry, Withdrawal, SaleStatus, WithdrawalStatus, LedgerEntryType };
