---
name: SyncHub rollout boundaries
description: Product decisions on legacy data, commercial clients and release order.
---
SyncHub starts fresh. Do not migrate legacy tasks or HOA requests; Tasks, Requests and Inbox continue until the separate retirement phase. Commercial Clients’ Work Orders stay on tasks. Projects wait until after launch.

**Why:** The Dec 22, 2026 SyncHub specification separates the new workflow from existing product surfaces.

**How to apply:** Merge and test each data/API slice independently before the web and phone phases. Do not enable crew features for any contractor by default, including High Plains; staff opt companies in.

Unrouted work can be cancelled or handled outside without picking a contractor. “Not ours” returns a minimal receipt, not the standard detail response.

**Why:** The user chose to permit closure without a placeholder assignment and preserve immediate loss of contractor access.

**How to apply:** Clients should remove a returned item from the contractor view instead of fetching its detail again.
