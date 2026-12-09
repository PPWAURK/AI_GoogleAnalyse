/** 汇总工作流 E 每店的分类结果。只有出错时才通知，平时不打扰。 */
export function run(results, runDate) {
  const classified = results.reduce((n, r) => n + (r.classified ?? 0), 0);
  const failed = results.filter((r) => r.error || r.failed > 0);
  const lines = [
    `[Classement automatique des avis négatifs] ${runDate.split("-").reverse().join("/")}`,
    `${classified} avis négatif(s) classé(s), ${failed.length} restaurant(s) en erreur.`,
  ];
  for (const f of failed) lines.push(`✗ ${f.store_id}: ${f.error ?? `${f.failed} avis sans classement valide du modèle, nouvel essai automatique demain`}`);
  return { text: lines.join("\n"), classified, notify: failed.length > 0 };
}
