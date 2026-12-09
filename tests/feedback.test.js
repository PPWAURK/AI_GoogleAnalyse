import { test } from "node:test";
import assert from "node:assert/strict";
import { reviewerCategories, feedbackUpdates, feedbackExamples, syncFeedback } from "../src/nodes/feedback.js";

const at = (d) => Date.parse(`${d}T12:00:00Z`);
const row = (id, extra = {}) => ({ record_id: `rec_${id}`, google_review_id: id, store_id: "ZHAO-001", rating: 1, created_at: at("2026-11-01"), review_text: `texte ${id}`, ...extra });

test("reviewerCategories keeps only known categories, de-duplicated, at most three", () => {
  assert.deepEqual(reviewerCategories({ reviewer_categories: ["SERVICE", "SERVICE", "BOGUS", "QUALITE", "HYGIENE", "AMBIANCE"] }), ["SERVICE", "QUALITE", "HYGIENE"]);
  assert.deepEqual(reviewerCategories({ reviewer_categories: "QUALITE" }), ["QUALITE"]);
  assert.deepEqual(reviewerCategories({}), []);
});

test("feedbackUpdates rewrites classification and the 1/0 columns when the reviewer disagrees", () => {
  const [update, ...rest] = feedbackUpdates([row("a", { classification: ["QUALITE"], reviewer_categories: ["INDISPONIBLE"] })]);
  assert.equal(rest.length, 0);
  assert.equal(update.record_id, "rec_a");
  assert.deepEqual(update.fields.classification, ["INDISPONIBLE"]);
  assert.equal(update.fields.INDISPONIBLE, 1);
  assert.equal(update.fields.QUALITE, 0);
});

test("feedbackUpdates is idempotent: matching rows (in any order) and rows without feedback are left alone", () => {
  const updates = feedbackUpdates([
    row("same", { classification: ["SERVICE", "QUALITE"], reviewer_categories: ["QUALITE", "SERVICE"] }),
    row("none", { classification: ["SERVICE"] }),
    row("fresh", { reviewer_categories: ["HYGIENE"] }),
  ]);
  assert.deepEqual(updates.map((u) => u.record_id), ["rec_fresh"]);
});

test("feedbackExamples are the most recent corrections, capped, with trimmed text and no names or store ids", () => {
  const rows = [
    row("old", { created_at: at("2026-10-01"), reviewer_categories: ["SERVICE"] }),
    row("new", { created_at: at("2026-11-20"), reviewer_categories: ["INDISPONIBLE"], feedback_note: "牛肉筋膜，非质量问题", review_text: "x".repeat(900), reviewer_name: "Jean Dupont" }),
    row("mid", { created_at: at("2026-11-10"), reviewer_categories: ["QUALITE"] }),
    row("plain", { classification: ["SERVICE"] }),
  ];
  const examples = feedbackExamples(rows, 2);
  assert.deepEqual(examples.map((e) => e.categories), [["INDISPONIBLE"], ["QUALITE"]]);
  assert.equal(examples[0].note, "牛肉筋膜，非质量问题");
  assert.ok(examples[0].text.length <= 300);
  assert.ok(!JSON.stringify(examples).includes("Jean Dupont"));
  assert.ok(!JSON.stringify(examples).includes("ZHAO-001"));
});

test("syncFeedback applies only this store's corrections but learns from every store's", async () => {
  const rows = [
    row("mine", { classification: ["QUALITE"], reviewer_categories: ["SERVICE"] }),
    row("theirs", { store_id: "ZHAO-002", classification: ["QUALITE"], reviewer_categories: ["HYGIENE"] }),
  ];
  const written = [];
  const lark = { search: async () => rows, batchUpdate: async (t, recs) => { written.push(...recs); return recs.length; } };
  const out = await syncFeedback({ lark, table: "tR", storeId: "ZHAO-001" });
  assert.deepEqual(written.map((w) => w.record_id), ["rec_mine"]);
  assert.equal(out.applied, 1);
  assert.equal(out.examples.length, 2);
});
