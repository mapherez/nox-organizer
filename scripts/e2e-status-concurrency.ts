import assert from "node:assert/strict";
import { chromium, type Page } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";

async function createIdea(page: Page, title: string) {
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "New Idea", exact: true }).click();
  await page.locator("#item-title").fill(title);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.locator("#item-title").waitFor({ state: "hidden" });
}

async function addToQueue(page: Page, title: string) {
  await page.getByRole("link", { name: "Ideas", exact: true }).first().click();
  await page.waitForURL("**/ideas");
  await page
    .getByRole("link", { name: title, exact: true })
    .locator("visible=true")
    .first()
    .click();
  await page.getByRole("heading", { level: 1, name: title }).waitFor();
  await page.getByRole("button", { name: "Add to queue", exact: true }).click();
  await page.waitForTimeout(400);
}

async function main() {
  const browser = await chromium.launch();
  const first = await browser.newPage({ viewport: { width: 1280, height: 850 } });
  const second = await browser.newPage({ viewport: { width: 1280, height: 850 } });
  try {
    // Requires a fresh disposable database.
    await first.goto(BASE + "/queue", { waitUntil: "domcontentloaded" });
    await createIdea(first, "Status Race");
    await addToQueue(first, "Status Race");
    await Promise.all([
      first.goto(BASE + "/queue", { waitUntil: "domcontentloaded" }),
      second.goto(BASE + "/queue", { waitUntil: "domcontentloaded" }),
    ]);
    await first.waitForTimeout(500);
    await second.waitForTimeout(500);
    for (const page of [first, second]) {
      await page.route("**/*", async (route) => {
        if (route.request().method() === "POST") {
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        await route.continue();
      });
    }
    const cardFor = (page: Page) =>
      page
        .locator("section[aria-label='Ready'] > div > div.rounded-xl")
        .filter({ hasText: "Status Race" });
    await cardFor(second).getByRole("button", { name: "More actions" }).click();
    await Promise.all([
      cardFor(first).getByRole("button", { name: "Start", exact: true }).click(),
      second.getByRole("menuitem", { name: "Remove from queue", exact: true }).click(),
    ]);
    await first.waitForTimeout(1500);
    const bodies = await Promise.all([first, second].map((page) => page.locator("body").innerText()));
    assert.ok(
      bodies.some((body) => body.includes("That status change is not allowed.")),
      "one of the conflicting transitions should be rejected after the other commits",
    );
    console.log("✓ conflicting cross-tab status transitions are serialized");
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error("STATUS CONCURRENCY REGRESSION FAILED:", error.message);
  process.exit(1);
});
