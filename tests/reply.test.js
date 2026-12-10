import { test } from "node:test";
import assert from "node:assert/strict";
import { run, buildResultUpdates } from "../src/nodes/build-reply-requests.js";

const page = (items) => ({ json: { code: 0, data: { items } } });
const rec = (id, fields) => ({ record_id: id, fields });
const stores = [page([rec("s1", { store_id: "ZHAO-001", gbp_location_id: "accounts/1/locations/2" })])];

test("pairs pending replies with the store's GBP location", () => {
  const pending = [page([rec("r1", { store_id: "ZHAO-001", google_review_id: "AbC", reply_request_text: " Merci " })])];
  const { send, rejected } = run(pending, stores);
  assert.deepEqual(send, [{ record_id: "r1", url_path: "accounts/1/locations/2/reviews/AbC/reply", comment: "Merci" }]);
  assert.equal(rejected.length, 0);
});

test("rejects requests Google cannot address instead of leaving them pending", () => {
  const pending = [page([
    rec("r1", { store_id: "ZHAO-001", google_review_id: "", reply_request_text: "x" }),
    rec("r2", { store_id: "ZHAO-009", google_review_id: "A", reply_request_text: "x" }),
    rec("r3", { store_id: "ZHAO-001", google_review_id: "A", reply_request_text: "  " }),
  ])];
  const { send, rejected } = run(pending, stores);
  assert.equal(send.length, 0);
  assert.deepEqual(rejected.map((r) => r.record_id), ["r1", "r2", "r3"]);
});

test("maps Google responses to SENT / FAILED updates", () => {
  const send = [{ record_id: "a", comment: "Merci" }, { record_id: "b", comment: "Désolé" }];
  const responses = [{ json: { comment: "Merci" } }, { json: { error: { message: "PERMISSION_DENIED" } } }];
  const updates = buildResultUpdates(send, responses, [{ record_id: "c", error: "门店缺少 GBP 位置" }], 1000);
  const byId = Object.fromEntries(updates.map((u) => [u.record_id, u.fields]));
  assert.equal(byId.a.reply_status, "SENT");
  assert.equal(byId.a.has_reply, true);
  assert.equal(byId.a.reply_text, "Merci");
  assert.equal(byId.b.reply_status, "FAILED");
  assert.equal(byId.b.reply_error, "PERMISSION_DENIED");
  assert.equal(byId.c.reply_status, "FAILED");
});

test("an auth failure from the backend is surfaced, not treated as an empty result", () => {
  const unauthorized = [{ json: { message: "REVIEWS_PIPELINE_TOKEN_INVALID", error: "Unauthorized", statusCode: 401 } }];
  assert.throws(() => run(unauthorized, stores), /401/);
});
