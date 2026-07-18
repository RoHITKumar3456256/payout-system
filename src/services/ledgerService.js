const { LedgerEntry } = require('../models/entities');

/**
 * LedgerService is the ONLY place in the codebase allowed to move money.
 * Every credit/debit is an immutable, append-only LedgerEntry.
 *
 * Why a ledger instead of a single mutable `user.balance` field?
 *  1. Auditability — you can always answer "why is this user's balance X?"
 *     by reading their entry history. A mutated balance field can't do that.
 *  2. Idempotency — "has this sale already received its advance?" becomes
 *     a simple existence check (findBySaleAndType) instead of trusting a
 *     flag that might be wrong if a job crashed mid-update.
 *  3. Safety for reversals — Failed Payout Recovery (Q2) is just another
 *     ledger entry (WITHDRAWAL_REVERSAL_CREDIT), never an "undo" of a
 *     previous row. Nothing is ever mutated or deleted.
 */
class LedgerService {
  constructor(ledgerRepository) {
    this.ledgerRepository = ledgerRepository;
  }

  credit({ userId, saleId = null, withdrawalId = null, type, amount, note }) {
    if (amount < 0) throw new Error('credit() requires a non-negative amount');
    return this.ledgerRepository.save(
      new LedgerEntry({ userId, saleId, withdrawalId, type, amount, note })
    );
  }

  debit({ userId, saleId = null, withdrawalId = null, type, amount, note }) {
    if (amount < 0) throw new Error('debit() requires a non-negative amount');
    return this.ledgerRepository.save(
      new LedgerEntry({ userId, saleId, withdrawalId, type, amount: -amount, note })
    );
  }

  getBalance(userId) {
    return this.ledgerRepository.getBalance(userId);
  }

  getStatement(userId) {
    return this.ledgerRepository.findByUser(userId).sort((a, b) => a.createdAt - b.createdAt);
  }

  hasEntryForSale(saleId, type) {
    return this.ledgerRepository.findBySaleAndType(saleId, type) !== null;
  }
}

module.exports = LedgerService;
