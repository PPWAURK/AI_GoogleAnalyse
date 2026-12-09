import { test } from "node:test";
import assert from "node:assert/strict";
import { run as normalize } from "../src/nodes/normalize-reviews.js";

const store = { store_id: "bastille" };
const NOW = Date.parse("2026-11-25T02:30:00Z");

const review = (id, star, extra = {}) => ({
  reviewId: id, starRating: star, createTime: "2026-10-20T18:44:07.009974Z", updateTime: "2026-10-20T18:44:07.009974Z", ...extra,
});
const reviewsOf = (reviews) => normalize([{ json: { reviews, totalReviewCount: 10, averageRating: 4.8 } }], store, NOW).reviews;

test("only 3-star-or-lower reviews become Review_Records rows, with their text", () => {
  const rows = reviewsOf([
    review("neg", "THREE", { comment: "Service lent" }),
    review("pos", "FIVE", { comment: "Super bon" }),
  ]);
  assert.deepEqual(rows.map((r) => r.google_review_id), ["neg"]);
  assert.equal(rows[0].review_text, "Service lent");
});

test("positive reviews are never stored with text", () => {
  const out = normalize([{ json: { reviews: [review("pos", "FIVE", { comment: "Super bon" })] } }], store, NOW);
  assert.equal(out.reviews.length, 0);
  assert.equal(JSON.stringify(out).includes("Super bon"), false);
});

test("positives lists only the key/rating/update time, so a changed rating can be detected", () => {
  const out = normalize([{ json: { reviews: [review("pos", "FIVE", { comment: "x" })] } }], store, NOW);
  assert.deepEqual(Object.keys(out.positives[0]).sort(), ["rating", "review_key", "updated_at"]);
});

test("merchant reply text and time are captured", () => {
  const [row] = reviewsOf([
    review("neg", "ONE", { comment: "Nul", reviewReply: { comment: "Merci pour votre visite", updateTime: "2026-10-26T10:38:05.332791Z" } }),
  ]);
  assert.equal(row.has_reply, true);
  assert.equal(row.reply_text, "Merci pour votre visite");
  assert.equal(row.reply_updated_at, Date.parse("2026-10-26T10:38:05.332791Z"));
});

test("reviews without a reply have no reply fields set", () => {
  const [row] = reviewsOf([review("neg", "TWO", { comment: "Bof" })]);
  assert.equal(row.has_reply, false);
  assert.equal(row.reply_text, undefined);
  assert.equal(row.reply_updated_at, undefined);
});

test("workflow-managed rows never carry the manager-owned fields", () => {
  const [row] = reviewsOf([review("neg", "ONE", { comment: "Nul" })]);
  assert.equal("status" in row, false);
  assert.equal("manager_note" in row, false);
});
