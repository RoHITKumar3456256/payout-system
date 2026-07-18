/**
 * In-memory repositories.
 *
 * Design decision: business logic (services/) NEVER touches these Maps
 * directly — it only calls repository methods. That means swapping this
 * file for a Postgres/Mongo-backed implementation later requires ZERO
 * changes to SaleService / LedgerService / WithdrawalService.
 * This is the Dependency Inversion Principle applied to persistence.
 */

class SaleRepository {
  constructor() { this._byId = new Map(); }

  save(sale) { this._byId.set(sale.id, sale); return sale; }
  findById(id) { return this._byId.get(id) || null; }
  findAll() { return [...this._byId.values()]; }
  findPendingUnadvancedByUser(userId) {
    return this.findAll().filter(
      (s) => s.userId === userId && s.status === 'pending' && s.advancePaidAmount === 0
    );
  }
  findAllPendingUnadvanced() {
    return this.findAll().filter((s) => s.status === 'pending' && s.advancePaidAmount === 0);
  }
}

class LedgerRepository {
  constructor() { this._entries = []; }

  save(entry) { this._entries.push(entry); return entry; }
  findByUser(userId) { return this._entries.filter((e) => e.userId === userId); }
  findBySaleAndType(saleId, type) {
    return this._entries.find((e) => e.saleId === saleId && e.type === type) || null;
  }
  getBalance(userId) {
    return this.findByUser(userId).reduce((sum, e) => sum + e.amount, 0);
  }
}

class WithdrawalRepository {
  constructor() { this._byId = new Map(); }

  save(withdrawal) { this._byId.set(withdrawal.id, withdrawal); return withdrawal; }
  findById(id) { return this._byId.get(id) || null; }
  findByUser(userId) {
    return [...this._byId.values()]
      .filter((w) => w.userId === userId)
      .sort((a, b) => b.createdAt - a.createdAt);
  }
  // Last withdrawal that actually "counts" against the 24h cooldown —
  // i.e. still active or completed. Reversed ones don't block the user.
  findLastCooldownRelevantWithdrawal(userId) {
    return this.findByUser(userId).find(
      (w) => w.status === 'initiated' || w.status === 'completed'
    ) || null;
  }
}

module.exports = { SaleRepository, LedgerRepository, WithdrawalRepository };
