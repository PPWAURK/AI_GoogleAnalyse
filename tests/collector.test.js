import { test } from "node:test";
import assert from "node:assert/strict";
import { run as splitStores } from "../src/nodes/split-stores.js";
import { run as normalize, starToNumber } from "../src/nodes/normalize-reviews.js";
import { run as diff } from "../src/nodes/diff-reviews.js";
import { run as placesSnapshot } from "../src/nodes/build-places-snapshot.js";
import { run as summarize } from "../src/nodes/summarize-run.js";

const store = { store_id: "ZHAO-001" };
const NOW = Date.parse("2026-10-30T02:30:00Z");

function larkPage(items) {
  return { json: { code: 0, data: { items } } };
}

test("splitStores validates per store without aborting the batch", () => {
  const out = splitStores([
    larkPage([
      { record_id: "r1", fields: { store_id: [{ type: "text", text: "ZHAO-001" }], collection_mode: "GBP_API", gbp_location_id: [{ type: "text", text: "accounts/1/locations/2" }], is_active: true } },
      { record_id: "r2", fields: { store_id: [{ type: "text", text: "ZHAO-002" }], collection_mode: "GBP_API", is_active: true } },
      { record_id: "r3", fields: { store_id: [{ type: "text", text: "ZHAO-003" }], collection_mode: "PLACES_API", place_id: [{ type: "text", text: "ChIJx" }], is_active: true } },
    ]),
  ]);
  assert.equal(out.length, 3);
  assert.equal(out[0].json.collection_mode, "GBP_API");
  assert.equal(out[1].json.collection_mode, "SKIPPED");
  assert.match(out[1].json.problems[0], /gbp_location_id/);
  assert.equal(out[2].json.collection_mode, "PLACES_API");
});

test("normalize converts GBP pages into review rows and a snapshot", () => {
  const pages = [
    { json: { reviews: [
      { reviewId: "AbC", starRating: "FIVE", createTime: "2026-10-12T10:00:00Z", updateTime: "2026-10-12T10:00:00Z", comment: "Great" },
      { reviewId: "DeF", starRating: "TWO", createTime: "2026-10-01T08:00:00Z", reviewReply: { comment: "sorry" } },
      { reviewId: "bad", starRating: "STAR_RATING_UNSPECIFIED", createTime: "2026-10-01T08:00:00Z" },
    ], averageRating: 4.3, totalReviewCount: 535, nextPageToken: "x" } },
    { json: { reviews: [{ reviewId: "AbC", starRating: "FIVE", createTime: "2026-10-12T10:00:00Z" }] } },
  ];
  const out = normalize(pages, store, NOW);
  assert.equal(out.status, "OK");
  assert.equal(out.reviews.length, 1, "only 3-star-or-lower reviews are stored; duplicates collapse, invalid rating dropped");
  assert.equal(out.reviews[0].review_key, "ZHAO-001:DeF");
  assert.equal(out.reviews[0].has_reply, true);
  assert.deepEqual(out.positives.map((p) => p.review_key), ["ZHAO-001:AbC"]);
  assert.equal(out.daily.reduce((a, d) => a + d.total_count, 0), 2, "daily counts include every valid review");
  assert.equal(out.daily.reduce((a, d) => a + d.negative_count, 0), 1);
  assert.equal(out.snapshot.review_total, 535);
  assert.equal(out.snapshot.average_rating, 4.3);
  assert.equal(out.snapshot.snapshot_key, "ZHAO-001:2026-10-30");
  assert.equal(out.snapshot.source, "GOOGLE_API");
});

test("normalize reports FAILED when the HTTP node errored", () => {
  const out = normalize([{ json: { error: { message: "401 Unauthorized" } } }], store, NOW);
  assert.equal(out.status, "FAILED");
  assert.match(out.error, /401/);
  assert.equal(starToNumber("THREE"), 3);
});

test("diff splits creates, real updates and last_seen-only refreshes", () => {
  const reviews = [
    { review_key: "S:1", rating: 5, updated_at: 100, has_reply: false, last_seen_at: 999 },
    { review_key: "S:2", rating: 4, updated_at: 200, has_reply: false, last_seen_at: 999 },
    { review_key: "S:3", rating: 3, updated_at: 300, has_reply: true, last_seen_at: 999 },
  ];
  const existing = [
    { record_id: "r2", review_key: "S:2", rating: 4, updated_at: 200, has_reply: false },
    { record_id: "r3", review_key: "S:3", rating: 3, updated_at: 300, has_reply: false },
  ];
  const out = diff(reviews, existing);
  assert.equal(out.toCreate.length, 1);
  assert.equal(out.toUpdate.length, 2);
  assert.deepEqual(out.toUpdate[0].fields, { last_seen_at: 999 });
  assert.equal(out.toUpdate[1].fields.has_reply, true);
  assert.equal(out.unchanged, 1);
});

test("placesSnapshot builds PLACES_API snapshot and flags missing fields", () => {
  const ok = placesSnapshot({ json: { rating: 4.1, userRatingCount: 212 } }, store, NOW);
  assert.equal(ok.snapshot.review_total, 212);
  assert.equal(ok.snapshot.source, "PLACES_API");
  const bad = placesSnapshot({ json: { displayName: {} } }, store, NOW);
  assert.equal(bad.status, "FAILED");
});

test("summarize counts outcomes and decides whether to notify", () => {
  const out = summarize([
    { store_id: "A", status: "OK", created: 3, updated: 10 },
    { store_id: "B", status: "FAILED", error: "429" },
    { store_id: "C", status: "SKIPPED", problems: [] },
  ], "2026-10-30");
  assert.equal(out.failed, 1);
  assert.equal(out.notify, true);
  assert.match(out.text, /✗ B: 429/);
  assert.equal(summarize([{ store_id: "A", status: "OK", created: 0 }], "d").notify, false);
});

test("diff updates a stored negative review whose rating was raised above 3 stars", () => {
  const existing = [{ record_id: "r9", review_key: "S:9", rating: 2, updated_at: 100, has_reply: true }];
  const positives = [{ review_key: "S:9", rating: 5, updated_at: 500 }, { review_key: "S:10", rating: 5, updated_at: 500 }];
  const out = diff([], existing, positives);
  assert.equal(out.toUpdate.length, 1);
  assert.equal(out.toUpdate[0].record_id, "r9");
  assert.equal(out.toUpdate[0].fields.rating, 5);
  assert.equal(out.toCreate.length, 0, "positives never create rows");
});

test("each stored negative carries the 25th-to-25th cycle it belongs to, for the dashboard slicer", () => {
  const review = (id, createTime) => ({ reviewId: id, starRating: "TWO", createTime, updateTime: createTime, comment: "x" });
  const out = normalize([{ json: { reviews: [review("a", "2026-10-26T10:00:00Z"), review("b", "2026-10-10T10:00:00Z"), review("c", "2026-10-24T22:30:00Z")], totalReviewCount: 3, averageRating: 2 } }], store, NOW);
  const label = (id) => out.reviews.find((r) => r.google_review_id === id).cycle_label;
  assert.equal(label("a"), "2026/10/25-2026/11/25");
  assert.equal(label("b"), "2026/09/25-2026/10/25");
  assert.equal(label("c"), "2026/10/25-2026/11/25", "Oct 25 00:30 Paris opens the new cycle");
});
