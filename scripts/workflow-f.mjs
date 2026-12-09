import { bundle } from "./bundle.mjs";
import { Workflow, schedule, setConfig, code, http, zhaoSearch } from "./n8n-nodes.mjs";

/** 把 ZHAO's Family 网页上提交的差评回复发到 Google（reviews.updateReply）并回写结果。 */
export function buildWorkflowF() {
  const wf = new Workflow("ZHAO Reviews | F. Post Review Replies");
  wf.add(
    schedule("Every 10 min", "*/10 * * * *", [0, 300]),
    setConfig("Config", {
      reviewsTableId: "review_records",
      storesTableId: "stores",
      gbpApiBase: "https://mybusiness.googleapis.com",
    }, [220, 300]),
    zhaoSearch("Read Pending Replies", {
      table: "reviewsTableId",
      conditions: [{ field_name: "reply_status", operator: "is", value: ["PENDING"] }],
      fieldNames: ["store_id", "google_review_id", "reply_request_text"],
    }, [440, 300]),
    zhaoSearch("Read Stores", {
      table: "storesTableId",
      conditions: [{ field_name: "is_active", operator: "is", value: ["true"] }],
      fieldNames: ["store_id", "gbp_location_id"],
    }, [660, 300]),
    code("Build Reply Requests", bundle(["src/nodes/build-reply-requests.js"], `
const pending = $('Read Pending Replies').all();
const { send, rejected } = run(pending, $input.all());
return [{ json: { send, rejected } }];`), [880, 300]),
    code("Split Sends", `const { send } = $input.first().json; return send.map((s) => ({ json: s }));`, [1100, 300]),
    http("Post Reply to Google", {
      method: "PUT",
      url: "={{ $('Config').first().json.gbpApiBase }}/v4/{{ $json.url_path }}",
      jsonBody: "={{ JSON.stringify({ comment: $json.comment }) }}",
      auth: { kind: "google" },
    }, [1320, 300], { onError: "continueRegularOutput", retryOnFail: false }),
    code("Report Results", bundle(["src/lib/lark.js", "src/nodes/lark-upsert.js", "src/nodes/build-reply-requests.js"], `
const { send, rejected } = $('Build Reply Requests').first().json;
const updates = buildResultUpdates(send, $input.all(), rejected, Date.now());
const http = (o) => this.helpers.httpRequest(o);
const client = createZhaoClient({ apiBase: $env.ZHAO_API_URL, token: $env.REVIEWS_PIPELINE_TOKEN, http });
const n = updates.length ? await client.batchUpdate('review_records', updates) : 0;
return [{ json: { updated: n, sent: updates.filter((u) => u.fields.reply_status === 'SENT').length } }];`), [1540, 300]),
  );
  wf.chain("Every 10 min", "Config", "Read Pending Replies", "Read Stores", "Build Reply Requests", "Split Sends", "Post Reply to Google", "Report Results");
  return wf;
}
