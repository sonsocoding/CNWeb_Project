# Local development setup

The setup was verified on macOS 27.0 ARM64 with Node 24.21.0, npm 12.2.2, Docker Engine 29.4.1 and Compose 5.1.3. The host has 10 logical CPUs and 16 GiB memory. Docker ran the project images natively on Linux ARM64. Homebrew and pnpm 11.5.0 were available. Use npm for this repository's separate frontend and backend lockfiles.

Angular 17.3 officially lists Node 18 and 20. The locked SDKs require Node 20 or later. Node 20.19+ on the Node 20 line is the common compatibility baseline for the locked versions. The existing Node 24 installation passed this setup's build and smoke checks. [Angular compatibility](https://angular.dev/reference/versions) · [Prisma v6 requirements](https://www.prisma.io/docs/orm/v6/reference/system-requirements)

## 1. Configure and start infrastructure

From the repository root:

```sh
docker compose up -d postgres redis mailpit rabbitmq qdrant minio minio-create-bucket
docker compose ps -a
docker compose logs minio-create-bucket
docker compose exec -T postgres pg_isready -U admin -d ecommerce
docker compose exec -T rabbitmq rabbitmq-diagnostics -q ping
curl -fsS http://localhost:6333/readyz
curl -fsS http://localhost:9002/minio/health/live
curl -fsS http://localhost:8025/readyz
```

