// 为每家店在 Review_Records 里建一个按 store_id 筛选的视图。

import { shortStoreName } from "./store-name.js";

export function viewName(store) {
  return `${shortStoreName(store)} · ${store.store_id}`;
}

/** Lark 的筛选值要写成「JSON 数组的字符串」。 */
export function filterProperty(fieldId, storeId) {
  return {
    filter_info: {
      conjunction: "and",
      conditions: [{ field_id: fieldId, operator: "is", value: JSON.stringify([storeId]) }],
    },
  };
}

/** 已有同名视图则跳过，保证重复运行不会建出重复的视图。 */
export function planViews(stores, existingViews) {
  const existing = new Set(existingViews.map((v) => v.view_name));
  return stores.map((store) => ({ store, name: viewName(store), action: existing.has(viewName(store)) ? "skip" : "create" }));
}

/** client: { listViews(), createView(name), setFilter(viewId, property) }。 */
export async function createViews(stores, storeIdFieldId, client) {
  const plan = planViews(stores, await client.listViews());
  const result = { created: 0, skipped: 0, filterFailed: [] };
  for (const step of plan) {
    if (step.action === "skip") {
      result.skipped += 1;
      continue;
    }
    const view = await client.createView(step.name);
    result.created += 1;
    try {
      await client.setFilter(view.view_id, filterProperty(storeIdFieldId, step.store.store_id));
    } catch (err) {
      result.filterFailed.push({ store_id: step.store.store_id, name: step.name, error: err.message });
    }
  }
  return result;
}
