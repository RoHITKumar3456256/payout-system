const express = require('express');

const { SaleRepository, LedgerRepository, WithdrawalRepository } = require('./repositories/inMemoryRepositories');
const LedgerService = require('./services/ledgerService');
const SaleService = require('./services/saleService');
const WithdrawalService = require('./services/withdrawalService');

const salesRouter = require('./routes/sales.routes');
const usersRouter = require('./routes/users.routes');
const withdrawalsRouter = require('./routes/withdrawals.routes');

/**
 * Builds a fully-wired app + returns the service instances too, so tests
 * can drive the domain layer directly without going through HTTP.
 * This wiring function is the ONLY place that knows about concrete
 * repository implementations — swap inMemoryRepositories for db-backed
 * ones here and nothing else in the codebase needs to change.
 */
function buildApp() {
  const saleRepository = new SaleRepository();
  const ledgerRepository = new LedgerRepository();
  const withdrawalRepository = new WithdrawalRepository();

  const ledgerService = new LedgerService(ledgerRepository);
  const saleService = new SaleService(saleRepository, ledgerService);
  const withdrawalService = new WithdrawalService(withdrawalRepository, ledgerService);

  const app = express();
  app.use(express.json());

  app.get('/health', (req, res) => res.json({ status: 'ok' }));
  app.use('/sales', salesRouter({ saleService, ledgerService }));
  app.use('/users', usersRouter({ ledgerService }));
  app.use('/', withdrawalsRouter({ withdrawalService }));

  app.use((err, req, res, next) => {
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  });

  return { app, saleService, ledgerService, withdrawalService };
}

module.exports = { buildApp };