The stack binds published ports to loopback. If you previously used CNWeb PostgreSQL on port `5433`, change the port in your existing `DATABASE_URL` to `5434` and restart the API and AI worker. The Compose service keeps its existing data volume. The initializer should report the bucket and download policy and exit with status zero. The local MinIO image contains both the MinIO server and its client. The digest is pinned in Compose because the previous registry image denied access. Qdrant 1.17 uses `qdrant_117_data`. A previous volume from a newer release may have incompatible collection metadata and can be retained separately. [Pinned MinIO image](https://hub.docker.com/layers/tobi312/minio/RELEASE.2025-09-07T16-13-09Z/images/sha256-47325c7ef221fcb6ea2eca0c44aa5d6e892f4dffa58d93926152e3e76417277e)

| Service | Local address |
| --- | --- |
| Storefront and admin | [Storefront](http://localhost:4200/) · [Admin dashboard](http://localhost:4200/admin/dashboard) |
| Express API | [Health](http://localhost:3000/api/health) · [Swagger](http://localhost:3000/api-docs) |
| PostgreSQL and Redis | `localhost:5434` and `localhost:6380` |
| RabbitMQ | AMQP on `localhost:5672` · [Management](http://localhost:15672/) |
| Mailpit | SMTP on `localhost:1025` · [Inbox](http://localhost:8025/) |
| Qdrant | [Dashboard](http://localhost:6333/dashboard) · gRPC on `localhost:6334` |
| MinIO | API on `localhost:9002` · [Console](http://localhost:9003/) · bucket `ecommerce-products` |

The checked-in Compose file and backend example contain the existing isolated development service defaults. Optional tools can be started individually with Compose. Portainer has access to the Docker socket.

## 2. Populate the backend environment

From the repository root, create the file only if it does not already exist:

```sh
test -e backend/.env || (umask 077 && cp backend/.env.example backend/.env)
```

Set independent random values for `JWT_SECRET` and `APP_ENCRYPTION_KEY` in the ignored file. Generate each privately with `openssl rand -hex 32` and keep the encryption key stable for the life of encrypted data. Set file permissions with `chmod 600 backend/.env`.

| Setting | Local value or purpose |
| --- | --- |
| API and browser | `NODE_ENV=development`, `HOST=127.0.0.1`, `PORT=3000`, `API_BASE_URL=http://localhost:3000`, `CLIENT_URL=http://localhost:4200`. The API origin builds verification links, and the browser origin receives the verified redirect and CORS allowance. |
| Data and queues | Copy the local `DATABASE_URL`, `REDIS_URL`, and `RABBITMQ_URL` from the backend example. |
| Mail | `MAIL_HOST=localhost`, `MAIL_PORT=1025`, local `MAIL_FROM` from the example. Leave `MAIL_USER` and `MAIL_PASS` empty for Mailpit. |
| Media | Use the sample `AWS_*` entries for MinIO. Leave `CLOUDFRONT_URL` empty locally. |
| Gemini and Qdrant | `USE_GEMINI=true`, `GEMINI_MODEL=gemini-3.5-flash-lite`, `QDRANT_URL=http://localhost:6333`, no `QDRANT_API_KEY` for local Compose. Put your own `GEMINI_API_KEY` in this file when ready. |
| Local generation alternative | `LOCAL_LLM_URL` and `LOCAL_LLM_MODEL` control the optional OpenAI-compatible provider. It requires a separate model server. Embeddings still use Gemini. |
| VNPay Sandbox | `VNP_URL=https://sandbox.vnpayment.vn/paymentv2/vpcpay.html`, `VNP_RETURN_URL=http://localhost:4200/checkout/result`. Add the merchant-provided `VNP_TMN_CODE` and `VNP_HASH_SECRET` privately when available. |
| Other settings | Keep the example timeouts and stock/cache/session TTLs for the demo. `LOCATION_API_BASE` is optional and defaults to the hosted Vietnamese province/ward API. `HTTPS_ENABLED` and `TRUST_PROXY` are disabled for this loopback stack. |

## 3. Install, migrate, seed and run

In `backend/`:

```sh
npm ci
npx prisma validate
npx prisma migrate deploy
npx prisma migrate status
npm test -- --runInBand
```

The initial migration creates the 14 tables and supporting indexes, including `pg_trgm`. Apply it to a fresh database. For an older local database previously initialized with `db push`, compare its schema and explicitly baseline the migration only if it already matches. Keep existing data volumes.

Run `npm run db:seed` on a fresh, disposable demo database. It truncates business tables, resets IDs, inserts 50 products and 120 orders, and initializes the vector collection. Embedding generation starts only when a key is present. The seed no longer copies the env key into a database config row.

Start each command in its own terminal from `backend/`. Wait for both queue consumers before exercising notification or AI workflows.

```sh
npm run worker:email
npx ts-node src/workers/ai.worker.ts
npm run dev
```

In a fourth terminal from `frontend/`:

```sh
npm ci
npm start -- --host 127.0.0.1
```

### Demo accounts

This installation has admin `admin@admin.com` and customer `customer-b0a3fc44@demo.example`. The generated passwords are in `backend/.env.demo.local`, an ignored file with mode 600. For another installation, register an account through Mailpit and promote the intended admin through Prisma Studio on the local DB. Sign in again after changing the role. Reseeding replaces existing demo accounts.

### Enable external integrations later

- **Gemini** — Set `GEMINI_API_KEY` in `backend/.env`, then restart the API and AI worker. Confirm `use_gemini` is enabled in the admin system configuration, since a DB value takes precedence over env. From `backend/`, run `npx ts-node src/scripts/sync-qdrant.ts`. Check the success/failure totals and confirm `products` contains points before testing semantic search, both chatbots, product enhancement and written feedback. The local generation model is listed on the free tier. Model access and quota depend on the project. Existing installations can still use their prior generation model, and the embedding model stays `gemini-embedding-001`. [Gemini pricing](https://ai.google.dev/gemini-api/docs/pricing#gemini-3.5-flash-lite) · [Model availability](https://ai.google.dev/gemini-api/docs/deprecations#gemini-2.5-flash-models)
- **VNPay** — Fill in the sandbox merchant code and hash secret, then restart the API. Checkout sends `/checkout/result` as browser return. The server-to-server IPN is `/api/payments/vnpay/ipn` and needs a sandbox-reachable callback address if you want to test it. The loopback API has no external exposure. Use the authenticated development confirmation to exercise local checkout while waiting for credentials. [VNPay sandbox documentation](https://sandbox.vnpayment.vn/apis/)

## 4. Verification and shutdown

The [changelog](CHANGELOG.md) records the checks completed on this machine. For a fresh install, verify API health, product listing, both account roles, Mailpit verification delivery, admin summary, signed media upload/download, local stock reservation and release, and the Qdrant collection. Check `docker compose exec -T rabbitmq rabbitmqctl list_queues name consumers messages` when diagnosing workers.

Stop each host process with Ctrl+C and use `docker compose stop` from the root to retain local data.
