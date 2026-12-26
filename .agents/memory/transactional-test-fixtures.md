---
name: Transactional database test fixtures
description: Preserve outer rollback when production storage begins explicit Drizzle transactions.
---

Tests that issue raw BEGIN on a pg client and wrap it in a fresh drizzle(client) do not make Drizzle aware of the outer transaction.

**Why:** Adding db.transaction in production storage can issue another BEGIN followed by COMMIT, committing test fixtures instead of keeping them inside the intended rollback.

**How to apply:** When a production path becomes transactional, check its PostgreSQL test harness too. Provide nested savepoints or run the fixture inside a real Drizzle transaction; do not assume a raw outer BEGIN protects fixtures from inner transaction commits.

Partial-success contract imports must retain their per-row success behavior even when the overall multi-table operation becomes transactional.

**Why:** The user approved transaction handling specifically on the condition that successful imported rows continue to survive individual row failures; an all-or-nothing import would change existing behavior.

**How to apply:** Use a savepoint for each recoverable row inside the outer transaction. A failed PostgreSQL statement otherwise aborts the transaction and prevents subsequent rows from succeeding.

Temporary-table fixtures must isolate the writes done by authentication as well as the route itself.

**Why:** When a test uses one PostgreSQL client for all queries, a best-effort activity write for a temporary user against a permanent foreign key aborts the shared transaction, even if the middleware catches the error. Later unrelated routes then fail.

**How to apply:** Whenever a fixture shadows users, also shadow activity storage on the same client. Keep the temporary copies inside the rollback boundary.

Always exercise correlated subqueries against real rows with different inner and outer IDs.

**Why:** Drizzle removes interpolated column qualifiers in single-table selection expressions. An unqualified outer ID inside EXISTS can silently bind to the inner table's primary key instead.

**How to apply:** Qualify outer references explicitly in static SQL or use joins. Test both matching and nonmatching rows through the actual data loader, not just the downstream rule.

When testing migrations in a scratch schema on a connection already holding temporary tables, set the local search path to the scratch schema followed by `pg_temp` explicitly.

**Why:** PostgreSQL implicitly searches temporary tables first if `pg_temp` is omitted. An unqualified migration can target a fixture table instead of the same-named scratch table, even after changing search_path.
