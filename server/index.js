'use strict';
const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const db = require('./db');
const { sign, currentUser, requireAuth, requireAdmin } = require('./auth');

function adminEmails() {
  return (process.env.ADMIN_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
}
function isAdminEmail(email) { return adminEmails().includes(String(email || '').toLowerCase()); }
async function setting(key) {
  try { const r = await db.prepare('SELECT value FROM settings WHERE key=?').get(key); return r ? r.value : null; } catch { return null; }
}
async function setSetting(key, value) {
  await db.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, value);
}
const formats = require('./formats');
const codeSamples = require('./code');

const app = express();
// Express 4 does not catch rejected promises from async handlers: forward them to the error handler.
for (const m of ['get', 'post', 'put', 'delete']) {
  const orig = app[m].bind(app);
  app[m] = (p, ...h) => h.length === 0 ? orig(p) : orig(p, ...h.map(fn => typeof fn === 'function' && fn.length < 4
    ? (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next) : fn));
}
const CSP = "default-src 'self'; script-src 'self' 'unsafe-inline' https://www.paypal.com https://checkout.razorpay.com https://js.stripe.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data:; frame-src https://www.youtube.com https://www.youtube-nocookie.com https://www.paypal.com https://api.razorpay.com https://checkout.stripe.com; connect-src 'self' https://www.paypal.com https://api.razorpay.com https://lumberjack.razorpay.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
const PORT = process.env.PORT || 8787;
const ROOT = path.join(__dirname, '..');
const CONTENT_DIR = process.env.CONTENT_DIR || path.join(ROOT, 'content');
const PUBLIC_URL = process.env.PUBLIC_URL || `http://localhost:${PORT}`;
const SITE_NAME = process.env.SITE_NAME || 'AI & Quantum, simplified Learning Hub';

app.disable('x-powered-by');
// security headers on every response served by Express (vercel.json adds the same set for static files)
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy', CSP);
  next();
});
app.use(express.json({ limit: '1mb' }));

/* ---------------- helpers ---------------- */
const now = () => new Date().toISOString();



function isDumpSource(p) {
  if (!p.file_path) return false;
  return /\.(json|txt)$/i.test(p.file_path);
}

// FREE_LAUNCH (default on): everything is free to read and download, list prices stay visible. Set FREE_LAUNCH=0 to bring payments back.
const FREE_LAUNCH = process.env.FREE_LAUNCH !== '0';
function isFreeProduct(p) { return FREE_LAUNCH || (Number(p.price_usd) === 0 && Number(p.price_inr) === 0); }

function publicProduct(p, owned = false) {
  return {
    id: p.id, slug: p.slug, title: p.title, description: p.description,
    category: p.category, price_usd: p.price_usd, price_inr: p.price_inr,
    published: !!p.published, owned,
    is_free: isFreeProduct(p),
    launch_free: FREE_LAUNCH && !(Number(p.price_usd) === 0 && Number(p.price_inr) === 0),
    has_video: !!p.youtube_url,
    has_file: !!p.file_path,
    formats: isDumpSource(p) ? formats.FORMATS : [],
  };
}

