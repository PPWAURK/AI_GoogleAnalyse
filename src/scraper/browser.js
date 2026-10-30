import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const CHROME_APP = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

/** 优先用 CHROME_PATH，其次系统 Chrome，最后 Playwright 缓存里的 Chrome for Testing。 */
export function findChrome() {
  if (process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH)) return process.env.CHROME_PATH;
  if (existsSync(CHROME_APP)) return CHROME_APP;
  const cache = join(homedir(), "Library/Caches/ms-playwright");
  if (existsSync(cache)) {
    const dirs = readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse();
    for (const d of dirs) {
      const exe = join(cache, d, "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing");
      if (existsSync(exe)) return exe;
    }
  }
  return null;
}

export function profileDir() {
  return process.env.SCRAPER_PROFILE_DIR || join(homedir(), ".zhao-reviews-scraper-profile");
}

/**
 * 持久化上下文：登录状态保存在 profileDir。必须是有界面模式：
 * 无头模式下 Google Maps 只返回精简界面（没有 Reviews 页签）。
 */
export async function launchContext(chromium, { headless = false } = {}) {
  const executablePath = findChrome();
  if (!executablePath) throw new Error("找不到 Chrome。请安装 Google Chrome，或设置 CHROME_PATH。");
  return chromium.launchPersistentContext(profileDir(), {
    executablePath,
    headless,
    locale: "en-GB",
    timezoneId: "Europe/Paris",
    viewport: { width: 1280, height: 900 },
  });
}
