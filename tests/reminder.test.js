import { test } from "node:test";
import assert from "node:assert/strict";
import { run as gate } from "../src/nodes/reminder-gate.js";
import { run as message } from "../src/nodes/build-reminder-message.js";

test("gate opens on the 1st targeting previous month", () => {
  const g = gate(Date.parse("2026-11-01T08:00:00Z"));
  assert.equal(g.proceed, true);
  assert.equal(g.reason, "MONTH_START");
  assert.equal(g.target_month, "2026-10");
});

test("gate opens on last workday targeting current month, closed otherwise", () => {
  assert.equal(gate(Date.parse("2026-10-30T08:00:00Z")).reason, "LAST_WORKDAY");
  const closed = gate(Date.parse("2026-10-14T08:00:00Z"));
  assert.equal(closed.proceed, false);
  assert.equal(gate(Date.parse("2026-10-14T08:00:00Z"), true).reason, "FORCED");
});

test("gate respects Paris day boundary (23:30 UTC on Oct 31 is Nov 1 in Paris)", () => {
  const g = gate(Date.parse("2026-10-31T23:30:00Z"));
  assert.equal(g.reason, "MONTH_START");
});

test("reminder message lists manual stores and form link", () => {
  const pages = [{ json: { code: 0, data: { items: [
    { record_id: "a", fields: { store_id: [{ type: "text", text: "ZHAO-005" }], store_name: [{ type: "text", text: "Opéra" }] } },
  ] } } }];
  const m = message(pages, { reason: "LAST_WORKDAY", target_month: "2026-10" }, "https://form");
  assert.equal(m.skip, false);
  assert.match(m.text, /ZHAO-005 Opéra/);
  assert.match(m.text, /https:\/\/form/);
  assert.equal(message([{ json: { code: 0, data: { items: [] } } }], { reason: "X", target_month: "m" }, "").skip, true);
});
