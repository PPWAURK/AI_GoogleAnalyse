// 把 lark/base-schema.json 转成 Lark 多维表格「新增数据表」API 的请求体，并按计划建表。

const LARK_TYPE = {
  text: 1,
  number: 2,
  single_select: 3,
  multi_select: 4,
  date: 5,
  datetime: 5,
  checkbox: 7,
  person: 11,
  url: 15,
  formula: 2, // API 无法可靠创建公式，先建数字占位，建好后在界面改成公式
};

const FORMULA_FIELD_TYPE = 20;
const DATETIME_FORMAT = "yyyy/MM/dd HH:mm";
const DATE_FORMAT = "yyyy/MM/dd";
const PRIMARY_FIELD_TYPE = 1;

export function fieldPayload(field) {
  const type = LARK_TYPE[field.type];
  if (type === undefined) throw new Error(`Unsupported field type "${field.type}" on "${field.name}"`);
  const payload = { field_name: field.name, type };
  if (field.type === "single_select" || field.type === "multi_select") {
    if (field.options?.length) payload.property = { options: field.options.map((name) => ({ name })) };
  } else if (field.type === "person") {
    payload.property = { multiple: false };
  } else if (field.type === "datetime") {
    payload.property = { date_formatter: DATETIME_FORMAT };
  } else if (field.type === "date") {
    payload.property = { date_formatter: DATE_FORMAT };
  }
  return payload;
}

export function tablePayload(name, table) {
  const fields = table.fields.map(fieldPayload);
  if (fields[0].field_name !== table.key || fields[0].type !== PRIMARY_FIELD_TYPE) {
    throw new Error(`Table "${name}": the first field must be the text key "${table.key}"`);
  }
  return { table: { name, default_view_name: "Grid", fields } };
}

/** 已存在同名表则跳过，保证重复运行不会建出重复的表。 */
export function planSetup(schema, existingTables) {
  const existing = new Map(existingTables.map((t) => [t.name, t.table_id]));
  return Object.keys(schema.tables).map((name) => (
    existing.has(name)
      ? { name, action: "skip", table_id: existing.get(name) }
      : { name, action: "create", table_id: null }
  ));
}

/** client: { listTables(), createTable(payload) }。返回 { 表名: table_id }。 */
export async function setupBase(schema, client) {
  const plan = planSetup(schema, await client.listTables());
  const ids = {};
  for (const step of plan) {
    if (step.action === "skip") {
      ids[step.name] = step.table_id;
      continue;
    }
    try {
      const created = await client.createTable(tablePayload(step.name, schema.tables[step.name]));
      ids[step.name] = created.table_id;
    } catch (err) {
      throw new Error(`Failed to create table "${step.name}": ${err.message}`);
    }
  }
  return ids;
}

const TYPE_NAMES = { 1: "文本", 2: "数字", 3: "单选", 4: "多选", 5: "日期", 7: "复选框", 11: "人员", 15: "链接", 20: "公式" };

export function fieldTypeName(type) {
  return TYPE_NAMES[type] ?? `未知类型 ${type}`;
}

/** 对比 schema 里一张表的字段与 Lark 返回的实际字段，找出缺失和类型不符的字段。 */
export function compareFieldTypes(schemaTable, actualFields) {
  const actual = new Map(actualFields.map((f) => [f.field_name, f.type]));
  const mismatched = [];
  const missing = [];
  for (const field of schemaTable.fields) {
    const expected = fieldPayload(field).type;
    const accepted = field.type === "formula" ? [expected, FORMULA_FIELD_TYPE] : [expected];
    if (!actual.has(field.name)) missing.push(field.name);
    else if (!accepted.includes(actual.get(field.name))) mismatched.push({ name: field.name, expected, actual: actual.get(field.name) });
  }
  return { mismatched, missing };
}
