// Captures a 1280x720 screenshot of each live site listed in previews.json
// and writes it to assets/previews/<slug>.jpg for the README.
//
// A site that fails to load keeps its previous image, so one outage never
// blanks a preview. The script exits non-zero only if every site fails.
import { chromium } from "playwright";
import fs from "node:fs/promises";
import path from "node:path";

const configPath = process.env.PREVIEWS_CONFIG
  ? path.resolve(process.env.PREVIEWS_CONFIG)
  : new URL("./previews.json", import.meta.url);
const targets = JSON.parse(await fs.readFile(configPath, "utf8"));
const outDir = path.resolve(process.env.PREVIEWS_OUT_DIR || "assets/previews");
await fs.mkdir(outDir, { recursive: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const MAX_ATTEMPTS = 3;

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || undefined,
});

let failed = 0;
for (const target of targets) {
  let captured = false;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS && !captured; attempt++) {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();
    try {
      // Free-tier hosts can take a minute to wake up, so allow a long first load.
      const response = await page.goto(target.url, {
        waitUntil: "load",
        timeout: 90_000,
      });
      if (!response || !response.ok()) {
        throw new Error(`HTTP ${response ? response.status() : "no response"}`);
      }
      await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
      await page.waitForTimeout(target.settleMs ?? 3000);
      const image = await page.screenshot({ type: "jpeg", quality: 80 });
      await fs.writeFile(path.join(outDir, `${target.slug}.jpg`), image);
      captured = true;
      console.log(`ok    ${target.slug} (${target.url})`);
    } catch (error) {
      console.warn(`retry ${target.slug} attempt ${attempt}/${MAX_ATTEMPTS}: ${error.message}`);
      if (attempt < MAX_ATTEMPTS) await sleep(attempt * 10_000);
    } finally {
      await context.close();
    }
  }
  if (!captured) {
    failed += 1;
    console.warn(`FAIL  ${target.slug}: keeping the previous image`);
  }
}

await browser.close();
if (failed === targets.length) process.exit(1);
