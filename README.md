# AI & Quantum, simplified Learning Hub

Live site: https://ai-quantum-learning-hub.vercel.app

A question-bank library for interview and exam preparation: **195 banks, about 17,400 questions with full answers**, covering AI and LLMs, machine learning and data, cloud and DevOps, QA and testing, quantum computing, Salesforce, APIs and microservices, Indian IT company interviews, certifications and more.

Every bank can be browsed, practised in the browser (hints and explanations, "Next" to move on) and downloaded as PDF, DOCX, PPTX, CSV, XLSX or TXT.

> The site is currently in **free-launch mode**: everything is free and no sign-in is needed. Bundle prices ($5 / $10 / $20, or ₹99 / ₹199 / ₹499) are shown for when paid plans begin.

## What's inside

| Area | Banks include |
|---|---|
| AI, LLMs & Agents | Generative AI, RAG, vector databases, prompt engineering, MCP, Claude, AI architecture |
| ML & Data | ML algorithms, data structures, data analyst / scientist / engineer, AI/ML engineer |
| Databases | SQL, BigQuery, Snowflake, NoSQL and other data platforms |
| APIs & Microservices | REST design, GraphQL/gRPC, API security and gateways, microservice patterns, event-driven systems |
| Cloud & DevOps | AWS, Azure, GCP, Docker, Kubernetes, Terraform, SRE |
| Programming & Tools | Python, Java, Go, React, Git/GitHub |
| QA & Testing | Selenium, Playwright, Cypress, Appium, JMeter/k6, BDD, AI-powered testing, ISTQB |
| Quantum | Fundamentals through algorithms, hardware and quantum ML |
| Salesforce | Admin, developer, architect, FDE and other role-based banks |
| Interview & Career | FDE, AI advisor, TCS / Infosys / Wipro and other Indian IT companies |

Each bank is one JSON file in [`content/`](content/): `{ title, category, questions: [{ q, a, topic, level }] }`, with 100 questions each (200 for the two FDE banks). The index is [`content/banks.json`](content/banks.json).

## Browse by job role

The home page opens on **30 job-role tracks** (AI Engineer, RAG Engineer, MLOps Engineer, Data Scientist, Forward Deployed Engineer, Quantum AI Engineer and more). Each role combines the banks it needs into modules, and the whole track or any module can be practised, quizzed (mixed 10-question quiz) or downloaded as one PDF, DOCX, PPTX, CSV, XLSX or TXT file. A **Browse by: Job role / Module (classic)** switcher brings back the original module layout; the choice is remembered in the browser.

- Roles are defined in [`content/roles.json`](content/roles.json): `{ key, name, blurb, modules: [{ name, banks: [slug] }] }`. A bank can sit in several roles. Nothing is copied; combined practice, quizzes and downloads are built from the member banks on request ([`server/roles.js`](server/roles.js)).
- Pages: `/roles`, `/role/<key>`, `/role/<key>/practice?module=N&shuffle=1`, `/role/<key>/quiz?module=N`.
- API: `GET /api/roles`, `GET /api/roles/:key/practice`, `GET /api/roles/:key/quiz`, `GET /api/roles/:key/download/:format` (each takes an optional `?module=N`).
- Salesforce, QA, company-specific and certification banks are not in a role yet; they stay in the classic view.

## Code samples in practice mode

Practice mode shows a **</> Code sample** button beside the hint when a question has one, and the sample also appears under the model answer, with a Copy button. Samples are in [`content/code/`](content/code/), one file per bank, keyed by the exact question text: `{ lang, samples: { "<question>": { lang, code } } }`. Banks with samples get a "</> Code" badge, and the first 10 samples appear on the course page for search engines.

So far: Python Basics (100 samples, each run with Python 3) and SQL Interview Questions (100 samples; 78 run as-is in SQLite, the rest are marked with their dialect, for example PostgreSQL or SQL Server).

## Tech stack

- **Server:** Node.js 18+, Express 4, run as a single Vercel serverless function ([`api/index.js`](api/index.js))
- **Front end:** one static page, [`server/app.html`](server/app.html), served with real paths (History API) and server-rendered SEO content, no build step
- **Database:** libSQL: Turso in production, a local SQLite file (`data/portal.db`) in development
- **Question banks:** JSON files synced into the database at start-up (`syncBanks()` in [`server/db.js`](server/db.js))
- **Payments (dormant while free):** Razorpay, Stripe and PayPal integrations

## Run locally

```bash
npm install
cp .env.example .env      # then set JWT_SECRET to a long random string
npm start                 # http://localhost:8787
```

Admin panel: `http://localhost:8787/#/admin`, for addresses listed in `ADMIN_EMAILS`.

## Environment variables

See [`.env.example`](.env.example) for the full list. The important ones:

| Variable | Purpose |
|---|---|
| `JWT_SECRET` | Required in production; use a long random value |
| `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` | Production database; leave empty locally to use `data/portal.db` |
| `FREE_LAUNCH` | When on, every bank is free to open and download |
| `ADMIN_EMAILS`, `ADMIN_PASSWORD` | Admin access |
| `PUBLIC_URL`, `SITE_NAME` | Site address and name |
| `RAZORPAY_*`, `STRIPE_*`, `PAYPAL_*` | Payment keys, only needed when paid plans start |

Never commit real secrets. `.env*` and `data/*.db` are git-ignored. Do not set `ALLOW_DEMO_PAYMENTS` in production.

## Deploy on Vercel

```bash
npx vercel link
npx vercel --prod
```

Set the environment variables above in the Vercel project first. New or changed banks in `content/` are picked up automatically when the function starts. Allow about 30 seconds after a deploy for the database sync.

## Adding a question bank

1. Add `content/<slug>.json` with the structure above (use levels `Beginner`, `Mid`, `Advanced`; keep questions unique).
2. Add an entry to `content/banks.json` (`slug`, `title`, `file`, `description`, `category`, `logo`, `count`).
3. Add a matching row to `content/catalogue.json` and a logo in `public/img/logos/` (the generic cloud icon is the fallback).
4. Deploy.

## API

- `GET /api/products`: all banks, with `question_count`
- `GET /api/products/:slug`: one bank
- `GET /api/practice/:id`: practice questions with hints
- `GET /api/free/:id/:format`: download as `pdf`, `docx`, `pptx`, `csv`, `xlsx` or `txt`
- `POST /api/auth/signup`, `POST /api/auth/login`, `GET /api/me`
- `POST /api/checkout`, `GET /api/download/:productId`: paid flow, inactive while free

## Notes

Answers were written with AI assistance and are meant for study. Fast-changing facts (versions, limits, prices, exam outlines) are marked "check current documentation"; please verify them against official sources before relying on them.
