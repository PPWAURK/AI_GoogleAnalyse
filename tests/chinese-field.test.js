import test from "node:test";
import assert from "node:assert/strict";
import { chineseFlag } from "../scripts/add-chinese-field.mjs";

test("chineseFlag: AI 读到中文语言信息 → Oui", () => {
  assert.equal(chineseFlag("Chinois : langue maternelle", []), "Oui");
  assert.equal(chineseFlag("Langue mentionnée, niveau non précisé.", []), "Oui");
});

test("chineseFlag: CV 或邮件含汉字 → Oui", () => {
  assert.equal(chineseFlag("Non renseigné", ["Bonjour", "我有三年餐饮经验"]), "Oui");
});

test("chineseFlag: 没有任何中文线索 → Non mentionné", () => {
  assert.equal(chineseFlag("Non renseigné", ["Bonjour, je postule"]), "Non mentionné");
  assert.equal(chineseFlag(undefined, [undefined, null]), "Non mentionné");
  assert.equal(chineseFlag("", []), "Non mentionné");
});
