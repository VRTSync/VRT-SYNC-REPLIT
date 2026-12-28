import assert from "node:assert/strict";
import { before, test } from "node:test";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
async function load(file) {
  const built = await build({
    entryPoints: [fileURLToPath(new URL("../app/src/" + file, import.meta.url))],
    write: false, bundle: true, platform: "node", format: "cjs", packages: "external",
  });
  const module = { exports: {} };
  new Function("module", "exports", "require", built.outputFiles[0].text)(module, module.exports, require);
  return module.exports;
}
let m;
before(async () => { m = await load("synchub/model.ts"); });
const none = { filter: null, finished: null, category: null, kind: null, sort: null, q: "" };
const row = (over = {}) => ({ id: "x", status: { key: "submitted" }, actions: [], needsMe: { needs: false }, ...over });

test("URL state reads every known value and ignores unknown ones", () => {
  assert.deepEqual(m.parseQuery(""), none);
  assert.deepEqual(m.parseQuery("?filter=done&finished=outside&category=tree&kind=extra_work&sort=oldest&q=%231052"), {
    filter: "done", finished: "outside", category: "tree", kind: "extra_work", sort: "oldest", q: "#1052",
  });
  assert.deepEqual(m.parseQuery("?filter=x&finished=x&category=x&kind=project&sort=x&q=%20%20"), none);
  assert.equal(m.parseQuery("?filter=open&finished=outside").finished, null, "finished only applies to Done and closed");
  const board = m.parseQuery("?filter=needs_me&sort=needs_me", false);
  assert.deepEqual([board.filter, board.sort], [null, null], "roles without Needs me can't reach it by link");
});

test("URL patches keep other keys, drop empty ones and round-trip", () => {
  assert.equal(m.buildQuery("?filter=open&item=a", { filter: "done" }), "?filter=done&item=a");
  assert.equal(m.buildQuery("?q=a&filter=open", { q: "", filter: null }), "");
  assert.equal(m.parseQuery(m.buildQuery("", { q: "#10 & ice" })).q, "#10 & ice");
});

test("default filter matches the API's", () => {
  assert.equal(m.resolveFilter(null, { needs_me: 1 }), "needs_me");
  assert.equal(m.resolveFilter(null, { needs_me: 0 }), "open");
  assert.equal(m.resolveFilter("unread", { needs_me: 1 }), "unread");
});

test("last activity uses Denver calendar days, whatever the browser's timezone", () => {
  const previous = process.env.TZ;
  try {
    for (const tz of ["Pacific/Honolulu", "Asia/Tokyo", "America/Denver"]) {
      process.env.TZ = tz;
      const now = new Date("2026-12-23T22:00:00Z"); // 3 PM in Denver
      assert.equal(m.activityLabel("2026-12-23T21:20:00Z", now), "Today 2:20 PM");
      assert.equal(m.activityLabel("2026-12-23T07:00:00Z", now), "Today 12:00 AM");
      assert.equal(m.activityLabel("2026-12-23T06:59:00Z", now), "Yesterday");
      assert.equal(m.activityLabel("2026-12-18T18:00:00Z", now), "Dec 18");
      assert.equal(m.activityLabel("2025-12-18T18:00:00Z", now), "Dec 18, 2025");
      // New Year in UTC is still December 31 in Denver.
      assert.equal(m.activityLabel("2026-01-01T03:00:00Z", now), "Dec 31, 2025");
      // The day after the 25-hour day in November.
      assert.equal(m.activityLabel("2026-11-01T06:30:00Z", new Date("2026-11-02T18:00:00Z")), "Yesterday");
    }
  } finally {
    if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous;
  }
});

test("tones map to the mockup's classes", () => {
  assert.deepEqual(["teal", "blue", "green", "grey", "slate", "amber", "red", "grey-blue", "new"].map(m.statusClass),
    ["", "s-sched", "s-done", "s-x", "s-out", "s-route", "s-ro", "s-sub", ""]);
  assert.deepEqual(["red", "grey", "purple", "teal", "new"].map(m.waitingClass),
    ["wo-you", "wo-other", "wo-board", "wo-mine", "wo-other"]);
  assert.equal(m.isFinished(row({ status: { key: "handled_outside" } })), true);
  assert.equal(m.isFinished(row({ status: { key: "moved" } })), false);
});

