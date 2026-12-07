# PropEase Performance Audit

## Executive summary

The supplied `GET /dashboard 200 in 5121ms` line is from the Next.js development server and does not include the dashboard's client-side API loading. A signed-in production-web trace shows the page shell arriving in 828ms, but dashboard data requests continue for about 20.3 seconds. The dominant remaining delay is the authenticated API fan-out and slow API responses, not delivery of the HTML shell.

The latest trace confirms the targeted changes are active: the dashboard issues one `/auth/me` request, fetches notification data through `/landlord/activity` rather than the full dashboard aggregate, and no longer issues the unused duplicate aggregate from the Properties workspace. These changes remove redundant work, but they do not solve the long tail of slow workspace API calls.

## Measurement method and scope

- The web measurements used a production Next.js build served with `next start` on port 3101.
- Public-route baseline: six requests per route, discard the first, report the median of the remaining five. Warmed public-page TTFB was approximately 5–21ms.
- Authenticated measurements used the signed-in shared browser and the browser Performance Resource Timing API. Resource paths were redacted to remove organisation and file identifiers.
- The API behind the browser trace was the existing API **development** server, not a production API build. These API durations include client-to-API wait/network/serialization time; they are not PostgreSQL statement timings.
- Browser/API measurements were individual runs, not a controlled load test. Treat small before/after differences as indicative, not statistically conclusive.
- No remote account or tenant data was created for these measurements.

## Findings

### Dashboard delivery versus data loading

After the changes, a direct signed-in dashboard reload measured:

| Metric | Measurement |
| --- | ---: |
| Navigation TTFB | 828ms |
| DOMContentLoaded | 1,024ms |
| Window load event | 1,136ms |
| API resource requests | 24 |
| Last API response completed | approximately 20.3s after navigation |

The single `/auth/me` request began at 1.144s and took 3.261s. The dashboard's initial organisation/property, activity, subscription, and invitation requests began around 4.4s. The workspace data requests began around 7.7s; several took 8–11.2s. Four file-preview URL requests followed around 19s.

All 24 observed API requests returned HTTP 200. The slowest observed responses included maintenance (11.193s), team (10.492s), notices (9.117s), inspections (8.931s), rent payments (8.909s), and payment reports (8.578s). Subscription took 6.014s. The fact that many requests are slow at once points to API/database/pool contention or expensive endpoint work; browser timings alone cannot distinguish these causes.

Before the latest optimization, the signed-in trace showed two `/auth/me` requests (2.951s and 1.526s), a full `/landlord` aggregate taking 5.709s in the dashboard, and a second full aggregate taking 12.920s in the workspace. The Properties view also issued 17 requests in parallel, with several taking roughly 8–12s. The latest reload shows one `/auth/me`, the new `/landlord/activity` call, and no duplicate full `/landlord` aggregate from the workspace. The dashboard navigation TTFB changed from about 993ms in the earlier signed-in trace to 828ms in the latest one; because these were single runs, this is only an indicative 165ms (about 17%) improvement.

### Authentication and redirects

- Middleware previously waited for a server-side `/auth/me` call before allowing protected navigation. This added a blocking check on top of the client route guard. Middleware now redirects only when both access and refresh cookies are absent; the existing route guard remains responsible for profile verification, refresh, and role access.
- The dashboard now reuses the verified profile from the route guard rather than issuing another profile/refresh check.
- The signed-in reload completed `/auth/me` with HTTP 200 and rendered the dashboard. No redirect loop reproduced in this run.
- The user-provided `sessionExpired=1` requests may reflect an expired or stale session, but the available trace does not establish their original cause.
- The earlier Google OAuth log reported only `PrismaClientKnownRequestError`; no Prisma error code or SQLSTATE was captured. The specific OAuth failure root cause therefore remains unverified.

### API, database, and frontend

- The full landlord dashboard service performs subscription setup and tenancy-status synchronization before running multiple concurrent aggregates. Those side effects were retained.
- A lightweight, authenticated activity endpoint now serves notification data and preserves manager scope by assigned property IDs. Service tests cover owner activity and manager property scoping.
- The unused duplicate full-dashboard aggregate request was removed from the Properties workspace.
- Prisma uses `connection_limit=5` with a remote Supabase pooler. A read-only Prisma `SELECT 1` round trip measured 1.811s on its first connection and a warm median of about 181ms. This is connection/network round-trip latency, not SQL execution time.
- No query-plan evidence justified adding indexes or increasing the pool limit. Doing either blindly could increase load or harm tenant isolation.
- The remaining 8–11s workspace responses were not instrumented at SQL-statement level, so no individual query or N+1 issue can be claimed as the proven cause.

## Changes implemented

1. Removed middleware's blocking profile fetch while retaining client-side route verification and refresh behavior.
2. Reused the verified profile in the dashboard and added a guard to the legacy tenant route.
3. Replaced the dashboard's full aggregate notification request with an authenticated, role-scoped activity endpoint.
4. Removed the unused duplicate dashboard aggregate from the Properties workspace.
5. Added targeted service tests for activity retrieval and manager scoping.

These are targeted reductions in redundant auth and aggregate work. They do not weaken cookie/session verification or tenant scoping.

## Verification

- `npm run typecheck` passed.
- `npm run build` passed after the changes.
- The targeted landlord service suite passed: 57 tests.
- `npm --prefix apps/api exec -- nest build` passed.
- `git diff --check` passed.
- An API production-build attempt using Prisma generation was blocked by Windows `EPERM` while the running API process held the query-engine DLL. The successful Nest build did not perform that Prisma-generation step.
- The authenticated production-web reload showed a successful guarded dashboard, all captured API calls returned 200, the new activity endpoint was present, and the duplicate full-dashboard call was absent.

## Remaining work and recommendations

1. Add request-correlated API timing for controller/service operations and Prisma query events, logging durations without tokens, personal data, or tenant payloads.
2. Measure the slowest endpoints against a production API build and representative production-like data. Use query plans (`EXPLAIN (ANALYZE, BUFFERS)`) only for reviewed, read-only queries before proposing indexes.
3. Investigate whether the 15 concurrent workspace category requests are independently necessary for the initial view. If some data is below the fold or optional, defer it deliberately while preserving the existing workflow.
4. Re-run authenticated before/after tests multiple times with the same account, server build, API mode, and cache state; report medians and percentiles.
5. Capture a sanitized Prisma error code/SQLSTATE for a controlled Google OAuth failure to establish its root cause. Do not log credentials, OAuth tokens, or raw user data.
6. Avoid raising the Prisma pool limit until pooler capacity and database saturation have been measured.
