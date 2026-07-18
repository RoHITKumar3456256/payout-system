const test = require('node:test');
const assert = require('node:assert/strict');
const { buildApp } = require('../src/app');

test('PDF example: 3 sales of ₹40, 1 rejected + 2 approved => reconciliation-phase net ₹68, cumulative balance ₹80', () => {
  const { saleService, ledgerService } = buildApp();
  const userId = 'john_doe';

  const s1 = saleService.createSale({ userId, brand: 'brand_1', earning: 40 });
  const s2 = saleService.createSale({ userId, brand: 'brand_1', earning: 40 });
  const s3 = saleService.createSale({ userId, brand: 'brand_1', earning: 40 });

  const advanceResults = saleService.runAdvancePayoutJob();
  assert.equal(advanceResults.length, 3);
  assert.equal(ledgerService.getBalance(userId), 12); // 3 x ₹4 advance

  const balanceBeforeReconciliation = ledgerService.getBalance(userId);
  saleService.reconcileSale(s1.id, 'rejected');
  saleService.reconcileSale(s2.id, 'approved');
  saleService.reconcileSale(s3.id, 'approved');
  const balanceAfterReconciliation = ledgerService.getBalance(userId);

  // The PDF's worked example computes "Final Payout = ₹68" as the SUM OF THE
  // PER-SALE RECONCILIATION ADJUSTMENTS (-4 + 36 + 36), i.e. the amount newly
  // released *during* reconciliation — NOT the user's total cumulative balance.
  // This mirrors the brief's own Case 1 wording: "remaining payout should be:
  // ₹30 - ₹3 = ₹27" (a delta, not a running total). We assert that exact delta
  // here so this implementation matches the brief's numbers precisely.
  const reconciliationPhaseNet = balanceAfterReconciliation - balanceBeforeReconciliation;
  assert.equal(reconciliationPhaseNet, 68);

  // The user's actual withdrawable balance is cumulative: the ₹12 advance
  // (already paid earlier) PLUS the ₹68 released at reconciliation = ₹80.
  // This is the number that matters for the withdrawal flow.
  assert.equal(balanceAfterReconciliation, 80);
});

test('Advance payout job is idempotent even if run multiple times', () => {
  const { saleService, ledgerService } = buildApp();
  const userId = 'jane_doe';
  saleService.createSale({ userId, brand: 'brand_2', earning: 100 });

  saleService.runAdvancePayoutJob();
  saleService.runAdvancePayoutJob();
  saleService.runAdvancePayoutJob();

  assert.equal(ledgerService.getBalance(userId), 10); // only ONE 10% advance, not 30
});

test('Case 1 from brief: earning 30, approved => +27 net (after -3 advance already counted)', () => {
  const { saleService, ledgerService } = buildApp();
  const userId = 'case1_user';
  const sale = saleService.createSale({ userId, brand: 'b', earning: 30 });
  saleService.runAdvancePayoutJob();
  assert.equal(ledgerService.getBalance(userId), 3);

  saleService.reconcileSale(sale.id, 'approved');
  assert.equal(ledgerService.getBalance(userId), 30); // 3 advance + 27 final settlement
});

test('Case 2 from brief: earning 50, rejected => advance of 5 clawed back to 0', () => {
  const { saleService, ledgerService } = buildApp();
  const userId = 'case2_user';
  const sale = saleService.createSale({ userId, brand: 'b', earning: 50 });
  saleService.runAdvancePayoutJob();
  assert.equal(ledgerService.getBalance(userId), 5);

  saleService.reconcileSale(sale.id, 'rejected');
  assert.equal(ledgerService.getBalance(userId), 0); // 5 - 5 = 0
});

test('A sale cannot be reconciled twice', () => {
  const { saleService } = buildApp();
  const userId = 'u1';
  const sale = saleService.createSale({ userId, brand: 'b', earning: 40 });
  saleService.runAdvancePayoutJob();
  saleService.reconcileSale(sale.id, 'approved');

  assert.throws(() => saleService.reconcileSale(sale.id, 'rejected'), /already been reconciled/);
});

test('Withdrawal cooldown: second withdrawal within 24h is blocked', () => {
  const { saleService, withdrawalService } = buildApp();
  const userId = 'u2';
  saleService.createSale({ userId, brand: 'b', earning: 1000 });
  saleService.runAdvancePayoutJob(); // balance = 100

  withdrawalService.initiateWithdrawal(userId, 50);
  assert.throws(
    () => withdrawalService.initiateWithdrawal(userId, 20),
    (err) => err.code === 'COOLDOWN_ACTIVE'
  );
});

test('Failed payout recovery: reversed amount is credited back and user can withdraw again immediately', () => {
  const { saleService, withdrawalService, ledgerService } = buildApp();
  const userId = 'u3';
  saleService.createSale({ userId, brand: 'b', earning: 1000 });
  saleService.runAdvancePayoutJob(); // balance = 100

  const w1 = withdrawalService.initiateWithdrawal(userId, 60);
  assert.equal(ledgerService.getBalance(userId), 40); // 100 - 60 debited

  withdrawalService.updateWithdrawalStatus(w1.id, 'failed');
  assert.equal(ledgerService.getBalance(userId), 100); // 60 credited back

  // Should NOT throw — failed withdrawal doesn't count against the cooldown
  const w2 = withdrawalService.initiateWithdrawal(userId, 60);
  assert.equal(w2.status, 'initiated');
  assert.equal(ledgerService.getBalance(userId), 40);
});

test('Cannot withdraw more than available balance', () => {
  const { saleService, withdrawalService } = buildApp();
  const userId = 'u4';
  saleService.createSale({ userId, brand: 'b', earning: 100 });
  saleService.runAdvancePayoutJob(); // balance = 10

  assert.throws(
    () => withdrawalService.initiateWithdrawal(userId, 500),
    (err) => err.code === 'INSUFFICIENT_BALANCE'
  );
});
