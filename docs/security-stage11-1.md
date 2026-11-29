# Stage 11.1: security hardening and reliability

Builds on `docs/security-stage11.md`. Nothing was deployed. All tests ran locally: PostgreSQL with synthetic data, plus read-only or mocked runs against production.

## 1. Signed visitor identity

Browsers reach the backend only through the frontend proxy (`app/api/v1/[...path]/route.js`), so the backend saw the proxy's address for every visitor.

- **The proxy reads the visitor's address** from `x-vercel-forwarded-for`, then `x-forwarded-for`, then `x-real-ip`.
  - It reads them only when running on Vercel (`VERCEL` is set by the platform).
  - Vercel's request-header documentation says the platform overwrites `x-forwarded-for` and does not forward client-supplied values. It also says `x-vercel-forwarded-for` stays correct behind another proxy.
  - Off Vercel, every visitor is `127.0.0.1`, because forwarding headers there could come from anyone.
  - **Not verified on a real deployment.** Check it on a preview deployment before relying on it.
- **The proxy signs:** `x-hosptic-client: v1.<unix seconds>.<base64url address>.<base64url HMAC-SHA256>`.
  - The signed text is `hosptic-client-v1\n<seconds>\n<address>\n<METHOD>\n<path>`. Each field is newline-separated, and the address and signature are base64url, so the format is unambiguous.
  - Binding the method and path means a captured header cannot be used for another request.
- **The backend verifies** in `backend/src/middleware/client.js`, using `backend/src/utils/client-identity.js`.
  - The comparison is constant-time.
  - A header is valid for 60 seconds back and 5 seconds ahead (clock skew). That bounds replay to the same method and path within one minute.
  - Malformed, wrongly signed, edited, expired and non-IP values are refused with 401 `INVALID_CLIENT`, and logged by category without the address.
- **Requests without the header** (direct API callers) are counted by their own connecting address, `req.ip`. That comes from the platform's `x-forwarded-for` with `TRUST_PROXY=1`, so a direct caller cannot claim another address. `REQUIRE_SIGNED_CLIENT=true` refuses them instead, for when the API should only be reached through the proxy.
- **Raw addresses are never logged or stored.** Rate-limit keys are SHA-256 hashes.

## 2. Shared rate limits in Neon

- **Table:** `RateLimitCounter (key text primary key, count int, expiresAt)`. The key is `sha256(policy | visitor | window start)`. The table holds no tenant data, so it has no Row-Level Security; the runtime role gets explicit grants.
- **Atomic:** one statement, `INSERT ... ON CONFLICT (key) DO UPDATE SET count = count + 1 RETURNING count`. In tests, 40 concurrent requests against a limit of 10 let exactly 10 through, and two separate processes shared one total of 20.
- **Policy:** sign-in, registration and refresh share one counter per visitor, as before: `AUTH_RATE_LIMIT_MAX`, 20 per `RATE_LIMIT_WINDOW_MS` (15 minutes). Fixed windows mean a client can send up to twice the limit across a window boundary.
- **General API limit:** stays in each instance's memory (300 per 15 minutes) but now counts per verified visitor. Storing it in Neon would add a database write to every request.
- **Analysis and upload limits:** none existed and none were added. There is no measured need yet. Suggested starting points if abuse appears: 60 analyses and 30 uploads per member per hour, fail open.
- **Cleanup:** about 1 request in 100 deletes up to 500 rows that expired over a minute ago. It never runs on every request, and its failures are logged and ignored.
- **When the counter store is unreachable:** sign-in, registration and refresh fail closed (503 `SERVICE_UNAVAILABLE`) rather than lose brute-force protection. The general limiter stays in memory and is unaffected.

## 3. Refresh-token families

