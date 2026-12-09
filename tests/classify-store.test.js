import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyStoreReviews } from "../src/nodes/classify-store.js";

const store = { store_id: "ZHAO-009", store_name: "La Taverne de Zhao - Bastille" };
const at = (d) => Date.parse(`${d}T12:00:00Z`);
const review = (id, date, extra = {}) => ({ record_id: `rec_${id}`, review_key: `ZHAO-009:${id}`, google_review_id: id, store_id: "ZHAO-009", store_name: "Bastille", rating: 2, created_at: at(date), review_text: "Pâtes pas cuites", ...extra });

function fakeLark(rows) {
  const updates = [];
  return { updates, search: async () => rows, batchUpdate: async (table, recs) => { updates.push(...recs); return recs.length; } };
}
const model = async ({ user }) => JSON.stringify(JSON.parse(user).map(({ id }) => ({ id, categories: ["QUALITE"], reason: "r" })));

test("classifies only reviews on or after the start date, so old history is never touched", async () => {
  const lark = fakeLark([review("new", "2026-11-04"), review("oct", "2026-10-01"), review("old", "2026-09-30"), { ...review("other", "2026-11-04"), store_id: "ZHAO-001", store_name: "Canal Saint-Martin" }]);
  const out = await classifyStoreReviews({ store, fromDate: "2026-10-01", lark, table: "tR", callModel: model });
  assert.deepEqual(lark.updates.map((u) => u.record_id).sort(), ["rec_new", "rec_oct"]);
  assert.deepEqual({ classified: out.classified, failed: out.failed, error: out.error }, { classified: 2, failed: 0, error: undefined });
});

test("already classified reviews are skipped, so a daily run costs nothing when nothing is new", async () => {
  let called = false;
  const lark = fakeLark([review("a", "2026-11-04", { classification: ["SERVICE"] })]);
  const out = await classifyStoreReviews({ store, fromDate: "2026-10-01", lark, table: "tR", callModel: async () => { called = true; return ""; } });
  assert.equal(called, false);
  assert.equal(out.classified, 0);
  assert.equal(lark.updates.length, 0);
});

test("writes the multi-select and the per-reason number columns", async () => {
  const lark = fakeLark([review("a", "2026-11-04")]);
  await classifyStoreReviews({ store, fromDate: "2026-10-01", lark, table: "tR", callModel: model });
  assert.deepEqual(lark.updates[0].fields.classification, ["QUALITE"]);
  assert.equal(lark.updates[0].fields.QUALITE, 1);
  assert.equal(lark.updates[0].fields.SERVICE, 0);
});

test("a model failure is reported for the store instead of throwing", async () => {
  const lark = fakeLark([review("a", "2026-11-04")]);
  const out = await classifyStoreReviews({ store, fromDate: "2026-10-01", lark, table: "tR", callModel: async () => { throw new Error("OpenRouter 429: busy"); } });
  assert.match(out.error, /429/);
  assert.equal(out.classified, 0);
});

// 有状态的假 Lark：批量更新会改写内存里的行，才能验证「先应用反馈、再分类」的顺序。
function statefulLark(rows) {
  return { rows, search: async () => rows.map((r) => ({ ...r })), batchUpdate: async (t, recs) => { for (const u of recs) Object.assign(rows.find((r) => r.record_id === u.record_id), u.fields); return recs.length; } };
}

test("a reviewer's correction wins: it is written to the columns and the model is never asked to redo that review", async () => {
  const lark = statefulLark([review("fixed", "2026-11-04", { reviewer_categories: ["INDISPONIBLE"] })]);
  let called = false;
  const out = await classifyStoreReviews({ store, fromDate: "2026-10-01", lark, table: "tR", callModel: async () => { called = true; return ""; } });
  assert.equal(called, false);
  assert.deepEqual(lark.rows[0].classification, ["INDISPONIBLE"]);
  assert.equal(lark.rows[0].INDISPONIBLE, 1);
  assert.equal(out.feedback_applied, 1);
});

test("earlier corrections are sent to the model as examples when classifying new reviews", async () => {
  const lark = statefulLark([
    review("learned", "2026-11-01", { classification: ["QUALITE"], reviewer_categories: ["INDISPONIBLE"], feedback_note: "牛肉筋膜", review_text: "Boeuf très gras" }),
    review("new", "2026-11-04"),
  ]);
  const systems = [];
  await classifyStoreReviews({ store, fromDate: "2026-10-01", lark, table: "tR", callModel: async ({ system, user }) => { systems.push(system); return model({ user }); } });
  assert.match(systems[0], /Boeuf très gras/);
  assert.match(systems[0], /牛肉筋膜/);
});

test("store_name is re-synced from store_id, so a reviewer moving a review to another store fixes the chart label by itself", async () => {
  const lark = statefulLark([
    review("moved", "2026-11-04", { classification: ["SERVICE"], store_name: "Louvre" }),
    review("ok", "2026-11-05", { classification: ["SERVICE"], store_name: "Bastille" }),
    review("old", "2026-03-01", { classification: ["SERVICE"], store_name: "Louvre" }),
  ]);
  const out = await classifyStoreReviews({ store, fromDate: "2026-10-01", lark, table: "tR", callModel: async () => "" });
  assert.equal(lark.rows[0].store_name, "Bastille");
  assert.equal(lark.rows[2].store_name, "Bastille", "history before the start date is fixed too: it is only a label");
  assert.equal(out.store_names_fixed, 2);
});

test("a correct store_name causes no write", async () => {
  const lark = statefulLark([review("ok", "2026-11-05", { classification: ["SERVICE"], store_name: "Bastille" })]);
  let writes = 0;
  const original = lark.batchUpdate;
  lark.batchUpdate = async (...args) => { writes += 1; return original(...args); };
  const out = await classifyStoreReviews({ store, fromDate: "2026-10-01", lark, table: "tR", callModel: async () => "" });
  assert.equal(writes, 0);
  assert.equal(out.store_names_fixed, 0);
});
