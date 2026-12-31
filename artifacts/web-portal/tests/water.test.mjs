import assert from "node:assert/strict";
import test from "node:test";
import { big, compare, flags, month, odd, pasted, price, problem, PROMPT, scale, settled, words } from "../app/src/water/model.ts";

const use = (gallons, cost = gallons / 100, full = true) => ({ gallons, cost, full });
const meter = (id, months) => ({ id, name: "Meter " + id, number: id, unit: "kgal", months });
const page = (o = {}) => ({ today: "2026-12-31", can: { edit: true, work: true, cost: true }, meters: [], notes: [], bills: [], ...o });

test("adds meters together, and a month is complete only when every meter is", () => {
  const a = meter("a", { "2026-07": use(100) }), b = meter("b", { "2026-07": use(50, null) }), c = meter("c", {});
  assert.deepEqual(month([a, b], "2026-07"), { gallons: 150, cost: null, full: true });
  assert.equal(month([a, c], "2026-07").full, false);
  assert.equal(month([a], "2026-08"), undefined);
});
test("compares only the months both years have in full", () => {
  const m = meter("a", { "2025-01": use(100), "2025-02": use(100), "2025-03": use(900), "2026-01": use(150), "2026-02": use(150), "2026-03": use(5, 1, false) });
  assert.deepEqual(compare([m], 2026), { now: 300, before: 200, months: 2, last: 1, pct: 50 });
  assert.equal(compare([m], 2025).pct, null);
  m.months["2025-02"].cost = null;
  assert.deepEqual(compare([m], 2026, "cost"), { now: 1.5, before: 1, months: 1, last: 0, pct: 50 });
  assert.deepEqual(price([m], 2026), { now: 10, before: 10 });
});
test("lists a month at 20% and 10,000 gallons more, not before", () => {
  const list = (now, before, extra = {}) => flags(page({ meters: [meter("a", { "2025-07": use(before), "2026-07": use(now, now / 100, extra.full ?? true) })], notes: extra.notes ?? [] }));
  assert.equal(list(60000, 50000).length, 1);
  assert.equal(list(59000, 50000).length, 0);
  assert.equal(list(9000, 1000).length, 0);
  assert.equal(list(90000, 50000, { full: false }).length, 0);
  const [dry] = list(12000, 0);
  assert.equal(dry.pct, null);
  assert.equal(list(60000, 50000)[0].extra, 100);
  const note = (o) => settled(list(60000, 50000, { notes: [{ meterId: "a", month: "2026-07", text: null, work: null, ...o }] })[0]);
  assert.equal(note({ text: "New sod" }), true);
  assert.equal(note({ work: { id: "w", number: 1, open: true } }), false);
  assert.equal(note({ work: { id: "w", number: 1, open: false } }), true);
});
test("reads lines from a spreadsheet or an AI tool", () => {
  const tabs = "Meter\tFrom\tTo\tAmount\tCost\n4410872\t1/1/2026\t01/31/26\t6.4\t$45.10\n\n4410873\t2026-01-01\t2026-01-31\t5.9\t";
  assert.deepEqual(pasted(tabs), [
    { meter: "4410872", from: "2026-01-01", to: "2026-01-31", amount: "6.4", cost: "45.10", source: "Pasted" },
    { meter: "4410873", from: "2026-01-01", to: "2026-01-31", amount: "5.9", cost: "", source: "Pasted" },
  ]);
  const [q] = pasted('"Pool, east",2026-01-01,2026-01-31,"12,400","1,045.10"');
  assert.deepEqual([q.meter, q.amount, q.cost], ["Pool, east", "12400", "1045.10"]);
  assert.deepEqual(pasted("4410872,2026-01-01,,6.4,45")[0].to, "");
  assert.deepEqual(pasted("4410872, 2026-02-30, 2026-03-01, 6, 1")[0].from, "");
  assert.deepEqual(pasted("just some words, and more, words, here"), []);
  assert.doesNotMatch(PROMPT, /[\u2013\u2014!]/);
});
test("finds what is wrong before it is saved", () => {
  const w = page({ meters: [meter("77", {})], bills: [{ id: "b", meterId: "77", from: "2026-01-01", to: "2026-01-31", gallons: 31000, cost: 1, source: "Typed" }] });
  const row = (o) => ({ id: 1, meter: "77", from: "2026-01-31", to: "2026-02-28", amount: "5", cost: "", source: "Pasted", ...o });
  assert.equal(problem(row(), w, [row()]), "");
  assert.match(problem(row({ from: "2026-01-15" }), w, []), /already on a saved bill/);
  assert.match(problem(row({ from: "2026-01-01", to: "2026-01-31" }), w, []), /already on a saved bill/);
  assert.match(problem(row({ to: "2027-01-01" }), w, []), /hasn't come yet/);
  assert.match(problem(row({ to: "2026-01-30" }), w, []), /before the start/);
  assert.match(problem(row({ amount: "" }), w, []), /amount/);
  assert.match(problem(row({ meter: " " }), w, []), /Which meter/);
  // The same meter by number on one line and by name on the other.
  assert.match(problem(row(), w, [row(), row({ id: 2, meter: "meter 77" })]), /Two lines/);
  assert.equal(odd(row({ amount: "5" }), w, "kgal"), false);
  assert.equal(odd(row({ amount: "5000" }), w, "kgal"), true);
});
test("reads easily", () => {
  assert.deepEqual([big(10835200), big(1000000), big(999), big(2150000)], ["10.8 million", "1 million", "999", "2.15 million"]);
  assert.deepEqual([words(0), words(12), words(-3)], ["the same as", "12% more than", "3% less than"]);
  assert.deepEqual(scale(2435100).lines, [0, 1000000, 2000000, 3000000]);
  assert.equal(scale(0).top, 1);
});
