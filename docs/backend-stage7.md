# Backend Stage 7: API changes

All routes are under `/api/v1`. Responses use the existing envelope: `{ "success": true, "data": ... }`, or `{ "success": false, "error": { "code", "message", "details?" } }`.

Authentication is the existing session (HTTP-only cookies with the `X-CSRF-Token` header for writes, or `Authorization: Bearer <accessToken>`). The organisation always comes from the session, never from the request.

Common errors on every authenticated route:

| Status | Code | When |
| --- | --- | --- |
| 400 | VALIDATION_ERROR | Body, query or path fails validation, including unknown fields where a schema is strict |
| 401 | UNAUTHORIZED | No session, expired session, or inactive membership |
| 403 | FORBIDDEN | The role does not allow the action, or a Researcher acts on someone else's resource |
| 403 | CSRF_FAILED | Cookie session write without the CSRF header |
| 404 | NOT_FOUND | Missing record, or a record in another organisation (never revealed as 403) |

## 1. Existing behaviour found in the audit

| Area | Before |
| --- | --- |
| Sign-in | `organizations` returned ids only, and only with more than one membership. The oldest membership is the default. |
| Organisation names | Organization rows are protected by Row-Level Security per tenant, so names of other memberships were never read. |
| Conversations | None on the server. Each analysis was standalone. The frontend kept threads in browser storage. |
| Dataset rename | Not available. |
| Report rename and delete | Not available. The database policy forbade any report delete. |
| PDF | Teal "Hosptic AI" header. Sample size printed with `JSON.stringify`. Nested values skipped. |
| Downloads | Signed URL to `.../original.csv`, so browsers saved `original.csv`. |
| Lists | Datasets: metadata only. Reports: id, title, status. The frontend made one or two extra calls per item. |
| Explanations | One model call. Rejected for any number not in the results, any match of "cause/causal/prove" (including "does not prove causation"), and a fragile significance regex. |

## 2. Database changes

Migration `20261127121159_conversations_and_report_delete`:

- New table `Conversation` (`id`, `organizationId`, `userId`, `datasetId`, `title`, `createdAt`, `updatedAt`).
- `Analysis.conversationId` (nullable, `ON DELETE SET NULL`) and `Analysis.followUpOfId` (nullable, `ON DELETE SET NULL`).
- Row-Level Security on `Conversation`: every command requires `organizationId = app_current_org()` **and** `userId = app_current_user()`. Conversations are private to their creator, even from administrators.
- `report_delete` policy changed from `false` to `organizationId = app_current_org()`. Role and ownership checks run in the service before the delete.
- Explicit grant of table privileges on `Conversation` to `hosptic_app`.

Existing rows are untouched. All new columns are nullable.

## 3. Permissions

| Permission | Admin | Researcher | Analyst | Viewer |
| --- | --- | --- | --- | --- |
| `datasets:update` (rename) | any | own uploads | no | no |
| `reports:update` (rename) | any | own reports | no | no |
| `reports:delete` | any | own reports | no | no |
| `conversations:create` | yes | yes | yes | no |
| `conversations:read`, rename, delete | own only | own only | own only | own only |

## 4. Endpoints

### POST /auth/login (changed)

Body: `{ "email", "password", "organizationId"? }`. `organizationId` must be a UUID.

New response field `memberships`, always present:

```json
{
  "user": { "id": "u-1", "fullName": "Ada Okafor", "email": "ada@example.org" },
  "organization": { "id": "org-2", "name": "Lagos Teaching Hospital", "slug": "lagos-teaching-hospital-x1y2" },
  "role": "ANALYST",
  "organizations": ["org-1", "org-2"],
  "memberships": [
    { "id": "org-1", "name": "Ada's Clinic", "slug": "adas-clinic-ab12", "role": "ORGANIZATION_ADMIN" },
    { "id": "org-2", "name": "Lagos Teaching Hospital", "slug": "lagos-teaching-hospital-x1y2", "role": "ANALYST" }
  ],
  "accessToken": "..."
}
```

- Only ACTIVE memberships are listed, oldest first. Without `organizationId` the first one is used, as before.
- `organizationId` for an organisation the user does not belong to, or where the membership is suspended: `403 FORBIDDEN` "You are not a member of the requested organisation". The response is the same whether or not the organisation exists.
- `organizations` (ids only) is unchanged for existing clients.
- `POST /auth/register` and `GET /auth/me` also return `memberships`.

