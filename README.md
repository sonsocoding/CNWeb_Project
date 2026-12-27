# TechNest Shop

TechNest Shop is an AI-powered e-commerce platform built for a university Web Technology course.

## AI algorithms and search

### Hybrid retrieval and ranking

TechNest Shop runs three product-retrieval methods in parallel and combines their results.

| Retrieval method | Implementation |
| --- | --- |
| **Prefix matching** | Case-insensitive prefix matching on product names and accent-normalized titles supports Vietnamese queries with or without diacritics. |
| **Trigram similarity** | PostgreSQL `pg_trgm` compares overlapping character triples and ranks fuzzy matches against the original and normalized titles. Product titles have a GIN trigram index. |
| **Semantic retrieval** | Gemini `gemini-embedding-001` generates **768-dimensional, L2-normalized vectors**. Product indexing uses `RETRIEVAL_DOCUMENT`, queries use `RETRIEVAL_QUERY`, and pgvector searches by cosine similarity with a **0.62 score threshold**. |

The short-list search used by the chatbot combines the three result lists with **Reciprocal Rank Fusion (RRF)**. Each source contributes `1 / (50 + rank)` for a product, where the first result has rank 1. Products that rank well across several sources rise in the combined list. The paginated storefront search instead takes prefix matches first, then trigram matches, then vector hits, deduplicates them, and reapplies catalog filters before pagination. Lexical search still works when Gemini is unavailable.

Product creation and updates queue vector synchronization through RabbitMQ. The AI worker upserts or removes vectors as product availability changes. A separate backfill indexes existing products. Storefront best sellers use a separate ranking based on quantities sold in completed orders. [Product search](backend/src/modules/product/product.service.ts) · [Vector service](backend/src/modules/ai/ai.service.ts)

### Chatbots and business AI

| Capability | How it works |
| --- | --- |
| **Customer chatbot** | A model extracts a structured intent and arguments. The backend dispatches supported tools such as product search, navigation, order lookup, and stock-aware cart addition. It uses tool results to generate a reply with product cards or actions. Recently shown products provide context for follow-up requests. Basic greetings can bypass the model. |
| **Admin chatbot** | A separate role-gated orchestrator queries actual Prisma and dashboard data for revenue, orders, customers, products, and stock alerts before generating its response. |
| **Provider selection** | A shared JSON generation interface supports Gemini with structured output and a local OpenAI-compatible model endpoint. The database-backed system configuration selects the provider. Embeddings use Gemini. |
| **Feedback sentiment and action plans** | Written reviews enter a pending state. The AI worker analyzes the comment and rating against configured feedback types, predicts sentiment, and proposes action plans. Classification and plans are saved in a single PostgreSQL transaction. |
| **Product copy and daily recommendations** | AI improves or generates product descriptions from product information. The dashboard compares weekly metrics, caches advice once per UTC day, and generates rule-based advice when Gemini is unconfigured. |

[AI modules and prompts](backend/src/modules/ai) · [AI worker](backend/src/workers/ai.worker.ts)

## Commerce and backend engineering

- **Storefront and operations.** The storefront includes catalog filters, carts, checkout, order tracking, and reviews. The admin dashboard manages products, categories, stock, and order fulfillment, and includes revenue comparison and PDF reports.
- **Authentication and roles.** Email verification, OTP and password reset, role-based authorization, short-lived JWTs, rotating refresh cookies, and Redis-backed session state.
- **Concurrent checkout.** Redis Lua scripts atomically reserve inventory with expiry and avoid counting the same reservation twice. A Redis lease coordinates expiry cleanup, and PostgreSQL transactions conditionally decrement stock. Cancellation and failure paths can restore inventory.
- **Payments.** Cash on delivery and MoMo sandbox; MoMo results are confirmed with MoMo's query API before an order is marked paid.
- **VNPay and order audit.** HMAC-signed payment URLs, browser return handling, verified IPN with amount checks and duplicate detection, stored transactions, and an order event timeline.
- **Background work and recovery.** Durable RabbitMQ queues process product indexing, feedback, and email. The AI worker uses prefetch 1, manual acknowledgments, and a dead-letter queue for failures. A scheduled sweeper republishes stale pending feedback jobs.
- **Object storage.** Admin image uploads go directly to MinIO or S3 using presigned PUT URLs. The local stack also includes Mailpit for verification, OTP, and order email testing.

See the [feature inventory](docs/FEATURE_INVENTORY.md) for API routes and the [technical audit](docs/TECHNICAL_AUDIT.md) for implementation details and known limits. Live Gemini and VNPay Sandbox flows require provider credentials.

## Run locally

Use Node.js, npm, and Docker with Compose v2 or newer. The local setup was verified on Apple Silicon with Node 24.21.0 and npm 12.2.2. See the [local setup guide](docs/LOCAL_SETUP.md) for runtime compatibility and service checks.

### 1. Start infrastructure

From the repository root, start PostgreSQL, Redis, RabbitMQ, MinIO, and Mailpit.

```sh
docker compose up -d postgres redis rabbitmq minio minio-create-bucket mailpit
docker compose ps -a
```

PostgreSQL is available on host port `5434`. The MinIO bucket initializer should exit with status zero. The other six services should stay running.

### 2. Configure, install, and migrate

From the repository root, create the ignored backend environment file if needed.

```sh
test -e backend/.env || (umask 077 && cp backend/.env.example backend/.env)
```

