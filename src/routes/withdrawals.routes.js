const express = require('express');

function withdrawalsRouter({ withdrawalService }) {
  const router = express.Router();

  // POST /users/:userId/withdrawals  { amount }
  router.post('/users/:userId/withdrawals', (req, res) => {
    try {
      const { amount } = req.body;
      const withdrawal = withdrawalService.initiateWithdrawal(req.params.userId, amount);
      res.status(201).json(withdrawal);
    } catch (err) {
      const status = err.code === 'COOLDOWN_ACTIVE' || err.code === 'INSUFFICIENT_BALANCE' ? 409 : 400;
      res.status(status).json({ error: err.message, code: err.code, retryAfterMs: err.retryAfterMs });
    }
  });

  router.get('/users/:userId/withdrawals', (req, res) => {
    res.json(withdrawalService.withdrawalRepository.findByUser(req.params.userId));
  });

  // PATCH /withdrawals/:id/status  { status: 'completed' | 'failed' | 'cancelled' | 'rejected' }
  // Simulates the callback a payment gateway/bank would send once a payout
  // is actually processed.
  router.patch('/withdrawals/:id/status', (req, res) => {
    try {
      const { status } = req.body;
      const withdrawal = withdrawalService.updateWithdrawalStatus(req.params.id, status);
      res.json(withdrawal);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  return router;
}

module.exports = withdrawalsRouter;
