# Frontend Stage 9: Home

Frontend only. No backend change.

## Audit before the change

- There was no dashboard. After sign-in, analysing roles landed on a blank New analysis screen and Viewers on the Dataset Library.
- The data a dashboard needs was already loaded by the workspace: datasets, reports and the member's conversations (Stage 7 list responses).
- `GET /analysis` (in the contract, permission `analysis:read`, every role) returns the organisation's analyses newest first with `meta.total`. It was unused.
- No audit or activity endpoint exists. Audit entries are written in the backend but cannot be read through the API.

## Home

The first page after sign-in for every role, and the first item in the sidebar.

- Greeting with the member's first name, organisation, role and one sentence on what the role can do.
- Actions by permission: New analysis (Administrator, Researcher, Analyst), Upload dataset (Administrator, Researcher), Manage members (Administrator, opens Settings on Members). Viewers see none.
- One strip of totals: datasets, reports and analyses run. Each comes from a list response or `meta.total`.
- Recent analyses (organisation, five newest). A row opens the member's own conversation or the analysis's report when one exists.
- Your conversations (four, hidden for Viewers), recent datasets (four, with rows, columns, upload time and quality) and recent reports (four, with dataset and author), each with a link to its full page.
- An organisation with no datasets sees a three-step first-use guide instead of empty totals. Empty sections say what to do next.
- Each section loads and fails on its own, with Try again.

## Requests

Home adds one request, `GET /analysis?pageSize=5`. Load makes four API requests in total (datasets, reports, conversations, analyses) and none per item.

## Not built, and why

- Activity feed: no endpoint lists audit entries. A proper feed needs `GET /organization/activity` (Administrators, paginated) returning audit entries with actor name, action, resource and time, including dataset renames and deletions that leave no other trace.
- Charts: no endpoint aggregates counts over time. A trend would mean reading every analysis page in the browser. A grouped count endpoint (for example analyses per week) would make one accurate.
- Analysis author names: analyses carry `userId` only. Members can be listed only by Administrators, so Home marks the member's own analyses as "You" and names nobody else.
