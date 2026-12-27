# Project context

TechNest Shop is an electronics storefront and operations console for a Web Technology course project. The customer and admin interfaces share one Angular application. An Express modular monolith serves both interfaces. Separate Node processes handle email and AI jobs. The local Compose file supplies infrastructure, while the application and workers run on the host.

This audit uses the code and lockfiles at baseline commit `d06dc59`. See the [feature and API inventory](FEATURE_INVENTORY.md), [local runbook](LOCAL_SETUP.md), [technical findings](TECHNICAL_AUDIT.md), and [implementation plan](IMPLEMENTATION_PLAN.md).

## Runtime architecture

```mermaid
flowchart LR
  Browser["Angular storefront and admin"] --> API["Express REST API"]
  Browser --> Store["MinIO / S3 media"]
  Browser --> MoMo["MoMo hosted payment"]
  MoMo --> API
  API --> PG["PostgreSQL via Prisma"]
  API --> Redis["Redis cache, sessions, cart and holds"]
  API --> MQ["RabbitMQ topic exchanges"]
  API --> AI["Gemini or local chat endpoint"]
  API --> Q["pgvector product embeddings (in PostgreSQL)"]
  API --> Store
  API --> Geo["Province and ward API"]
  MQ --> EW["Email worker"]
  MQ --> AW["AI worker"]
  EW --> SMTP["Mailpit / SMTP"]
  AW --> PG
  AW --> Q
  AW --> AI
```

| Area | Implementation |
| --- | --- |
| `frontend/src/app` | Standalone routed components, lazy admin routes, guards, interceptors, API services, and shared UI. Feature code covers catalog, auth, account, checkout, orders, and operations. |
| `backend/index.ts`, `backend/src/app.ts` | Environment loading, HTTP/optional HTTPS, shutdown, middleware and API mounts, health probe, stock cleanup and feedback sweeper. |
| `backend/src/modules` | Feature routers, authorization and request validation, controllers, business services and AI orchestration. |
| `backend/prisma` | PostgreSQL schema and destructive demo seeder. Migration folder contains metadata but no SQL migration history. |
| `backend/src/config`, `rabbitmq`, `workers`, `scripts` | Service clients, event contracts and publishing, worker entry points, and vector backfill. |
| Root and deployment files | Local and production Compose are distinct. Backend PM2 configuration, frontend Angular build targets and Vercel rewrites are present. Root npm manifest only declares PDFKit and its types. |

## Technology stack

The table gives lockfile versions. Compose gives image tags; unversioned or rolling tags can resolve differently on successive installs.

| Layer | Versions |
| --- | --- |
| Browser | Angular 17.3.12, Angular CLI 17.3.17, TypeScript 5.4.5, RxJS 7.8.2, Tailwind CSS 3.4.19, SCSS, Chart.js 4.5.1 |
| Backend | Node.js, Express 5.2.1, TypeScript 6.0.2, ts-node 10.9.2, Prisma and Prisma Client 6.19.3, Zod 4.4.3, bcrypt 6.0.0, jsonwebtoken 9.0.3, PDFKit 0.15.2 |
| Integrations | Redis client 5.11.0, amqplib 2.0.1, Google GenAI 1.49.0, AWS S3 SDK 3.1045.0, Nodemailer 8.0.5 |
| Testing | Backend Jest 30.4.2, ts-jest 29.4.9 and Supertest 7.2.2. Frontend Karma 6.4.4 and Jasmine 5.1.2. |
| Infrastructure | PostgreSQL 16 with pgvector, Redis 7 Alpine, RabbitMQ 3 management Alpine, unversioned MinIO and Mailpit. |
| SSR files | Angular SSR 17.3.17 and Express 4.22.1 are locked in the frontend, with server entry points in source. The configured Angular application build is browser-only. |

## Database and state ownership

[Prisma schema](../backend/prisma/schema.prisma) defines 14 models. Cart, verification and refresh state, stock holds and payment correlation also use Redis. Derived product vectors live in `Product.embedding` (pgvector). Media binaries live in object storage; product rows carry media keys or legacy URLs.

```mermaid
erDiagram
  USER ||--o{ ORDER : places
  CATEGORY ||--o{ PRODUCT : groups
  ORDER ||--o{ ORDER_ITEM : contains
  PRODUCT ||--o{ ORDER_ITEM : appears_in
  USER ||--o{ FEEDBACK : writes
  PRODUCT ||--o{ FEEDBACK : receives
  ORDER ||--o{ FEEDBACK : qualifies
  FEEDBACK_TYPE ||--o{ FEEDBACK : classifies
  FEEDBACK ||--o{ FEEDBACK_ACTION_PLAN : drives
  USER o|--o{ FEEDBACK_ACTION_PLAN : assigned_to
  ORDER ||--o{ PAYMENT_TRANSACTION : records
  ORDER ||--o{ ORDER_EVENT : tracks
  USER o|--o{ ORDER_EVENT : changes
```

| Models | Data and constraints |
| --- | --- |
| User, Category, Product | Unique user email, bcrypt password, role USER or ADMIN, and contact/address fields. Product belongs to a category and stores price, stock, status (AVAILABLE, UNAVAILABLE, DRAFT), and normalized title with B-tree and GIN trigram indexes. |
| Order, OrderItem | User, shipping address snapshot, total, timestamps and line quantities/unit prices. Orders have PENDING, CONFIRMED, SHIPPING, DONE or CANCELLED status, plus separate PENDING, PAID or FAILED payment state. |
| PaymentTransaction, OrderEvent | Stored gateway transactions on older orders (MoMo status is kept on the order itself). Timeline entries capture prior/new values and optional actor, cascade with order deletion. |
| Feedback, FeedbackType, FeedbackActionPlan | Unique order/product pair per review, active flag and unique name on type, optional sentiment and review text. Action plans have optional assignee and resolution, and cascade with feedback deletion. |
| StoreSetting, SystemConfig | Store identity, contact, logo and description. System config maps keys to string values and descriptions. Secrets written through config service can be encrypted. |
| SystemLog, DashboardDailyInsight | Standalone traffic log table and date-unique UTC daily advice with a string array of bullets. Current HTTP logging goes to stdout. |

## Local and production configuration

| Concern | Local | Production-oriented configuration in source |
| --- | --- | --- |
| Application | Host `ng serve`, nodemon/ts-node API, worker processes in separate terminals | Angular production build swaps API/media origins. Vercel SPA rewrite present. Compiled API and workers configured for PM2, with clustered API and one fork per worker. |
| Data services | Compose brings up PostgreSQL, Redis, RabbitMQ, Mailpit and MinIO | Production Compose contains only RabbitMQ with a dedicated volume and no host port. Host-running PM2 needs an explicitly reachable broker. Other services require separate configuration. |
| Media and email | MinIO path-style endpoints and Mailpit SMTP | S3 with optional CloudFront media base and authenticated SMTP when credentials are supplied. |
| TLS and throttling | Default HTTP on 3000, Angular on 4200. App-level global/auth/AI limiters skipped outside production, route-local auth limits remain. | Optional Node TLS/redirect or reverse proxy with trust setting. Production global/auth/AI throttles use Redis and skip loopback. |
| Configuration | `backend/.env`, host URLs | `backend/.env.production` under production mode, or injected environment. Public DNS, reverse proxy, networking and managed services are deployment work. |
