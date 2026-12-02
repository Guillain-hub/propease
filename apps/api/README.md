# PropEase API

The API is a NestJS modular monolith. It runs separately from the Next.js web
application and owns authentication, organisation access, domain operations, and
background work.

## Local development

For local development on Windows, start PostgreSQL and Redis. Docker Compose
can provide both services; alternatively, use PostgreSQL and a local Memurai
service listening on `127.0.0.1:6379`. From the repository root:

```powershell
docker compose up -d postgres redis
Copy-Item apps/api/.env.example apps/api/.env
```

Replace both JWT secret placeholders in `apps/api/.env` with unique random
values and keep `REDIS_URL=redis://127.0.0.1:6379` for local development.
Then install the API dependencies, generate the Prisma client, create the
development database migration, and start the API:

```powershell
npm --prefix apps/api install
npm run db:generate
npm --prefix apps/api run db:migrate -- --name init
npm run api:dev
```

The API listens on `http://localhost:4000` with the `/api/v1` prefix. The
database-backed health endpoint is `GET /api/v1/health`. Root-level scripts
`npm run api:build`, `npm run api:dev`, `npm run db:generate`, and
`npm run dev:all` are also available. `npm run dev:all` starts the Next.js
frontend and API together; PostgreSQL and Redis must still be reachable.
The API process also starts the BullMQ notification and rent-charge workers;
there is no separate worker command. The API checks Redis before listening and
exits with a diagnostic if it cannot connect. Production should continue to
provide its Upstash URL through its production `REDIS_URL` secret; the local
Memurai URL is only a development setting.

The Next.js login and registration forms call
`http://localhost:4000/api/v1/auth` by default and send authentication cookies
with credentialed requests. Set `NEXT_PUBLIC_API_URL` in the frontend
environment to override this base URL. Configure `APP_ORIGINS` to include the
exact local frontend origin, such as `http://localhost:3000` or
`http://localhost:3001`. The local example also allows the equivalent
`http://127.0.0.1:3000` and `http://127.0.0.1:3001` origins; restart the API
after changing `APP_ORIGINS`.

## Implemented workflows

- PostgreSQL/Prisma schema and migrations for users, organisations and
  memberships, properties and units, tenancies and leases, inspections, rent
  charges and allocations, deposits, expenses and utilities, maintenance,
  notices, notifications, files, subscriptions, and audit logs.
- Account registration creates the first organisation and owner membership in
  one transaction.
- Passwords are bcrypt-hashed. Access and refresh JWTs use separate secrets,
  httpOnly cookies, short access-token lifetimes, refresh-token rotation, and
  reuse detection.
- Organisation-scoped property routes verify active membership and role before
  reading or writing records.
- Helmet, a global request validation pipe, CORS allowlisting, and API
  throttling are enabled.
- Private S3 uploads/downloads use short-lived signed URLs; uploads are checked
  against their declared size and content type before becoming available.
- BullMQ retries queued transactional email through the configured Resend API, and a reusable
  server-side PDF service is available to domain modules.
- BullMQ generates monthly rent charges idempotently, marks unpaid charges
  overdue, and queues deduplicated email reminders three days before rent is due.
- Landlord endpoints cover properties, units, tenants and tenancy history,
  leases and documents, inspections and media, rent charges/payments/receipts,
  separate deposit ledgers, expenses and utility allocations, maintenance,
  notices, financial reports, collaborators, subscriptions, and organisation
  settings.
- Landlord reads and writes are scoped to active organisation membership.
  Subscription enforcement provides a 14-day trial, a three-day grace period,
  read-only access for 30 further days, and plan unit limits.
- Organisation memberships support owner, administrator, property manager,
  accountant, and maintenance staff roles. Managers are limited to assigned
  properties, accountants can manage organisation-wide financial workflows,
  and maintenance staff can view their assigned requests and update progress.
  Legacy `STAFF` memberships are restricted until an owner or administrator
  assigns a specific role.
- Properties can be linked to one organisation-specific property-owner record.
  Owner-filtered reports use property allocations, and managers can be assigned
  to multiple properties. The ownership migration backfills records from the
  previous user-based property owner where possible.
- File access follows the organisation role: managers can download files
  linked to assigned properties, accountants can download financial evidence,
  and only owners, administrators, managers, and accountants can upload files.
- Rent payments and expense/utility reversals are recorded in the ledger and
  audit history; manually entered payments are clearly identified as
  unverified. Maintenance actual costs create linked expense records.
- Financial and date invariants are enforced by database check constraints in
  the initial migrations.

The landlord route prefix is
`/api/v1/organisations/:organisationId/landlord`. Its module routes include:

- `GET /`, `GET|POST /properties`, `PATCH /properties/:propertyId`
- `GET /units`, `POST /properties/:propertyId/units`, `PATCH /units/:unitId`
- `GET|POST /tenants`, `GET|POST /tenancies`,
  `PATCH /tenants/:tenantId`, `PATCH /tenancies/:tenancyId/move-out`
- `GET|POST /leases`, `PATCH /leases/:leaseId/status`,
  `POST /leases/:leaseId/documents`, and
  `POST /tenant-lease-onboardings`
