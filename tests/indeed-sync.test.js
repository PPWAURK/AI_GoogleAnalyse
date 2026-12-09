import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeName,
  sameName,
  parseApplied,
  postalFromAddr,
  posteFromJob,
  buildFields,
} from "../scripts/indeed-sync.mjs";

const NOW = Date.parse("2026-12-01T12:00:00+01:00");
const parisDay = (ms) => new Date(ms).toLocaleDateString("fr-CA", { timeZone: "Europe/Paris" });

test("normalizeName ignores accents, case and punctuation", () => {
  assert.equal(normalizeName("  Michaël  GERGAUD-Dupont "), "michael gergaud dupont");
});

test("sameName matches reordered names and ignores accents", () => {
  assert.equal(sameName("GERGAUD Michaël", "Michael Gergaud"), true);
  assert.equal(sameName("Hugo SORIANO", "hugo soriano"), true);
});

test("sameName accepts a subset of at least two words but not a lone shared word", () => {
  assert.equal(sameName("Jean Claude Mboukou", "Jean Claude Christ - Agit France Mboukou"), true);
  assert.equal(sameName("Mohamed Ali", "Mohamed Benali"), false);
  assert.equal(sameName("Indeed", "Indeed Entreprises"), false);
});

test("parseApplied understands relative and absolute dates", () => {
  assert.equal(parisDay(parseApplied("今天", NOW)), "2026-12-01");
  assert.equal(parisDay(parseApplied("昨天", NOW)), "2026-11-30");
  assert.equal(parisDay(parseApplied("1 day ago", NOW)), "2026-11-30");
  assert.equal(parisDay(parseApplied("11 days ago", NOW)), "2026-11-20");
  assert.equal(parisDay(parseApplied("Nov 20", NOW)), "2026-11-20");
});

test("parseApplied rolls back a year when the month is in the future", () => {
  assert.equal(parisDay(parseApplied("Dec 28", NOW)), "2025-12-28");
});

test("parseApplied returns undefined for unknown text", () => {
  assert.equal(parseApplied("", NOW), undefined);
  assert.equal(parseApplied("bientôt", NOW), undefined);
});

test("postalFromAddr reads explicit and Paris arrondissement codes", () => {
  assert.equal(postalFromAddr("6 rue Brillat - Savarin , 75013 Paris"), "75013");
  assert.equal(postalFromAddr("3 Rue Roland De La Poype, 91 100 Corbeil-Esonnes"), "91100");
  assert.equal(postalFromAddr("Paris 17"), "75017");
  assert.equal(postalFromAddr("Clichy (92)"), undefined);
  assert.equal(postalFromAddr(""), undefined);
});

test("posteFromJob maps the three job posts", () => {
  assert.equal(posteFromJob("Plongeur (H/F)"), "Cuisine");
  assert.equal(posteFromJob("Cuisinier (H/F)"), "Cuisine");
  assert.equal(posteFromJob("Serveur (H/F)"), "Salle");
  assert.equal(posteFromJob("Comptable"), undefined);
});

test("buildFields creates a record ready for CV analysis", () => {
  const f = buildFields(
    { id: "abc123", name: "Samba Sarr", addr: "Paris 17", applied: "今天", job: "Plongeur (H/F)" },
    NOW,
  );
  assert.equal(f["Nom et prénom"], "Samba Sarr");
  assert.equal(f["Sources de recrutement"], "Indeed");
  assert.equal(f["Identifiant Indeed"], "abc123");
  assert.equal(f["CV"], "https://employers.indeed.com/candidates/view?id=abc123");
  assert.equal(f["Poste"], "Cuisine");
  assert.equal(f["Poste recherché"], "Plongeur (H/F)");
  assert.equal(f["Code postal"], "75017");
  assert.equal(parisDay(f["Date de réception"]), "2026-12-01");
  assert.match(f["Résumé du candidat"], /Candidature reçue via Indeed/);
});

test("planSync links same-name records, skips known ids and creates the rest", async () => {
  const { planSync } = await import("../scripts/indeed-sync.mjs");
  const existing = [
    { recordId: "r1", tableId: "t", name: "Hugo SORIANO", indeedId: "" },
    { recordId: "r2", tableId: "t", name: "Ali Camara", indeedId: "known1" },
  ];
  const rows = [
    { id: "known1", name: "Ali Camara" },
    { id: "new1", name: "SORIANO Hugo" },
    { id: "new2", name: "Hugo Soriano" },
    { id: "new3", name: "Samba Sarr" },
  ];
  const plan = planSync(rows, existing);
  assert.equal(plan.skip, 1);
  assert.deepEqual(plan.link, [{ recordId: "r1", tableId: "t", id: "new1" }]);
  assert.deepEqual(plan.create.map((r) => r.id), ["new2", "new3"]);
});