test("groups total correctly while later pages are still unloaded", () => {
  const mine = row({ needsMe: { needs: true } });
  const counts = { needs_me: 60, open: 100, unread: 0, done: 0 };
  const partial = m.groupRows(Array(50).fill(mine), counts, true);
  assert.deepEqual([partial.mineTotal, partial.restTotal], [60, 40]);
  const mixed = m.groupRows([mine, row()], { ...counts, needs_me: 1 }, true);
  assert.deepEqual([mixed.mineTotal, mixed.restTotal], [1, 99]);
  const whole = m.groupRows([mine, row(), row()], counts, false);
  assert.deepEqual([whole.mineTotal, whole.restTotal], [1, 2]);
});

test("empty wording, footer and viewer rules", () => {
  const counts = { needs_me: 0, open: 2, unread: 0, done: 5 };
  assert.equal(m.emptyCase({ ...none, q: "x" }, "open", counts), "no_match");
  assert.equal(m.emptyCase({ ...none, filter: "done", finished: "outside" }, "done", counts), "no_match");
  assert.equal(m.emptyCase({ ...none, filter: "done", finished: "all" }, "done", counts), "done");
  assert.equal(m.emptyCase(none, "open", { ...counts, open: 0, done: 0 }), "brand_new");
  assert.equal(m.emptyCase(none, "unread", counts), "unread");
  assert.equal(m.footText("open", 2, counts), "2 of 2 open");
  assert.equal(m.footText("done", 5, counts), "5 of 5 finished");
  assert.deepEqual([1, 2].map(m.needYou), ["1 needs you", "2 need you"]);
  assert.deepEqual(["admin", "property_manager", "hoa_admin", "hoa_member", "contractor_manager", "contractor"].filter((r) => m.offersNeedsMe(m.viewerKind(r))),
    ["property_manager", "hoa_admin", "contractor_manager", "contractor"]);
  assert.equal(m.subLine("crew", "High Plains"), "Jobs High Plains has put you on.");
});

test("only roles that can be waited on get a sidebar count", async () => {
  const { navFor } = await load("nav.ts");
  const counted = (role) => navFor(role).flatMap((g) => g.items).some((i) => i.badgeKey);
  assert.deepEqual(["admin", "hoa_member"].map(counted), [false, false]);
  assert.deepEqual(["property_manager", "hoa_admin", "contractor_manager", "contractor"].map(counted), [true, true, true, true]);
});

const order = (key, over = {}) =>
  row({ status: { key }, type: "extra_work", waitingOn: { label: "West" }, ...over });
const date = "2026-12-16",
  price = { cents: 48000, limitCents: 50000 };
