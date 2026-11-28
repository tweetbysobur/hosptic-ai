# Frontend Stage 8: Stage 7 API integration

Frontend only. No backend code changed. Every call uses the deployed Stage 7 contract in `shared/contracts/openapi.yaml`.

## Sign-in and organisations

- `POST /auth/login` reads `memberships`. One membership: straight into the workspace, as before.
- More than one: the sign-in card becomes "Choose an organisation", with each name and role.
- Choosing the organisation the first sign-in opened needs no second request. Choosing another ends the first session (`POST /auth/logout`), then signs in again with `organizationId`.
- The password stays in memory only while the choice is open.
- A 403 (membership suspended or removed) reads the list again and says why. A 401 returns to the credentials step.

## Registration

- `/register` starts with "How would you like to get started with Hosptic?" and two paths.
- Create an organisation: the existing form. The person registering becomes the administrator, as before.
- Join an existing organisation: the backend has no invitations, join codes or self-service joining, so nothing is registered here. The screen explains that an administrator adds an existing account in Settings, under Members, and links to sign-in. A visitor with no account is told that every new account is created with its own workspace.
- `/register?start=create` and `/register?start=join` open a path directly.
- Sign-in with correct credentials but no active membership (backend 403) explains how to get access.

## Conversations

- Saved to the account: `POST /conversations`, `GET /conversations`, `GET /conversations/:id`, `PATCH`, `DELETE`.
- The first question creates the conversation, then `POST /analysis` sends `conversationId`. Follow-ups send the same id.
- A conversation is about one dataset. Choosing another dataset starts a new conversation, so unrelated questions never share context.
- Follow-up turns show "Follow-up to ..." from `turn.context.basedOn`. Failed turns show their reason.
- A failed request keeps the typed question in the thread with Try again.
- Viewers have no conversations (the backend returns 403 on create), as before.

### Conversations saved in this browser

Earlier builds kept conversations in `hosptic.live.conversations.v2`. They cannot be moved to the account: the backend has no import, and re-asking each question would run every analysis again and create new records. They are listed under "Saved in this browser", open read-only, and are removed only when the member deletes them, or on sign-out as before. A new question from one starts a saved conversation on the same dataset.

## Datasets and reports

- Dataset rename: `PATCH /datasets/:id { name }`, from the row menu and the dataset page. Administrators any dataset, Researchers their own uploads.
- Report rename and delete: `PATCH` and `DELETE /reports/:id`, from the row menu and the report page. Administrators any report, Researchers their own. Delete is confirmed first. A report deleted elsewhere shows "no longer available".
- Lists use `columns`, `qualitySummary`, `uploadedBy`, `analysis`, `dataset` and `generatedBy` from the list responses. Per-item requests run only for entries without those fields.
- Downloads: the dataset link from `GET /datasets/:id/download` carries the original name and type. Report names are read from `Content-Disposition`, UTF-8 `filename*` first.

Measured on workspace load with 1 dataset and 3 reports: 7 API requests before, 3 after, one of them the new conversation list. Before, the load made 2 + 2 per ready dataset + 1 per report; now it makes 3 at any size.

## Tests

- `npm test`: unit tests, including `tests/workspace/stage8.test.js`.
- `tests/e2e/stage8.mjs`: browser checks against a running frontend and the live backend, using two existing accounts (see the header of the file).
