import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { HubItem } from "@workspace/db";
import { remindersFor, remindIfDue, type Sent } from "./synchub/reminders";

// Monday December 7, 2026 is day 0 throughout. 15:00 UTC is 8 in the morning in Denver.
const at = (day: number, hour = 15) => new Date(Date.UTC(2026, 11, 7 + day, hour));
const date = (day: number) => at(day).toISOString().slice(0, 10);
const item = (o: Partial<HubItem> = {}) =>
  ({
    status: "submitted", type: "service_request", category: "landscape", safety: false, contractorCompanyId: "hp",
    priceCents: null, plannedDate: null, crewUserId: null, screenedAt: null, revisionRequestedAt: null, ...o,
  }) as HubItem;
/** Plays each morning in turn, remembering what went out, and lists "day:who" for every reminder. */
function play(i: HubItem, { from = 0, to = 14, pm = true, skip = [] as number[] } = {}) {
  const sent: Sent[] = [], log: string[] = [];
  for (let d = from; d <= to; d++) {
    if (skip.includes(d)) continue;
    for (const again of [15, 20])
      for (const r of remindersFor(i, at(from), 50000, pm, sent, at(d, again))) {
        sent.push({ at: at(d, again), to: r.to, reason: r.reason });
        log.push(`${d}:${r.to}`);
      }
  }
  return log;
}

describe("who is reminded, and when", () => {
  it("waiting: after 2 days, then every 3, resting on weekends", () => {
    // Weekdays only: Wed 2, Mon 7 (5th weekday), Thu 10 (8th).
    assert.deepEqual(play(item()), ["2:am", "7:am", "10:am"]);
    // Handed over on a Friday: the second weekday is Tuesday.
    assert.deepEqual(play(item(), { from: 4, to: 9 }), ["8:am"]);
  });
  it("snow waits the same time but counts weekends", () => {
    assert.deepEqual(play(item({ category: "snow" })), ["2:am", "5:am", "8:am", "11:am", "14:am"]);
  });
  it("safety: the next morning, then every day, weekends too", () => {
    assert.deepEqual(play(item({ safety: true }), { to: 7 }), [1, 2, 3, 4, 5, 6, 7].map((d) => `${d}:am`));
  });
  it("a job missed on Friday: the contractor hears on Monday, the Property Manager on Wednesday", () => {
    const late = item({ status: "acknowledged", plannedDate: date(4) });
    assert.deepEqual(play(late, { from: 1, to: 11 }), ["7:am", "9:pm", "10:am"]);
    assert.deepEqual(play(late, { from: 1, to: 9, pm: false }), ["7:am", "9:hoa_admin"]);
  });
  it("a late safety job tells both sides the next morning", () => {
    const late = item({ status: "acknowledged", plannedDate: date(4), safety: true });
    assert.deepEqual(play(late, { from: 1, to: 6 }), ["5:am", "5:pm", "6:am", "6:pm"]);
  });
  it("says nothing while the planned date is ahead, or on the day", () => {
    assert.deepEqual(play(item({ status: "acknowledged", plannedDate: date(9) }), { to: 9 }), []);
  });
  it("makes up a morning the server slept through, once", () => {
    assert.deepEqual(play(item(), { skip: [2] }), ["3:am", "7:am", "10:am"]);
    assert.deepEqual(play(item(), { skip: [2, 3, 4, 7, 8] }), ["9:am", "10:am"]);
  });
  it("goes to whoever has it", () => {
    const who = (o: Partial<HubItem>, pm = true) => remindersFor(item(o), at(0), 50000, pm, [], at(2)).map((r) => `${r.to}: ${r.what}`);
    const price = { type: "extra_work" as const, priceCents: 42000 };
    assert.deepEqual(who({ status: "needs_routing", contractorCompanyId: null }), ["pm: Needs a contractor. Waiting 2 days."]);
    assert.deepEqual(who({ status: "needs_routing", contractorCompanyId: null }, false), ["hoa_admin: Needs a contractor. Waiting 2 days."]);
    assert.deepEqual(who({ ...price, status: "price_sent" }), ["pm: Needs your approval: $420. Waiting 2 days."]);
    assert.deepEqual(who({ ...price, status: "price_sent" }, false), ["hoa_admin: Needs your approval: $420. Waiting 2 days."]);
    assert.deepEqual(who({ ...price, priceCents: 218000, status: "price_sent" }), ["pm: Needs your review: $2,180. Waiting 2 days."]);
    assert.deepEqual(who({ ...price, priceCents: 218000, status: "price_sent", screenedAt: at(0) }), ["hoa_admin: Needs your approval: $2,180. Waiting 2 days."]);
    assert.deepEqual(who({ type: "extra_work" }), ["am: Needs a price. Waiting 2 days."]);
    assert.deepEqual(who({ status: "acknowledged" }), ["am: Needs a date. Waiting 2 days."]);
    assert.deepEqual(who({ status: "completed" }), []);
  });
  it("checks at most every 10 minutes, between 8 in the morning and 8 at night in Denver", () => {
    let sent = 0;
    const send = async () => { sent++; };
    remindIfDue(at(0, 14), send);
    assert.equal(sent, 0, "7 in the morning");
    remindIfDue(at(0, 15), send);
    remindIfDue(new Date(at(0, 15).getTime() + 5 * 60_000), send);
    assert.equal(sent, 1);
    remindIfDue(at(1, 2), send);
    assert.equal(sent, 2, "7 at night");
    remindIfDue(at(1, 3), send);
    assert.equal(sent, 2, "8 at night");
  });
});
