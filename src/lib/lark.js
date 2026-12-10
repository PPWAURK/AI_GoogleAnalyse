// Lark Base（多维表格）返回值处理工具。无外部依赖，可被内联进 n8n Code 节点。

const TEXT_SEGMENT_TYPES = new Set(["text", "url", "mention"]);

export function flattenLarkValue(value) {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) {
    if (value.length === 0) return null;
    if (value.every((v) => v && typeof v === "object" && TEXT_SEGMENT_TYPES.has(v.type))) {
      return value.map((v) => v.text ?? "").join("");
    }
    if (value.every((v) => v && typeof v === "object" && "name" in v)) {
      return value.map((v) => v.name);
    }
    return value;
  }
  if (typeof value === "object") {
    if ("link" in value) return value.link;
    if ("name" in value) return value.name;
  }
  return value;
}

export function flattenLarkFields(record) {
  const out = { record_id: record.record_id };
  for (const [key, value] of Object.entries(record.fields ?? {})) {
    out[key] = flattenLarkValue(value);
  }
  return out;
}

/** 把多个 search 响应页（n8n HTTP 节点分页输出）合并为拍平后的记录数组。 */
export function collectLarkRecords(pages) {
  const records = [];
  for (const page of pages) {
    const body = page.json ?? page;
    if (body.statusCode >= 400) throw new Error(`ZHAO API error ${body.statusCode}: ${body.message ?? body.error}`);
    if (body.code !== undefined && body.code !== 0) {
      throw new Error(`Lark API error ${body.code}: ${body.msg}`);
    }
    for (const item of body.data?.items ?? []) records.push(flattenLarkFields(item));
  }
  return records;
}

export function chunk(array, size) {
  const chunks = [];
  for (let i = 0; i < array.length; i += size) chunks.push(array.slice(i, i + size));
  return chunks;
}

export function larkTextFilter(fieldName, value) {
  return { field_name: fieldName, operator: "is", value: [String(value)] };
}

/** 按 review_key 的门店前缀（如 "ZHAO-003:"）匹配，不看 store_id 列：审核员手改过 store_id 的评论也能找到。 */
export function larkKeyPrefixFilter(fieldName, storeId) {
  return { field_name: fieldName, operator: "contains", value: [`${storeId}:`] };
}

export function larkDateRangeFilter(fieldName, startMs, endMs) {
  return [
    { field_name: fieldName, operator: "isGreaterEqual", value: ["ExactDate", String(startMs)] },
    { field_name: fieldName, operator: "isLess", value: ["ExactDate", String(endMs)] },
  ];
}
