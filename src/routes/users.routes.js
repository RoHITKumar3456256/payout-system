const express = require('express');

function usersRouter({ ledgerService }) {
  const router = express.Router();

  // GET /users/:userId/balance
  router.get('/:userId/balance', (req, res) => {
    res.json({ userId: req.params.userId, balance: ledgerService.getBalance(req.params.userId) });
  });

  // GET /users/:userId/ledger — full audit trail
  router.get('/:userId/ledger', (req, res) => {
    res.json(ledgerService.getStatement(req.params.userId));
  });

  return router;
}

module.exports = usersRouter;
