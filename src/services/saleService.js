const { Sale, SaleStatus, LedgerEntryType } = require('../models/entities');

const ADVANCE_PAYOUT_RATE = 0.10;

class SaleService {
  constructor(saleRepository, ledgerService) {
    this.saleRepository = saleRepository;
    this.ledgerService = ledgerService;
  }

  createSale({ userId, brand, earning }) {
    if (earning < 0) throw new Error('earning cannot be negative');
    const sale = new Sale({ userId, brand, earning });
    return this.saleRepository.save(sale);
  }

  /**
   * Advance Payout Job.
   * Business rule: "Once an advance payout has been successfully transferred,
   * the same sale must never receive another advance payout, even if the
   * advance payout job runs multiple times."
   *
   * Idempotency strategy (defence in depth, two independent checks):
   *   (a) sale.advancePaidAmount === 0   -> fast, denormalized check
   *   (b) no ADVANCE_CREDIT ledger entry for this saleId -> source-of-truth check
   * Either check alone would be enough; using both protects against the
   * denormalized flag ever drifting from the ledger (e.g. a crash between
   * the two writes in a naive implementation).
   */
  runAdvancePayoutJob(userIdFilter = null) {
    const eligibleSales = userIdFilter
      ? this.saleRepository.findPendingUnadvancedByUser(userIdFilter)
      : this.saleRepository.findAllPendingUnadvanced();

    const results = [];
    for (const sale of eligibleSales) {
      if (sale.advancePaidAmount > 0) continue; // (a) fast guard
      if (this.ledgerService.hasEntryForSale(sale.id, LedgerEntryType.ADVANCE_CREDIT)) continue; // (b) source-of-truth guard

      const advanceAmount = round2(sale.earning * ADVANCE_PAYOUT_RATE);

      this.ledgerService.credit({
        userId: sale.userId,
        saleId: sale.id,
        type: LedgerEntryType.ADVANCE_CREDIT,
        amount: advanceAmount,
        note: `10% advance on sale ${sale.id} (${sale.brand})`,
      });

      sale.advancePaidAmount = advanceAmount;
      this.saleRepository.save(sale);
      results.push({ saleId: sale.id, userId: sale.userId, advanceAmount });
    }
    return results;
  }

  /**
   * Reconciliation.
   * Business rule: idempotent — a sale can only transition out of
   * "pending" once. Re-reconciling an already-reconciled sale is rejected,
   * which also prevents double-crediting/double-debiting the ledger.
   */
  reconcileSale(saleId, newStatus) {
    if (![SaleStatus.APPROVED, SaleStatus.REJECTED].includes(newStatus)) {
      throw new Error(`Invalid reconciliation status: ${newStatus}`);
    }
    const sale = this.saleRepository.findById(saleId);
    if (!sale) throw new Error('Sale not found');
    if (sale.status !== SaleStatus.PENDING) {
      throw new Error(`Sale ${saleId} has already been reconciled (status=${sale.status})`);
    }

    if (newStatus === SaleStatus.APPROVED) {
      const finalAmount = round2(sale.earning - sale.advancePaidAmount);
      if (finalAmount > 0) {
        this.ledgerService.credit({
          userId: sale.userId,
          saleId: sale.id,
          type: LedgerEntryType.FINAL_SETTLEMENT_CREDIT,
          amount: finalAmount,
          note: `Final settlement for approved sale ${sale.id}: earning ${sale.earning} - advance ${sale.advancePaidAmount}`,
        });
      }
    } else {
      // REJECTED — claw back any advance already paid.
      if (sale.advancePaidAmount > 0) {
        this.ledgerService.debit({
          userId: sale.userId,
          saleId: sale.id,
          type: LedgerEntryType.REJECTION_ADJUSTMENT_DEBIT,
          amount: sale.advancePaidAmount,
          note: `Rejection clawback for sale ${sale.id}: advance of ${sale.advancePaidAmount} was not entitled`,
        });
      }
    }

    sale.status = newStatus;
    sale.reconciledAt = new Date();
    return this.saleRepository.save(sale);
  }
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

module.exports = SaleService;