- **New columns:** `RefreshToken.familyId` (one per sign-in) and `RefreshToken.rotatedAt`.
- **Refresh** checks the token, checks the membership is still active, and claims the token with a conditional update (`WHERE rotatedAt IS NULL AND revokedAt IS NULL`). It then issues a new token in the same family, for the same organisation.
- **Concurrency:** of several simultaneous refreshes of one token, exactly one wins; the others get 401. A rotated token presented again within 10 seconds is treated as a duplicate from the same browser and refused without revoking anything. The browser client retries the original request once after a refused refresh, so a second tab picks up the new cookie instead of being signed out.
- **Reuse:** a rotated token presented after the 10 seconds is treated as copied. Every token in that family is revoked and an `auth.refresh_reuse` event is logged. The user's other sign-ins (other families) are not touched.
- **Sign-out** revokes the whole family of the current sign-in only.
- **Suspended or removed members** fail refresh, and their family is revoked.
- **Accepted:** an attacker who replays a stolen token within 10 seconds of the real rotation is refused but not detected.

## 4. Request ids and security logs

- **Every response carries `X-Request-Id`.** The proxy creates or keeps one and sends it to the backend. The backend accepts it only when it matches `^[A-Za-z0-9-]{8,64}$`, otherwise it makes a new UUID, so a caller cannot inject text into logs.
- **Every log line carries the request context:** `requestId`, `method` and `path`, plus `userId` and `organizationId` once authenticated, through AsyncLocalStorage.
- **Events:**
  - `auth.login_failed`, `auth.unauthorized` (invalid or expired tokens), `auth.csrf_failed`
  - `auth.refresh_invalid`, `auth.refresh_reuse`
  - `access.denied` (role), `access.not_found` (authenticated 404, which includes other organisations' records)
  - `client.identity_rejected`, `rate_limit.exceeded`, `upload.rejected`
  - `analysis.failed`, `analysis.interpretation_failed`, `report.failed`
  - `ai_provider.failed`, `ai_provider.error_status`
  - `database.unavailable`, `storage.cleanup_failed`, `storage.remove_failed`, `unhandled_error`
- **Redaction:**
  - Fields named like passwords, tokens, secrets, keys, cookies, authorisation or signatures are dropped.
  - Line breaks are removed and values are capped at 300 characters.
  - Unexpected errors are logged by code or name only, never by message, because database messages can contain the values involved.
  - Emails, addresses, request bodies and dataset rows are never logged.

## 5. Analysis visibility: proposal, not implemented

**Current behaviour:**
- Analyses belong to the organisation: `GET /analysis` and `GET /analysis/:id` work for every role.
- Conversations are private to their creator.
- Each conversation turn is an analysis, so the question and results asked privately are readable by every member through `/analysis`.
- Home's "Recent analyses" lists them.
- Reports are organisation records made from analyses.

**Proposed:**
1. An analysis inside a conversation is private to its creator.
2. An analysis outside a conversation stays organisation-wide.
3. A report made from a private analysis publishes that analysis to the organisation: the report already shows its question and results to everyone.
4. Administrators do not bypass privacy, matching conversations.

**Affected endpoints:**
- `GET /analysis` and `GET /analysis/:id`: filter `conversationId IS NULL OR userId = me OR a report exists for it`.
- `POST /analysis/:id/retry` already limits non-administrators to their own analyses, and would extend that to administrators for private ones.
- `POST /reports` (only from analyses the caller can read).
- `GET /reports` and the PDF are unchanged.

**Affected pages:**
- Home "Recent analyses" and the "Analyses run" total, which would become what the member can see.
- Report pages are unchanged.

**Migration:** none for the rule itself. A partial index on `Analysis (organizationId, userId) WHERE conversationId IS NOT NULL` may help. Optionally add an RLS policy for the same rule.

**Existing data:**
- Analyses whose conversation was deleted have `conversationId = null`, so they become organisation-wide. To keep them private, record a `private` flag instead of inferring privacy from `conversationId`.
- Shared reports keep working.

**Permission tests:**
- Another member, including an administrator, gets 404 for a private analysis and does not see it in the list.
- The creator sees it.
- After a report is made from it, every member can read it.
- Viewers see only organisation-wide and reported analyses.
- Totals count only visible analyses.

**Decision needed:** whether the `private` flag or the `conversationId` rule defines privacy, and whether deleting a conversation should keep its analyses private. That is a product decision, so nothing was changed.

## 6. Failure simulations (mocked, `backend/tests/integration/stage11_1.test.js`)

- **Neon:**
  - Connection refused (P1001), pool exhaustion (P2024) and timeouts (P1008) answer 503 `SERVICE_UNAVAILABLE`, with no host, port, password or pool details.
  - A failed upload transaction leaves no dataset row and removes the stored file.
  - With the counter store down, sign-in answers 503.
- **R2:**
  - A failed or timed-out upload to storage creates no dataset record.
  - A failed download link or a missing object answers a safe error, with no bucket name or object key.
- **Z.ai:**
  - Timeouts, rate limits and invalid responses while choosing the method record the analysis as FAILED, with no results and no explanation shown.
  - A retry completes the same analysis, without creating a duplicate.
  - A malformed explanation keeps the computed results and shows no explanation.
  - Completed analyses stay readable while the provider is down.

## 7. Upload performance (local backend, synthetic data, local storage)

Machine: this development container. Production adds network time to storage. Times are milliseconds.

| File | Size | Rows | Validation | Parsing | Upload end to end | Server memory peak | Result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| CSV, small | 0.1 MB | 946 | 0 | 6 | 52 | 267 MB | accepted |
| CSV, medium | 2 MB | 19,087 | 0 | 56 | 476 | 267 MB | accepted |
| CSV, 4 MB | 4 MB | 38,073 | 0 | 111 | 808 | 267 MB | accepted |
| CSV, near the 10 MB limit | 9.5 MB | 90,283 | 1 | 270 | 2,303 | 359 MB | accepted |
| Excel, small | 0.11 MB | 1,000 | 0 | 168 | 175 | 359 MB | accepted |
| Excel, medium | 2.06 MB | 20,000 | 2 | 1,103 | 1,633 | 504 MB | accepted |
| Excel, larger | 8.27 MB | 80,000 | 7 | 5,281 | 6,696 | 1,083 MB | accepted |
| Excel, 205 KB expanding to 200 MB | 0.2 MB | n/a | n/a | rejected in 60 | n/a | n/a | rejected (Stage 11 limit) |

- **Excel uses memory heavily.** An 8 MB workbook reached about 1.1 GB. Production uploads are capped near 4.5 MB by Vercel's request body limit, which puts Excel near 500 MB. If that limit is raised, lower `MAX_UPLOAD_MB` for `.xlsx`, or stream the workbook.
- **The row cap comes first for narrow CSVs.** With narrow rows (8 columns), a 9.5 MB CSV passes the 100,000-row cap and is refused with 422.

## 8. Configuration

| Name | App | Purpose | Secret | Local | Production | How to create |
| --- | --- | --- | --- | --- | --- | --- |
| `CLIENT_SIGNING_SECRET` | frontend (server only) and backend, same value | signs and verifies the visitor's address | yes | optional (unset: identity signing off) | required for per-visitor limits | `openssl rand -hex 32`, set in both Vercel projects |
| `REQUIRE_SIGNED_CLIENT` | backend | refuse requests without a signed identity | no | `false` | `false` until direct API use is ruled out | `true` or `false` |

The secret must never be given a `NEXT_PUBLIC_` name. A build check confirmed it does not reach the browser bundle.

**Migration** `20261130100000_shared_rate_limits_and_refresh_families`:
- Additive only: one table, two columns with defaults, two indexes and a grant.
- Run `prisma migrate deploy` before deploying the new backend code. The current production code ignores the new columns, so the order is safe.
- Rollback steps are in the migration file.

**Deployment order:**
1. Migration.
2. Set `CLIENT_SIGNING_SECRET` in both projects.
3. Deploy the backend.
4. Deploy the frontend.

Until the secret is set, the backend counts the proxy's address, as before, and nothing breaks.
