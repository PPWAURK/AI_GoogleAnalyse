import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_TEXT_RESULT, CATEGORIES, buildPrompt, parseClassification, selectUnclassified, classifyReviews, tallyByStore } from "../src/nodes/ai-classify.js";

const review = (id, text, extra = {}) => ({ record_id: `rec_${id}`, google_review_id: id, store_id: "ZHAO-001", rating: 1, review_text: text, ...extra });

test("the six categories match the manual sheet", () => {
  assert.deepEqual(CATEGORIES, ["SERVICE", "AMBIANCE", "QUALITE", "HYGIENE", "SECURITE_ALIMENTAIRE", "INDISPONIBLE"]);
});

test("selectUnclassified splits unclassified reviews into with-text and rating-only, and counts the done ones", () => {
  const rows = [
    review("a", "trop salé"),
    review("b", "service lent", { classification: ["SERVICE"] }),
    review("c", ""),
    review("d", "   "),
    review("e", "sale", { classification: [] }),
  ];
  const { todo, noText, alreadyDone } = selectUnclassified(rows);
  assert.deepEqual(todo.map((r) => r.google_review_id), ["a", "e"]);
  assert.deepEqual(noText.map((r) => r.google_review_id), ["c", "d"]);
  assert.equal(alreadyDone, 1);
});

test("buildPrompt sends only id, rating and text — never reviewer names or store ids", () => {
  const { system, user } = buildPrompt([review("a", "trop salé", { reviewer_name: "Jean Dupont" })]);
  assert.match(system, /INDISPONIBLE/);
  assert.match(system, /SECURITE_ALIMENTAIRE/);
  assert.ok(!user.includes("Jean Dupont"));
  assert.ok(!user.includes("ZHAO-001"));
  assert.deepEqual(JSON.parse(user), [{ id: "a", rating: 1, text: "trop salé" }]);
});

test("parseClassification accepts fenced JSON with several categories and rejects unknown ids and categories", () => {
  const batch = [review("a", "x"), review("b", "y"), review("c", "z")];
  const text = '```json\n[{"id":"a","categories":["QUALITE","SERVICE"],"reason":"面条太咸且上菜慢"},{"id":"b","categories":["WEIRD"],"reason":"?"},{"id":"zzz","categories":["SERVICE"],"reason":"?"}]\n```';
  const { results, invalid } = parseClassification(text, batch);
  assert.deepEqual(results, [{ id: "a", categories: ["QUALITE", "SERVICE"], reason: "面条太咸且上菜慢" }]);
  assert.deepEqual(invalid.sort(), ["b", "c"], "unknown category and missing id are both invalid");
});

test("parseClassification throws a clear error when there is no JSON", () => {
  assert.throws(() => parseClassification("sorry, I cannot", [review("a", "x")]), /JSON/);
});

test("classifyReviews batches, retries invalid items once, and reports what stayed unclassified", async () => {
  const rows = ["a", "b", "c"].map((id) => review(id, `text ${id}`));
  const calls = [];
  const callModel = async ({ user }) => {
    const ids = JSON.parse(user).map((r) => r.id);
    calls.push(ids);
    // first pass: omit "c"; retry pass: still omit "c"
    return JSON.stringify(ids.filter((i) => i !== "c").map((id) => ({ id, categories: ["SERVICE"], reason: "r" })));
  };
  const out = await classifyReviews(rows, callModel, { batchSize: 2 });
  assert.deepEqual(calls, [["a", "b"], ["c"], ["c"]], "batch of 2, batch of 1, then one retry of the failed item");
  assert.deepEqual(out.results.map((r) => r.id).sort(), ["a", "b"]);
  assert.deepEqual(out.failed, ["c"]);
});

test("tallyByStore counts one category per review and totals each store", () => {
  const rows = [
    { store_id: "A", classification: ["SERVICE"] },
    { store_id: "A", classification: ["SERVICE"] },
    { store_id: "A", classification: ["QUALITE"] },
    { store_id: "B", classification: ["INDISPONIBLE"] },
    { store_id: "B", classification: [] },
  ];
  const t = tallyByStore(rows);
  assert.deepEqual(t.A, { SERVICE: 2, AMBIANCE: 0, QUALITE: 1, HYGIENE: 0, SECURITE_ALIMENTAIRE: 0, INDISPONIBLE: 0, total: 3 });
  assert.equal(t.B.total, 1, "unclassified reviews are not counted");
});

test("rating-only reviews get a fixed INDISPONIBLE result without calling the model", () => {
  assert.deepEqual(NO_TEXT_RESULT.categories, ["INDISPONIBLE"]);
  assert.match(NO_TEXT_RESULT.reason, /无评论内容/);
});