### Conversations (new)

A conversation belongs to one user, in one organisation, about one dataset. Its turns are analyses.

**POST /conversations** (`conversations:create`)

Body: `{ "datasetId": uuid, "title"?: string 1-120 }`. Strict.
201:

```json
{ "id": "c-1", "title": null, "datasetId": "d-1", "dataset": { "id": "d-1", "name": "Maternity 2025", "available": true },
  "createdAt": "...", "updatedAt": "...", "turnCount": 0, "lastTurn": null }
```

Errors: 404 dataset missing or in another organisation; 422 dataset not ready.

**GET /conversations?page=&pageSize=&datasetId=** (`conversations:read`)

The caller's own conversations, newest activity first. Each item has the shape above with `turnCount` and `lastTurn: { id, question, status, createdAt }`. `data.meta` holds pagination.

**GET /conversations/:id**

The conversation plus `turns`: every analysis in order, each in the same shape as `GET /analysis/:id`. 404 when it is not the caller's.

**PATCH /conversations/:id**: body `{ "title": string 1-120 }`. Returns the conversation.

**DELETE /conversations/:id**: returns `{ "id", "deleted": true }`. The analyses stay as organisation records with `conversationId: null`. Reports made from them are kept.

### POST /analysis (changed)

Body: `{ "datasetId", "question", "conversationId"? }`.

With `conversationId`:

- The conversation must be the caller's own (otherwise 404) and about the same dataset (otherwise `422` "This conversation is about a different dataset. Start a new conversation for this dataset.").
- Up to 3 earlier completed turns are sent to the method selector as context: question, method and column names only. No results, no numbers, no row values.
- The first question sets the conversation title if it has none.

New fields on every analysis view (also in `GET /analysis`, `GET /analysis/:id`, retries and conversation turns):

```json
{
  "conversationId": "c-1",
  "followUpOfId": "a-1",
  "context": { "followUp": true, "basedOn": { "id": "a-1", "question": "Does length of stay differ between wards?" }, "separateAnalysis": false },
  "methodology": {
    "conversationContext": { "followUp": true, "basedOnAnalysisId": "a-1", "turnsProvided": 1 },
    "interpretationCheck": { "passed": true, "attempts": 1 }
  }
}
```

`context` is `null` for analyses outside a conversation. `separateAnalysis: true` means the question was answered on its own, without earlier turns. When the explanation fails, `interpretationCheck` is `{ "passed": false, "attempts": 2, "reason": "..." }` and the same reason is in `limitations`.

### Datasets

**GET /datasets** and **GET /datasets/:id** (changed). Existing fields are unchanged. New fields:

```json
{
  "uploadedBy": { "id": "u-1", "fullName": "Ada Okafor" },
  "columns": [{ "name": "Ward", "position": 0, "inferredType": "CATEGORICAL", "missingCount": 0, "uniqueCount": 3, "isSensitive": false }],
  "qualitySummary": { "level": "warning", "counts": { "critical": 0, "warning": 2, "info": 1 }, "issueCount": 3, "duplicateRows": 0, "malformedRows": 0 }
}
```

The full quality report stays at `GET /datasets/:id/quality`.

**PATCH /datasets/:id** (new, `datasets:update`)

Body: `{ "name"?: 1-160 chars, "description"?: up to 1000 chars }`, at least one field, no other fields, no control characters. An empty description clears it. Returns the dataset in the list shape. Only `name` and `description` change. The stored file, columns and quality report are never touched. Writes an audit entry `dataset.updated` with the previous name.

Errors: 403 Researcher on another person's dataset; 404 missing, deleted or other organisation.

**GET /datasets/:id/download** (changed)

```json
{ "url": "https://...", "expiresInSeconds": 300, "fileName": "Ward stays 2026 (final).csv", "contentType": "text/csv; charset=utf-8" }
```

The signed URL carries `response-content-disposition` and `response-content-type`, so the browser saves the original name with the right type. The name is cleaned: no path parts, no control or reserved characters, no leading dots, and the extension matches the real type (`.csv` or `.xlsx`). The header is RFC 6266 with an ASCII fallback and a UTF-8 `filename*`. Storage keys are still generated by the server.

### Reports

**GET /reports?page=&pageSize=&datasetId=** and **GET /reports/:id** (changed). New fields:

