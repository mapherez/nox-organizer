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
  const page = await browser.newPage({ viewport: { width: 1280, height: 850 } });
  try {
    // Requires a fresh disposable database.
    await page.goto(BASE + "/queue", { waitUntil: "domcontentloaded" });
    await createIdea(page, "Queue Concurrent A");
    await createIdea(page, "Queue Concurrent B");
    await addToQueue(page, "Queue Concurrent A");
    await addToQueue(page, "Queue Concurrent B");
    await page.goto(BASE + "/queue", { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(500);

    await page.route("**/*", async (route) => {
      if (route.request().method() === "POST") {
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
      await route.continue();
    });
    const readyCards = page.locator("section[aria-label='Ready'] > div > div.rounded-xl");
    const aStart = readyCards
      .filter({ hasText: "Queue Concurrent A" })
      .getByRole("button", { name: "Start" });
    const bStart = readyCards
      .filter({ hasText: "Queue Concurrent B" })
      .getByRole("button", { name: "Start" });
    await aStart.click();
    await page.waitForTimeout(200);
    assert.equal(
      await bStart.isDisabled(),
      false,
      "another queue row must remain actionable during a pending mutation",
    );
    await bStart.click();
    await page.waitForTimeout(6000);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForTimeout(500);
    const inProgress = page.locator("section[aria-label='In progress']");
    for (const title of ["Queue Concurrent A", "Queue Concurrent B"]) {
      await inProgress.getByText(title, { exact: true }).locator("visible=true").first().waitFor();
    }
    console.log("✓ Queue rows have independent pending state");
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error("QUEUE CONCURRENCY REGRESSION FAILED:", error.message);
  process.exit(1);
});
