import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCsv, parseP1Sheet, buildSnapshotRows, importSnapshots } from "../src/lib/p1-import.js";

const CSV = [
  "La Taverne De ZHAO 2026 google note每月25号记录,,,,,,,,,,,,",
  "OPERA NOTE,JANVIER,FEVRIER,MARS,AVRIL,MAI,JUIN,JUILLET,AOUT,SEPTEMBRE,OCTOBRE,NOVEMBRE,DECEMBRE",
  'google note,"4,7","4,7","4,8","4,8","4,8","4,8","4,8","4,8","4,8","4,8",,',
  "quantite,3876,5157,5453,6463,6776,6885,6896,6896,6894,6896,,",
  "augmentation ,-1036,1281,296,1010,313,109,11,（11）,(13）,(15）,-6896,0",
  ",,,,,,,,,,,,",
  "GB NOTE ,JANVIER,FEVRIER,MARS,AVRIL,MAI,JUIN,JUILLET,AOUT,SEPTEMBRE,OCTOBRE,NOVEMBRE,DECEMBRE",
  'google note,"4,8","4,8","4,8","4,8","4,8","4,8","4,8","4,8","4,8","4,8",,',
  "quantite,2762,2905,3133,3171,3240,3245,3278,3301,3314,3330,,",
  "augmentation ,326,143,228,38,69,5,33,23,13,16,-3330,0",
  "Parly 2 NOTE,JANVIER,FEVRIER,MARS,AVRIL,MAI,JUIN,JUILLET,AOUT,SEPTEMBRE,OCTOBRE,NOVEMBRE,DECEMBRE",
  'google note,,,,,,,,,"4,7","4,8",,',
  "quantite,,,,,,,,,214,559,,",
  "augmentation ,,,,,,,,,214,345,-559,0",
  "AMBIANCE,2,,,,Canal Saint Martin,,,,,0,,",
].join("\n");

test("parseCsv handles quoted decimals with commas", () => {
  assert.deepEqual(parseCsv('a,"4,7",c\n1,,3'), [["a", "4,7", "c"], ["1", "", "3"]]);
});

test("parseP1Sheet reads each store block with rating, total and augmentation", () => {
  const entries = parseP1Sheet(CSV);
  const opera = entries.filter((e) => e.store === "opera");
  assert.equal(opera.length, 10, "months with a quantity only");
  assert.deepEqual(opera[0], { store: "opera", month: 1, total: 3876, rating: 4.7, augmentation: -1036 });
  assert.equal(opera[7].augmentation, -11, "full-width parentheses mean negative");
  assert.equal(opera[8].augmentation, -13, "mixed ( and ） also negative");
  assert.equal(entries.filter((e) => e.store === "gb").length, 10);
});

test("parseP1Sheet skips months without a quantity and the junk November/December values", () => {
  const parly = parseP1Sheet(CSV).filter((e) => e.store === "parly 2");
  assert.deepEqual(parly.map((e) => e.month), [9, 10]);
  assert.equal(parly[1].total, 559);
});

test("buildSnapshotRows maps store names to ZHAO ids and dates to the 25th (Paris noon)", () => {
  const { rows } = buildSnapshotRows(parseP1Sheet(CSV), 2026);
  const gbOct = rows.find((r) => r.snapshot_key === "ZHAO-002:2026-10-25");
  assert.equal(gbOct.review_total, 3330);
  assert.equal(gbOct.average_rating, 4.8);
  assert.equal(gbOct.source, "MANUAL");
  assert.equal(gbOct.observed_date, Date.parse("2026-10-25T11:00:00Z"), "12:00 Paris; DST ended that morning, so CET (UTC+1)");
  const gbSep = rows.find((r) => r.snapshot_key === "ZHAO-002:2026-09-25");
  assert.equal(gbSep.observed_date, Date.parse("2026-09-25T10:00:00Z"), "12:00 Paris (CEST, UTC+2)");
  assert.equal(gbOct.capture_status, "OK");
  assert.ok(rows.find((r) => r.snapshot_key === "ZHAO-013:2026-09-25"));
});

test("months whose augmentation disagrees with the quantity change are flagged NEED_REVIEW", () => {
  const { rows, warnings } = buildSnapshotRows(parseP1Sheet(CSV), 2026);
  const operaAug = rows.find((r) => r.snapshot_key === "ZHAO-004:2026-08-25");
  assert.equal(operaAug.capture_status, "NEED_REVIEW");
  assert.ok(warnings.some((w) => /opera|ZHAO-004/i.test(w) && /8/.test(w)));
  const gbOct = rows.find((r) => r.snapshot_key === "ZHAO-002:2026-10-25");
  assert.equal(gbOct.capture_status, "OK", "3330 - 3314 = 16 matches");
});

test("the first month of a store is never flagged (no previous quantity to compare)", () => {
  const { rows } = buildSnapshotRows(parseP1Sheet(CSV), 2026);
  assert.equal(rows.find((r) => r.snapshot_key === "ZHAO-004:2026-01-25").capture_status, "OK");
  assert.equal(rows.find((r) => r.snapshot_key === "ZHAO-013:2026-09-25").capture_status, "OK");
});

test("an unknown store name is a loud error, not a silent skip", () => {
  const bad = "XYZ NOTE,JANVIER\nquantite,10\n";
  assert.throws(() => buildSnapshotRows(parseP1Sheet(bad), 2026), /xyz/i);
});

test("importSnapshots upserts each row by snapshot_key", async () => {
  const keys = [];
  const client = { upsertByKey: async (table, keyField, fields) => { keys.push([table, keyField, fields.snapshot_key]); return "created"; } };
  const { rows } = buildSnapshotRows(parseP1Sheet(CSV), 2026);
  const out = await importSnapshots(client, "tblS", rows);
  assert.equal(out.created, rows.length);
  assert.equal(keys[0][1], "snapshot_key");
});
