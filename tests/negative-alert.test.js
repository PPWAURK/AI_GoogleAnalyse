import { test } from "node:test";
import assert from "node:assert/strict";
import { run as summarize } from "../src/nodes/summarize-run.js";

const NOW = Date.parse("2026-11-05T05:00:00Z");
const neg = (id, extra = {}) => ({ google_review_id: id, store_name: "Bastille", rating: 1, created_at: Date.parse("2026-11-04T18:00:00Z"), review_text: "Pâtes pas cuites", ...extra });
const ok = (store, newNegatives) => ({ store_id: store, status: "OK", created: newNegatives.length, updated: 0, new_negatives: newNegatives });

test("lists each new negative review with stars, store, date and an excerpt", () => {
  const out = summarize([ok("ZHAO-009", [neg("a"), neg("b", { rating: 3, store_name: "Louvre", review_text: "(Translated by Google) Too salty  (Original) Trop salé" })])], "2026-11-05", NOW);
  assert.equal(out.notify, true);
  assert.match(out.text, /2 nouveaux avis négatifs, merci aux responsables de suivre/);
  assert.match(out.text, /1★ Bastille \| 04\/11 \| Pâtes pas cuites/);
  assert.match(out.text, /3★ Louvre \| 04\/11 \| Too salty/, "the Google translation wrapper is removed");
  assert.ok(!out.text.includes("(Original)"));
});

test("a single review uses the singular form", () => {
  const out = summarize([ok("ZHAO-009", [neg("a")])], "2026-11-05", NOW);
  assert.match(out.text, /^\[Avis Google – collecte quotidienne\] 05\/11\/2026$/m);
  assert.match(out.text, /1 nouvel avis négatif, merci/);
});

test("star-only reviews are shown as such", () => {
  const out = summarize([ok("ZHAO-009", [neg("a", { review_text: "" })])], "2026-11-05", NOW);
  assert.match(out.text, /\(note seule, sans texte\)/);
});

test("long excerpts are cut and only the first ten reviews are listed", () => {
  const many = Array.from({ length: 13 }, (_, i) => neg(`r${i}`, { review_text: "x".repeat(300) }));
  const out = summarize([ok("ZHAO-009", many)], "2026-11-05", NOW);
  assert.equal(out.text.split("\n").filter((l) => l.startsWith("• ")).length, 10);
  assert.match(out.text, /3 autre\(s\) à consulter dans Review_Records/);
  assert.ok(!out.text.includes("x".repeat(100)));
});

test("a first-time backfill does not flood the group: old reviews are only counted", () => {
  const old = neg("old", { created_at: Date.parse("2025-03-01T10:00:00Z") });
  const out = summarize([ok("ZHAO-009", [old, old, old])], "2026-11-05", NOW);
  assert.ok(!out.text.includes("• "));
  assert.match(out.text, /3 avis négatif\(s\) plus ancien\(s\) ajouté\(s\) à l'historique/);
  assert.equal(out.notify, false, "history alone is not worth waking anyone");
});

test("failures still notify even without new negatives, and the old summary line is kept", () => {
  const out = summarize([{ store_id: "ZHAO-001", status: "FAILED", error: "boom" }, ok("ZHAO-009", [])], "2026-11-05", NOW);
  assert.equal(out.notify, true);
  assert.match(out.text, /Restaurants : 1 OK, 1 en échec/);
  assert.match(out.text, /✗ ZHAO-001: boom/);
});
