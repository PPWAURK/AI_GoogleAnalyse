import { test } from "node:test";
import assert from "node:assert/strict";
import { collectMonth } from "../src/gbp/monthly-reviews.js";

const store = { store_id: "ZHAO-001", gbp_location_id: "accounts/123/locations/456" };
const review = (id, createTime, fields = {}) => ({
  reviewId: id, createTime, updateTime: "2026-11-02T00:00:00Z", starRating: "FIVE", ...fields,
});
function mockHttp(pages) {
  let calls = 0;
  return async (url, options) => {
    assert.equal(url.origin, "https://mybusiness.googleapis.com");
    assert.equal(url.searchParams.get("pageSize"), "50");
    assert.equal(url.searchParams.get("pageToken"), calls === 0 ? null : "second");
    assert.equal(options.headers.Authorization, "Bearer test-token");
    const body = pages[calls++];
    assert.ok(body, "unexpected extra request");
    return { ok: true, json: async () => body };
  };
}

test("full pagination filters exact Paris creation dates, preserves timestamps/text, and drops reviewer identity", async () => {
  const last = "2026-10-31T22:59:59.999999999Z";
  const pages = [
    { totalReviewCount: 6, nextPageToken: "second", reviews: [
      review("old-but-edited", "2026-09-15T12:00:00Z"),
      review("before-start", "2026-09-30T21:59:59Z"),
      review("at-start", "2026-09-30T22:00:00Z", { comment: "原文\nGreat", reviewer: { displayName: "must not export" } }),
    ] },
    { totalReviewCount: 6, reviews: [
      review("dst-day", "2026-10-25T01:30:00Z"),
      review("last", last),
      review("at-end", "2026-10-31T23:00:00Z"),
    ] },
  ];
  const out = await collectMonth(store, "2026-10", "test-token", { http: mockHttp(pages) });
  assert.equal(out.status, "API_CURRENT_REVIEWS_VERIFIED");
  assert.equal(out.pages, 2);
  assert.equal(out.unique_reviews_read, 6);
  assert.equal(out.month_review_count, 3);
  assert.deepEqual(out.reviews.map(r => r.google_review_id), ["at-start", "dst-day", "last"]);
  assert.equal(out.reviews[0].created_date_paris, "2026-10-01");
  assert.equal(out.reviews[0].review_text, "原文\nGreat");
  assert.equal(out.reviews[2].create_time, last);
  assert.equal(out.reviews[2].created_date_paris, "2026-10-31");
  assert.ok(!JSON.stringify(out).includes("must not export"));
});

test("missing credentials or official location cannot produce a complete export", async () => {
  const http = async () => { throw new Error("must not request"); };
  await assert.rejects(collectMonth({ store_id: "ZHAO-001" }, "2026-10", "test-token", { http }), /gbp_location_id/);
  await assert.rejects(collectMonth(store, "2026-10", "", { http }), /OAuth/);
});

test("incomplete or changing API responses cannot pass coverage checks", async () => {
  const r = review("one", "2026-10-10T12:00:00Z");
  const cases = [
    { pages: [{ reviews: [r] }], error: /totalReviewCount/ },
    { pages: [{ totalReviewCount: 2, reviews: [r] }], error: /数量核对失败/ },
    { pages: [{ totalReviewCount: 1, reviews: [{ ...r, createTime: "3 weeks ago" }] }], error: /原始时间/ },
    { pages: [{ totalReviewCount: 1, reviews: [{ ...r, createTime: "October 10, 2026" }] }], error: /原始时间/ },
    { pages: [{ totalReviewCount: 1, reviews: [{ ...r, updateTime: undefined }] }], error: /原始时间/ },
    { pages: [{ totalReviewCount: 1, reviews: [{ ...r, comment: { text: "bad" } }] }], error: /格式异常/ },
    { pages: [{ totalReviewCount: 1, nextPageToken: "second", reviews: [r] }, { totalReviewCount: 2, reviews: [] }], error: /总数变化/ },
    { pages: [{ totalReviewCount: 2, nextPageToken: "second", reviews: [r] }, { totalReviewCount: 2, reviews: [r] }], error: /重复评论/ },
    { pages: [{ totalReviewCount: 2, nextPageToken: "second", reviews: [r] }, { totalReviewCount: 2, nextPageToken: "second", reviews: [] }], error: /令牌重复/ },
  ];
  for (const c of cases) {
    await assert.rejects(collectMonth(store, "2026-10", "test-token", { http: mockHttp(c.pages) }), c.error);
  }
});

test("zero reviews is valid only when the API explicitly confirms zero", async () => {
  const out = await collectMonth(store, "2026-10", "test-token", { http: mockHttp([{ totalReviewCount: 0 }]) });
  assert.equal(out.month_review_count, 0);
  assert.equal(out.unique_reviews_read, 0);
});

test("API permission failure is surfaced rather than returning an empty month", async () => {
  await assert.rejects(collectMonth(store, "2026-10", "test-token", {
    http: async () => ({ ok: false, status: 403 }),
  }), /403/);
});