```json
{
  "updatedAt": "...",
  "fileName": "Ward stay comparison.pdf",
  "generatedBy": { "id": "u-1", "fullName": "Ada Okafor" },
  "analysis": { "id": "a-1", "question": "...", "analysisType": "INDEPENDENT_T_TEST", "method": "Welch's independent-samples t-test", "status": "COMPLETED", "conversationId": null, "createdAt": "..." },
  "dataset": { "id": "d-1", "name": "Maternity 2025", "fileType": "CSV", "rowCount": 300, "columnCount": 10, "available": true }
}
```

Results are not included. `datasetId` filters by the analysis's dataset.

**PATCH /reports/:id** (new, `reports:update`)

Body: `{ "title": 3-160 chars }`. Strict. A READY report's PDF is rendered again from the stored analysis with the new title, keeping the original date and author, and replaces the old file. Errors: 403, 404, 409 while still PENDING.

**DELETE /reports/:id** (new, `reports:delete`)

Returns `{ "id", "deleted": true }`. Deletes the record and its PDF in one transaction: the file is removed last, and if storage fails the transaction rolls back and the report stays (500). The analysis is kept. Audit entry `report.deleted`. Errors: 403, 404, 409 while PENDING.

**GET /reports/:id/download** (changed): the file name is the report title, cleaned as above.

## 5. PDF

- Coral top rule, "Hosptic" wordmark in deep rose, organisation name, title in `#252A34`.
- A blush summary panel: question, method, dataset, result.
- Key findings table with plain labels. Sample size in words, for example "300 in total (Caesarean: 96, Vaginal: 204)" or "300 complete pairs".
- Group, contingency, coefficient, summary and frequency tables where the result has them.
- Coral bar chart, interpretation, methodology, assumptions, limitations, and how the report was produced.
- Footer: "Hosptic · organisation · Confidential", page numbers.
- Numbers are formatted for reading (3 decimals, 2 at 100 and above, thousands separators). They are never recalculated. A non-zero value that would round to 0 is shown with 2 significant figures.

## 6. Explanation reliability

**Causes, measured on production before the change.** 32 runs (16 questions, twice) against seeded synthetic data: 21 explained (66%). Of the 11 rejections, 10 were "claims causation" and 1 was "numbers not in the results". The causation check matched any use of "cause", "causal" or "prove", so explanations following the prompt's own instruction ("this does not prove causation") were rejected.

**Changes. The checks are still in place, and stricter in two areas.**

1. Causal words are rejected only when affirmative. Negation is read within the clause, before ("does not prove", "association, not causation") or after ("a causal link cannot be established").
2. Significance claims are read per clause, so "small, but statistically significant" and "not found to be statistically significant" are handled correctly.
3. Numbers: correct rounding to the writer's precision is accepted (3.37 as "3.4"). A proportion may be written as a percentage (0.231 as 23.1%). Numbers inside names (Q1, HbA1c), the question and group labels are accepted. Ranges such as "3-5" are no longer read as minus 5. Derived numbers (differences, ratios, new percentages) are still rejected.
4. New: prescriptive clinical advice ("should be treated", "recommend ... medication") is rejected.
5. A rejected draft gets one corrected attempt, with feedback naming the problem (for example the offending numbers). The corrected draft goes through the same checks.
6. Failure reasons now name the problem, for example "numbers that are not in the results (87.3)". `methodology.interpretationCheck` records attempts and outcome.

Statistics are unchanged and still deterministic. The model never sees row values.

**After.** Measuring the live rate needs the change deployed. Run the same benchmark after deployment (see the integration guide). Unit tests cover each false-rejection pattern found and each safeguard that must still reject.

## 7. Tests

`npm test` in `backend/` (needs local PostgreSQL, see README): 145 passed, 7 skipped (live Z.ai, opt-in).

- `tests/integration/stage7.test.js`: 33 tests covering sign-in selection, dataset list and rename, conversations and context isolation, report list, rename, delete and PDF, and explanation retries. Each role, invalid input, missing records, cross-organisation attempts, and Row-Level Security checks with application filters bypassed.
- `tests/integration/s3.test.js`: download names and content types through real S3 client code (s3rver).
- `tests/unit/stage7.test.js`: number extraction, explanation checks, file names, PDF formatting, quality summary.
