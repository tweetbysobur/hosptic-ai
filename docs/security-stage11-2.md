# Stage 11.2: analysis privacy

## Rules

| Resource | Who can read it |
| --- | --- |
| Conversation | Its creator only |
| Analysis asked in a conversation | Its creator only (`PRIVATE`) |
| Analysis asked outside a conversation, in an organisation | Every member, subject to role permissions (`ORGANIZATION`) |
| Analysis in a personal (Hosptic Public) workspace | Its owner only (`PRIVATE`) |
| Report | Every member, subject to the existing report permissions |

- **Administrators:** they follow the same rule and do not see other members' private analyses.
- **Reports:** making a report shares the report, not the analysis. The analysis stays private, and the report's link to the conversation is returned only to the analysis's creator.
- **Deleting a conversation:** unlinks its analyses (`conversationId` becomes null) and leaves them `PRIVATE`. The creator can still read them, by id and in the analysis list.

## Model

- **The field:** `Analysis.visibility`, an enum `AnalysisVisibility` of `PRIVATE` or `ORGANIZATION`. It follows the schema's existing American spelling, as in `ORGANIZATION_ADMIN`.
- **Set once:** the backend sets it at creation (`analysis.service.js`, `visibilityFor`) from the conversation and the workspace kind. The request schema is strict, so a client cannot send it. Nothing changes it later.
- **Fails closed:** the column default is `PRIVATE`, so a code path that forgot to set it would hide an analysis rather than expose it.

## Enforcement

- **Application:** `services/visibility.js` defines `visibleTo(auth)`, meaning organisation-wide or own. It is used by:
  - `GET /analysis/:id` and `GET /analysis`, so Home's recent analyses and totals follow it;
  - retry, the analysis loader, and report creation.
  Another member's private analysis returns 404, like one that does not exist.
- **Database:** Row-Level Security policies enforce the same rule.
  - **`analysis_select`:** the organisation, and then any of: organisation-wide, the current user is the creator, or a report exists for it.
    - The report clause lets anyone who may manage a report re-render its PDF on rename. That content is already in the shared PDF. The API stays stricter.
  - **`analysis_update`:** the organisation, and organisation-wide or own.
  - **`analysis_result_select`:** results are readable only when their analysis row is.
  Tests confirm that without the application filter, another member, including an administrator, reads no private analysis and none of its results.
- **The PDF:** the renderer reads only the method, variables, results, explanation, assumptions and limitations. It reads nothing from conversations.

## Migration `20261202090000_analysis_visibility`

- **Additive:** a new enum, a column defaulting to `PRIVATE`, an index, and three replaced policies.
- **Backfill:** an existing analysis becomes `ORGANIZATION` only when every one of these holds:
  1. it is not linked to a conversation;
  2. it is not a follow-up;
  3. it belongs to a Provider organisation;
  4. the audit log shows no conversation that the same member opened on the same dataset before it, and that no longer exists, unless that conversation was deleted before the analysis.

  Rule 4 recovers first turns of conversations deleted earlier. It errs towards private.
- **Forced Row-Level Security:** it applies even to the table owner. Without changes, the backfill would see no rows under a role without `BYPASSRLS`. The migration lifts the forcing for the four tables it reads, inside its own transaction, and restores it.
- **Checked on two local databases** seeded with 11 representative historical rows (conversations live and deleted, follow-ups, reports, two organisations, a personal workspace):
  - one as superuser;
  - one as a plain owner role without `BYPASSRLS`, as on Neon.

  All 11 got the expected value, statistical results were byte-identical, and forcing was restored.
- **Not run on production.** Rollback steps are in the migration file and restore organisation-wide reads without touching data.

## Frontend

- **Data comes pre-filtered:** the backend filters, so Home's recent analyses already exclude other members' private ones.
- **Home's total:** it was "Analyses run", which read as the organisation's total. It is now "Analyses you can see" ("Your analyses" in Hosptic Public).
- **Reports:** "Open analysis" appears only for the analysis's creator, because only they receive the conversation link. Unreachable analyses are never linked.

## Open product questions

- **No way to change visibility:** there is no action to share a private analysis or make one private. A report is the way to share a finding.
- **Partial overlap:** a private analysis's question, method and dataset name appear in the report list to members, because they are the report's own content.