const events = [
  "sent it to <b>West</b>",
  "acknowledged it",
  "sent a price: $470",
  "changed the price to $480",
  "approved $480",
  "marked it completed",
].map((text, n) => ({ text: "<b>Sam</b> (Property Manager) " + text, at: `2026-12-${10 + n}T16:00:00Z` }));
test("tracker: first submission, last price, approval, completion and auto close", () => {
  const completion = { at: date, reopenUntil: "2026-12-30" };
  const steps = m.trackerSteps(order("completed", { completion }), events);
  assert.deepEqual(
    steps.map((s) => s.note),
    ["Dec 10", "Dec 13", "Dec 14", "Dec 15", "Closes on its own Dec 30"],
  );
  assert.deepEqual(
    steps.map((s) => s.state),
    ["done", "done", "done", "done", "future"],
  );
  assert.equal(m.trackerSteps(order("closed", { completion }), events).at(-1).state, "done");
  assert.equal(m.trackerSteps(order("acknowledged", { type: "service_request" }), events)[1].note, "Dec 11");
  assert.equal(m.trackerSteps(order("needs_routing"), events)[0].state, "amber");
});
test("tracker: declined, cancelled, handled outside, reopened and work done", () => {
  const finish = { at: date };
  const decline = m.trackerSteps(order("declined", { finish }), events);
  assert.equal(decline.length, 2);
  assert.equal(decline[1].state, "red");
  assert.equal(decline[1].note, "Declined Dec 16");
  for (const key of ["cancelled", "handled_outside"]) {
    const steps = m.trackerSteps(order(key, { finish }), events.slice(0, 3));
    assert.equal(steps.length, 3);
    assert.ok(steps.every((s) => s.state === "grey"));
    assert.equal(steps.at(-1).note, "Dec 16");
  }
  for (const type of ["service_request", "extra_work"]) {
    const steps = m.trackerSteps(order("reopened", { type, reopen: { at: date } }), events);
    assert.equal(steps.at(-3).state, "current");
    assert.equal(steps.at(-2).note, "Reopened Dec 16");
  }
  const crew = m.trackerSteps(order("work_done", { instructions: [] }), []);
  assert.equal(crew[2].state, "current");
  assert.equal(crew[3].state, "future");
  assert.equal(crew[3].note, "Work done · invoice to come");
  assert.equal(crew[0].note, "");
});
test("next step: my approval, safety, reopen and revision context", () => {
  const needsMe = { needs: true, reason: "Approve or decline" };
  const can = (...keys) => ({ needsMe, price, actions: keys.map((key) => ({ key })) });
  assert.deepEqual(m.nextStep(order("price_sent", { ...can("approve"), safety: true })), {
    tone: "orange",
    title: "Approve $480?",
    context: "Safety issue · It's at or under the $500 limit, so you approve it on your own.",
  });
  const big = { cents: 90000, limitCents: 50000, overLimit: true };
  assert.equal(m.nextStep(order("price_sent", { ...can("screen"), price: big })).title, "Review the price of $900");
  assert.match(
    m.nextStep(order("price_sent", { ...can("approve"), price: big, screening: { rec: "approve", by: "Sam" } })).context,
    /over the \$500 limit, so you decide\. Sam recommends approving/,
  );
  assert.match(
    m.nextStep(order("price_sent", { ...can("approve"), price: { ...big, limitCents: 0 } })).context,
    /Every price at this property comes to you/,
  );
  assert.equal(m.nextStep(order("submitted", { needsMe, actions: [{ key: "send_price" }] })).title, "Send a price");
  assert.match(
    m.nextStep(order("reopened", { needsMe, reopen: { reason: "not_right", note: "Still leaking" } })).context,
    /not done right: Still leaking/,
  );
  const note = m.revisionNote([{ text: "<b>Sam</b> asked for a revised price: “Parts &amp; labor”" }]);
  assert.equal(m.nextStep(order("submitted", { needsMe }), note).context, "Parts & labor");
});
test("next step: late, waiting and planned work say so", () => {
  const contractor = { name: "High Plains" };
  const scheduled = (extra) => order("scheduled", { contractor, plannedDate: "2026-12-10", daysLate: 0, daysWaiting: 0, ...extra });
  const mine = { waitingOn: { label: "You", tone: "you" }, needsMe: { needs: true, reason: "Finish it or set a new date" } };
  const late = m.nextStep(scheduled({ ...mine, daysLate: 1, remindedAt: date }));
  assert.equal(late.tone, "red");
  assert.equal(late.title, "Late: this was planned for Dec 10");
  assert.equal(late.context, "Finish it, or set a new date so everyone knows.");
  const theirs = m.nextStep(
    scheduled({ waitingOn: { label: "High Plains", tone: "grey" }, daysLate: 4, remindedAt: date, actions: [{ key: "reroute" }] }),
  );
  assert.equal(theirs.title, "4 days late: High Plains planned it for Dec 10");
  assert.match(theirs.context, /change the contractor from the menu\. VRTSync sent a reminder Dec 1\d\.$/);
  assert.equal(m.nextStep(scheduled({ waitingOn: { label: "You", tone: "you" } })).title, "Planned for Dec 10");
  const waiting = m.nextStep(order("submitted", { contractor, waitingOn: { label: "High Plains", tone: "grey" }, daysWaiting: 2, remindedAt: date }));
  assert.match(waiting.context, /^Waiting 2 days · VRTSync sent a reminder/);
  assert.doesNotMatch(m.nextStep(order("submitted", { contractor, waitingOn: { label: "High Plains", tone: "grey" }, daysWaiting: 1 })).context, /Waiting 1/);
});
test("next step: crew assignment and every waiting verb", () => {
  const own = m.nextStep(order("approved", { crew: {}, waitingOn: { label: "Your crew" }, plannedDate: date }));
  assert.equal(own.tone, "teal");
  assert.equal(own.title, "Your crew is on it, planned for Dec 16");
  for (const [key, verb, extra] of [
    ["needs_routing", "choose a contractor"],
    ["submitted", "acknowledge it"],
    ["submitted", "send a new price", { price }],
    ["acknowledged", "send a price"],
    ["price_sent", "approve or decline $480", { price }],
    ["approved", "do the work"],
    ["work_done", "add the invoice"],
  ])
    assert.equal(m.nextStep(order(key, extra)).title, "Waiting on West to " + verb);
});
test("next step: finished outcomes and former contractor", () => {
  const completion = { at: date, reopenUntil: "2026-12-30", note: "Fixed" },
    finish = { at: date, by: "Sam", vendor: "West", note: "Note", reason: "other" };
  for (const [key, tone, title] of [
    ["completed", "green", "Completed Dec 16 by West."],
    ["closed", "grey", "Closed Dec 30."],
    ["cancelled", "grey", "Cancelled Dec 16 by Sam: another reason."],
    ["declined", "red", "Declined Dec 16 by Sam."],
    ["handled_outside", "slate", "Handled outside VRTSync by West on Dec 16: another reason."],
  ]) {
    const card = m.nextStep(order(key, { completion, finish, contractor: { name: "West" } }));
    assert.equal(card.tone, tone);
    assert.equal(card.title, title);
    if (key === "completed") assert.match(card.context, /Fixed.*Dec 30/);
  }
  assert.match(
    m.nextStep(order("moved", { former: { toCompany: "West", removedAt: date, reason: "Change" } })).title,
    /Moved to West on Dec 16: “Change”/,
  );
});

