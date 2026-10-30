#!/bin/bash
# 安装每日抓取的 LaunchAgent。用法：scripts/launchd/install.sh [HH:MM]（默认 09:30）
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
TIME="${1:-09:30}"
[[ "$TIME" =~ ^([01][0-9]|2[0-3]):([0-5][0-9])$ ]] || { echo "时间格式应为 HH:MM"; exit 2; }
HOUR=$((10#${TIME%%:*})); MINUTE=$((10#${TIME##*:}))
LABEL="com.zhao.reviews-scraper"
DEST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/zhao-reviews-scraper.log"
NODE_BIN="$(command -v node)"

[ -f "$ROOT/.env" ] || { echo "先创建 $ROOT/.env（参考 .env.example）"; exit 1; }
[ -d "$HOME/.zhao-reviews-scraper-profile" ] || { echo "尚未登录：先运行 npm run scrape:login"; exit 1; }
chmod +x "$ROOT/scripts/launchd/run-scrape.sh"
chmod 600 "$ROOT/.env"

mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
sed -e "s#__ROOT__#$ROOT#g" -e "s#__NODE_BIN__#$NODE_BIN#g" -e "s#__HOUR__#$HOUR#g" \
    -e "s#__MINUTE__#$MINUTE#g" -e "s#__LOG__#$LOG#g" \
    "$ROOT/scripts/launchd/$LABEL.plist.template" > "$DEST"
plutil -lint "$DEST"
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$DEST"
echo "已安装：每天 $TIME 运行。日志：$LOG"
echo "立即试跑一次：launchctl kickstart -k gui/$(id -u)/$LABEL"
