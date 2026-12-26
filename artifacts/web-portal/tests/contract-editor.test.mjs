import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const built = await build({
  entryPoints: [fileURLToPath(new URL("../app/src/contractEditor/state.ts", import.meta.url))],
  write: false, bundle: true, platform: "node", format: "cjs", packages: "external",
});
const module = { exports: {} };
new Function("module", "exports", "require", built.outputFiles[0].text)(module, module.exports, require);
const m = module.exports;
const contract = { title: "Landscape contract", companyId: "company", startDate: "2026-11-01", endDate: "2027-10-31", pdfObjectKey: null };
const completion = { id: "completion", completedOn: "2026-11-18", completedBy: { id: "crew", name: "Crew" } };
const source = () => ({
  id: "source", title: "Previous", startDate: contract.startDate, endDate: contract.endDate,
  services: [
    { id: "s1", name: "Clean-ups", category: "landscape", kind: "counted", description: "Details",
      includedText: "2 visits", cadenceText: "Fall", windows: [
        { id: "w1", startDate: "2026-11-01", endDate: "2026-11-30", completion },
        { id: "w2", startDate: "2027-03-01", endDate: "2027-03-31", completion: null },
      ] },
    { id: "s2", name: "Snow", category: "snow", kind: "as_needed", windows: [] },
  ],
  rates: [{ id: "rate", label: "Ice melt", amountCents: 145, unit: "lb", note: "Applied" }],
});
const draft = () => m.fromSchedule({ ...contract }, source());

test("copy strips record ids and completion history, preserving fields and shifting windows", () => {
  const result = m.copyFrom(source(), "2027-11-01");
  assert.equal(result.years, 1);
  assert.equal(result.services.length, 2);
  assert.equal(result.services[0].description, "Details");
  assert.equal(result.services[0].includedText, "2 visits");
  assert.equal(result.services[0].cadenceText, "Fall");
  assert.ok(result.services.every(s => !s.id));
  assert.ok(result.services.flatMap(s => s.windows).every(w => !w.id && !w.completion));
  assert.equal(result.services[0].windows[0].startDate, "2027-11-01");
  assert.equal(result.services[0].windows[1].endDate, "2028-03-31");
  assert.equal(result.rates[0].amount, "1.45");
  assert.equal(result.rates[0].id, undefined);
});

test("year shifts clamp leap days only when necessary and follow the minimum one-year rule", () => {
  assert.equal(m.shiftYears("2028-02-29", 1), "2029-02-28");
  assert.equal(m.shiftYears("2028-02-29", 4), "2032-02-29");
  assert.equal(m.shiftYears("2096-02-29", 4), "2100-02-28");
  assert.equal(m.copyYears("2026-01-01", "2026-11-01"), 1);
  assert.equal(m.copyYears("2026-11-01", "2028-11-01"), 2);
  assert.equal(m.copyYears("2026-11-01", "2026-11-01"), 0);
});

test("window checks enforce the inclusive 92-day boundary and surface the backflow example", () => {
  const w = { startDate: "2026-08-01", endDate: "2026-12-31", completion: null };
  assert.equal(m.windowError(contract, w), "");
  assert.match(m.windowError(contract, { ...w, startDate: "2026-07-31" }), /Starts more than 92 days/);
  assert.match(m.windowError(contract, { ...w, startDate: "2026-01-01" }), /Earliest start: Aug 1, 2026/);
  assert.equal(m.windowError(contract, { ...w, startDate: "2027-01-01", endDate: "2027-10-31" }), "");
  assert.match(m.windowError(contract, { ...w, endDate: "2027-11-01" }), /Must end between/);
  assert.match(m.windowError(contract, { ...w, startDate: "2027-02-30" }), /valid calendar/);
});

test("completed windows validate against changed contract dates with the exact locked message", () => {
  const d = draft();
  assert.equal(m.validate(d).length, 0);
  d.contract.startDate = "2027-01-01";
  assert.match(m.validate(d)[0].text, /Marked done and outside the new contract dates\. Undo it on the Schedule or keep the dates\./);
});

test("reducer refuses locked date edits, removal, and changing away from Counted visits", () => {
  const d = draft(), s = d.services[0], w = s.windows[0];
  for (const action of [
    { type: "window", key: s.key, wkey: w.key, patch: { startDate: "2026-11-02" } },
    { type: "removeWindow", key: s.key, wkey: w.key },
    { type: "removeService", key: s.key },
    { type: "kind", key: s.key, kind: "repeating" },
    { type: "kind", key: s.key, kind: "on_request" },
  ]) assert.deepEqual(m.reducer(d, action), d);
});

