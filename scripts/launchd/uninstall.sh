#!/bin/bash
set -euo pipefail
LABEL="com.zhao.reviews-scraper"
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
rm -f "$HOME/Library/LaunchAgents/$LABEL.plist"
echo "已卸载 $LABEL（登录状态目录与日志保留）"
