import assert from "node:assert/strict";
import { it } from "node:test";
import * as flow from "./flow";
import type { ItemState, Action } from "./flow";

const now = new Date("2026-12-22T06:00Z"); // Dec 21, 11pm Denver
const item = (status: ItemState["status"], fields: Partial<ItemState> = {}): ItemState => ({
  type: "extra_work",
  status,
  ...fields,
});
const completedAt = new Date("2026-12-08T05:59Z");
const reopenedAt = new Date("2026-12-09T00:00Z");
const cases: [ItemState, string, string, string][] = [
  [item("needs_routing"), "needs_routing", "Needs a contractor", "amber"],
  [item("cancelled"), "cancelled", "Cancelled", "grey"],
  [item("declined"), "declined", "Declined", "grey"],
  [item("handled_outside"), "handled_outside", "Handled outside VRTSync", "slate"],
  [item("completed", { completedAt }), "closed", "Closed", "grey"],
  [item("completed", { completedAt: new Date("2026-12-08T07:00Z") }), "completed", "Completed", "green"],
  [item("work_done"), "work_done", "Work done · invoice to come", "teal"],
  [item("submitted", { completedAt, reopenedAt }), "reopened", "Reopened", "red"],
  [item("approved", { plannedDate: "2026-12-22" }), "scheduled", "Scheduled · For Dec 22", "blue"],
  [item("price_sent", { priceCents: 10000 }), "price_sent", "Price sent", "teal"],
  [item("approved"), "approved", "Approved", "teal"],
  [item("acknowledged"), "acknowledged", "Acknowledged", "teal"],
  [item("submitted"), "submitted", "Submitted", "grey-blue"],
];
for (const [state, key, label, tone] of cases)
  it(`displays ${key}`, () => {
    assert.deepEqual(flow.displayStatus(state, now), { key, label, tone });
  });
it("includes the deadline and restarts the clock after recompletion", () => {
  const done = item("completed", { completedAt });
  const deadline = new Date("2026-12-22T05:59Z");
  assert.deepEqual(flow.reopenUntil(done), deadline);
  assert.equal(flow.canTransition("reopen", done, deadline), true);
  assert.equal(flow.canTransition("reopen", done, now), false);
  const again = item("completed", { reopenedAt, completedAt: now });
  assert.equal(flow.isReopened(again), false);
  assert.equal(flow.displayStatus(again, now).key, "completed");
  assert.equal(flow.canTransition("reopen", again, now), true);
  assert.equal(flow.reopenUntil(item("submitted")), null);
});
it("waits on the correct party with the current limit", () => {
  for (const priceCents of [48000, 50000, 126000]) {
    assert.deepEqual(flow.waitingOn(item("price_sent", { priceCents }), 50000), {
      party: priceCents > 50000 ? "hoa_admin" : "pm",
    });
  }
  assert.deepEqual(flow.waitingOn(item("price_sent", { priceCents: 48000, screenedAt: now }), 40000), {
    party: "hoa_admin",
  });
  assert.deepEqual(flow.waitingOn(item("needs_routing"), 0), { party: "routing" });
  for (const status of ["approved", "acknowledged"] as const) {
    assert.deepEqual(flow.waitingOn(item(status, { crewUserId: "crew" }), 0), { party: "crew" });
  }
  for (const status of ["submitted", "acknowledged", "approved", "work_done"] as const)
    assert.deepEqual(flow.waitingOn(item(status), 0), { party: "contractor" });
  for (const status of ["completed", "cancelled", "declined", "handled_outside"] as const) {
    assert(flow.isFinished(item(status)));
    assert.equal(flow.waitingOn(item(status), 0), null);
  }
});
it("detects work started by assignment, Denver day, or either done status", () => {
  for (const state of [
    item("approved", { crewUserId: "crew" }),
    item("approved", { plannedDate: "2026-12-21" }),
    item("work_done"),
    item("completed"),
  ])
    assert(flow.workStarted(state, now));
  assert(!flow.workStarted(item("approved"), now));
  assert(!flow.workStarted(item("approved", { plannedDate: "2026-12-22" }), now));
});
const active = ["needs_routing", "submitted", "acknowledged", "price_sent", "approved"] as const;
const routes: [Action, readonly ItemState["status"][], ItemState["status"]][] = [
  ["route", ["needs_routing"], "submitted"],
  ["reroute", active.slice(1), "submitted"],
  ["not_ours", ["submitted", "acknowledged"], "needs_routing"],
  ["handled_outside", [...active, "work_done"], "handled_outside"],
  ["acknowledge", ["submitted"], "acknowledged"],
  ["send_price", ["submitted", "acknowledged", "price_sent"], "price_sent"],
  ["screen", ["price_sent"], "price_sent"],
  ["approve", ["price_sent"], "approved"],
  ["decline_close", ["price_sent"], "declined"],
  ["ask_revision", ["price_sent"], "submitted"],
  ["crew_done", ["approved"], "work_done"],
  ["complete", ["acknowledged", "approved", "work_done"], "completed"],
  ["reopen", ["completed"], "submitted"],
  ["cancel", active, "cancelled"],
  ["take_back_override", ["approved"], "price_sent"],
];
for (const [action, from, to] of routes)
  it(`checks every source and destination for ${action}`, () => {
    assert.deepEqual(flow.TRANSITIONS[action], { from, to });
    for (const status of [
      ...active,
      "work_done",
      "completed",
      "cancelled",
      "declined",
      "handled_outside",
    ] as const) {
      const state = item(status, {
        completedAt: now,
        priceCents: 126000,
        approvedByOverrideId: "override",
        type: status === "acknowledged" ? "service_request" : "extra_work",
        crewUserId: action === "crew_done" ? "crew" : null,
      });
      assert.equal(flow.canTransition(action, state, now), from.includes(status), status);
    }
  });
it("enforces contextual restrictions beyond status", () => {
  assert(!flow.canTransition("complete", item("acknowledged"), now));
  assert(!flow.canTransition("crew_done", item("approved"), now));
  assert(!flow.canTransition("take_back_override", item("approved"), now));
  assert(
    !flow.canTransition(
      "take_back_override",
      item("approved", { approvedByOverrideId: "a", crewUserId: "b" }),
      now,
    ),
  );
  assert(!flow.canTransition("screen", item("price_sent", { priceCents: 126000 }), now, 126000));
});
it("preserves approval only for reopened approved Extra Work", () => {
  const redo = item("submitted", { reopenedAt, completedAt, approvedAt: completedAt });
  assert.equal(flow.acknowledgeTarget(redo), "approved");
  for (const change of [{ approvedAt: null }, { reopenedAt: null }, { type: "service_request" as const }])
    assert.equal(flow.acknowledgeTarget({ ...redo, ...change }), "acknowledged");
});
