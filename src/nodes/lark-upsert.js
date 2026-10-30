import { chunk, flattenLarkFields, larkTextFilter } from "../lib/lark.js";

const BATCH_SIZE = 500;
const PAGE_SIZE = 500;

/** 构造 Lark Bitable 客户端；http 为注入的异步请求函数（n8n 中为 this.helpers.httpRequest）。 */
export function createLarkClient({ apiBase, appToken, token, http }) {
  const base = `${apiBase}/open-apis/bitable/v1/apps/${appToken}/tables`;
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
        const body = { filter: { conjunction: "and", conditions } };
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
    async upsertByKey(tableId, keyField, fields) {
      const found = await this.search(tableId, [larkTextFilter(keyField, fields[keyField])], [keyField]);
      if (found.length > 0) {
        await this.batchUpdate(tableId, [{ record_id: found[0].record_id, fields }]);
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
