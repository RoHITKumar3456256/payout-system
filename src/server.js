const { buildApp } = require('./app');

const PORT = process.env.PORT || 3000;
const { app } = buildApp();

app.listen(PORT, () => {
  console.log(`Payout system listening on http://localhost:${PORT}`);
});