test("type transitions keep at most one season and clear On request windows", () => {
  let d = draft();
  d.services[0].windows[0].completion = null;
  const key = d.services[0].key;
  d = m.reducer(d, { type: "kind", key, kind: "repeating" });
  assert.equal(d.services[0].windows.length, 1);
  d = m.reducer(d, { type: "kind", key, kind: "on_request" });
  assert.equal(d.services[0].windows.length, 0);
  d = m.reducer(d, { type: "addWindow", key });
  assert.equal(d.services[0].windows.length, 0);
  d = m.reducer(d, { type: "kind", key, kind: "counted" });
  assert.match(m.validate(d)[0].text, /at least one window/);
});

test("service movement, remove and undo retain order and existing IDs in save payloads", () => {
  let d = draft();
  const snow = d.services[1];
  d = m.reducer(d, { type: "move", key: snow.key, dir: -1 });
  let p = m.toPayload(d);
  assert.deepEqual(p.services.map(s => [s.id, s.sortOrder]), [["s2", 0], ["s1", 1]]);
  assert.equal(p.services[1].windows[0].id, "w1");
  d = m.reducer(d, { type: "removeService", key: snow.key });
  d = m.reducer(d, { type: "restoreService", service: snow, index: 0 });
  assert.deepEqual(m.toPayload(d), p);
});

test("rates validate labels and decimals, convert cents, and omit completely blank rows", () => {
  const d = draft();
  assert.equal(m.toPayload(d).rates[0].amountCents, 145);
  for (const amount of ["0", "0.00", ".25", "123.45"]) assert.equal(m.rateError({ label: "Rate", amount, unit: "", note: "" }), "");
  for (const amount of ["-1", "1.001", "NaN", "Infinity", ""]) assert.match(m.rateError({ label: "Rate", amount, unit: "", note: "" }), /Amount/);
  assert.match(m.rateError({ label: "", amount: "1", unit: "", note: "" }), /required/);
  const withBlank = m.reducer(d, { type: "addRate" });
  assert.equal(m.toPayload(withBlank).rates.length, 1);
  d.rates[0].amount = "85.12";
  assert.equal(m.toPayload(d).rates[0].amountCents, 8512);
});

test("copying is only an unsaved draft and invalid shifted dates remain visible", () => {
  const d = m.fromSchedule({ ...contract, startDate: "2027-12-01", endDate: "2028-11-30" }, null);
  const before = m.snapshot(d), copied = m.copyFrom(source(), d.contract.startDate);
  const changed = m.reducer(d, { type: "copy", services: copied.services, rates: copied.rates });
  assert.notEqual(m.snapshot(changed), before);
  assert.equal(d.services.length, 0);
  assert.ok(m.validate(changed).some(p => /Must end between/.test(p.text)));
  const emptyCopy = m.reducer(d, { type: "copy", services: [], rates: [] });
  assert.notEqual(m.snapshot(emptyCopy), before, "even an empty copy requires an explicit save");
  assert.equal(Object.hasOwn(m.toPayload(emptyCopy), "copied"), false);
});

test("new services and total counts match the editor model", () => {
  const d = draft(), s = m.emptyService();
  assert.equal(s.kind, "counted");
  assert.equal(s.windows.length, 1);
  assert.deepEqual(m.stats(d), { services: 2, counted: 2, done: 1, onRequest: 0 });
  const added = m.reducer(d, { type: "addService", service: s });
  assert.ok(m.validate(added).some(p => p.serviceKey === s.key && /no name/.test(p.text)));
  assert.ok(m.validate(added).some(p => p.serviceKey === s.key && /Enter both dates/.test(p.text)));
});
test('coverage survives editing, save and copy, including unmapped types',()=>{
 const sc=source();sc.services[0].covers=['zone','tree'];const base=m.fromSchedule(contract,sc);const key=base.services[0].key;
 const changed=m.reducer(base,{type:'service',key,patch:{covers:['zone']}});assert.notEqual(m.snapshot(base),m.snapshot(changed));
 assert.deepEqual(m.toPayload(changed).services[0].covers,['zone']);assert.deepEqual(m.toPayload(base).services[0].covers,['tree','zone']);assert.deepEqual(m.copyFrom(sc,'2027-11-01').services[0].covers,['zone','tree']);assert.deepEqual(m.emptyService().covers,[]);
});
