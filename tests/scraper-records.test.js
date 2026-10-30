import { test } from "node:test";
import assert from "node:assert/strict";
import { toRecords, diffScraped } from "../src/scraper/to-records.js";

const NOW = Date.parse("2026-10-30T12:00:00Z");
const DAY = 86400000;
const store = { store_id: "ZHAO-001" };

test("toRecords builds approximate rows, drops invalid, never keeps author or text by default", () => {
  const out = toRecords({
    total: 33852, rating: 4.1, limited: false,
    reviews: [
      { id: "abc", rating: 5, timeText: "3 weeks ago", text: "Great food", hasReply: true },
      { id: "def", rating: null, timeText: "1 day ago", text: "", hasReply: false },
      { id: "ghi", rating: 2, timeText: "weird", text: "x", hasReply: false },
    ],
  }, store, NOW);
  assert.equal(out.reviews.length, 2, "rating-less review dropped");
  assert.equal(out.reviews[0].review_key, "ZHAO-001:abc");
  assert.equal(out.reviews[0].created_at, NOW - 21 * DAY);
  assert.equal(out.reviews[0].created_at_approx, true);
  assert.equal(out.reviews[0].review_text, "");
  assert.equal(out.reviews[0].source, "SCRAPER");
  assert.equal(out.reviews[1].created_at, null, "unparseable time stays null, not guessed");
  assert.equal(out.snapshot.review_total, 33852);
  assert.equal(out.snapshot.capture_status, "OK");
  assert.equal(toRecords({ total: 5, rating: 4, limited: true, reviews: [] }, store, NOW).snapshot.capture_status, "NEED_REVIEW");
  assert.equal(toRecords({ total: 1, rating: 4, limited: false, reviews: [{ id: "a", rating: 4, timeText: "1 day ago", text: "hi", hasReply: false }] }, store, NOW, true).reviews[0].review_text, "hi");
});

test("diffScraped never rewrites created_at of existing reviews (relative time drifts daily)", () => {
  const rows = [
    { review_key: "S:1", rating: 5, has_reply: false, created_at: 111, first_seen_at: 9, last_seen_at: 9 },
    { review_key: "S:2", rating: 4, has_reply: true, created_at: 222, first_seen_at: 9, last_seen_at: 9 },
    { review_key: "S:3", rating: 3, has_reply: false, created_at: 333, first_seen_at: 9, last_seen_at: 9 },
  ];
  const existing = [
    { record_id: "r1", review_key: "S:1", rating: 5, has_reply: false },
    { record_id: "r2", review_key: "S:2", rating: 4, has_reply: false },
  ];
  const { toCreate, toUpdate } = diffScraped(rows, existing);
  assert.equal(toCreate.length, 1);
  assert.equal(toCreate[0].fields.review_key, "S:3");
  assert.deepEqual(toUpdate[0].fields, { last_seen_at: 9 });
  assert.deepEqual(Object.keys(toUpdate[1].fields).sort(), ["has_reply", "last_seen_at", "rating"]);
  assert.ok(toUpdate.every((u) => !("created_at" in u.fields)));
});