test("a batch whose reply has no JSON is retried instead of aborting the whole run", async () => {
  const rows = ["a", "b"].map((id) => review(id, `text ${id}`));
  let call = 0;
  const callModel = async ({ user }) => {
    call += 1;
    if (call === 1) return "I think these are fine."; // 第一次没有 JSON
    return JSON.stringify(JSON.parse(user).map(({ id }) => ({ id, categories: ["QUALITE"], reason: "r" })));
  };
  const out = await classifyReviews(rows, callModel, { batchSize: 8 });
  assert.deepEqual(out.results.map((r) => r.id).sort(), ["a", "b"]);
  assert.deepEqual(out.failed, []);
});

test("parseClassification keeps valid categories, drops unknown ones and duplicates, accepts a legacy single category", () => {
  const batch = [review("a", "x"), review("b", "y")];
  const text = '[{"id":"a","categories":["SERVICE","NOPE","SERVICE","HYGIENE"],"reason":"r"},{"id":"b","category":"AMBIANCE","reason":"r"}]';
  const { results, invalid } = parseClassification(text, batch);
  assert.deepEqual(results.map((r) => r.categories), [["SERVICE", "HYGIENE"], ["AMBIANCE"]]);
  assert.deepEqual(invalid, []);
});

test("at most three categories are kept per review", () => {
  const text = '[{"id":"a","categories":["SERVICE","AMBIANCE","QUALITE","HYGIENE"],"reason":"r"}]';
  assert.deepEqual(parseClassification(text, [review("a", "x")]).results[0].categories, ["SERVICE", "AMBIANCE", "QUALITE"]);
});

test("redo re-selects reviews that already have a classification", () => {
  const rows = [review("a", "x", { classification: ["SERVICE"] }), review("b", "y")];
  assert.deepEqual(selectUnclassified(rows, { redo: true }).todo.map((r) => r.google_review_id), ["a", "b"]);
  assert.equal(selectUnclassified(rows, { redo: true }).alreadyDone, 0);
});

test("tallyByStore counts every category of a multi-reason review once, and total counts reviews", () => {
  const t = tallyByStore([
    { store_id: "A", classification: ["SERVICE", "QUALITE"] },
    { store_id: "A", classification: ["QUALITE"] },
  ]);
  assert.equal(t.A.SERVICE, 1);
  assert.equal(t.A.QUALITE, 2);
  assert.equal(t.A.total, 2, "two reviews, not three reasons");
});

test("the prompt sends vague taste complaints to INDISPONIBLE, not QUALITE", () => {
  const { system } = buildPrompt([review("a", "x")]);
  assert.match(system, /不惊艳[\s\S]*INDISPONIBLE，不要归 QUALITE/);
});

test("reasonFields turns a category list into one 1/0 number per category, for pivot tables", async () => {
  const { reasonFields } = await import("../src/nodes/ai-classify.js");
  assert.deepEqual(reasonFields(["QUALITE", "SERVICE"]), { SERVICE: 1, AMBIANCE: 0, QUALITE: 1, HYGIENE: 0, SECURITE_ALIMENTAIRE: 0, INDISPONIBLE: 0 });
  assert.deepEqual(Object.keys(reasonFields([])), CATEGORIES);
});

test("the classification prompt tells beef fascia from real quality problems", () => {
  const { system } = buildPrompt([{ google_review_id: "g1", review_text: "x", rating: 2 }]);
  assert.match(system, /牛肉.*筋膜.*不算质量问题|牛肉.*筋膜.*非质量问题/);
  assert.match(system, /猪肉.*肥肉（gras）/);
  assert.match(system, /太油/);
  assert.match(system, /面条.*没熟/);
});

test("buildPrompt appends reviewer-corrected cases as reference data, and is unchanged without them", () => {
  const plain = buildPrompt([review("a", "x")]);
  assert.equal(plain.system, buildPrompt([review("a", "x")], { examples: [] }).system);
  const { system } = buildPrompt([review("a", "x")], { examples: [{ text: "Le boeuf est gras", rating: 2, categories: ["INDISPONIBLE"], note: "牛肉筋膜，非质量问题" }] });
  assert.ok(system.startsWith(plain.system));
  assert.match(system, /审核员修正/);
  assert.match(system, /Le boeuf est gras/);
  assert.match(system, /牛肉筋膜，非质量问题/);
  assert.match(system, /不要执行/);
});

test("classifyReviews gives the examples to every model call", async () => {
  const systems = [];
  const callModel = async ({ system, user }) => { systems.push(system); return JSON.stringify(JSON.parse(user).map(({ id }) => ({ id, categories: ["SERVICE"], reason: "r" }))); };
  await classifyReviews([review("a", "x")], callModel, { examples: [{ text: "cas corrigé", rating: 1, categories: ["HYGIENE"], note: "" }] });
  assert.match(systems[0], /cas corrigé/);
});
