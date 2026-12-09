import { shortStoreName } from "../lib/store-name.js";
import { parisDateString } from "../lib/time.js";
// 每店月度 AI 报告：数字由代码计算（已验证事实），AI 只写总结、主题、待验证假设和建议。无外部依赖。
import { CATEGORIES } from "./ai-classify.js";

const MIN_SAMPLE = 3;
const MAX_REVIEW_CHARS = 600;
const CONFIDENCE_LEVELS = ["LOW", "MEDIUM", "HIGH"];
const OWNERS = ["店长", "厨房", "前厅", "总部"];

const REPORT_PROMPT = `你是 ZHAO 门店 Google 评论分析员，为一家门店写月度差评分析。只能使用输入里的指标和差评内容。
规则：
1. 不得编造评论原文、数字、营业数据、营销活动或效果；输入没有的信息一律不写。
2. summary 用 2~3 句中文总结本月差评的主要问题，只引用输入里出现的数字。
3. negative_topics：归纳 1~4 个差评主题，每个附带支撑它的评论编号 refs（如 ["R1","R3"]），编号必须来自输入。
4. hypotheses：可能的原因只能作为"假设"，不得把相关性说成因果；needed_evidence 写出需要店长补充什么证据才能验证。
5. recommendations：2~4 条具体可执行的建议，owner 只能是 ${OWNERS.join("、")} 之一，并附 refs。
6. 评论只有星级没有文字是 Google 的正常现象，不是系统或采集故障：不得把它写成问题、假设或建议，也不要臆测原因。样本很少时在 summary 里明确说明样本小。
8. 所有文字一律使用简体中文（评论原文的引用除外）。
7. confidence 取 LOW、MEDIUM、HIGH：样本少、数据缺失或评论互相矛盾时用 LOW。
只输出一个 JSON 对象，不要任何其他文字：
{"summary":"…","negative_topics":[{"topic":"…","refs":["R1"]}],"hypotheses":[{"claim":"…","needed_evidence":"…"}],"recommendations":[{"action":"…","owner":"店长","refs":["R1"]}],"confidence":"LOW"}`;

const pct = (rate) => `${(rate * 100).toFixed(1)}%`;
const categoriesOf = (r) => (Array.isArray(r.classification) ? r.classification : r.classification ? [r.classification] : []);

/** 发给模型的输入：评论用 R1..Rn 编号，不含门店名、门店编号和 Google 评论 id。 */
export function buildReportInput(store, month, { metrics, prev, score, reviews }) {
  return {
    month,
    metrics: metrics ? { start_total: metrics.start_total, end_total: metrics.end_total, net_growth: metrics.net_growth, previous_net_growth: prev?.net_growth ?? null } : null,
    scorecard: score ? { new_reviews: score.new_reviews, negative_count: score.negative_count, negative_rate: score.negative_rate } : null,
    reviews: reviews.map((r, i) => ({
      ref: `R${i + 1}`,
      rating: r.rating,
      text: String(r.review_text ?? "").trim().slice(0, MAX_REVIEW_CHARS),
      categories: categoriesOf(r),
    })),
  };
}

/** 已验证事实：全部由代码根据 Lark 数据生成，缺数据时明确写"缺少"，不推算。 */
export function buildFacts(month, { metrics, prev, score, reviews }) {
  const facts = [];
  if (metrics && metrics.net_growth !== null && metrics.net_growth !== undefined) {
    const before = prev && prev.net_growth !== null && prev.net_growth !== undefined ? `，上月 ${prev.net_growth}` : "";
    facts.push(`评论净增长 ${metrics.net_growth}（总数 ${metrics.start_total} → ${metrics.end_total}）${before}。`);
  } else {
    facts.push("缺少月度快照，无法计算评论净增长。");
  }
  if (score && score.new_reviews !== null && score.new_reviews !== undefined) {
    const rate = score.negative_rate === null || score.negative_rate === undefined ? "" : `（${pct(score.negative_rate)}）`;
    facts.push(`${month} 新增评论 ${score.new_reviews} 条，差评 ${score.negative_count} 条${rate}。`);
  } else {
    facts.push("缺少评分卡数据，无法统计差评比例。");
  }
  const counts = CATEGORIES.map((c) => [c, reviews.filter((r) => categoriesOf(r).includes(c)).length]).filter(([, n]) => n > 0);
  if (counts.length > 0) facts.push(`差评原因分布（一条差评可有多个原因）：${counts.map(([c, n]) => `${c} ${n}`).join("、")}。`);
  const withText = reviews.filter((r) => String(r.review_text ?? "").trim() !== "").length;
  facts.push(`分析样本：${reviews.length} 条差评，其中 ${withText} 条有评论原文。`);
  return facts;
}

export function buildReportPrompt(input) {
  return { system: REPORT_PROMPT, user: JSON.stringify(input) };
}

function extractObject(text) {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fenced ? fenced[1] : text;
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start === -1 || end <= start) throw new Error("模型返回里找不到 JSON 对象");
  return JSON.parse(body.slice(start, end + 1));
}

