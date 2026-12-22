'use strict';
// One-off: copy the product catalogue + plans from the local SQLite file to Turso.
// Users, orders, entitlements and settings (payment keys) are NEVER copied.
// Usage: TURSO_DATABASE_URL=libsql://... TURSO_AUTH_TOKEN=... node scripts/push-catalog.js [path/to/local.db]
const path = require('path');
const { createClient } = require('@libsql/client');
if (!process.env.TURSO_DATABASE_URL) { console.error('Set TURSO_DATABASE_URL and TURSO_AUTH_TOKEN'); process.exit(1); }
const local = createClient({ url: 'file:' + path.resolve(process.argv[2] || path.join(__dirname, '..', 'data', 'portal.db')) });
const db = require('../server/db'); // creates the schema on Turso
const SAMPLES = ['manual-qa-interview-qa', 'selenium-automation-qa', 'api-testing-qa', 'ai-qa-testing-pack'];
(async () => {
  await db.ready();
  const prods = (await local.execute('SELECT * FROM products')).rows;
  const cols = (await local.execute('SELECT * FROM products LIMIT 1')).columns;
  const keep = cols.filter(c => c !== 'id');
  let n = 0;
  for (const r of prods) {
    const row = Object.fromEntries(cols.map((c, i) => [c, r[i]]));
    if (process.env.SKIP_SAMPLES === '1' && SAMPLES.includes(row.slug)) { console.log('skip sample', row.slug); continue; }
    await db.client.execute({
      sql: `INSERT OR REPLACE INTO products (${keep.join(',')}) VALUES (${keep.map(() => '?').join(',')})`,
      args: keep.map(c => row[c] ?? null),
    });
    n++;
  }
  console.log('Copied', n, 'products.');
})().catch(e => { console.error(e); process.exit(1); });
