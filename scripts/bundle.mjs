// 把 src/ 下的 ESM 模块内联成 n8n Code 节点可直接运行的脚本：去掉 import/export，拼接依赖。
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const IMPORT_RE = /^import\s+\{[^}]*\}\s+from\s+"([^"]+)";\s*$/gm;

function stripModuleSyntax(source) {
  return source
    .replace(IMPORT_RE, "")
    .replace(/^export\s+(async\s+)?function\s/gm, "$1function ")
    .replace(/^export\s+const\s/gm, "const ")
    .trim();
}

function resolveImports(filePath, source) {
  return [...source.matchAll(IMPORT_RE)].map((m) => resolve(dirname(filePath), m[1]));
}

/** modules: 相对 ROOT 的路径数组；wrapper: 追加在末尾的调用代码。 */
export function bundle(modules, wrapper) {
  const included = new Set();
  const parts = [];
  const visit = (filePath) => {
    if (included.has(filePath)) return;
    included.add(filePath);
    const source = readFileSync(filePath, "utf8");
    for (const dep of resolveImports(filePath, source)) visit(dep);
    parts.push(`// ---- ${filePath.replace(ROOT + "/", "")} ----\n${stripModuleSyntax(source)}`);
  };
  for (const m of modules) visit(resolve(ROOT, m));
  return `${parts.join("\n\n")}\n\n// ---- n8n 节点入口 ----\n${wrapper.trim()}\n`;
}
