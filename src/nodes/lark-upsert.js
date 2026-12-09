import { chunk, flattenLarkFields, larkTextFilter } from "../lib/lark.js";

const BATCH_SIZE = 500;
const PAGE_SIZE = 500;

/** 构造 Lark Bitable 客户端；http 为注入的异步请求函数（n8n 中为 this.helpers.httpRequest）。 */
export function createLarkClient({ apiBase, appToken, token, http }) {
  return createRecordsClient(`${apiBase}/open-apis/bitable/v1/apps/${appToken}/tables`, token, http);
}

/**
 * ZHAO's family 后端的评论数据接口（/api/google-reviews/pipeline），与 Lark Bitable 记录接口同形；
 * tableId 用表名（stores、review_records…）。apiBase 形如 https://api.zhaosfamily.com/api。
 */
export function createZhaoClient({ apiBase, token, http }) {
  if (!apiBase || !token) throw new Error("ZHAO_API_URL / REVIEWS_PIPELINE_TOKEN 未配置（n8n 环境变量）");
  return createRecordsClient(`${String(apiBase).replace(/\/+$/, "")}/google-reviews/pipeline/tables`, token, http);
}

function createRecordsClient(base, token, http) {
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

  async function call(method, url, body) {
    const res = await http({ method, url, headers, body, json: true });
    if (res.code !== 0) throw new Error(`Lark ${method} ${url} -> ${res.code}: ${res.msg}`);
    return res.data ?? {};
  }

  return {
    async search(tableId, conditions, fieldNames) {
      const out = [];
      let pageToken;
      do {
        const qs = pageToken ? `?page_size=${PAGE_SIZE}&page_token=${encodeURIComponent(pageToken)}` : `?page_size=${PAGE_SIZE}`;
        const body = conditions.length > 0 ? { filter: { conjunction: "and", conditions } } : {};
        if (fieldNames) body.field_names = fieldNames;
        const data = await call("POST", `${base}/${tableId}/records/search${qs}`, body);
        out.push(...(data.items ?? []).map(flattenLarkFields));
        pageToken = data.has_more ? data.page_token : undefined;
      } while (pageToken);
      return out;
    },
    async batchCreate(tableId, records) {
      let created = 0;
      for (const part of chunk(records, BATCH_SIZE)) {
        const data = await call("POST", `${base}/${tableId}/records/batch_create`, { records: part });
        created += (data.records ?? part).length;
      }
      return created;
    },
    async batchUpdate(tableId, records) {
      let updated = 0;
      for (const part of chunk(records, BATCH_SIZE)) {
        const data = await call("POST", `${base}/${tableId}/records/batch_update`, { records: part });
        updated += (data.records ?? part).length;
      }
      return updated;
    },
    /** clear：更新时，这些字段若新值为空就显式清空（Lark 的 null 会清空数字字段），避免旧值残留；新建时不发送。 */
    async upsertByKey(tableId, keyField, fields, { clear = [] } = {}) {
      const found = await this.search(tableId, [larkTextFilter(keyField, fields[keyField])], [keyField]);
      if (found.length > 0) {
        const cleared = Object.fromEntries(clear.filter((name) => fields[name] === undefined || fields[name] === null).map((name) => [name, null]));
        await this.batchUpdate(tableId, [{ record_id: found[0].record_id, fields: { ...fields, ...cleared } }]);
        return "updated";
      }
      await this.batchCreate(tableId, [{ fields }]);
      return "created";
    },
  };
}

/** 清理写入 Lark 的字段：去掉 null（Lark 不接受 null 写入）。 */
export function cleanFields(fields) {
  return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== null && v !== undefined));
}