test("creation requires category, title and location and validates file and price limits", async () => {
  const { validate, cents } = await load("synchub/create/validate.ts");
  const draft = {
    category: "",
    title: "",
    description: "",
    locationText: "",
    photos: [],
    price: "",
    routeTo: "auto",
  };
  const check = (changes, priced = false, choice = false) =>
    validate({ ...draft, ...changes }, "home", priced, choice, true);
  assert.deepEqual(Object.keys(check({})), ["category", "title", "where"]);
  const valid = { category: "tree", title: "Remove branch", location: { lat: 10, lng: 10 } };
  assert.deepEqual(check(valid), {});
  assert.ok(check({ ...valid, title: "x".repeat(121) }).title);
  assert.ok(check({ ...valid, description: "x".repeat(2001) }).description);
  assert.ok(check({ ...valid, locationText: "ab" }).where);
  assert.ok(validate({ ...draft, ...valid }, "home", false, false, false).where);
  assert.ok(check(valid, false, true).contractor);
  for (const price of ["", "0", "0.99", "1.111", "100000.01", "-25", "1,2"])
    assert.ok(check({ ...valid, price }, true).price);
  assert.equal(cents("$1,260.01"), 126001);
  assert.equal(cents("$ 1,200"), 120000);
  for (const price of ["1", "480.99", "100,000.00"]) assert.deepEqual(check({ ...valid, price }, true), {});
  assert.ok(check({ ...valid, price: "1", pdf: { file: { type: "application/pdf", size: 20971521 } } }, true).pdf);
  assert.ok(check({ ...valid, photos: Array(11).fill({}) }).photos);
});
test("upload retry reuses photo and PDF keys and URLs, including after partial failure", async () => {
  const { uploadFiles } = await load("synchub/create/send.ts");
  const [a, b, p] = ["one", "two", "pdf"].map((key) => ({ key, file: { name: key } }));
  const urls = new Map(),
    calls = [];
  const upload = async (f) => {
    calls.push(f.name);
    if (calls.length === 2) throw Error("offline");
    return "file/" + f.name;
  };
  const run = () => uploadFiles([a, b], p, urls, () => {}, upload);
  await assert.rejects(run(), /offline/);
  const first = await run();
  assert.deepEqual(await run(), first);
  assert.deepEqual(calls, ["one", "two", "two", "pdf"]);
  assert.equal(first.photos[0].idempotencyKey, "one");
  assert.equal(first.quotePdf.uploadURL, "file/pdf");
});

