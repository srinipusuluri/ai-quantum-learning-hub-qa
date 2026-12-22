'use strict';
// Creates starter products + sample content files so the portal is not empty.
const fs = require('fs');
const path = require('path');
const db = require('./db');

const CONTENT_DIR = process.env.CONTENT_DIR || path.join(__dirname, '..', 'content');
fs.mkdirSync(CONTENT_DIR, { recursive: true });

const seeds = [
  {
    slug: 'manual-qa-interview-qa',
    title: 'Manual QA Interview Question Bank',
    category: 'Manual QA',
    description: '120 real interview questions with model answers: test cases, defect lifecycle, STLC, regression, UAT and tricky scenarios.',
    file: 'manual-qa-interview-qa.txt',
    body: `MANUAL QA INTERVIEW QUESTION BANK (sample file)\n\n1. What is the difference between a test plan and a test strategy?\n2. Explain the defect life cycle.\n3. How do you decide what to regress?\n4. What is the difference between smoke and sanity testing?\n5. Write test cases for a login page.\n\n(Replace this file in content/ with your real material.)\n`,
  },
  {
    slug: 'selenium-automation-qa',
    title: 'Selenium + Playwright Automation Q&A',
    category: 'Automation',
    description: 'Waits, locators, Page Object Model, frameworks, CI integration and 80 interview questions with answers.',
    file: 'selenium-automation-qa.txt',
    body: `SELENIUM + PLAYWRIGHT AUTOMATION Q&A (sample file)\n\n1. Explain explicit vs implicit waits.\n2. How do you handle dynamic elements?\n3. What is the Page Object Model?\n4. How do you run tests in parallel?\n5. Playwright vs Selenium — when do you pick each?\n\n(Replace this file in content/ with your real material.)\n`,
  },
  {
    slug: 'api-testing-qa',
    title: 'API Testing Q&A (REST + Postman)',
    category: 'API Testing',
    description: 'Status codes, auth, schema validation, Postman collections, contract testing and 60 interview questions.',
    file: 'api-testing-qa.txt',
    body: `API TESTING Q&A (sample file)\n\n1. Difference between 401 and 403?\n2. How do you test idempotency of a POST?\n3. What do you validate in a response?\n4. How do you test pagination?\n5. Contract testing basics.\n\n(Replace this file in content/ with your real material.)\n`,
  },
  {
    slug: 'ai-qa-testing-pack',
    title: 'AI-assisted QA & Testing AI Systems',
    category: 'AI QA',
    description: 'How to test LLM features, prompt evaluation, hallucination checks, test-data generation with AI, plus 50 interview questions.',
    file: 'ai-qa-testing-pack.txt',
    body: `AI-ASSISTED QA PACK (sample file)\n\n1. How do you test a chatbot for hallucination?\n2. What is an evaluation set?\n3. How do you use AI to generate test cases safely?\n4. Non-determinism in test assertions.\n5. Guardrail and safety testing.\n\n(Replace this file in content/ with your real material.)\n`,
  },
];

const insert = db.prepare(`INSERT OR IGNORE INTO products
  (slug, title, description, category, price_usd, price_inr, file_path, file_name, published)
  VALUES (?,?,?,?,?,?,?,?,1)`);

(async () => {
  for (const s of seeds) {
    const abs = path.join(CONTENT_DIR, s.file);
    if (!fs.existsSync(abs)) fs.writeFileSync(abs, s.body, 'utf8');
    await insert.run(s.slug, s.title, s.description, s.category, 5, 99, s.file, s.file);
  }
  console.log('Seeded', seeds.length, 'products into', CONTENT_DIR);
})().catch(e => { console.error(e); process.exit(1); });
