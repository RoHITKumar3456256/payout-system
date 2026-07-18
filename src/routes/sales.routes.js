const express = require('express');

function salesRouter({ saleService, ledgerService }) {
  const router = express.Router();

  // POST /sales — create a new (pending) sale
  router.post('/', (req, res) => {
    try {
      const { userId, brand, earning } = req.body;
      if (!userId || !brand || earning === undefined) {
        return res.status(400).json({ error: 'userId, brand, earning are required' });
      }
      const sale = saleService.createSale({ userId, brand, earning });
      res.status(201).json(sale);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  router.get('/', (req, res) => {
    res.json(saleService.saleRepository.findAll());
  });

  router.get('/:id', (req, res) => {
    const sale = saleService.saleRepository.findById(req.params.id);
    if (!sale) return res.status(404).json({ error: 'Sale not found' });
    res.json(sale);
  });

  // POST /sales/advance-payout-job — run the (idempotent) advance payout job.
  // Optional body: { userId } to scope it to one user; omitted = run for everyone.
  router.post('/advance-payout-job', (req, res) => {
    const { userId } = req.body || {};
    const results = saleService.runAdvancePayoutJob(userId || null);
    res.json({ processed: results.length, results });
  });

  // POST /sales/:id/reconcile  { status: 'approved' | 'rejected' }
  router.post('/:id/reconcile', (req, res) => {
    try {
      const { status } = req.body;
      const sale = saleService.reconcileSale(req.params.id, status);
      res.json(sale);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  return router;
}

module.exports = salesRouter;
