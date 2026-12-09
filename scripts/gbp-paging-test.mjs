// 生成一个一次性的诊断工作流：用同一家店对比三种请求参数，看 Google 是否返回 nextPageToken。
//   npm run gen:paging-test   →  n8n/local/test-gbp-paging.json
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";

const LOCATION = "accounts/108698736390735767360/locations/8118549239454165971"; // Grands Boulevards
const API = "https://mybusiness.googleapis.com";

const VARIANTS = [
  { name: "Test A", label: "A: pageSize=10 + orderBy", query: { pageSize: "10", orderBy: "updateTime desc" } },
  { name: "Test B", label: "B: pageSize=50, 无 orderBy", query: { pageSize: "50" } },
  { name: "Test C", label: "C: pageSize=50 + orderBy（现状）", query: { pageSize: "50", orderBy: "updateTime desc" } },
];

const SUMMARY_CODE = `
const variants = ${JSON.stringify(VARIANTS.map((v) => ({ name: v.name, label: v.label })))};
return variants.map((v) => {
  const j = $(v.name).first()?.json ?? {};
  if (j.error) return { json: { variant: v.label, error: j.error.message ?? JSON.stringify(j.error) } };
  return { json: {
    variant: v.label,
    reviews: (j.reviews ?? []).length,
    hasNextPageToken: Boolean(j.nextPageToken),
    totalReviewCount: j.totalReviewCount ?? null,
  } };
});`;

function httpNode(variant, position) {
  return {
    id: randomUUID(),
    name: variant.name,
    type: "n8n-nodes-base.httpRequest",
    typeVersion: 4.2,
    position,
    onError: "continueRegularOutput",
    parameters: {
      method: "GET",
      url: `${API}/v4/${LOCATION}/reviews`,
      authentication: "predefinedCredentialType",
      nodeCredentialType: "googleOAuth2Api",
      sendQuery: true,
      queryParameters: { parameters: Object.entries(variant.query).map(([name, value]) => ({ name, value })) },
      options: {},
    },
  };
}

export function buildPagingTest() {
  const nodes = [
    { id: randomUUID(), name: "Manual Trigger", type: "n8n-nodes-base.manualTrigger", typeVersion: 1, position: [0, 0], parameters: {} },
    ...VARIANTS.map((v, i) => httpNode(v, [240 * (i + 1), 0])),
    { id: randomUUID(), name: "Summary", type: "n8n-nodes-base.code", typeVersion: 2, position: [240 * (VARIANTS.length + 1), 0], parameters: { jsCode: SUMMARY_CODE.trim() } },
  ];
  const order = nodes.map((n) => n.name);
  const connections = Object.fromEntries(order.slice(0, -1).map((name, i) => [name, { main: [[{ node: order[i + 1], type: "main", index: 0 }]] }]));
  return { name: "ZHAO Reviews | TEST GBP paging", nodes, connections, settings: { executionOrder: "v1" } };
}

if (process.argv[1] && process.argv[1].endsWith("gbp-paging-test.mjs")) {
  mkdirSync(new URL("../n8n/local/", import.meta.url), { recursive: true });
  writeFileSync(new URL("../n8n/local/test-gbp-paging.json", import.meta.url), JSON.stringify(buildPagingTest(), null, 2));
  console.log("已生成 n8n/local/test-gbp-paging.json");
}
