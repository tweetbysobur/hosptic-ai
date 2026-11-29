# Stage 11: security, reliability and performance review

A review of the code as it is, not an external audit. Tests used local PostgreSQL with synthetic data and read-only requests to production. No production records were created or changed.

## Fixed

| Severity | Finding | Fix | Test |
| --- | --- | --- | --- |
| High | A session refresh could move a member of several organisations into a different one. `signRefreshToken` dropped the organisation, so the refresh looked up any membership of the user. The sidebar kept showing the chosen organisation while requests ran in another, so an upload could land in the wrong organisation. | The refresh token carries the organisation. Tokens without one are refused, so sessions opened before the fix sign in again once. | `backend/tests/integration/stage11.test.js` |
| High | A small `.xlsx` could expand without limit while parsing. A 205 KB file grew memory by 431 MB, so a file within the upload limit could exhaust the function. | Every part of the workbook is inflated under a shared 100 MB budget before ExcelJS reads it. Sizes are measured, not taken from the archive's headers. The same 205 KB file is now rejected in 60 ms. | `backend/tests/unit/stage11.test.js` |
| Medium | A JSON body over 100 KB returned 500 and was logged as an unhandled error. | Returns 413 `PAYLOAD_TOO_LARGE`. | stage11 integration |
| Medium | An analysis cut off by the 300-second function limit stayed `PROCESSING` and could never be retried. | After 6 minutes it may be retried. A running one still returns 409. | stage11 integration |
| Medium | Conversations kept in browser storage by earlier builds carried no owner. After a session expired without sign-out, the next person to sign in on that browser saw them. | They are shown only to the member and organisation that first opened them after this change. Nothing is deleted. Sign-out clears them as before. | `tests/workspace/stage11.test.js` |

## Verified, no change needed

- **Isolation:**
  - Row-Level Security is enabled and forced on every tenant table, and the runtime role cannot bypass it (existing `rls.test.js`).
  - Every service query also filters by organisation.
  - Conversations require organisation and user both, so administrators cannot read other members' conversations.
- **Tokens:** expired, tampered, foreign-key, `alg: none`, refresh-as-access and other-organisation tokens are all 401. Membership is re-read on every request, so suspension takes effect immediately.
- **Cookies and CSRF:** cookies are HTTP-only and Secure in production. Writes carrying cookies require the CSRF header.
- **Passwords:** bcrypt, 12 rounds, with a timing-safe dummy comparison for unknown emails.
- **Errors:** responses carry no stack traces, paths or SQL. Malformed JSON is 400. Bad ids are 400 or 404, never 500.
- **Uploads:** the bytes must match the extension, and macro-enabled workbooks are rejected. CSV must be UTF-8. Limits are 100,000 rows and 200 columns, with header names capped at 128 characters. Storage keys are server-generated. Download links are signed for 300 seconds and name the original file.
- **AI prompts:** they carry column names, column statistics and the question, never rows. The model's output is checked against the computed results.
- **Frontend:** the client bundle holds no secrets or backend URL. Tokens are never written to browser storage.

## Open, needs a decision or infrastructure

1. **Rate limiting counts the frontend server, not the person (likely, not proven).**
   - Browser requests reach the backend through the frontend's proxy, and the proxy does not forward the visitor's address. With `TRUST_PROXY=1` the backend therefore counts requests per frontend server address.
   - Limits are also kept in memory per instance.
   - Effect: all users may share 20 sign-ins per 15 minutes on each instance pair, and an attacker can avoid limits by landing on fresh instances.
   - Smallest fix: the proxy sends the visitor's address in a header signed with a shared secret, and the backend trusts it only with that secret. A durable limit across instances needs a shared store, such as Upstash Redis or a Postgres table.
   - Both need new configuration, so they are not applied.
2. **Analyses are organisation records.** Every member can read every analysis through `GET /analysis`, including questions asked inside private conversations. This is the current policy, but it is worth confirming.
3. **Access tokens stay valid after sign-out for up to 15 minutes.** Cookies are cleared, and the refresh token is revoked. Accepted limitation of stateless tokens.
4. **Refresh token reuse does not revoke the whole session family.** A stolen and already-used refresh token is refused, but the thief's newer token keeps working until it expires.
5. **Logging gaps:**
   - Sign-in failures and permission denials are not logged.
   - There is no request ID to link a failure to its request.
   - The catch-all logs `err.message`, which for database errors can contain values.
6. **No dataset retention job.** Deleted datasets are marked deleted and their files are removed. Reports keep their PDFs until a report is deleted.

## Performance

Measured on production (benchmark organisation, median of 5 requests):

| Request | Median | Size |
| --- | --- | --- |
| `/auth/me` | 107 ms | 0.5 KB |
| `/datasets` | 94 ms | 1.8 KB |
| `/reports` | 85 ms | 0.1 KB |
| `/conversations` | 85 ms | 0.1 KB |
| `/analysis?pageSize=5` | 87 ms | 13 KB |

No bottleneck in these lists.

First-load JavaScript for `/app` was 355 KB gzipped, 178 KB of it charts that Home never shows. Charts now load when an answer first needs one: 223 KB, 37% less. The landing page is unchanged at 178 KB.

Excel parsing: a workbook expanding to 50 MB parses in about 0.7 s with 86 MB of memory growth.
