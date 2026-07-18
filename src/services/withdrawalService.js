const { Withdrawal, WithdrawalStatus, LedgerEntryType } = require('../models/entities');

const COOLDOWN_MS = 24 * 60 * 60 * 1000; // 24 hours

class WithdrawalService {
  constructor(withdrawalRepository, ledgerService) {
    this.withdrawalRepository = withdrawalRepository;
    this.ledgerService = ledgerService;
  }

  /**
   * Business rule: "A user can make only one payout withdrawal every 24 hours."
   *
   * Design decision: the cooldown is keyed off the last withdrawal that is
   * still `initiated` or reached `completed` — NOT off withdrawals that
   * ended up `failed` / `cancelled` / `rejected`. This is required by Q2:
   * a failed payout must free the user to immediately try again, otherwise
   * "Allow the user to initiate another withdrawal for that amount" would
   * be impossible to satisfy whenever a failure happens inside the 24h
   * window. This is documented explicitly because it's an assumption, not
   * a literal line in the brief — see README "Design Decisions".
   */
  initiateWithdrawal(userId, amount) {
    if (amount <= 0) throw new Error('Withdrawal amount must be positive');

    const lastRelevant = this.withdrawalRepository.findLastCooldownRelevantWithdrawal(userId);
    if (lastRelevant) {
      const elapsed = Date.now() - lastRelevant.createdAt.getTime();
      if (elapsed < COOLDOWN_MS) {
        const retryAfterMs = COOLDOWN_MS - elapsed;
        const err = new Error('Withdrawal not allowed yet: only one withdrawal permitted every 24 hours');
        err.code = 'COOLDOWN_ACTIVE';
        err.retryAfterMs = retryAfterMs;
        throw err;
      }
    }

    const balance = this.ledgerService.getBalance(userId);
    if (amount > balance) {
      const err = new Error(`Insufficient balance: available ${balance}, requested ${amount}`);
      err.code = 'INSUFFICIENT_BALANCE';
      throw err;
    }

    const withdrawal = new Withdrawal({ userId, amount });
    this.withdrawalRepository.save(withdrawal);

    // Debit immediately on initiation — the money leaves the "available"
    // pool right away so the user can't double-spend it while the payout
    // is in flight. If it later fails, we credit it back (see below).
    this.ledgerService.debit({
      userId,
      withdrawalId: withdrawal.id,
      type: LedgerEntryType.WITHDRAWAL_DEBIT,
      amount,
      note: `Withdrawal ${withdrawal.id} initiated`,
    });

    return withdrawal;
  }

  /**
   * Question 2 — Failed Payout Recovery.
   * Transitions a withdrawal to a terminal status. If that status is a
   * failure-type (failed/cancelled/rejected), the debited amount is
   * credited back to the user's withdrawable balance via a reversal
   * ledger entry, and — because the cooldown lookup above skips
   * non-completed/non-initiated withdrawals — the user is immediately
   * free to withdraw again.
   */
  updateWithdrawalStatus(withdrawalId, newStatus) {
    const withdrawal = this.withdrawalRepository.findById(withdrawalId);
    if (!withdrawal) throw new Error('Withdrawal not found');
    if (withdrawal.status !== WithdrawalStatus.INITIATED) {
      throw new Error(`Withdrawal ${withdrawalId} is already in a terminal state (${withdrawal.status})`);
    }
    if (!Object.values(WithdrawalStatus).includes(newStatus)) {
      throw new Error(`Invalid withdrawal status: ${newStatus}`);
    }

    const isFailureType = [
      WithdrawalStatus.FAILED,
      WithdrawalStatus.CANCELLED,
      WithdrawalStatus.REJECTED,
    ].includes(newStatus);

    if (isFailureType) {
      this.ledgerService.credit({
        userId: withdrawal.userId,
        withdrawalId: withdrawal.id,
        type: LedgerEntryType.WITHDRAWAL_REVERSAL_CREDIT,
        amount: withdrawal.amount,
        note: `Reversal: withdrawal ${withdrawal.id} ended as ${newStatus}`,
      });
    }

    withdrawal.status = newStatus;
    withdrawal.updatedAt = new Date();
    return this.withdrawalRepository.save(withdrawal);
  }
}

module.exports = WithdrawalService;
