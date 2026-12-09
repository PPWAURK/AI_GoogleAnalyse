/** 汇总工作流 D 每店的分析结果，生成 Lark 通知文本。 */
export function run(results, month) {
  const count = (status) => results.filter((r) => r.report === status).length;
  const classified = results.reduce((n, r) => n + (r.classified ?? 0), 0);
  const failed = results.filter((r) => r.report === "failed");
  const lines = [
    `[Analyse IA mensuelle des avis négatifs] ${month}`,
    `Rapports : ${count("created")} créé(s), ${count("updated")} mis à jour, ${count("skipped")} ignoré(s) (déjà validés), ${failed.length} en échec ; ${classified} avis négatif(s) classé(s) en complément.`,
    "Les rapports sont au statut REVIEW : merci au siège et aux responsables de les vérifier dans AI_Reports avant de les passer en APPROVED.",
  ];
  for (const f of failed) lines.push(`✗ ${f.store_id}: ${f.error ?? "erreur inconnue"}`);
  return { text: lines.join("\n"), failed: failed.length };
}
