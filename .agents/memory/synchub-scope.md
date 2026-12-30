---
name: SyncHub rollout boundaries
description: Product decisions on legacy data, commercial clients and release order.
---
SyncHub starts fresh. Do not migrate legacy tasks or HOA requests. For community work on the web, only staff retain the old records through Community detail › Tasks until the phone overhaul. Commercial Clients’ Work Orders stay on tasks. Projects wait until after launch.

**Why:** The Dec 22, 2026 SyncHub specification and Dec 25 web retirement decision separate the new workflow from installed phones and commercial clients.

**How to apply:** Merge and test each data/API slice independently before the web and phone phases. Do not enable crew features for any contractor by default, including High Plains; staff opt companies in.

Keep default search on assets and legacy tasks until the phone overhaul. Do not publish dashboard data ahead of its matching dashboard screens.

**Why:** Installed phones rely on the default search response, and the previous web dashboard cannot open SyncHub item links.

**How to apply:** Web search opts into work orders by name. Retiring the old web pages does not authorize changing the phone API.

Unrouted work can be cancelled or handled outside without picking a contractor. “Not ours” returns a minimal receipt, not the standard detail response.

**Why:** The user chose to permit closure without a placeholder assignment and preserve immediate loss of contractor access.

**How to apply:** Clients should remove a returned item from the contractor view instead of fetching its detail again.

SyncHub alerts: bell rows are written before the response, pushes are started but never awaited. Sending an item straight to a chosen contractor records two history events but alerts people once.

**Why:** Bundling needs messages processed in order, while a slow push service must not delay actions. The product owner wants people informed without being overwhelmed.

**How to apply:** Tests must replace the push sender, because fixtures otherwise reach real delivery code. Never put prices or message text in a crew alert, including through the item title.

The web list page and the item page ship together: do not publish the list alone, because its rows would open nothing.

**Why:** Stated in the web list brief of Dec 23, 2026.

**How to apply:** The approved mockups are in `docs/mockups/synchub/`. A written brief wins over its mockup on behaviour; report every difference.

For web work order creation, keep the routing API unchanged. Say “the Property Manager” when no contractor holds the category, and describe only whether each contractor holds the selected category.

**Why:** The user chose this preview rather than extending the API to provide management company names and complete category lists.

**How to apply:** Keep Account Managers on their own company without requesting routing options; use the property limit for the live price preview.

Property Managers can recommend declining an over-limit price, not decline it or request a revision. Never substitute a decision for a screening recommendation.

**Why:** The owner explicitly chose recommendation only over the mockup’s “Decline instead.” HOA Admin retains the final decision.

**How to apply:** Mirror API action permissions in later clients. Use the contractor company for the price sender, the Property Manager for returns, and one crew supervisor without guessing who is currently assigned.

Personal SyncHub alert choices belong in Account settings, not property settings.

**Why:** The Dec 30, 2026 account brief supersedes the Dec 24 shared-only decision for two optional phone alerts. The bell must remain complete.

**How to apply:** Only ordinary messages and morning reminders may be muted, subject to role. Keep mentions and required work alerts on. Older phone clients must preserve preferences they do not send.

Keep request-triggered reminder checks alongside startup and periodic checks. A missed morning can be made up during Denver delivery hours, rather than requiring exact 8 a.m. delivery.

**Why:** The owner explicitly kept Autoscale, which can sleep through the morning. A timer alone cannot guarantee catch-up.

**How to apply:** Preserve catch-up on wake and persistent duplicate prevention when changing reminder scheduling. Do not change hosting to provide exact-time delivery without approval.

Invoices are a record of work, not accounting. Keep paid/unpaid tracking, due dates, drafts and totals off the invoice list. Location selection must never block finishing a job.

**Why:** The owner wants an incomplete invoice history to remain useful without suggesting it represents all spending. Staff can place work later.

**How to apply:** Keep reports and commercial billing separate from the property invoice record. Do not extend the one-time approval for removing five identified Miramonte samples to any other records.