let BANK_COUNTS = null;
function bankCount(slug) {
  if (!BANK_COUNTS) {
    BANK_COUNTS = {};
    try { for (const b of JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'content', 'banks.json'), 'utf8')).banks || []) if (b.count) BANK_COUNTS[b.slug] = b.count; } catch (e) { /* counts are optional */ }
  }
  return BANK_COUNTS[slug] || 0;
}
// prices must be plain non-negative numbers (they are rendered on the page)
const DEMO_PAYMENTS = process.env.ALLOW_DEMO_PAYMENTS === '1' && !process.env.VERCEL && process.env.NODE_ENV !== 'production';
function num(v, fallback) {
  if (v === undefined || v === null || v === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n < 1e7 ? n : fallback;
}
function quizPathFor(p) {
  if (!p || !p.file_path) return null;
  const f = path.join(__dirname, '..', 'content', 'quiz', path.basename(p.file_path).replace(/\.json$/i, '') + '.json');
  return fs.existsSync(f) ? f : null;
}
async function publicProductFor(p, userId) {
  const out = publicProduct(p, userId ? await ownsProduct(userId, p.id) : false);
  out.question_count = bankCount(p.slug);
  out.has_quiz = !!quizPathFor(p);
  out.has_code = codeSamples.hasCode(p.file_path);
  if (userId) {
    const e = await entitlementOf(userId, p.id);
    if (e) { out.plan = e.plan; out.expires_at = e.expires_at; out.expired = !out.owned; }
  }
  return out;
}

async function planByCode(code) {
  return await db.prepare('SELECT * FROM plans WHERE code=?').get(code) || await db.prepare("SELECT * FROM plans WHERE code='life'").get();
}

async function grant(userId, productId, orderId, planCode) {
  const plan = await planByCode(planCode || 'life');
  const expiresAt = plan.duration_days ? new Date(Date.now() + plan.duration_days * 86400000).toISOString() : null;
  // keep the best existing access: never shorten an entitlement that already runs longer
  const cur = await db.prepare('SELECT * FROM entitlements WHERE user_id=? AND product_id=?').get(userId, productId);
  if (cur) {
    const curActive = !cur.expires_at || cur.expires_at > new Date().toISOString();
    if (curActive && (cur.expires_at === null || (expiresAt && cur.expires_at >= expiresAt))) return;
    await db.prepare('UPDATE entitlements SET order_id=?, plan=?, expires_at=? WHERE id=?')
      .run(orderId || null, plan.code, expiresAt, cur.id);
    return;
  }
  await db.prepare('INSERT INTO entitlements (user_id, product_id, order_id, plan, expires_at) VALUES (?,?,?,?,?)')
    .run(userId, productId, orderId || null, plan.code, expiresAt);
}

async function entitlementOf(userId, productId) {
  return await db.prepare('SELECT * FROM entitlements WHERE user_id=? AND product_id=?').get(userId, productId) || null;
}

async function ownsProduct(userId, productId) {
  const e = await entitlementOf(userId, productId);
  if (!e) return false;
  return !e.expires_at || e.expires_at > new Date().toISOString();
}

/* ---------------- config / site ---------------- */
app.get('/api/config', async (req, res) => {
  res.json({
    siteName: SITE_NAME,
    freeLaunch: FREE_LAUNCH,
    currency: { usd: 5, inr: 99 },
    plans: await db.prepare("SELECT code, label, price_usd, price_inr, duration_days FROM plans WHERE code='once'").all(),
    payments: {
      stripe: !!await paySetting('stripe_secret_key'),
      razorpay: !!(await paySetting('razorpay_key_id') && await paySetting('razorpay_key_secret')),
      paypal: !!(await paySetting('paypal_client_id') && await paySetting('paypal_client_secret')),
      paypal_client_id: await paySetting('paypal_client_id') || null,
      demo: DEMO_PAYMENTS,
    },
  });
});

/* ---------------- public catalogue (no signup needed) ---------------- */
app.get('/api/catalogue', async (req, res) => {
  try {
    const abs = path.join(CONTENT_DIR, 'catalogue.json');
    if (!fs.existsSync(abs)) return res.json({ categories: [], courses: [] });
    const raw = JSON.parse(fs.readFileSync(abs, 'utf8'));
    const cats = raw.categories || [];
    const catName = Object.fromEntries(cats.map(c => [c.key, c.name]));
    let out = (raw.courses || []).map(c => ({ ...c, category: catName[c.cat] || c.cat }));
    const q = String(req.query.q || '').trim().toLowerCase();
    const cat = String(req.query.category || '').trim().toLowerCase();
    if (q) out = out.filter(c => (c.title + ' ' + c.category).toLowerCase().includes(q));
    if (cat) out = out.filter(c => c.cat === cat || String(c.category || '').toLowerCase() === cat);
    res.json({ categories: cats, courses: out });
  } catch (e) { res.status(500).json({ error: 'Could not read catalogue' }); }
});

// category icons (SVG) for the catalogue
app.get('/api/icons', async (req, res) => {
  try {
    const abs = path.join(CONTENT_DIR, 'icons.json');
    res.json(fs.existsSync(abs) ? JSON.parse(fs.readFileSync(abs, 'utf8')) : {});
  } catch (e) { res.json({}); }
});

/* ---------------- auth ---------------- */
app.post('/api/auth/signup', async (req, res) => {
  const { email, password, name } = req.body || {};
  if (!email || !password) return res.status(400).json({ error: 'Email and password required' });
  if (String(password).length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters' });
  const e = String(email).trim().toLowerCase();
  if (isAdminEmail(e)) return res.status(400).json({ error: 'This email cannot be used to sign up' });
  if (await db.prepare('SELECT 1 FROM users WHERE email=?').get(e)) return res.status(409).json({ error: 'That email is already registered' });
  const hash = bcrypt.hashSync(String(password), 10);
  const info = await db.prepare('INSERT INTO users (email, name, password_hash) VALUES (?,?,?)').run(e, name || null, hash);
  const user = { id: info.lastInsertRowid, email: e, name: name || null };
  res.json({ token: sign(user), user });
});

app.post('/api/auth/login', async (req, res) => {
  const { email, password } = req.body || {};
  const e = String(email || '').trim().toLowerCase();
  const row = await db.prepare('SELECT * FROM users WHERE email=?').get(e);
  if (!row || !bcrypt.compareSync(String(password || ''), row.password_hash)) {
    return res.status(401).json({ error: 'Invalid email or password' });
  }
  const user = { id: row.id, email: row.email, name: row.name };
  res.json({ token: sign(user), user });
});

app.get('/api/me', requireAuth, async (req, res) => {
  const u = await db.prepare('SELECT id, email, name, created_at FROM users WHERE id=?').get(req.user.id);
  const owned = await db.prepare(`
    SELECT p.* FROM entitlements e JOIN products p ON p.id = e.product_id
    WHERE e.user_id = ? ORDER BY e.created_at DESC`).all(req.user.id);
  const orders = await db.prepare(`
    SELECT o.*, p.title AS product_title FROM orders o
    LEFT JOIN products p ON p.id = o.product_id
    WHERE o.user_id = ? ORDER BY o.created_at DESC`).all(req.user.id);
  res.json({ user: u, owned: await Promise.all(owned.map(p => publicProductFor(p, req.user.id))), orders });
});

/* ---------------- storefront ---------------- */
app.get('/api/products', async (req, res) => {
  const u = currentUser(req);
  const rows = await db.prepare('SELECT * FROM products WHERE published=1 ORDER BY rank DESC, title COLLATE NOCASE ASC').all();
  res.json(await Promise.all(rows.map(p => publicProductFor(p, u ? u.id : null))));
});

app.get('/api/products/:slug', async (req, res) => {
  const u = currentUser(req);
  const p = await db.prepare('SELECT * FROM products WHERE slug=? AND published=1').get(req.params.slug);
  if (!p) return res.status(404).json({ error: 'Not found' });
  res.json(await publicProductFor(p, u ? u.id : null));
});

/* ---------------- checkout ---------------- */
app.post('/api/checkout', requireAuth, async (req, res) => {
  try {
    const { product_id, currency, plan: planCode } = req.body || {};
    const p = await db.prepare('SELECT * FROM products WHERE id=? AND published=1').get(product_id);
    if (!p) return res.status(404).json({ error: 'Product not found' });
    const plan = await planByCode(planCode || 'life');
    if (isFreeProduct(p)) return res.json({ free: true, message: 'This course is free right now — no payment needed. Open it and download or practise.' });
    if (await ownsProduct(req.user.id, p.id)) return res.json({ already_owned: true });

    const cur = (currency || 'USD').toUpperCase();
    const amount = cur === 'INR' ? plan.price_inr : plan.price_usd;

    if (cur === 'INR' && await paySetting('razorpay_key_id') && await paySetting('razorpay_key_secret')) {
      const Razorpay = require('razorpay');
      const rz = new Razorpay({ key_id: await paySetting('razorpay_key_id'), key_secret: await paySetting('razorpay_key_secret') });
      const order = await rz.orders.create({ amount: Math.round(amount * 100), currency: 'INR', receipt: `p${p.id}-u${req.user.id}-${Date.now()}` });
      const o = await db.prepare(`INSERT INTO orders (user_id, product_id, amount, currency, provider, provider_ref, status, plan)
        VALUES (?,?,?,?,?,?,'pending',?)`).run(req.user.id, p.id, amount, 'INR', 'razorpay', order.id, plan.code);
      return res.json({
        provider: 'razorpay',
        key_id: await paySetting('razorpay_key_id'),
        razorpay_order_id: order.id,
        amount: order.amount,
        currency: 'INR',
        order_id: o.lastInsertRowid,
        product: publicProduct(p),
      });
    }

    if (await paySetting('stripe_secret_key')) {
      const Stripe = require('stripe');
      const stripe = Stripe(await paySetting('stripe_secret_key'));
      const o = await db.prepare(`INSERT INTO orders (user_id, product_id, amount, currency, provider, status, plan)
        VALUES (?,?,?,?,?,'pending',?)`).run(req.user.id, p.id, amount, cur, 'stripe', plan.code);
      const session = await stripe.checkout.sessions.create({
        mode: 'payment',
        customer_email: req.user.email,
        line_items: [{
          price_data: {
            currency: cur.toLowerCase(),
            product_data: { name: p.title, description: p.description || undefined },
            unit_amount: Math.round(amount * 100),
          },
          quantity: 1,
        }],
        metadata: { order_id: String(o.lastInsertRowid), product_id: String(p.id), user_id: String(req.user.id) },
        success_url: `${PUBLIC_URL}/#/success?order=${o.lastInsertRowid}`,
        cancel_url: `${PUBLIC_URL}/#/store`,
      });
      await db.prepare('UPDATE orders SET provider_ref=? WHERE id=?').run(session.id, o.lastInsertRowid);
      return res.json({ provider: 'stripe', checkout_url: session.url, order_id: o.lastInsertRowid });
    }

    if (await paySetting('paypal_client_id') && await paySetting('paypal_client_secret')) {
      const paypal = require('@paypal/checkout-server-sdk');
      const env = await paySetting('paypal_env') === 'live'
        ? new paypal.core.LiveEnvironment(await paySetting('paypal_client_id'), await paySetting('paypal_client_secret'))
        : new paypal.core.SandboxEnvironment(await paySetting('paypal_client_id'), await paySetting('paypal_client_secret'));
      const client = new paypal.core.PayPalHttpClient(env);
      const o = await db.prepare(`INSERT INTO orders (user_id, product_id, amount, currency, provider, status, plan)
        VALUES (?,?,?,?,?,'pending',?)`).run(req.user.id, p.id, amount, cur, 'paypal', plan.code);
      const request = new paypal.orders.OrdersCreateRequest();
      request.prefer('return=representation');
      request.requestBody({
        intent: 'CAPTURE',
        purchase_units: [{
          reference_id: String(o.lastInsertRowid),
          description: p.title.slice(0, 127),
          amount: { currency_code: cur, value: Number(amount).toFixed(2) },
        }],
        application_context: {
          brand_name: SITE_NAME,
          user_action: 'PAY_NOW',
          return_url: `${PUBLIC_URL}/api/payment/paypal/return?order=${o.lastInsertRowid}`,
          cancel_url: `${PUBLIC_URL}/#/store`,
        },
      });
      const resp = await client.execute(request);
      await db.prepare('UPDATE orders SET provider_ref=? WHERE id=?').run(resp.result.id, o.lastInsertRowid);
      const approve = (resp.result.links || []).find(l => l.rel === 'approve');
      return res.json({ provider: 'paypal', approve_url: approve && approve.href, order_id: o.lastInsertRowid });
    }

    if (DEMO_PAYMENTS) {
      const o = await db.prepare(`INSERT INTO orders (user_id, product_id, amount, currency, provider, status, plan)
        VALUES (?,?,?,?,?,'paid',?)`).run(req.user.id, p.id, amount, cur, 'demo', plan.code);
      await grant(req.user.id, p.id, o.lastInsertRowid, plan.code);
      return res.json({ provider: 'demo', paid: true, order_id: o.lastInsertRowid });
    }

    res.status(503).json({ error: 'Payments are not configured yet. Set STRIPE_SECRET_KEY (or Razorpay keys for INR).' });
  } catch (err) {
    console.error('checkout error', err);
    res.status(500).json({ error: 'Checkout failed' });
  }
});

// Razorpay browser callback verification
app.post('/api/payment/razorpay/verify', requireAuth, async (req, res) => {
  const { razorpay_order_id, razorpay_payment_id, razorpay_signature, order_id } = req.body || {};
  const secret = await paySetting('razorpay_key_secret') || '';
  if (!secret) return res.status(503).json({ error: 'Payments are not configured' });
  const expected = crypto.createHmac('sha256', secret)
    .update(`${razorpay_order_id}|${razorpay_payment_id}`).digest('hex');
  const sigOk = typeof razorpay_signature === 'string' && razorpay_signature.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(razorpay_signature));
  if (!sigOk) return res.status(400).json({ error: 'Signature mismatch' });
  const o = await db.prepare('SELECT * FROM orders WHERE id=? AND user_id=?').get(order_id, req.user.id);
  if (!o) return res.status(404).json({ error: 'Order not found' });
  await db.prepare("UPDATE orders SET status='paid', provider_ref=? WHERE id=?").run(razorpay_payment_id, o.id);
  await grant(req.user.id, o.product_id, o.id, o.plan || 'life');
  res.json({ paid: true });
});

// PayPal: buyer returns here after approving; we capture the payment and unlock.
app.get('/api/payment/paypal/return', async (req, res) => {
  const orderId = Number(req.query.order);
  try {
    const o = await db.prepare('SELECT * FROM orders WHERE id=?').get(orderId);
    if (!o) return res.redirect('/#/store');
    if (o.status !== 'paid') {
      const paypal = require('@paypal/checkout-server-sdk');
      const env = await paySetting('paypal_env') === 'live'
        ? new paypal.core.LiveEnvironment(await paySetting('paypal_client_id'), await paySetting('paypal_client_secret'))
        : new paypal.core.SandboxEnvironment(await paySetting('paypal_client_id'), await paySetting('paypal_client_secret'));
      const client = new paypal.core.PayPalHttpClient(env);
      const request = new paypal.orders.OrdersCaptureRequest(o.provider_ref);
      request.requestBody({});
      const resp = await client.execute(request);
      if (resp.result.status === 'COMPLETED') {
        await db.prepare("UPDATE orders SET status='paid' WHERE id=?").run(orderId);
        await grant(o.user_id, o.product_id, orderId, o.plan || 'life');
      }
    }
    res.redirect(`/#/success?order=${orderId}`);
  } catch (err) {
    console.error('paypal capture error', err.message);
    res.redirect('/#/store');
  }
});

// Stripe webhook (raw body)
app.post('/api/webhooks/stripe', express.raw({ type: 'application/json' }), async (req, res) => {
  try {
    const Stripe = require('stripe');
    const stripe = Stripe(process.env.STRIPE_SECRET_KEY || '');
    const evt = stripe.webhooks.constructEvent(req.body, req.headers['stripe-signature'], process.env.STRIPE_WEBHOOK_SECRET || '');
    if (evt.type === 'checkout.session.completed') {
      const s = evt.data.object;
      const orderId = Number(s.metadata?.order_id);
      const o = await db.prepare('SELECT * FROM orders WHERE id=?').get(orderId);
      if (o && o.status !== 'paid') {
        await db.prepare("UPDATE orders SET status='paid', provider_ref=? WHERE id=?").run(s.id, orderId);
        await grant(o.user_id, o.product_id, orderId, o.plan || 'life');
      }
    }
    res.json({ received: true });
  } catch (err) {
    console.error('webhook error', err.message);
    res.status(400).send(`Webhook Error: ${err.message}`);
  }
});

/* ---------------- downloads ---------------- */
// Free products: download without an account, in any format.
app.get('/api/free/:productId/:format?', async (req, res) => {
  const p = await db.prepare('SELECT * FROM products WHERE id=? AND published=1').get(req.params.productId);
  if (!p) return res.status(404).json({ error: 'Not found' });
  if (!isFreeProduct(p)) return res.status(403).json({ error: 'This course is paid — sign in and purchase to download' });
  res.setHeader('Cache-Control', 'public, s-maxage=3600');
  return sendProductFile(p, req.params.format || req.query.format, res);
});

app.get('/api/download/:productId', requireAuth, async (req, res) => {
  const p = await db.prepare('SELECT * FROM products WHERE id=?').get(req.params.productId);
  if (!p) return res.status(404).json({ error: 'Not found' });
  if (!await ownsProduct(req.user.id, p.id)) return res.status(403).json({ error: 'Purchase required' });
  return sendProductFile(p, req.query.format, res);
});

async function sendProductFile(p, wantFormat, res) {
  if (!p.file_path) return res.status(404).json({ error: 'File not uploaded yet' });
  const abs = path.resolve(CONTENT_DIR, p.file_path);
  if (!abs.startsWith(path.resolve(CONTENT_DIR) + path.sep) || !fs.existsSync(abs)) {
    return res.status(404).json({ error: 'File missing on server' });
  }
  const want = String(wantFormat || '').toLowerCase();
  if (want && formats.FORMATS.includes(want)) {
    try {
      const built = await formats.build(abs, want);
      if (built) {
        const base = (p.file_name ? path.basename(p.file_name, path.extname(p.file_name)) : p.slug) + '.' + built.ext;
        res.setHeader('Content-Type', built.mime);
        res.setHeader('Content-Disposition', `attachment; filename="${base.replace(/[^\w.\-]+/g, '_')}"`);
        return res.send(built.buf);
      }
    } catch (err) {
      console.error('format build error', want, err.message);
      return res.status(500).json({ error: 'Could not build the ' + want.toUpperCase() + ' file' });
    }
  }
  return res.download(abs, p.file_name || path.basename(abs));
}

// Questions of a bank, for the in-page practice mode (free products: open; paid: owners only)
app.get('/api/practice/:productId', async (req, res) => {
  try {
    const p = await db.prepare('SELECT * FROM products WHERE (id=? OR slug=?) AND published=1').get(req.params.productId, req.params.productId);
    if (!p) return res.status(404).json({ error: 'Not found' });
    const u = currentUser(req);
    const allowed = isFreeProduct(p) || (u && await ownsProduct(u.id, p.id));
    if (!allowed) return res.status(403).json({ error: 'Purchase required' });
    if (!p.file_path) return res.status(404).json({ error: 'No questions yet' });
    const abs = path.resolve(CONTENT_DIR, p.file_path);
    if (!abs.startsWith(path.resolve(CONTENT_DIR) + path.sep) || !fs.existsSync(abs)) return res.status(404).json({ error: 'File missing' });
    const src = formats.readSource(abs);
    const samples = codeSamples.samplesFor(p.file_path);
    const items = (src.questions || []).map((it, i) => codeSamples.attach({ n: i + 1, q: it.q || '', a: it.a || '', topic: it.topic || '', level: it.level || '', hint: it.hint || '', explain: it.explain || '' }, samples));
    res.json({ id: p.id, slug: p.slug, title: p.title, is_free: isFreeProduct(p), count: items.length, items });
  } catch (e) { res.status(500).json({ error: 'Could not read the question bank' }); }
});

// Multiple-choice quiz of a bank (free products: open; paid: owners only)
app.get('/api/quiz/:productId', async (req, res) => {
  try {
    const p = await db.prepare('SELECT * FROM products WHERE (id=? OR slug=?) AND published=1').get(req.params.productId, req.params.productId);
    if (!p) return res.status(404).json({ error: 'Not found' });
    const u = currentUser(req);
    const allowed = isFreeProduct(p) || (u && await ownsProduct(u.id, p.id));
    if (!allowed) return res.status(403).json({ error: 'Purchase required' });
    const f = quizPathFor(p);
    if (!f) return res.status(404).json({ error: 'No quiz for this course yet' });
    const src = JSON.parse(fs.readFileSync(f, 'utf8'));
    res.json({ id: p.id, slug: p.slug, title: p.title, quiz_title: src.title || '', count: src.questions.length, items: src.questions });
  } catch (e) { res.status(500).json({ error: 'Could not read the quiz' }); }
});

// Private YouTube link — owners (and free banks) only. Returns an embed URL, never a public one.
app.get('/api/video/:productId', requireAuth, async (req, res) => {
  const p = await db.prepare('SELECT * FROM products WHERE id=? AND published=1').get(req.params.productId);
  if (!p) return res.status(404).json({ error: 'Not found' });
  if (!p.youtube_url) return res.status(404).json({ error: 'No video for this course yet' });
  if (!isFreeProduct(p) && !await ownsProduct(req.user.id, p.id)) return res.status(403).json({ error: 'Purchase required' });
  const embed = ytEmbed(p.youtube_url);
  if (!embed) return res.status(400).json({ error: 'The saved YouTube link is not valid' });
  res.json({ embed, url: p.youtube_url, title: p.title });
});

function ytEmbed(u) {
  const s = String(u || '').trim();
  let id = '';
  let m = s.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{11})/);
  if (m) id = m[1];
  else if (/^[\w-]{11}$/.test(s)) id = s;
  if (!id) return null;
  return 'https://www.youtube-nocookie.com/embed/' + id + '?rel=0&modestbranding=1';
}

