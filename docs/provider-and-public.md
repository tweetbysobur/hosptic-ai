# Hosptic Provider and Hosptic Public

## Model

Every dataset, analysis, conversation and report belongs to an organisation. Row-Level Security and every service query filter on it. Hosptic Public keeps that model, so no isolation rule changed.

- **`Organization.kind`:** `PROVIDER` (default, every existing organisation) or `PERSONAL`.
- **Personal workspace:** each Public account gets one `PERSONAL` workspace, created with the account in the same transaction. Its internal name is "Personal workspace". It is never shown as an organisation.
- **`Role.PERSONAL_OWNER`:** the workspace's only member. It is not a Provider role, and the Provider role list used for invites cannot grant it.
- **Permissions:** everything for its own data (datasets, analyses, conversations, reports), read access to its own workspace, and no member or organisation-settings permissions.
- **Second guard:** `organization.service` refuses to add, change or remove members of a `PERSONAL` workspace, and refuses to rename it, independently of the role table.
- **Email:** unique across all accounts. One email is either a Provider sign-up or a Public sign-up. A Provider administrator can still add a Public account to an organisation. That person then sees both at sign-in, labelled "Personal workspace · Hosptic Public" and the organisation with their role, and chooses one. Nothing switches silently.

## API

- **`POST /auth/register/personal`:** `{ fullName, email, password }`, strict. Creates the account and workspace and signs in. Shares the sign-in rate limit.
- **`kind` in responses:** `organization.kind` and `memberships[].kind` are returned by register, login and `/auth/me`. The frontend opens the Public experience only from this backend value.
- **Refresh:** refresh tokens carry the workspace id (Stage 11), so a refresh never moves a Public user into an organisation or the reverse.

## Frontend

- **`/register` product choice:** Provider or Public.
  - Provider leads to "Create an organisation" (the existing form) or "Join an existing organisation" (instructions and sign-in).
  - Public leads to the personal form: name, email, password.
  - `?start=provider|create|join|public` opens a step.
- **Public workspace:** the same pages, with personal wording. The sidebar shows "Personal workspace · Hosptic Public". There is no Manage members action. Settings shows only Account. There is no organisation picker, unless the person also belongs to an organisation.

## Migration `20261201090000_personal_workspaces`

- **Change:** adds `PERSONAL_OWNER` to `Role`, creates `WorkspaceKind`, and adds `Organization.kind` with default `PROVIDER`. Existing rows become `PROVIDER`. No data moves.
- **Rollback:** after removing the new code and any personal workspaces, drop the column and type. PostgreSQL cannot drop one enum value, so `PERSONAL_OWNER` would remain unused.
- **Deploy order:** run the migration before the backend that writes `kind`. Production code without this stage ignores the column.
