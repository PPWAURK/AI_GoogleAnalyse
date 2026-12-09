import { bundle } from "./bundle.mjs";
import { larkDirect } from "./lark-direct.mjs";
import { Workflow, schedule, setConfig, code, larkSearch, larkToken } from "./n8n-nodes.mjs";

export function buildWorkflowB() {
  const wf = new Workflow("ZHAO Reviews | B. Manual Collection Reminder");
  wf.add(
    schedule("Daily 09:00 Paris", "0 9 * * *", [0, 300]),
    setConfig("Config", {
      larkApiBase: "https://open.larksuite.com",
      larkAppToken: "REPLACE_WITH_BASE_APP_TOKEN",
      storesTableId: "REPLACE_WITH_STORES_TABLE_ID",
      formUrl: "REPLACE_WITH_SNAPSHOT_FORM_URL",
      force: false,
    }, [220, 300]),
    code("Reminder Gate", bundle(["src/nodes/reminder-gate.js"], `
const cfg = $('Config').first().json;
const gate = run(Date.now(), cfg.force === true);
return gate.proceed ? [{ json: gate }] : [];`), [440, 300]),
    larkToken([660, 300]),
    larkSearch("Read Manual Stores", {
      table: "storesTableId",
      conditions: [
        { field_name: "is_active", operator: "is", value: ["true"] },
        { field_name: "collection_mode", operator: "is", value: ["MANUAL"] },
      ],
      fieldNames: ["store_id", "store_name", "manager"],
    }, [880, 300]),
    code("Build Reminder Message", bundle(["src/nodes/build-reminder-message.js"], `
const cfg = $('Config').first().json;
const gate = $('Reminder Gate').first().json;
const msg = run($input.all(), gate, cfg.formUrl);
return msg.skip ? [] : [{ json: msg }];`), [1100, 300]),
    larkDirect("Send Reminder", [1320, 300]),
  );
  wf.chain("Daily 09:00 Paris", "Config", "Reminder Gate", "Lark Token", "Read Manual Stores", "Build Reminder Message", "Send Reminder");
  return wf;
}
