'use strict';
/*
 * Job-role tracks.
 * content/roles.json groups the existing question banks into job roles (AI Engineer, RAG Engineer, ...).
 * Each role has modules, each module lists bank slugs. A bank can sit in several roles.
 * Nothing is copied: practice, quiz and downloads for a role are combined from the member banks on request.
 *
 *   GET /api/roles                                  all roles with their modules and counts
 *   GET /api/roles/:key/practice?module=N           combined practice questions (module optional)
 *   GET /api/roles/:key/quiz?module=N&n=10          mixed multiple-choice quiz drawn from the member banks
 *   GET /api/roles/:key/download/:format?module=N   combined bank as pdf | docx | pptx | csv | xlsx | txt
 */
const fs = require('fs');
const path = require('path');
const codeSamples = require('./code');

const FILE = path.join(__dirname, '..', 'content', 'roles.json');
let ROLES = null;
function roles() {
  if (!ROLES) { try { ROLES = JSON.parse(fs.readFileSync(FILE, 'utf8')).roles || []; } catch (e) { ROLES = []; } }
  return ROLES;
}
const role = key => roles().find(r => r.key === key);
function modulesOf(r, mod) {
  if (mod === undefined || mod === null || mod === '') return r.modules.map((m, i) => ({ ...m, index: i }));
  const i = Number(mod);
  return Number.isInteger(i) && r.modules[i] ? [{ ...r.modules[i], index: i }] : null;
}
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

function mount(app, { db, formats, CONTENT_DIR, isFree, bankCount, quizPathFor }) {
  const published = async () => {
    const rows = await db.prepare('SELECT id, slug, title, category, file_path, price_usd, price_inr FROM products WHERE published=1').all();
    return Object.fromEntries(rows.map(p => [p.slug, p]));
  };
  const srcOf = p => {
    if (!p || !p.file_path) return null;
    const abs = path.resolve(CONTENT_DIR, p.file_path);
    if (!abs.startsWith(path.resolve(CONTENT_DIR) + path.sep) || !fs.existsSync(abs)) return null;
    return abs;
  };
  const shortTitle = t => String(t || '').replace(/\s+[—-]\s+\d+\s+(Practice\s+)?Questions.*$/i, '').trim();

  // resolve a role (or one module) to its free, published banks, module by module
  async function resolve(req, res) {
    const r = role(req.params.key);
    if (!r) { res.status(404).json({ error: 'Role not found' }); return null; }
    const mods = modulesOf(r, req.query.module);
    if (!mods) { res.status(404).json({ error: 'Module not found' }); return null; }
    const ps = await published();
    const seen = new Set();
    const out = mods.map(m => ({ name: m.name, index: m.index, banks: m.banks.map(s => ps[s]).filter(p => p && isFree(p) && !seen.has(p.slug) && seen.add(p.slug)) }));
    return { r, mods: out, moduleName: mods.length === 1 && req.query.module !== undefined && req.query.module !== '' ? mods[0].name : '' };
  }

  app.get('/api/roles', async (req, res) => {
    const ps = await published();
    res.setHeader('Cache-Control', 'public, s-maxage=600, stale-while-revalidate=86400');
    res.json(roles().map(r => {
      const modules = r.modules.map(m => {
        const banks = m.banks.filter(s => ps[s]);
        return { name: m.name, banks, question_count: banks.reduce((n, s) => n + bankCount(s), 0) };
      });
      const all = [...new Set(modules.flatMap(m => m.banks))];
      return { key: r.key, name: r.name, blurb: r.blurb, modules, bank_count: all.length, question_count: all.reduce((n, s) => n + bankCount(s), 0) };
    }));
  });

  app.get('/api/roles/:key/practice', async (req, res) => {
    const x = await resolve(req, res); if (!x) return;
    const items = [];
    for (const m of x.mods) for (const p of m.banks) {
      const abs = srcOf(p); if (!abs) continue;
      let src; try { src = formats.readSource(abs); } catch (e) { continue; }
      const bank = shortTitle(p.title), samples = codeSamples.samplesFor(p.file_path);
      for (const it of src.questions || []) items.push(codeSamples.attach({ n: items.length + 1, q: it.q || '', a: it.a || '', topic: it.topic || '', level: it.level || '', hint: '', explain: '', bank, bank_slug: p.slug, module: m.name }, samples));
    }
    res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
    res.json({ role: x.r.key, slug: x.r.key, title: x.r.name + (x.moduleName ? ' · ' + x.moduleName : ''), module: x.moduleName, is_free: true, count: items.length, items });
  });

  app.get('/api/roles/:key/quiz', async (req, res) => {
    const x = await resolve(req, res); if (!x) return;
    const n = Math.min(Math.max(parseInt(req.query.n, 10) || 10, 5), 30);
    const pool = [];
    for (const m of x.mods) for (const p of m.banks) {
      const f = quizPathFor(p); if (!f) continue;
      try { for (const q of JSON.parse(fs.readFileSync(f, 'utf8')).questions || []) pool.push({ ...q, bank: shortTitle(p.title) }); } catch (e) { /* skip a broken quiz file */ }
    }
    if (!pool.length) return res.status(404).json({ error: 'No quiz questions for this role yet' });
    res.setHeader('Cache-Control', 'no-store');
    const items = shuffle(pool).slice(0, n);
    res.json({ role: x.r.key, slug: x.r.key, title: x.r.name + (x.moduleName ? ' · ' + x.moduleName : ''), quiz_title: 'Mixed quiz', pool: pool.length, count: items.length, items });
  });

  const BUILT = new Map(); // warm-instance cache of combined downloads
  app.get('/api/roles/:key/download/:format', async (req, res) => {
    const fmt = String(req.params.format || '').toLowerCase();
    if (!formats.FORMATS.includes(fmt)) return res.status(400).json({ error: 'Unknown format' });
    const x = await resolve(req, res); if (!x) return;
    const key = `${x.r.key}|${req.query.module ?? ''}|${fmt}`;
    let built = BUILT.get(key);
    if (!built) {
      const questions = [];
      for (const m of x.mods) for (const p of m.banks) {
        const abs = srcOf(p); if (!abs) continue;
        let src; try { src = formats.readSource(abs); } catch (e) { continue; }
        const bank = shortTitle(p.title);
        for (const it of src.questions || []) questions.push({ q: it.q, a: it.a, topic: it.topic ? `${bank} · ${it.topic}` : bank, level: it.level });
      }
      const title = `${x.r.name}${x.moduleName ? ' · ' + x.moduleName : ''}: ${questions.length} interview questions with answers`;
      try { built = await formats.buildBank({ title, category: 'Job role track', questions }, fmt); }
      catch (e) { console.error('role build error', key, e.message); return res.status(500).json({ error: 'Could not build the ' + fmt.toUpperCase() + ' file' }); }
      if (BUILT.size > 40) BUILT.clear();
      BUILT.set(key, built);
    }
    const name = `${x.r.key}${x.moduleName ? '-' + x.moduleName.toLowerCase().replace(/[^a-z0-9]+/g, '-') : ''}-interview-questions.${built.ext}`;
    res.setHeader('Content-Type', built.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.setHeader('Cache-Control', 'public, s-maxage=86400, stale-while-revalidate=604800');
    res.send(built.buf);
  });
}

module.exports = { roles, role, mount };
