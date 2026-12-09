import { bundle } from "./bundle.mjs";
import { larkDirect } from "./lark-direct.mjs";
import { Workflow, schedule, setConfig, passThrough, code, http, zhaoSearch, larkToken, ifNode, switchNode, loopNode, paginationOption } from "./n8n-nodes.mjs";

const ZHAO_CLIENT_SETUP = `
const cfg = $('Config').first().json;
const http = (o) => this.helpers.httpRequest(o);
const client = createZhaoClient({ apiBase: $env.ZHAO_API_URL, token: $env.REVIEWS_PIPELINE_TOKEN, http });
`;

export function buildWorkflowA() {
  const wf = new Workflow("ZHAO Reviews | A. Daily Google Collector");

  wf.add(
    schedule("Daily 03:30 Paris", "30 3 * * *", [0, 300]),
    setConfig("Config", {
      larkApiBase: "https://open.larksuite.com",
      storesTableId: "stores",
      reviewsTableId: "review_records",
      snapshotsTableId: "snapshots",
      gbpApiBase: "https://mybusiness.googleapis.com",
      placesApiBase: "https://places.googleapis.com",
      dailyTableId: "review_daily",
      dailyWindowDays: 70, // 每天重算最近多少天的每日计数；首次回填历史时可临时改大，如 400
    }, [220, 300]),
    larkToken([440, 300]),
    zhaoSearch("Read Active Stores", {
      table: "storesTableId",
      conditions: [{ field_name: "is_active", operator: "is", value: ["true"] }],
    }, [660, 300]),
    code("Split Stores", bundle(["src/nodes/split-stores.js"], "return run($input.all());"), [880, 300]),
    loopNode("Loop Stores", [1100, 300]),
    passThrough("Current Store", [1320, 400]),
    switchNode("Route By Mode", "={{ $json.collection_mode }}", ["GBP_API", "PLACES_API"], [1540, 400]),

    // GBP 分支
    http("GBP Reviews (paged)", {
      method: "GET",
      url: "={{ $('Config').first().json.gbpApiBase }}/v4/{{ $json.gbp_location_id }}/reviews",
      query: { pageSize: "50", orderBy: "updateTime desc" },
      auth: { kind: "google" },
      options: paginationOption({
        parameters: { parameters: [{ type: "qs", name: "pageToken", value: "={{ $response.body.nextPageToken }}" }] },
        completeExpression: "={{ !$response.body.nextPageToken }}",
        maxRequests: 200,
        requestInterval: 250,
      }),
    }, [1800, 200], { retryOnFail: true, maxTries: 3, waitBetweenTries: 10000, onError: "continueRegularOutput" }),
    code("Normalize Reviews", bundle(["src/nodes/normalize-reviews.js"], `
const store = $('Current Store').first().json;
const cfg = $('Config').first().json;
return [{ json: run($input.all(), store, Date.now(), { dailyWindowDays: Number(cfg.dailyWindowDays ?? 70) }) }];`), [2020, 200]),
    code("Upsert Reviews", bundle(["src/nodes/lark-upsert.js", "src/nodes/diff-reviews.js"], `
const input = $input.first().json;
if (input.status !== 'OK') return [{ json: input }];
${ZHAO_CLIENT_SETUP}
const existing = await client.search(cfg.reviewsTableId,
  [larkKeyPrefixFilter('review_key', input.store_id)],
  ['review_key', 'rating', 'updated_at', 'has_reply']);
const { toCreate, toUpdate, unchanged } = run(input.reviews, existing, input.positives);
const created = toCreate.length
  ? await client.batchCreate(cfg.reviewsTableId, toCreate.map((r) => ({ fields: cleanFields(r.fields) })))
  : 0;
const updated = toUpdate.length
  ? await client.batchUpdate(cfg.reviewsTableId, toUpdate.map((r) => ({ record_id: r.record_id, fields: cleanFields(r.fields) })))
  : 0;
const { reviews, positives, ...rest } = input;
const new_negatives = toCreate.map((r) => ({ store_id: r.fields.store_id, store_name: r.fields.store_name, rating: r.fields.rating, created_at: r.fields.created_at, review_text: r.fields.review_text, google_review_id: r.fields.google_review_id }));
return [{ json: { ...rest, fetched: reviews.length, existing: existing.length, created, updated, unchanged, new_negatives } }];`), [2240, 200]),
    code("Upsert Daily Counts", bundle(["src/nodes/lark-upsert.js", "src/nodes/daily-counts.js"], `
const input = $input.first().json;
if (input.status !== 'OK') return [{ json: input }];
${ZHAO_CLIENT_SETUP}
const now = Date.now();
const startMs = windowStartMs(now, Number(cfg.dailyWindowDays ?? 70));
const found = await client.search(cfg.dailyTableId,
  [larkTextFilter('store_id', input.store_id)],
  ['daily_key', 'review_date', 'total_count', 'negative_count']);
const existing = found.filter((e) => Number(e.review_date) >= startMs);
const { toCreate, toUpdate, unchanged } = diffDaily(input.daily, existing, now);
const daily_created = toCreate.length
  ? await client.batchCreate(cfg.dailyTableId, toCreate.map((r) => ({ fields: cleanFields(r.fields) })))
  : 0;
const daily_updated = toUpdate.length
  ? await client.batchUpdate(cfg.dailyTableId, toUpdate.map((r) => ({ record_id: r.record_id, fields: cleanFields(r.fields) })))
  : 0;
const { daily, ...rest } = input;
return [{ json: { ...rest, daily_created, daily_updated, daily_unchanged: unchanged } }];`), [2360, 200]),

    // Places 分支
    http("Places Details", {
      method: "GET",
      url: "={{ $('Config').first().json.placesApiBase }}/v1/places/{{ $json.place_id }}",
      headers: { "X-Goog-FieldMask": "rating,userRatingCount" },
      auth: { kind: "header" },
    }, [1800, 420], { retryOnFail: true, maxTries: 3, waitBetweenTries: 5000, onError: "continueRegularOutput" }),
    code("Build Snapshot (Places)", bundle(["src/nodes/build-places-snapshot.js"], `
return [{ json: run($input.first(), $('Current Store').first().json, Date.now()) }];`), [2020, 420]),

    // 校验失败 / MANUAL 分支
    code("Mark Skipped", `
const s = $input.first().json;
return [{ json: { store_id: s.store_id, status: 'SKIPPED', problems: s.problems ?? [] } }];`, [1800, 640]),

    // 汇合：写快照 + 回写门店同步状态
    code("Upsert Snapshot", bundle(["src/nodes/lark-upsert.js"], `
const input = $input.first().json;
const store = $('Current Store').first().json;
${ZHAO_CLIENT_SETUP}
let snapshot_result = null;
if (input.status === 'OK' && input.snapshot) {
  snapshot_result = await client.upsertByKey(cfg.snapshotsTableId, 'snapshot_key', cleanFields(input.snapshot));
}
if (store.record_id) {
  await client.batchUpdate(cfg.storesTableId, [{ record_id: store.record_id, fields: { last_sync_at: Date.now(), last_sync_status: input.status } }]);
}
return [{ json: { ...input, snapshot_result } }];`), [2480, 400], { onError: "continueRegularOutput" }),

    // 循环结束：汇总并通知
    code("Summarize Run", bundle(["src/nodes/summarize-run.js"], `
const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });
return [{ json: run($input.all().map((i) => i.json), today, Date.now()) }];`), [1320, 120]),
    ifNode("Needs Notification?", "={{ $json.notify }}", [1540, 120]),
    larkDirect("Notify Lark", [1760, 40]),
  );

  wf.chain("Daily 03:30 Paris", "Config", "Lark Token", "Read Active Stores", "Split Stores", "Loop Stores");
  wf.connect("Loop Stores", "Summarize Run", 0);
  wf.connect("Loop Stores", "Current Store", 1);
  wf.chain("Current Store", "Route By Mode");
  wf.connect("Route By Mode", "GBP Reviews (paged)", 0);
  wf.connect("Route By Mode", "Places Details", 1);
  wf.connect("Route By Mode", "Mark Skipped", 2);
  wf.chain("GBP Reviews (paged)", "Normalize Reviews", "Upsert Reviews", "Upsert Daily Counts", "Upsert Snapshot");
  wf.chain("Places Details", "Build Snapshot (Places)", "Upsert Snapshot");
  wf.chain("Mark Skipped", "Upsert Snapshot");
  wf.chain("Upsert Snapshot", "Loop Stores");
  wf.chain("Summarize Run", "Needs Notification?");
  wf.connect("Needs Notification?", "Notify Lark", 0);
  return wf;
}