- `GET|POST /inspections`, `POST /inspections/:inspectionId/media`
- `GET|POST /rent/charges`, `POST /rent/charges/:chargeId/void`,
  `GET|POST /rent/payments`, `POST /rent/payments/:paymentId/reverse`,
  `GET /rent/payments/:paymentId/receipt`, and deposit transactions
- `GET|POST /expenses`, `GET|POST /utilities`, `GET|POST /maintenance`,
  `GET|POST /notices`, and `GET /reports/financial`
- `GET|POST /team`, `PATCH /team/:memberId`,
  `GET|POST /subscription`, subscription invoice payment submission,
  and `GET|PATCH /settings`

Tenant lease offers are created with
`POST /api/v1/organisations/:organisationId/landlord/tenant-lease-onboardings`.
The request contains `propertyId`, optional `unitId`, `tenant` details,
`moveInDate`, and a `lease` object (`startDate`, `endDate`, `rentAmount`,
`dueDay`, `depositAmount`, `paymentFrequency`, and optional `terms`). A missing
or null `unitId` creates a property-level rental tenancy without a synthetic
unit. The response includes tenant, tenancy, lease, and onboarding IDs, the
`PENDING_TENANT_REVIEW` status, expiration time, and whether email delivery
succeeded. `paymentFrequency` currently accepts `MONTHLY`, matching the API's
existing monthly rent-charge scheduler.

The tenant email links to the web app, which can use the public API routes
`GET /api/v1/tenant-lease-reviews/:token`,
`POST /api/v1/tenant-lease-reviews/:token/response` (body:
`{ "response": "ACCEPTED" | "CHANGES_REQUESTED" | "DECLINED", "message": "..." }`),
and `GET /api/v1/tenant-lease-reviews/:token/document`. Tokens are random,
expiring, single-response credentials; only their SHA-256 hashes are stored.
Agreement snapshots are immutable and versioned. A tenant response updates
the lease review status and creates an in-app manager notification; acceptance
does not record rent or deposit as paid. Managers can resend or update a pending
or change-requested offer with
`POST /api/v1/organisations/:organisationId/landlord/leases/:leaseId/tenant-lease-onboardings/resend`.

Organisation file uploads are handled by
`/api/v1/organisations/:organisationId/files`. Apply the committed Prisma
migrations in the target environment before using the new landlord routes:

```powershell
npm run db:generate
npm --prefix apps/api run db:deploy
```

The migration adds landlord workflow fields and seeds the trial and paid plans.
Back up the target database and verify the migration target before applying it;
this repository change does not apply or deploy migrations automatically.
Tenant archiving adds a nullable `archived_at` column. Tenant and unit archive
actions are restricted to users with the Admin role and preserve their
historical records; records with current or scheduled tenancies cannot be
archived.

Subscription payment proof is collected, but plan activation still requires an
administrator verification workflow that is not part of this landlord API.
Tenant-facing workflows and live payment processing are also outside this
implementation.
Password recovery uses a one-hour, single-use token sent through Resend. Team
invitations can be sent to people who do not yet have an account; their
seven-day, single-use registration link adds them directly to the invited
organisation. Invitations to existing users link them to sign in and accept
the pending invitation. Set `RESEND_API_KEY` and `EMAIL_FROM_ADDRESS` in the
private API environment. Verify the sender domain with Resend before sending
production email. Set `WEB_APP_URL` to the deployed frontend's public origin so
email links return to the correct app. The reset flow returns a generic
response regardless of whether an account exists, stores only a hash of the
token, and revokes existing sessions when the password changes.

Google sign-in is available to every account role. Existing accounts are
matched only by Google's verified email; new accounts can create a workspace
or join a valid invitation. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`,
and `GOOGLE_REDIRECT_URI` in the private API environment. Register the exact
callback URL with Google OAuth, for example
`http://localhost:4000/api/v1/auth/google/callback` for local development.
Email/password sign-in remains available as a fallback.

## Environment

`DATABASE_URL`, `JWT_ACCESS_SECRET`, and `JWT_REFRESH_SECRET` are required.
`APP_ORIGINS` is a comma-separated allowlist for the web application. The
Resend API key belongs only in the private environment and must not be
committed. Configure `S3_BUCKET` as a private bucket with
block-public-access enabled and a CORS policy allowing the web app to `PUT`
objects with the signed `Content-Type` header. The email sender address must
be verified by Resend.

When connecting to Supabase from an IPv4-only network, use the project's
session pooler connection details rather than its direct database host. Set
`DATABASE_URL` in the private `apps/api/.env` file using the session pooler
host and user shown in Supabase's database settings:

```text
postgresql://postgres.<project-ref>:<url-encoded-password>@aws-1-eu-central-1.pooler.supabase.com:5432/postgres?sslmode=require&schema=public
```

URL-encode special characters in the database password. Keep the actual
connection string private; never commit it or share it in logs. The direct
Supabase database host may require IPv6 connectivity.
The API sets Prisma's connection limit to five per process and retries
temporary session-pooler capacity errors during startup. Account for this limit
when sizing the database pool for the number of running API instances.
