'use strict';
// Async DB layer on libSQL: Turso in production (TURSO_DATABASE_URL), a local SQLite file in dev.
const { createClient } = require('@libsql/client');
const path = require('path');
const fs = require('fs');

let url = process.env.TURSO_DATABASE_URL;
if (!url) {
  if (process.env.VERCEL) throw new Error('TURSO_DATABASE_URL is required on Vercel (no persistent disk)');
  const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
  fs.mkdirSync(DATA_DIR, { recursive: true });
  url = 'file:' + path.join(DATA_DIR, 'portal.db');
}
const client = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN });

const plain = rs => rs.rows.map(r => Object.fromEntries(rs.columns.map((c, i) => [c, r[i]])));

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  name TEXT,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT,
  category TEXT,
  price_usd REAL NOT NULL DEFAULT 5,
  price_inr REAL NOT NULL DEFAULT 99,
  file_path TEXT,
  file_name TEXT,
  published INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  product_id INTEGER NOT NULL,
  amount REAL NOT NULL,
  currency TEXT NOT NULL,
  provider TEXT NOT NULL,
  provider_ref TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY(user_id) REFERENCES users(id),
  FOREIGN KEY(product_id) REFERENCES products(id)
);

CREATE TABLE IF NOT EXISTS entitlements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  product_id INTEGER NOT NULL,
  order_id INTEGER,
  plan TEXT NOT NULL DEFAULT 'lifetime',
  expires_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(user_id, product_id)
);


CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS plans (
  code TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  price_usd REAL NOT NULL,
  price_inr REAL NOT NULL,
  duration_days INTEGER
);
`;

async function init() {
  await client.executeMultiple(SCHEMA);
  const has = async (table, col) => (await client.execute(`PRAGMA table_info(${table})`)).rows.some(r => r[1] === col);
  if (!(await has('orders', 'plan'))) await client.execute("ALTER TABLE orders ADD COLUMN plan TEXT NOT NULL DEFAULT 'life'");
  if (!(await has('entitlements', 'plan'))) await client.execute("ALTER TABLE entitlements ADD COLUMN plan TEXT NOT NULL DEFAULT 'lifetime'");
  if (!(await has('entitlements', 'expires_at'))) await client.execute('ALTER TABLE entitlements ADD COLUMN expires_at TEXT');
  if (!(await has('products', 'rank'))) await client.execute('ALTER TABLE products ADD COLUMN rank INTEGER NOT NULL DEFAULT 0');
  if (!(await has('products', 'youtube_url'))) await client.execute('ALTER TABLE products ADD COLUMN youtube_url TEXT');
  const plans = [['3m', '3 months access', 10, 499, 90], ['1y', '1 year access', 20, 999, 365], ['life', 'Lifetime access', 50, 2499, null], ['once', 'One-time purchase', 5, 99, null]];
  await syncBanks();
  for (const p of plans) await client.execute({ sql: 'INSERT OR IGNORE INTO plans (code, label, price_usd, price_inr, duration_days) VALUES (?,?,?,?,?)', args: p });
}
// Register the question banks listed in content/banks.json as products (new ones only; admin edits are kept).
// The four original placeholder samples are hidden so nobody is shown "replace this file" text.
async function syncBanks() {
  const file = path.join(__dirname, '..', 'content', 'banks.json');
  if (!fs.existsSync(file)) return;
  const { banks = [], retired = [] } = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const b of banks) {
    await client.execute({
      sql: `INSERT OR IGNORE INTO products (slug, title, description, category, price_usd, price_inr, file_path, file_name, published)
            VALUES (?,?,?,?,5,99,?,?,1)`,
      args: [b.slug, b.title, b.description, b.category, b.file, b.file],
    });
    // keep bank titles/descriptions in step with content/banks.json (e.g. when a bank grows from 50 to 100 questions)
    await client.execute({ sql: 'UPDATE products SET title=?, description=? WHERE slug=? AND (title<>? OR description<>?)', args: [b.title, b.description, b.slug, b.title, b.description] });
  }
  for (const s of retired) await client.execute({ sql: 'UPDATE products SET published=0 WHERE slug=?', args: [s] });
  await client.execute("UPDATE products SET published=0 WHERE slug IN ('manual-qa-interview-qa','selenium-automation-qa','api-testing-qa','ai-qa-testing-pack') AND file_path LIKE '%.txt'");
}

let ready = null;
const whenReady = () => (ready || (ready = init().catch(e => { ready = null; throw e; })));

// better-sqlite3-style API, but every call returns a promise.
const db = {
  prepare(sql) {
    const exec = async args => { await whenReady(); return client.execute({ sql, args }); };
    return {
      async get(...args) { return plain(await exec(args))[0]; },
      async all(...args) { return plain(await exec(args)); },
      async run(...args) { const rs = await exec(args); return { changes: rs.rowsAffected, lastInsertRowid: Number(rs.lastInsertRowid) }; },
    };
  },
  async exec(sql) { await whenReady(); return client.executeMultiple(sql); },
  ready: whenReady,
  client,
};
module.exports = db;
