import test from "node:test";
import assert from "node:assert/strict";
import { gapFill, transportFor, postalFromText, NR } from "../scripts/fill-recruitment-gaps.mjs";

test("gapFill: 已有值不动，只补空的", () => {
  const out = gapFill({ Mail: "a@b.fr", "Code postal": "93130", Poste: "Cuisine" }, { isMainTable: true });
  assert.equal("Mail" in out, false);
  assert.equal("Poste" in out, false);
  assert.equal(out["METRO (transport commun)"], "RER E Noisy-le-Sec (estimation)");
  assert.equal(out["Téléphone"], NR);
});

test("gapFill: 一线表 Poste 缺省为 Salle，hors restaurant 表为 Non renseigné", () => {
  assert.equal(gapFill({}, { isMainTable: true })["Poste"], "Salle");
  assert.equal(gapFill({}, { isMainTable: false })["Poste"], NR);
});

test("gapFill: 不填 Score 和 Priorité IA，避免编造分数", () => {
  const out = gapFill({}, { isMainTable: true });
  assert.equal("Score de correspondance IA" in out, false);
  assert.equal("Priorité IA" in out, false);
});

test("transportFor: 未知邮编返回 Non renseigné，巴黎邮编给出提示", () => {
  assert.equal(transportFor(undefined), NR);
  assert.match(transportFor("75019"), /Paris 75019/);
});

test("postalFromText: 从明细文本里的城市推出邮编", () => {
  assert.equal(postalFromText("réside à Évry-Courcouronnes"), "91000");
  assert.equal(postalFromText("Paris"), undefined);
});
