import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, symlinkSync, unlinkSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { assertProfileAvailable } from "../src/scraper/browser.js";

test("profile lock blocks login even when its symlink target does not exist", () => {
  const dir = mkdtempSync(join(tmpdir(), "scraper-profile-"));
  try {
    assert.doesNotThrow(() => assertProfileAvailable(dir));
    symlinkSync(`${hostname()}-${process.pid}`, join(dir, "SingletonLock"));
    assert.throws(() => assertProfileAvailable(dir), /Chrome 配置目录被锁定/);
    unlinkSync(join(dir, "SingletonLock"));
    const exitedPid = execFileSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"], { encoding: "utf8" });
    symlinkSync(`${hostname()}-${exitedPid}`, join(dir, "SingletonLock"));
    assert.doesNotThrow(() => assertProfileAvailable(dir));
    unlinkSync(join(dir, "SingletonLock"));
    symlinkSync(`another-computer-${exitedPid}`, join(dir, "SingletonLock"));
    assert.throws(() => assertProfileAvailable(dir), /Chrome 配置目录被锁定/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