test("action dates follow Denver, including DST, weekends and the completion window", async () => {
  const { validate, instant, localTime, workingDays } = await load("synchub/actions/validate.ts");
  assert.equal(instant("2026-03-08T02:15"), "");
  assert.equal(instant("2026-07-04T13:00"), "2026-07-04T19:00:00.000Z");
  const now = new Date("2026-12-24T03:00:00Z");
  assert.equal(localTime(now), "2026-12-23T20:00");
  assert.deepEqual(workingDays("2026-12-18"), ["2026-12-21", "2026-12-22", "2026-12-23"]);
  const errors = (completedOn, extra = {}) =>
    validate(
      "complete",
      { status: { key: "approved" }, ...extra },
      { v: { completedOn }, photos: [] },
      false,
      now,
    );
  for (const day of ["2026-11-22", "2026-12-24", ""]) assert.ok(errors(day).completedOn);
  assert.deepEqual(errors("2026-11-23"), {});
  assert.ok(errors("2026-12-23", { requireCompletionPhoto: true }).photos);
  assert.deepEqual(
    Object.keys(errors("", { status: { key: "work_done" }, type: "extra_work", requireCompletionPhoto: true })),
    ["pdf"],
  );
});
test("action validation: guarded crew instructions, decision notes, override, pricing and confirmation", async () => {
  const { validate } = await load("synchub/actions/validate.ts");
  const check = (key, v = {}, i = {}, confirm = false) =>
    validate(key, i, { v, photos: [] }, confirm, new Date("2026-12-23T18:00Z"));
  for (const instructions of ["$480", "$ 1,260", "480 dollars", "about 500 bucks", "1.50 UsD"])
    assert.ok(check("assign_crew", { crewUserId: "a", instructions }).instructions);
  for (const instructions of ["4 hours", "#1052"])
    assert.deepEqual(check("assign_crew", { crewUserId: "a", instructions }), {});
  for (const key of ["approve", "screen"]) assert.ok(!check(key, { rec: "approve" }).note);
  assert.ok(!check("decline", { mode: "close" }).note);
  assert.ok(check("decline", { mode: "revise" }).note);
  assert.ok(check("plan").plannedDate);
  assert.ok(!check("plan", {}, { plannedDate: "2026-12-24" }).plannedDate);
  assert.ok(check("send_price", { price: "44" }, { price: {} }).reason);
  assert.ok(check("reroute", { companyId: "c", reason: "long enough" }, {}, true).confirm);
  for (const authorizedAt of ["2026-12-23T11:01", "2026-11-23T10:59"])
    assert.ok(check("override", { authorizedAt }).authorizedAt);
  assert.ok(!check("override", { authorizedAt: "2026-11-23T11:00" }).authorizedAt);
});

test("conversation helper orders lines and keeps Denver dates across daylight saving", async () => {
  const { mergeTimeline, formatMessageTime } = await load("synchub/conversation/messages.ts");
  const at = (h) => ({ at: `2026-03-08T${h}:00:00Z` });
  assert.deepEqual(mergeTimeline([at("13"), at("10")], [at("12")]), [at("10"), at("12"), at("13")]);
  const now = new Date("2026-03-09T06:15Z");
  assert.equal(formatMessageTime("2026-03-09T06:05Z", now), "12:05 AM");
  assert.equal(formatMessageTime("2026-03-08T07:05Z", now), "Yesterday 12:05 AM");
  assert.equal(formatMessageTime("2026-03-08T06:05Z", now), "Mar 7, 11:05 PM");
});
test("conversation helper highlights only complete picked names, including punctuation", async () => {
  const { highlightMentions } = await load("synchub/conversation/messages.ts");
  const people = ["Ann", "Ann Smith", "J. (AM)"].map((name) => ({ name }));
  assert.deepEqual(highlightMentions("@Ann Smith, @Anna @J. (AM) @Ann", people), [
    "",
    "@Ann Smith",
    ", @Anna ",
    "@J. (AM)",
    " ",
    "@Ann",
    "",
  ]);
  assert.deepEqual(highlightMentions("@Ann", []), ["@Ann"]);
});
test("conversation helper reconciles by local client key without duplicating a polled server message", async () => {
  const { pendingMessage, reconcile } = await load("synchub/conversation/messages.ts");
  const p = pendingMessage({ clientKey: "one", body: "same" }),
    q = pendingMessage({ clientKey: "two", body: "same" });
  const saved = { id: "abc", body: "same" };
  assert.deepEqual(reconcile([p, q, saved], "one", saved), [saved, q]);
  assert.equal(p.failed, false);
});
