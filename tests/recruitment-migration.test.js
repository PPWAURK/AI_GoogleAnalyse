import test from "node:test";
import assert from "node:assert/strict";
import {
  buildFields,
  classifyPosition,
  migrateRecord,
} from "../scripts/setup-recruitment-tables.mjs";

test("classifyPosition: 单一厨房/服务岗位归一线并带 Poste", () => {
  assert.deepEqual(classifyPosition("Cuisinier"), { table: "front", poste: "Cuisine" });
  assert.deepEqual(classifyPosition("Serveur（服务员）"), { table: "front", poste: "Salle" });
});

test("classifyPosition: 同时含厨房与服务的岗位不猜 Poste", () => {
  assert.deepEqual(classifyPosition("Serveur, cuisinier et plongeur (H/F)"), { table: "front", poste: "" });
});

test("classifyPosition: 非一线岗位进第二张表并保留原岗位名", () => {
  const r = classifyPosition("Stagiaire Assistant(e) Ressources Humaines");
  assert.equal(r.table, "other");
  assert.equal(r.poste, "Stagiaire Assistant(e) Ressources Humaines");
});

test("migrateRecord: 重命名字段、转时间戳、提取邮编、修正状态", () => {
  const { table, fields } = migrateRecord({
    fields: {
      "Nom du candidat": "A B",
      Email: "a@b.fr",
      "Date de réception": "2026-08-12T14:00:03.000Z",
      Localisation: "Noisy-le-Sec (93130)",
      "Poste recherché": "Cuisinier",
      "Statut du recrutement": "新候选人",
      Source: "",
    },
  });
  assert.equal(table, "front");
  assert.equal(fields["Nom et prénom"], "A B");
  assert.equal(fields.Mail, "a@b.fr");
  assert.equal(fields["Date de réception"], Date.parse("2026-08-12T14:00:03.000Z"));
  assert.equal(fields["Code postal"], "93130");
  assert.equal(fields.Poste, "Cuisine");
  assert.equal(fields.Statut, "Nouveau candidat");
  assert.equal(fields["Sources de recrutement"], "E-mail (PDF)");
});

test("buildFields: 前 17 列顺序与 Excel 一致，主键在第一列", () => {
  const names = buildFields({ frontLine: true, restaurants: ["Louvre"] }).map((f) => f.field_name);
  assert.deepEqual(names.slice(0, 5), ["Nom et prénom", "Date de réception", "Mail", "Téléphone", "Poste"]);
  assert.equal(names[16], "Remarques");
  assert.ok(buildFields({ frontLine: true, restaurants: ["Louvre"] })[13].property.options.some((o) => o.name === "Embauché – Louvre"));
});

test("migrateRecord: 字符串分数转成数字，空分数不写入", () => {
  const a = migrateRecord({ fields: { "Poste recherché": "Cuisinier", "Score de correspondance IA": "62" } });
  const b = migrateRecord({ fields: { "Poste recherché": "Cuisinier", "Score de correspondance IA": null } });
  assert.equal(a.fields["Score de correspondance IA"], 62);
  assert.equal("Score de correspondance IA" in b.fields, false);
});

import { composeDetails } from "../scripts/simplify-recruitment-tables.mjs";

test("composeDetails: 按固定顺序合并非空字段，空字段跳过", () => {
  const out = composeDetails({
    "Points forts": "• A",
    "Niveau de correspondance": "Moyen",
    Disponibilité: "",
    "Questions d'entretien": "1. Q",
  });
  assert.equal(out, "Niveau de correspondance :\nMoyen\n\nPoints forts :\n• A\n\nQuestions d'entretien :\n1. Q");
});

test("composeDetails: 没有任何明细时返回空串", () => {
  assert.equal(composeDetails({}), "");
});