/** 校验模型输出：编号必须来自输入；假设一律标为 UNVERIFIED；置信度不合法时取 LOW。 */
export function parseReport(text, knownRefs) {
  const raw = extractObject(text);
  if (typeof raw.summary !== "string" || raw.summary.trim() === "") throw new Error("模型返回缺少 summary");
  const known = new Set(knownRefs);
  const refsOf = (item) => [...new Set((Array.isArray(item?.refs) ? item.refs : []).filter((r) => known.has(r)))];
  const topics = (raw.negative_topics ?? []).filter((t) => t?.topic).map((t) => ({ topic: String(t.topic), refs: refsOf(t) }));
  const hypotheses = (raw.hypotheses ?? []).filter((h) => h?.claim).map((h) => ({ claim: String(h.claim), needed_evidence: String(h.needed_evidence ?? ""), status: "UNVERIFIED" }));
  const recommendations = (raw.recommendations ?? []).filter((r) => r?.action).map((r) => ({
    action: String(r.action), owner: OWNERS.includes(r.owner) ? r.owner : "店长", refs: refsOf(r),
  }));
  return {
    summary: raw.summary.trim(),
    negative_topics: topics,
    hypotheses,
    recommendations,
    confidence: CONFIDENCE_LEVELS.includes(raw.confidence) ? raw.confidence : "LOW",
    evidence_refs: [...new Set([...topics.flatMap((t) => t.refs), ...recommendations.flatMap((r) => r.refs)])],
  };
}

const lines = (items) => items.join("\n");

const ORIGINAL_CHARS = 800;

/** 本月每条差评：日期、星级、原因分类、AI 总结和原文（不含门店名和 Google 评论 id），原样留给审核人核对。 */
export function buildNegativeReviews(reviews) {
  return reviews.map((r, i) => {
    const text = String(r.review_text ?? "").replace(/\s+/g, " ").trim();
    const original = text === "" ? "（无文字）" : text.length > ORIGINAL_CHARS ? `${text.slice(0, ORIGINAL_CHARS)}…` : text;
    const head = [Number.isFinite(Number(r.created_at)) && r.created_at ? parisDateString(Number(r.created_at)) : null, `${r.rating}星`, categoriesOf(r).join("/")].filter(Boolean).join(" · ");
    return [`${i + 1}. ${head}`, r.ai_reason ? `总结：${r.ai_reason}` : null, `原文：${original}`].filter((l) => l !== null).join("\n");
  }).join("\n\n");
}

const RECAP_ACTION_CHARS = 28;
const RECAP_TOPIC_LIMIT = 3;
const MID_RATE = 0.05;

/** 看板卡片用的短文本：状态灯 + 数量 + 主要问题 + 首条建议，全部来自已验证数字和已解析的报告。 */
export function buildRecap(score, report) {
  if (!score || score.new_reviews === null || score.new_reviews === undefined) return "本月暂无评分数据";
  const negatives = Number(score.negative_count ?? 0);
  const light = negatives === 0 ? "🟢" : Number(score.negative_rate ?? 0) >= MID_RATE ? "🔴" : "🟡";
  const rate = score.negative_rate === null || score.negative_rate === undefined ? "" : `（${pct(score.negative_rate)}）`;
  const head = `${light} ${score.new_reviews} 条新评论 · ${negatives === 0 ? "无差评" : `${negatives} 条差评${rate}`}`;
  const topics = report.negative_topics.slice(0, RECAP_TOPIC_LIMIT).map((t) => t.topic);
  const first = report.recommendations[0];
  const action = first && (first.action.length > RECAP_ACTION_CHARS ? `${first.action.slice(0, RECAP_ACTION_CHARS)}…` : first.action);
  return [head, topics.length ? `主要问题：${topics.join("、")}` : null, first ? `建议：[${first.owner}] ${action}` : null].filter(Boolean).join("\n");
}

/** 写入 AI_Reports 的行：状态固定 REVIEW，等待总部和店长审核；证据指向真实记录。 */
export function toReportRow(store, month, report, facts, reviews) {
  const refToRecord = (ref) => `Review_Records:${reviews[Number(ref.slice(1)) - 1]?.google_review_id}`;
  const evidence = [`Monthly_Metrics:${store.store_id}:${month}`, `Store_Scorecard:${store.store_id}:${month}`, ...report.evidence_refs.map(refToRecord)];
  return {
    report_key: `${store.store_id}:${month}`,
    store_id: store.store_id,
    store_name: shortStoreName(store),
    month,
    summary: report.summary,
    negative_topics: lines(report.negative_topics.map((t) => `${t.topic}${t.refs.length ? `（${t.refs.length} 条）` : ""}`)),
    verified_facts: lines(facts),
    hypotheses: lines(report.hypotheses.map((h) => `[待验证] ${h.claim}${h.needed_evidence ? ` — 需要证据：${h.needed_evidence}` : ""}`)),
    evidence_refs: lines(evidence),
    recommendations: lines(report.recommendations.map((r) => `[${r.owner}] ${r.action}`)),
    confidence: report.confidence,
    status: "REVIEW",
  };
}

/** callModel({system, user}) → 文本。没有差评时不调用模型；解析失败重试一次。 */
export async function generateReport(store, month, data, callModel) {
  const facts = buildFacts(month, data);
  if (data.reviews.length === 0) {
    const empty = { summary: `${month} 无差评记录。`, negative_topics: [], hypotheses: [], recommendations: [], confidence: "MEDIUM", evidence_refs: [] };
    return { ...toReportRow(store, month, empty, facts, []), recap: buildRecap(data.score, empty), negative_reviews: "" };
  }
  const input = buildReportInput(store, month, data);
  const knownRefs = input.reviews.map((r) => r.ref);
  let report;
  for (let attempt = 1; !report; attempt += 1) {
    try {
      report = parseReport(await callModel(buildReportPrompt(input)), knownRefs);
    } catch (err) {
      if (attempt >= 2 || !/JSON|summary/.test(err.message)) throw err;
    }
  }
  if (data.reviews.length < MIN_SAMPLE) {
    report = { ...report, confidence: "LOW" };
    facts.push(`样本不足 ${MIN_SAMPLE} 条，结论可信度固定为 LOW。`);
  }
  return { ...toReportRow(store, month, report, facts, data.reviews), recap: buildRecap(data.score, report), negative_reviews: buildNegativeReviews(data.reviews) };
}
