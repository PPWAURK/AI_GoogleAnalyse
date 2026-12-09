import { spawn } from "node:child_process";
import { existsSync, readlinkSync, readdirSync } from "node:fs";
import { homedir, hostname } from "node:os";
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

const DEBUG_PORT = () => Number(process.env.SCRAPER_DEBUG_PORT || 9222);
const BASE_ARGS = () => [`--user-data-dir=${profileDir()}`, "--no-first-run", "--no-default-browser-check", "--window-size=1280,900", "--lang=en-GB"];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function requireChrome() {
  const exe = findChrome();
  if (!exe) throw new Error("找不到 Chrome。请安装 Google Chrome，或设置 CHROME_PATH。");
  return exe;
}

export function assertProfileAvailable(dir = profileDir()) {
  let lock;
  try {
    // SingletonLock 是符号链接，目标通常不存在，不能用 existsSync 检查。
    lock = readlinkSync(join(dir, "SingletonLock"));
  } catch (e) {
    if (e.code === "ENOENT") return;
    throw e;
  }
  const owner = /^(.*)-([1-9]\d*)$/.exec(lock);
  if (owner && owner[1] === hostname()) {
    try {
      process.kill(Number(owner[2]), 0);
    } catch (e) {
      // 已退出的本机进程可能留下旧锁，由 Chrome 自己清理。
      if (e.code === "ESRCH") return;
      if (e.code !== "EPERM") throw e;
    }
  }
  throw new Error(`Chrome 配置目录被锁定：${dir}。请先关闭使用此目录的 Chrome，再重试；否则登录会转交给已有的自动化进程。`);
}

/**
 * 登录用：启动一个完全普通的 Chrome（不带任何自动化或调试端口），由人手动登录。
 * Google 会拒绝在自动化控制的浏览器里登录，所以登录必须在这里完成。resolve 时 Chrome 已被关闭。
 */
export function openChromeForLogin() {
  assertProfileAvailable();
  const child = spawn(requireChrome(), [...BASE_ARGS(), "https://accounts.google.com/"], { stdio: "ignore" });
  return new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("exit", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`登录用 Chrome 异常退出（${signal || code}），请重新登录。`));
    });
  });
}

async function waitForDebugPort(port, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (res.ok) return true;
    } catch { /* 还没起来 */ }
    await sleep(500);
  }
  return false;
}

/**
 * 抓取用：用同一个配置目录启动有界面的 Chrome 并开启本机调试端口，再通过 CDP 连接。
 * 登录状态来自 openChromeForLogin 保存的 cookie。必须有界面：无头模式下 Maps 只返回精简界面。
 */
export async function openScraperBrowser(chromium) {
  assertProfileAvailable();
  const port = DEBUG_PORT();
  if (await waitForDebugPort(port, 500)) {
    throw new Error(`调试端口 ${port} 已被占用：请先关闭正在使用该配置目录的 Chrome，再重试。`);
  }
  const child = spawn(requireChrome(), [...BASE_ARGS(), `--remote-debugging-port=${port}`, "about:blank"], { stdio: "ignore" });
  const exited = new Promise((resolve) => child.on("exit", resolve));
  if (!(await waitForDebugPort(port))) {
    child.kill();
    throw new Error("Chrome 未能启动调试端口。请确认没有其他 Chrome 在使用该配置目录。");
  }
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const context = browser.contexts()[0];
  return {
    context,
    async close() {
      await browser.close().catch(() => {});
      child.kill();
      await Promise.race([exited, sleep(5000)]);
    },
  };
}