Set `HOST=127.0.0.1` and keep the local `DATABASE_URL` on port `5434`. Generate separate values for `JWT_SECRET` and `APP_ENCRYPTION_KEY` with `openssl rand -hex 32` and keep the encryption key stable. The [backend environment example](backend/.env.example) supplies the other local service settings. Keep each developer’s `backend/.env` private.

From `backend/`:

```sh
npm ci
npx prisma migrate deploy
npm test -- --runInBand
```

On a fresh local database, run `npm run db:seed` from `backend/` to create products, orders, reviews, and the demo accounts below. **The seed replaces existing business data.**

From `frontend/`, run `npm ci`.

### 3. Start the applications and workers

Run each command in its own terminal.

| Directory | Command |
| --- | --- |
| `backend/` | `npm run worker:email` |
| `backend/` | `npx ts-node src/workers/ai.worker.ts` |
| `backend/` | `npm run dev` |
| `frontend/` | `npm start -- --host 127.0.0.1` |

Wait for both workers to report that they are consuming queues before testing email or AI jobs.

## Open the app

| Interface | URL |
| --- | --- |
| Storefront | [localhost:4200](http://localhost:4200/) |
| Admin dashboard | [localhost:4200/admin/dashboard](http://localhost:4200/admin/dashboard) |
| Backend API | [Health check](http://localhost:3000/api/health) · [Swagger](http://localhost:3000/api-docs) |
| Service consoles | [Mailpit](http://localhost:8025/) · [RabbitMQ](http://localhost:15672/) · [MinIO](http://localhost:9003/) |

### Local demo accounts

The seed creates these accounts when the database host is loopback and `NODE_ENV` is outside production.

| Role | Email | Local demo password |
| --- | --- | --- |
| Admin | `admin@gmail.com` | `admin123@!` |
| Customer | `user@gmail.com` | `user123@!` |

Use separate credentials for any hosted demo. To try registration or OTP locally, open the message in [Mailpit](http://localhost:8025/).

## Test payments with MoMo

Choose **Pay with MoMo** at checkout. It works locally and on the hosted demo with no setup: the backend defaults to [MoMo's published sandbox keys](https://github.com/momo-wallet/payment). No real money moves.

On MoMo's page, pick **Visa/Master/JCB** and enter:

| Field | Value |
| --- | --- |
| Card number | `4111 1111 1111 1111` |
| Expiry / CVC | `05/30` / `111` |
| Name / phone | `NGUYEN VAN A` / `0987654321` |

- MoMo also documents the test ATM card `9704 0000 0000 0018` (`03/07`, `NGUYEN VAN A`), but the sandbox rejected it when tried in December 2026.
- Paying from the MoMo wallet needs MoMo's test app and a test account (not tried).
- Keep test orders small; MoMo limits the amount per transaction.
- To use your own merchant keys, set `MOMO_PARTNER_CODE`, `MOMO_ACCESS_KEY` and `MOMO_SECRET_KEY` in the backend environment.

## Local integrations still to configure

The local stack provides the storefront, admin UI, database, queues, image storage and test email. Gemini and VNPay Sandbox require credentials supplied separately by each developer.

- **Gemini** — Add `GEMINI_API_KEY` to `backend/.env`, restart the API and AI worker, then run `npx ts-node src/scripts/sync-embeddings.ts` from `backend/` to index products. Confirm the admin `use_gemini` setting is enabled. The key enables chat, AI review analysis, description generation and embeddings. Backfill the product embeddings to demo semantic search with seeded products.
- **VNPay Sandbox** — Add `VNP_TMN_CODE` and `VNP_HASH_SECRET` to `backend/.env` and restart the API. Keep `VNP_URL` set to the sandbox gateway and `VNP_RETURN_URL` set to [`http://localhost:4200/checkout/result`](http://localhost:4200/checkout/result). Testing server-to-server IPN also requires a registered public HTTPS callback at `/api/payments/vnpay/ipn`. The [local setup guide](docs/LOCAL_SETUP.md#enable-external-integrations-later) covers the credential-free development confirmation and remaining provider checks.

Keep provider credentials in the ignored environment file. Stop the app processes with Ctrl+C and run `docker compose stop` from the root to retain local data.

The System Logs screen reads database records, while new HTTP request logs currently go to stdout.

## Deployment

Demo: <https://cnweb-project.vercel.app> (the backend sleeps when idle, so the first request can take about a minute).

A push or merge into `main` deploys automatically: Vercel builds the frontend, and [the deploy workflow](.github/workflows/deploy.yml) asks Render to rebuild the backend. It needs the repository secret `RENDER_DEPLOY_HOOK`.

### Before you push or open a PR

Deployment does **not** run the tests, so run them yourself:

```bash
cd backend && npm test && npm run build
```

```bash
cd frontend && npm run build
```

## Project documentation

- [Local setup and troubleshooting](docs/LOCAL_SETUP.md)
- [Architecture and technology stack](docs/PROJECT_CONTEXT.md)
- [Feature inventory and API routes](docs/FEATURE_INVENTORY.md)
- [Technical audit](docs/TECHNICAL_AUDIT.md)
- [Changelog](docs/CHANGELOG.md)
- [Archived original README](docs/README_LEGACY.md), including the original technology stack, production deployment, HTTPS configuration, and engineering notes.

License: ISC. See [backend/package.json](backend/package.json).
