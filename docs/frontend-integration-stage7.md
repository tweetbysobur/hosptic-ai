# Frontend integration guide (Stage 7 backend)

Every change is additive. The current frontend keeps working with no edits. Use this list when the integration stage starts.

## Sign-in and organisation picker

1. Send `POST /auth/login` with email and password, as today.
2. If `data.memberships.length > 1`, show a picker with each `name` and `role`. Mark the current one with `data.organization.id`.
3. To switch, send `POST /auth/login` again with the same credentials and `organizationId`. A 403 means the membership is no longer active: refresh the list.
4. `GET /auth/me` returns `memberships` too, so the picker can be built after a page reload.

## Conversations (replace browser storage)

- New thread: `POST /conversations { datasetId }`, then `POST /analysis { datasetId, question, conversationId }`.
- Follow-up: `POST /analysis` with the same `conversationId` and dataset. Different dataset: 422, so start a new conversation.
- Sidebar: `GET /conversations`. Use `title` (set from the first question), `lastTurn`, `turnCount`, `updatedAt` and `dataset.available`.
- Open: `GET /conversations/:id` and render `turns` in order. Each turn is the existing analysis shape.
- Label follow-ups with `turn.context`. `followUp: true` means it built on `context.basedOn.question`. `separateAnalysis: true` means a standalone analysis.
- Rename: `PATCH /conversations/:id { title }`. Delete: `DELETE /conversations/:id`.
- Viewers get 403 on create. Hide New analysis for them, as the frontend already does.
- Migration from browser storage: old local threads cannot be linked to server records. Keep them read-only, or drop `hosptic.conversations.v1` after release.

## Datasets

- Remove the per-item `GET /datasets/:id` and `GET /datasets/:id/quality` calls in `listDatasets`. Use `columns`, `uploadedBy` and `qualitySummary` from the list.
- `qualitySummary` has the same `level`, `counts` and `duplicateRows` the frontend computes today.
- Rename: `PATCH /datasets/:id { name }`. Show the action where Delete shows (`canDeleteDataset` rules apply).
- Download: `GET /datasets/:id/download` and open `url`. Optionally show `fileName`.

## Reports

- Remove the per-report `analysis.get` call in `listReports`. Use `analysis.question`, `analysis.method`, `analysis.id`, `dataset.id`, `dataset.name`, `dataset.available` and `generatedBy`.
- Rename: `PATCH /reports/:id { title }`. Delete: `DELETE /reports/:id` (confirm first). Show both to Administrators always and to Researchers when `generatedById` is their id.
- Download names now come from the title. `fileName` gives the name before downloading.

## Explanations

- When `interpretation` is null, show the reason from `methodology.interpretationCheck.reason`. It is also in `limitations`.

## After deployment: measure explanation reliability

```bash
NODE_USE_ENV_PROXY=1 node bench.cjs https://usehosptic-api.vercel.app after.json 2
```

The benchmark script runs 16 fixed questions twice under a dedicated benchmark organisation with seeded synthetic data, then compares against the baseline of 21 explained out of 32.