/* ---------------- admin ---------------- */
app.get('/api/admin/products', requireAdmin, async (req, res) => {
  res.json(await db.prepare('SELECT * FROM products ORDER BY id DESC').all());
});

app.post('/api/admin/products', requireAdmin, async (req, res) => {
  const { slug, title, description, category, price_usd, price_inr, file_path, file_name, youtube_url, published } = req.body || {};
  if (!slug || !title) return res.status(400).json({ error: 'slug and title required' });
  try {
    const info = await db.prepare(`INSERT INTO products (slug, title, description, category, price_usd, price_inr, file_path, file_name, youtube_url, published)
      VALUES (?,?,?,?,?,?,?,?,?,?)`).run(slug, title, description || null, category || null,
      Number(price_usd ?? 5), Number(price_inr ?? 99), file_path || null, file_name || null, youtube_url || null, published === false ? 0 : 1);
    res.json(await db.prepare('SELECT * FROM products WHERE id=?').get(info.lastInsertRowid));
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.put('/api/admin/products/:id', requireAdmin, async (req, res) => {
  const p = await db.prepare('SELECT * FROM products WHERE id=?').get(req.params.id);
  if (!p) return res.status(404).json({ error: 'Not found' });
  const b = req.body || {};
  const next = {
    slug: b.slug ?? p.slug, title: b.title ?? p.title, description: b.description ?? p.description,
    category: b.category ?? p.category, price_usd: num(b.price_usd, p.price_usd), price_inr: num(b.price_inr, p.price_inr),
    file_path: b.file_path ?? p.file_path, file_name: b.file_name ?? p.file_name,
    youtube_url: b.youtube_url ?? p.youtube_url,
    published: b.published === undefined ? p.published : (b.published ? 1 : 0),
  };
  await db.prepare(`UPDATE products SET slug=?, title=?, description=?, category=?, price_usd=?, price_inr=?, file_path=?, file_name=?, youtube_url=?, published=? WHERE id=?`)
    .run(next.slug, next.title, next.description, next.category, next.price_usd, next.price_inr, next.file_path, next.file_name, next.youtube_url, next.published, p.id);
  res.json(await db.prepare('SELECT * FROM products WHERE id=?').get(p.id));
});

app.delete('/api/admin/products/:id', requireAdmin, async (req, res) => {
  await db.prepare('DELETE FROM products WHERE id=?').run(req.params.id);
  res.json({ ok: true });
});

app.get('/api/admin/orders', requireAdmin, async (req, res) => {
  res.json(await db.prepare(`SELECT o.*, p.title AS product_title, u.email AS user_email
    FROM orders o LEFT JOIN products p ON p.id=o.product_id LEFT JOIN users u ON u.id=o.user_id
    ORDER BY o.created_at DESC LIMIT 500`).all());
});


/* ---------------- admin: login + manage courses ---------------- */
// Admin sign-in: the admin email + the admin password. The password comes from
// ADMIN_PASSWORD (env) or is set once from the admin page (stored hashed in settings).
app.post('/api/admin/login', async (req, res) => {
  const { email, password } = req.body || {};
  const e = String(email || '').trim().toLowerCase();
  if (!isAdminEmail(e)) return res.status(401).json({ error: 'Wrong admin email or password' });
  const stored = await setting('admin_password_hash');
  const envPw = process.env.ADMIN_PASSWORD || '';
  let ok = false;
  if (stored) ok = bcrypt.compareSync(String(password || ''), stored);
  else if (envPw) ok = String(password || '') === envPw;
  else ok = false;
  if (!ok) return res.status(401).json({ error: stored || envPw ? 'Wrong admin password' : 'No admin password set yet — set one below or in ADMIN_PASSWORD' });
  const user = { id: 0, email: e, admin: true };
  res.json({ token: sign(user), user });
});

// First-time admin password setup (only works while no password exists)
app.post('/api/admin/setup', async (req, res) => {
  // first-time setup is for local use; on Vercel set ADMIN_PASSWORD in the environment instead
  if (process.env.VERCEL) return res.status(404).json({ error: 'Not found' });
  const { email, password } = req.body || {};
  const e = String(email || '').trim().toLowerCase();
  if (!isAdminEmail(e)) return res.status(401).json({ error: 'Wrong admin email' });
  if (await setting('admin_password_hash') || process.env.ADMIN_PASSWORD) return res.status(409).json({ error: 'Admin password already set — sign in instead' });
  if (String(password || '').length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters' });
  await setSetting('admin_password_hash', bcrypt.hashSync(String(password), 10));
  res.json({ token: sign({ id: 0, email: e, admin: true }), user: { email: e, admin: true } });
});

// admin login must survive the normal requireAdmin check
app.get('/api/admin/me', requireAdmin, async (req, res) => res.json({ email: req.user.email, admin: true }));

// list every course (including hidden ones)
app.get('/api/admin/courses', requireAdmin, async (req, res) => {
  res.json(await db.prepare('SELECT * FROM products ORDER BY published DESC, rank DESC, title COLLATE NOCASE ASC').all());
});

// add a course
app.post('/api/admin/courses', requireAdmin, async (req, res) => {
  const b = req.body || {};
  if (!b.title) return res.status(400).json({ error: 'Title is required' });
  const slug = String(b.slug || b.title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || ('course-' + Date.now());
  try {
    const info = await db.prepare(`INSERT INTO products (slug, title, description, category, price_usd, price_inr, file_path, file_name, youtube_url, published, rank)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(slug, b.title, b.description || null, b.category || null,
      Number(b.price_usd ?? 5), Number(b.price_inr ?? 99), b.file_path || null, b.file_name || null, b.youtube_url || null,
      b.published === false ? 0 : 1, Number(b.rank || 0));
    res.json(await db.prepare('SELECT * FROM products WHERE id=?').get(info.lastInsertRowid));
  } catch (e) { res.status(400).json({ error: e.message }); }
});

// hide / show (published toggle)
app.post('/api/admin/courses/:id/visibility', requireAdmin, async (req, res) => {
  const p = await db.prepare('SELECT * FROM products WHERE id=?').get(req.params.id);
  if (!p) return res.status(404).json({ error: 'Not found' });
  const next = req.body && req.body.published !== undefined ? (req.body.published ? 1 : 0) : (p.published ? 0 : 1);
  await db.prepare('UPDATE products SET published=? WHERE id=?').run(next, p.id);
  res.json(await db.prepare('SELECT * FROM products WHERE id=?').get(p.id));
});

// edit a course
app.put('/api/admin/courses/:id', requireAdmin, async (req, res) => {
  const p = await db.prepare('SELECT * FROM products WHERE id=?').get(req.params.id);
  if (!p) return res.status(404).json({ error: 'Not found' });
  const b = req.body || {};
  await db.prepare(`UPDATE products SET title=?, description=?, category=?, price_usd=?, price_inr=?, file_path=?, file_name=?, youtube_url=?, published=? WHERE id=?`)
    .run(b.title ?? p.title, b.description ?? p.description, b.category ?? p.category, num(b.price_usd, p.price_usd),
      num(b.price_inr, p.price_inr), b.file_path ?? p.file_path, b.file_name ?? p.file_name, b.youtube_url ?? p.youtube_url,
      b.published === undefined ? p.published : (b.published ? 1 : 0), p.id);
  res.json(await db.prepare('SELECT * FROM products WHERE id=?').get(p.id));
});

// remove a course (only allowed when nobody owns it, so purchases are never orphaned)
app.delete('/api/admin/courses/:id', requireAdmin, async (req, res) => {
  const p = await db.prepare('SELECT * FROM products WHERE id=?').get(req.params.id);
  if (!p) return res.status(404).json({ error: 'Not found' });
  const owners = (await db.prepare('SELECT COUNT(*) AS n FROM entitlements WHERE product_id=?').get(p.id)).n;
  if (owners > 0) return res.status(409).json({ error: `Cannot delete: ${owners} buyer(s) already own this course. Hide it instead.` });
  await db.prepare('DELETE FROM products WHERE id=?').run(p.id);
  res.json({ ok: true, id: p.id });
});

/* ---------------- payment accounts (admin connects them) ---------------- */
const PAY_KEYS = ['paypal_client_id', 'paypal_client_secret', 'paypal_env', 'stripe_secret_key', 'stripe_webhook_secret', 'razorpay_key_id', 'razorpay_key_secret'];

app.get('/api/admin/payments', requireAdmin, async (req, res) => {
  const out = {};
  for (const k of PAY_KEYS) {
    const v = await setting(k) || process.env[k.toUpperCase()] || '';
    out[k] = (k.endsWith('_secret') || k.endsWith('_key_secret')) ? (v ? '••••' + String(v).slice(-4) : '') : v;
  }
  out.configured = {
    paypal: !!(await setting('paypal_client_id') || process.env.PAYPAL_CLIENT_ID) && !!(await setting('paypal_client_secret') || process.env.PAYPAL_CLIENT_SECRET),
    stripe: !!(await setting('stripe_secret_key') || process.env.STRIPE_SECRET_KEY),
    razorpay: !!(await setting('razorpay_key_id') || process.env.RAZORPAY_KEY_ID) && !!(await setting('razorpay_key_secret') || process.env.RAZORPAY_KEY_SECRET),
  };
  res.json(out);
});

app.post('/api/admin/payments', requireAdmin, async (req, res) => {
  const b = req.body || {};
  for (const k of PAY_KEYS) {
    if (b[k] === undefined) continue;
    let v = String(b[k] || '').trim();
    if ((k.endsWith('_secret') || k.endsWith('_key_secret')) && /^•+/.test(v)) continue; // masked value left untouched
    await setSetting(k, v);
  }
  res.json({ ok: true });
});

async function paySetting(key) { return await setting(key) || process.env[key.toUpperCase()] || ''; }

/* ---------------- job-role tracks ---------------- */
require('./roles').mount(app, { db, formats, CONTENT_DIR, isFree: isFreeProduct, bankCount, quizPathFor });

/* ---------------- static frontend + search-engine pages ---------------- */
const seo = require('./seo')(app, { db, formats, ROOT, CONTENT_DIR, baseUrl: PUBLIC_URL, isFree: isFreeProduct });
app.use(express.static(path.join(ROOT, 'public')));
app.get('*', (req, res) => seo.notFound(req, res));

app.use((err, req, res, next) => {
  console.error('unhandled', err);
  if (res.headersSent) return next(err);
  res.status(500).json({ error: 'Server error' });
});

if (require.main === module) {
  app.listen(PORT, () => console.log(`QA portal running at ${PUBLIC_URL} (port ${PORT})`));
}
module.exports = app;
