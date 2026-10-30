#!/bin/bash
# launchd 调用的包装脚本：加载 .env 后执行抓取。日志由 launchd 重定向。
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"
if [ ! -f .env ]; then echo "缺少 $ROOT/.env"; exit 1; fi
set -a
# shellcheck disable=SC1091
source .env
set +a
echo "=== $(date '+%Y-%m-%d %H:%M:%S') scrape start ==="
"${NODE_BIN:?NODE_BIN not set}" src/scraper/run.js scrape
echo "=== $(date '+%Y-%m-%d %H:%M:%S') scrape done ==="
