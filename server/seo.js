'use strict';
/*
 * Search-engine friendly pages.
 * Every public page gets a real path, its own <title>, meta description, canonical tag and an <h1>
 * with crawlable content inside <main id="app">. The single-page app then takes over in the browser.
 *
 *   /                          home
 *   /library/<group>           one library group
 *   /course/<slug>             product page (first 10 questions as text)
 *   /course/<slug>/practice    interactive, noindex
 *   /course/<slug>/quiz        interactive, noindex
 *   /roles                     all job-role tracks
 *   /role/<key>                one job-role track (modules and banks)
 *   /role/<key>/practice|quiz  interactive, noindex
 *   /how-it-works              readme page
 *   /login /signup /my-library /admin /success   app pages, noindex
 */
const fs = require('fs');
const path = require('path');
const ROLES = require('./roles');
const codeSamples = require('./code');

const SITE = 'AI & Quantum, simplified Learning Hub';
const OWNER = 'Srini Pusuluri';

// keep in sync with LIB_GROUPS in server/app.html
const GROUPS = [
  { key: 'ai', name: 'AI, LLMs & Agents', cats: ['Generative AI, LLMs & Agents', 'Claude & Anthropic', 'Engineering', 'Cloud AI Platforms'], blurb: 'Generative AI, LLMs, RAG, agents, MCP, prompt engineering, Claude and AI platform interview questions with full answers.' },
  { key: 'ml', name: 'ML & Data', cats: ['Machine Learning, Deep Learning & Data', 'Data & Observability Platforms', 'Data & Databases'], blurb: 'Machine learning, deep learning, NLP, data science, data engineering and analytics interview questions with answers.' },
  { key: 'api', name: 'APIs & Microservices', cats: ['APIs & Microservices'], blurb: 'REST, GraphQL, gRPC, API security, microservices patterns and event-driven architecture questions with answers.' },
  { key: 'cloud', name: 'Cloud & DevOps', cats: ['AWS', 'Azure', 'DevOps & Cloud Native', 'Cloud, Monitoring & Networking Basics'], blurb: 'AWS, Azure, Docker, Kubernetes, Terraform and SRE interview questions with full answers.' },
  { key: 'prog', name: 'Programming & Tools', cats: ['Programming', 'Developer Tools'], blurb: 'Python, Java, Go, React, SQL, databases, Git and data structures questions with answers.' },
  { key: 'qa', name: 'QA & Testing', cats: ['QA & Testing'], blurb: 'Selenium, Playwright, Cypress, Appium, API and performance testing, ISTQB and AI testing questions with answers.' },
  { key: 'qc', name: 'Quantum', cats: ['Quantum Computing'], blurb: 'Quantum computing from basics to algorithms, error correction, hardware, security and industry use cases, with answers.' },
  { key: 'sf', name: 'Salesforce', cats: ['Salesforce'], blurb: 'Salesforce admin, developer, architect, Flow, integration, Data Cloud and Agentforce interview questions with answers.' },
  { key: 'intv', name: 'Interview & Career', cats: ['AI Career & Interview Prep', 'Indian IT Companies'], blurb: 'AI role interview prep and company-wise questions for TCS, Infosys, Wipro, HCLTech and other major employers, with answers.' },
  { key: 'more', name: 'Certifications & Security', cats: ['Certifications', 'Cybersecurity', 'Students & Teens'], blurb: 'Practice questions for AZ-900, Network+, cybersecurity and learning with AI tools, with answers.' }
];

