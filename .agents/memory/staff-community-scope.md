---
name: Staff community scope
description: Product boundaries for the staff web rollout and its sample mockup.
---
The written staff briefs take precedence over sample screens. Use “Last active,” not “Last sign-in.” Notes, calls, pricing and renewals stay in the CRM; store only a link. Paused is a staff label, not a customer lockout.

**Why:** The owner distinguished ongoing use by people who stay signed in for weeks from a login event, and explicitly separated onboarding from CRM and customer permissions.

**How to apply:** Use the staff-only API for profile and activity displays. Do not infer access from management-company labels or stage. Preserve schedule and SyncHub access for paused communities.

Keep the signed-out exception list scoped to support rather than broadening the general permission exceptions.

**Why:** The owner approved a support-only list when the brief assumed an existing public endpoint list. The central role-check exceptions are not authorization to expose a route.

**How to apply:** Treat new support actions as authenticated by default. Only the locked-out contact form has approval for signed-out use.
