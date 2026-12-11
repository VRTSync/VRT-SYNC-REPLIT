# U1b Verification

## Automated checks
- `pnpm --filter @workspace/web-portal run typecheck` — passes.
- `pnpm --filter @workspace/web-portal run build` — passes.
- `pnpm --filter @workspace/web-portal run test:server` — passes (including `tests/users.test.mjs` covering `attentionItems`, `filterUsers`, `allowedRoleTargets`, `generatePassword`, `propertiesLabel`, `/web/admin/users` redirects, and unchanged `/web/admin/*` routes).
- `FRESH_DB_ADMIN_URL="$DATABASE_URL" bash scripts/test-fresh-db.sh` — passes (including case-insensitive email sign-in and exact non-email sign-in in `src/u1aUsersAccountRules.test.ts`).

## Functional scope verified
- Staff sidebar "Users" links to `/app/users`; top-bar "+ Create user" links to `/app/users?add=1`; legacy `/web/admin` sidebar "Users" links to `/app/users`; `/web/admin/users` redirects 302 to `/app/users` (and `?action=create_user` to `/app/users?add=1`).
- Non-staff opening `/app/users` see "This page is for VRTSync staff." with a link back to Dashboard.
- `PersonPanel` supports role change (excluding self and `client_admin`), company change, inline property add/remove via `PropertyChecklist`, email edit, password reset with one-time display and Copy, and inline Deactivate/Reactivate confirmation (hidden on self).
- `AddUser` 5-step drawer skips inapplicable steps, enforces HOA Admin (1) and Board Member (4) limits, supports inline company creation with 409 similar-name/duplicate handling, offers "Use the same properties as {company}", and displays a Done card with copyable sign-in details.
- `POST /api/auth/login` resolves email usernames case-insensitively while keeping non-email usernames exact.
