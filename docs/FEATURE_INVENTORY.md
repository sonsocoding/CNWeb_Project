# Feature inventory and REST reference

**Verified** means the route or execution path exists in source. **Partial** means a path exists with a functional gap or external prerequisite called out below. **Missing** means there is no corresponding wired path in the audited repository. Runtime checks are recorded in the [technical audit](TECHNICAL_AUDIT.md).

| Capability | Status and source evidence |
| --- | --- |
| Storefront | Verified. Home landing, best sellers, category rows, review highlights, catalog filters and pagination, detail, informational pages, customer chat and cart/checkout layouts. See [customer routes](../frontend/src/app/app.routes.ts) and product landing service. |
| Auth and accounts | Verified source for register/resend, email verification, password login, OTP login, reset, profile/address editing, password change, refresh and logout, idle handling and admin guards. Partial in stock local config because generated verification links target the frontend API path. |
| Catalog and inventory | Verified admin product and category CRUD, product visibility states, stock edits, stock-aware cart and reservation cleanup. Product details use Redis cache. |
| Cart and orders | Verified guest client cart, authenticated server cart and pricing, checkout hold and countdown, order list/detail and pending cancellation, admin list/detail/status and event timeline. |
| VNPay | Partial end-to-end. Gateway signing, initiation, browser return, IPN, transaction recording, failure compensation, and non-production confirmation exist. Sandbox credentials and real callback delivery remain to be verified. |
| Reviews | Verified product reviews, purchase eligibility, one review per product/order, admin search/filter, feedback type configuration and action plans. Worker asynchronously classifies written feedback and proposes action plans. |
| Admin operations | Verified dashboard metrics and comparison charts, PDF export, store settings, users list, system config and logs UI. Traffic log UI is partial because the current middleware only logs to stdout. See [admin routes](../frontend/src/app/features/admin/admin.routes.ts). |
| Object storage and email | Verified admin presigned uploads, browser compression and media URL resolution. Email worker covers verification, OTP, password recovery and order notifications. Browser PUT, public reads and worker delivery require runtime validation. |
| AI assistants | Verified source for customer and admin chat, product copy enhancement, review sentiment/classification/action plans and daily admin advice. Local model/Gemini availability and actual model behavior remain open. |
| Search and recommendations | Verified lexical and hybrid search, chat product suggestions and storefront bestseller recommendations. Vector path requires Gemini embeddings and filled product embeddings. Missing a dedicated personal recommendation history or model. |
| Async and consistency | Verified RabbitMQ consumers, retry-by-reconnect, dead-letter routing for AI/order email, Redis locks, Lua reservations, optimistic cart writes and database transactions. See audit for delivery and concurrency limits. |
| Local automation and deployment | Partial. Compose infrastructure and host scripts exist. Missing a one-command full app bootstrap, committed SQL migrations, wired SSR build, and browser/integration regression suites. |

## Mounted routes

Each row except Swagger is relative to `/api`. A means ADMIN bearer, U means authenticated bearer, P means public, O means optional bearer. Callback signatures and cookies are checked by their handlers where applicable. Paths in each row are relative to the prefix.

| Prefix | Method and path |
| --- | --- |
| `/health` | P GET `/` (database connectivity) |
| `/auth` | P POST `/register`, `/login`, `/resend-verification`, `/refresh`, `/signout`, `/otp/request`, `/otp/verify`, `/forgot-password/request`, `/forgot-password/verify`, `/forgot-password/reset`; P GET `/verify-email`; U GET `/me`; U POST `/logout`, `/change-password` |
| `/users` | U GET/PATCH `/me`; A GET `/` |
| `/products` | P GET `/`, `/landing`, `/smart`, `/search`, `/:id`; A GET `/admin-list`; A POST `/`; A PUT/DELETE `/:id` |
| `/categories` | P GET `/`; A POST `/`; A PATCH/DELETE `/:id` |
| `/cart` | U GET `/`, `/pricing`; U PUT/DELETE `/items/:productId` |
| `/orders` | U POST `/`; U GET `/me`, `/me/:id`; U PATCH `/me/:id/cancel`; A GET `/`, `/:id`, `/:id/events`; A PATCH `/:id/status` |
| `/payments/vnpay` | U POST `/create`, `/reserve`, `/init`, `/pay`, `/cancel`, `/dev-confirm` (development/non-production only); P GET `/ipn`, `/verify` |
| `/feedbacks` | P GET `/product/:id`; U POST `/`; A GET `/`; A POST `/:id/action-plans`; A PATCH/DELETE `/action-plans/:planId` |
| `/feedback-types` | P GET `/`; A POST `/`, `/demo/analyze`; A PATCH `/:id` |
| `/dashboard` | A GET `/summary`, `/revenue-comparison`, `/export-pdf` |
| `/ai` | O POST `/chat`; A POST `/admin/chat`, `/enhance-product-description`; A GET `/mini-advice` |
| `/store-settings` | P GET `/`; A PUT `/` |
| `/system-config` | P GET `/public`; A GET `/`; A PUT `/bulk`, `/:key` |
| `/system-logs` | A GET `/`, `/export-pdf` |
| `/locations` | P GET `/provinces`, `/wards/:provinceId` |
| `/upload` | A GET `/presigned-url` |
| `/api-docs` | Public Swagger UI outside the API prefix. Router files under [modules](../backend/src/modules) and [app mounts](../backend/src/app.ts) are the source of truth. |

## Business workflows

- Registration stores pending account data and verification tokens in Redis. The email worker sends the link. Backend verification creates the PostgreSQL user and redirects back to the Angular confirmation page. Login uses bearer JWT and a rotating refresh cookie with hashed Redis state. OTP handles login soft-lockout and password recovery.
- Guest browsing is public. Authenticated cart writes check stock and availability and use Redis optimistic transactions. Pricing comes from current product rows. Checkout attaches a Redis hold and creates an order with an item and price snapshot. The order transaction conditionally decrements stock. Cancellation and expiry compensate stock for applicable pending orders.
- Angular initializes checkout and posts pay with the reference, then redirects to VNPay. Browser return and provider IPN can arrive in either order. The IPN checks signature, order state, amount and duplicate reference before recording a result. A separate browser return handler can also finalize success, with weaker guarantees described in the audit.
- Admin fulfills orders through validated transitions and event history. Eligible completed purchases can be reviewed. Text reviews enter PENDING, are analyzed asynchronously and appear in admin moderation and action-plan workflows.
- Admin media upload obtains a signed PUT URL, uploads from the browser, and saves the object key. View APIs resolve the appropriate media base and accept legacy absolute URLs.