const h = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : s; };
const ld = o => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`;

module.exports = function mount(app, { db, formats, ROOT, CONTENT_DIR, baseUrl, isFree }) {
  let TEMPLATE = null;
  const template = () => TEMPLATE || (TEMPLATE = fs.readFileSync(path.join(__dirname, 'app.html'), 'utf8'));
  const base = req => {
    const b = baseUrl || '';
    return /localhost|127\.0\.0\.1/.test(b) && req ? `${req.protocol}://${req.get('host')}` : b;
  };
  let BANKS = null;
  const counts = () => {
    if (!BANKS) {
      BANKS = {};
      try { for (const b of JSON.parse(fs.readFileSync(path.join(ROOT, 'content', 'banks.json'), 'utf8')).banks) BANKS[b.slug] = b; } catch (e) { /* optional */ }
    }
    return BANKS;
  };
  const products = async () => (await db.prepare('SELECT id, slug, title, description, category, file_path, price_usd, price_inr FROM products WHERE published=1 ORDER BY category COLLATE NOCASE, title COLLATE NOCASE').all());

  function page(req, res, o) {
    const b = base(req);
    const canon = b + (o.path === '/' ? '/' : o.path);
    let t = template();
    t = t.replace(/<title>[\s\S]*?<\/title>/, `<title>${h(o.title)}</title>`)
      .replace(/<meta name="description"[^>]*>/, `<meta name="description" content="${h(o.desc)}">`)
      .replace(/<meta property="og:title"[^>]*>/, `<meta property="og:title" content="${h(o.title)}">`)
      .replace(/<meta property="og:description"[^>]*>/, `<meta property="og:description" content="${h(o.desc)}">`)
      .replace('content="/img/og-image.png"', `content="${b}/img/og-image.png"`);
    const head = [
      `<link rel="canonical" href="${h(o.canonical ? b + o.canonical : canon)}">`,
      `<meta name="robots" content="${o.noindex ? 'noindex,follow' : 'index,follow,max-snippet:-1,max-image-preview:large'}">`,
      `<meta property="og:url" content="${h(canon)}">`, `<meta property="og:type" content="${o.ogType || 'website'}">`,
      `<meta property="og:site_name" content="${h(SITE)}">`, '<meta name="twitter:card" content="summary_large_image">',
      ...(o.jsonld || []).map(ld)
    ].join('\n');
    t = t.replace('</head>', head + '\n</head>').replace('<main id="app" tabindex="-1"></main>', `<main id="app" tabindex="-1">${o.body || ''}</main>`);
    res.status(o.status || 200).type('html');
    res.setHeader('Cache-Control', o.noindex || o.status === 404 ? 'no-cache' : 'public, s-maxage=3600, stale-while-revalidate=86400');
    res.send(t);
  }

  const listHtml = (items, bank) => `<ul class="seo-list">${items.map(p => `<li><a href="/course/${h(p.slug)}">${h(p.title)}</a></li>`).join('')}</ul>`;
  const groupOf = cat => GROUPS.find(g => g.cats.includes(cat)) || GROUPS[GROUPS.length - 1];
  const groupNav = () => `<nav aria-label="Library groups"><ul class="seo-list">${GROUPS.map(g => `<li><a href="/library/${g.key}">${h(g.name)}</a></li>`).join('')}</ul></nav>`;

  // ---- home
  app.get('/', async (req, res) => {
    const ps = await products();
    const total = Object.values(counts()).reduce((n, b) => n + (b.count || 0), 0);
    const blocks = GROUPS.map(g => {
      const items = ps.filter(p => groupOf(p.category) === g);
      return items.length ? `<h2><a href="/library/${g.key}">${h(g.name)}</a></h2>${listHtml(items)}` : '';
    }).join('');
    const roleBlock = `<h2><a href="/roles">Browse by job role</a></h2><ul class="seo-list">${ROLES.roles().map(r => `<li><a href="/role/${h(r.key)}">${h(r.name)}</a></li>`).join('')}</ul><h2>Browse by module</h2>`;
    page(req, res, {
      path: '/',
      title: `${SITE} — ${ps.length} interview question banks with answers`,
      desc: `${ps.length} question banks and about ${Math.floor(total / 1000)},000 interview questions with full answers for AI, LLMs, machine learning, cloud, QA, quantum, Salesforce and more. Practice free online or download as PDF.`,
      body: `<section class="section wrap seo"><h1>${h(SITE)}: interview question banks with full answers</h1><p>Practice free online, take a 10-question quiz, or download any bank as PDF, Word, PowerPoint, CSV, Excel or text.</p>${roleBlock}${blocks}</section>`,
      jsonld: [{ '@context': 'https://schema.org', '@type': 'WebSite', name: SITE, url: base(req) + '/', publisher: { '@type': 'Person', name: OWNER } }]
    });
  });

  // ---- library groups
  app.get('/library/:key', async (req, res) => {
    const g = GROUPS.find(x => x.key === req.params.key);
    if (!g) return notFound(req, res);
    const ps = (await products()).filter(p => groupOf(p.category) === g);
    page(req, res, {
      path: `/library/${g.key}`,
      title: `${g.name}: ${ps.length} interview question banks with answers | ${SITE}`,
      desc: clip(`${g.blurb} ${ps.length} banks, free to practice online.`, 158),
      body: `<section class="section wrap seo"><nav class="crumb"><a href="/">Library</a> / ${h(g.name)}</nav><h1>${h(g.name)} interview questions</h1><p>${h(g.blurb)}</p>${listHtml(ps)}<h2>Other groups</h2>${groupNav()}</section>`,
      jsonld: [{ '@context': 'https://schema.org', '@type': 'CollectionPage', name: g.name, url: base(req) + '/library/' + g.key }]
    });
  });

  // ---- job-role tracks
  const roleBanks = (r, bySlug) => r.modules.map(m => ({ name: m.name, items: m.banks.map(s => bySlug[s]).filter(Boolean) }));
  const roleNav = () => `<nav aria-label="Job roles"><ul class="seo-list">${ROLES.roles().map(r => `<li><a href="/role/${h(r.key)}">${h(r.name)}</a></li>`).join('')}</ul></nav>`;
  app.get('/roles', async (req, res) => {
    const ps = await products();
    const bySlug = Object.fromEntries(ps.map(p => [p.slug, p]));
    const items = ROLES.roles().map(r => {
      const n = new Set(r.modules.flatMap(m => m.banks).filter(s => bySlug[s])).size;
      return `<li><a href="/role/${h(r.key)}">${h(r.name)}</a>: ${h(r.blurb)} (${n} question banks)</li>`;
    }).join('');
    page(req, res, {
      path: '/roles',
      title: `Interview questions by job role: ${ROLES.roles().length} AI and quantum roles | ${SITE}`,
      desc: clip(`Interview prep by job role: AI engineer, RAG engineer, MLOps, LLMOps, data scientist, FDE, quantum AI and more. Each role combines its question banks into one track with practice, quizzes and downloads.`, 158),
      body: `<section class="section wrap seo"><nav class="crumb"><a href="/">Library</a> / Job roles</nav><h1>Interview questions by job role</h1><p>Each role combines the question banks it needs into one track you can practice, quiz yourself on or download.</p><ul class="seo-list">${items}</ul><h2>Browse by module instead</h2>${groupNav()}</section>`,
      jsonld: [{ '@context': 'https://schema.org', '@type': 'CollectionPage', name: 'Interview questions by job role', url: base(req) + '/roles' }]
    });
  });
  app.get('/role/:key', async (req, res) => {
    const r = ROLES.role(req.params.key);
    if (!r) return notFound(req, res);
    const ps = await products();
    const bySlug = Object.fromEntries(ps.map(p => [p.slug, p]));
    const mods = roleBanks(r, bySlug);
    const all = [...new Set(mods.flatMap(m => m.items.map(p => p.slug)))];
    const q = all.reduce((n, s) => n + ((counts()[s] || {}).count || 0), 0);
    page(req, res, {
      path: `/role/${r.key}`,
      title: `${r.name} interview questions and answers: ${q.toLocaleString('en-US')} questions | ${SITE}`,
      desc: clip(`${r.blurb} ${all.length} question banks, ${q} questions with answers, free to practice online.`, 158),
      body: `<section class="section wrap seo"><nav class="crumb"><a href="/">Library</a> / <a href="/roles">Job roles</a> / ${h(r.name)}</nav>
        <h1>${h(r.name)} interview questions</h1><p>${h(r.blurb)}</p>
        <p><strong>${all.length} question banks, ${q} questions with full answers.</strong> <a href="/role/${h(r.key)}/practice">Practice the whole track</a> · <a href="/role/${h(r.key)}/quiz">Take a mixed quiz</a> · <a href="/api/roles/${h(r.key)}/download/pdf" rel="nofollow">Download the combined PDF</a></p>
        ${mods.map(m => m.items.length ? `<h2>${h(m.name)}</h2>${listHtml(m.items)}` : '').join('')}
        <h2>Other job roles</h2>${roleNav()}</section>`,
      jsonld: [
        { '@context': 'https://schema.org', '@type': 'CollectionPage', name: `${r.name} interview questions`, description: r.blurb, url: base(req) + '/role/' + r.key },
        { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Library', item: base(req) + '/' },
          { '@type': 'ListItem', position: 2, name: 'Job roles', item: base(req) + '/roles' },
          { '@type': 'ListItem', position: 3, name: r.name, item: base(req) + '/role/' + r.key }] }
      ]
    });
  });
  for (const mode of ['practice', 'quiz']) {
    app.get(`/role/:key/${mode}`, (req, res) => {
      const r = ROLES.role(req.params.key);
      if (!r) return notFound(req, res);
      page(req, res, {
        path: `/role/${r.key}/${mode}`, canonical: `/role/${r.key}`, noindex: true,
        title: `${mode === 'quiz' ? 'Quiz' : 'Practice'}: ${r.name} | ${SITE}`,
        desc: `${mode === 'quiz' ? 'A mixed multiple-choice quiz' : 'Interactive practice'} for the ${r.name} track.`,
        body: `<section class="section wrap seo"><h1>${mode === 'quiz' ? 'Quiz' : 'Practice'}: ${h(r.name)}</h1><p><a href="/role/${h(r.key)}">Back to the ${h(r.name)} track</a></p></section>`
      });
    });
  }

  // ---- course pages
  async function courseData(slug) {
    const p = await db.prepare('SELECT * FROM products WHERE slug=? AND published=1').get(slug);
    if (!p) return null;
    let qs = [];
    try {
      if (p.file_path) {
        const abs = path.resolve(CONTENT_DIR, p.file_path);
        if (abs.startsWith(path.resolve(CONTENT_DIR) + path.sep) && fs.existsSync(abs)) qs = formats.readSource(abs).questions || [];
      }
    } catch (e) { /* page still renders without samples */ }
    return { p, qs };
  }

  app.get('/course/:slug', async (req, res) => {
    const d = await courseData(req.params.slug);
    if (!d) return notFound(req, res);
    const { p, qs } = d;
    const bank = counts()[p.slug] || {};
    const n = bank.count || qs.length;
    const free = isFree(p);
    const g = groupOf(p.category);
    const related = (await products()).filter(x => x.category === p.category && x.slug !== p.slug).slice(0, 8);
    const codes = codeSamples.samplesFor(p.file_path) || {};
    const sample = qs.slice(0, 10);
    const desc = clip(p.description || `${p.title}: ${n} questions with full answers.`, 158);
    const body = `<section class="section wrap seo">
      <nav class="crumb"><a href="/">Library</a> / <a href="/library/${g.key}">${h(g.name)}</a> / ${h(p.category || 'Course')}</nav>
      <h1>${h(p.title)}</h1>
      <p>${h(p.description || '')}</p>
      <p><strong>${n} questions with full answers.</strong> ${free ? 'Free to practice and download.' : ''}</p>
      <p><a href="/course/${h(p.slug)}/practice">Practice free</a> · <a href="/course/${h(p.slug)}/quiz">Take the 10-question quiz</a> · <a href="/api/free/${p.id}/pdf" rel="nofollow">Download PDF</a></p>
      ${sample.length ? `<h2>Sample questions and answers</h2><ol class="seo-qa">${sample.map(x => `<li><h3>${h(x.q)}</h3><p>${h(x.a)}</p>${codes[x.q] ? `<pre><code class="language-${h(codes[x.q].lang)}">${h(codes[x.q].code)}</code></pre>` : ''}</li>`).join('')}</ol><p>This is a preview of the first ${sample.length} of ${n} questions. <a href="/course/${h(p.slug)}/practice">Practice all ${n} questions</a>.</p>` : ''}
      ${related.length ? `<h2>More in ${h(p.category)}</h2>${listHtml(related)}` : ''}
    </section>`;
    page(req, res, {
      path: `/course/${p.slug}`, ogType: 'article',
      title: `${p.title} (with answers) | ${SITE}`.replace(/\s+/g, ' '),
      desc, body,
      jsonld: [
        { '@context': 'https://schema.org', '@type': 'Course', name: p.title, description: desc, url: base(req) + '/course/' + p.slug,
          provider: { '@type': 'Person', name: OWNER }, inLanguage: 'en', isAccessibleForFree: !!free,
          educationalLevel: 'Beginner to advanced', about: p.category || undefined,
          hasCourseInstance: { '@type': 'CourseInstance', courseMode: 'online', courseWorkload: 'PT2H' } },
        { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Library', item: base(req) + '/' },
          { '@type': 'ListItem', position: 2, name: g.name, item: base(req) + '/library/' + g.key },
          { '@type': 'ListItem', position: 3, name: p.title, item: base(req) + '/course/' + p.slug }] }
      ]
    });
  });

  for (const mode of ['practice', 'quiz']) {
    app.get(`/course/:slug/${mode}`, async (req, res) => {
      const p = await db.prepare('SELECT slug, title FROM products WHERE slug=? AND published=1').get(req.params.slug);
      if (!p) return notFound(req, res);
      page(req, res, {
        path: `/course/${p.slug}/${mode}`, canonical: `/course/${p.slug}`, noindex: true,
        title: `${mode === 'quiz' ? 'Quiz' : 'Practice'}: ${p.title} | ${SITE}`,
        desc: `${mode === 'quiz' ? 'A 10-question multiple-choice quiz' : 'Interactive practice'} for ${p.title}.`,
        body: `<section class="section wrap seo"><h1>${mode === 'quiz' ? 'Quiz' : 'Practice'}: ${h(p.title)}</h1><p><a href="/course/${h(p.slug)}">Back to the course page</a></p></section>`
      });
    });
  }

  // ---- app pages (not indexed)
  const appPages = { '/login': 'Sign in', '/signup': 'Create account', '/my-library': 'My library', '/admin': 'Admin', '/success': 'Payment received' };
  for (const [p, name] of Object.entries(appPages)) {
    app.get(p, (req, res) => page(req, res, { path: p, noindex: true, title: `${name} | ${SITE}`, desc: `${name} — ${SITE}`, body: `<section class="section wrap"><p class="muted">Loading…</p></section>` }));
  }

  // ---- how it works (the old readme page)
  app.get('/readme.html', (req, res) => res.redirect(301, '/how-it-works'));
  app.get('/how-it-works', (req, res) => {
    const b = base(req);
    let t = fs.readFileSync(path.join(ROOT, 'public', 'readme.html'), 'utf8');
    t = t.replace('</head>', `<link rel="canonical" href="${b}/how-it-works">\n<meta name="robots" content="index,follow">\n</head>`);
    res.type('html').setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
    res.send(t);
  });

  // ---- sitemap
  app.get('/sitemap.xml', async (req, res) => {
    const b = base(req);
    const ps = await products();
    const urls = ['/', ...GROUPS.filter(g => ps.some(p => groupOf(p.category) === g)).map(g => `/library/${g.key}`), '/roles', ...ROLES.roles().map(r => `/role/${r.key}`), '/how-it-works', ...ps.map(p => `/course/${p.slug}`)];
    res.type('application/xml').setHeader('Cache-Control', 'public, s-maxage=3600');
    res.send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(u => `<url><loc>${h(b + u)}</loc></url>`).join('\n')}\n</urlset>\n`);
  });
  app.get('/robots.txt', (req, res) => res.type('text/plain').send(`User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /admin\nDisallow: /login\nDisallow: /signup\nDisallow: /my-library\nSitemap: ${base(req)}/sitemap.xml\n`));

  function notFound(req, res) {
    page(req, res, { path: req.path, status: 404, noindex: true, title: `Page not found | ${SITE}`, desc: 'This page does not exist.',
      body: `<section class="section wrap seo"><h1>Page not found</h1><p><a href="/">Browse all question banks</a></p></section>` });
  }
  return { notFound };
};
