import assert from "node:assert/strict";
import { chromium, type Page } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";

async function createProject(page: Page, title: string) {
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "New Project", exact: true }).click();
  await page.locator("#item-title").fill(title);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.locator("#item-title").waitFor({ state: "hidden" });
}

async function createIdea(page: Page, title: string) {
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "New Idea", exact: true }).click();
  await page.locator("#item-title").fill(title);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.locator("#item-title").waitFor({ state: "hidden" });
}

async function addIdeaToQueue(page: Page, title: string) {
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
    await createProject(page, "Concurrent A");
    await createProject(page, "Concurrent B");
    await page.goto(BASE + "/projects", { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "All", exact: true }).click();
    await page.waitForTimeout(500);

    let pagePostDelay = 2000;
    await page.route("**/*", async (route) => {
      if (route.request().method() === "POST" && pagePostDelay > 0) {
        await new Promise((resolve) => setTimeout(resolve, pagePostDelay));
      }
      await route.continue();
    });

    const rows = page.locator("div.divide-y > div");
    const rowA = rows.filter({ hasText: "Concurrent A" }).first();
    const rowB = rows.filter({ hasText: "Concurrent B" }).first();
    await rowA.getByRole("button", { name: "Complete" }).click();
    await page.waitForTimeout(200);
    await rowB.getByRole("button", { name: "Complete" }).click();
    await page.waitForTimeout(10000);

    await page.goto(BASE + "/projects", { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Done", exact: true }).click();
    await page.waitForTimeout(500);
    for (const title of ["Concurrent A", "Concurrent B"]) {
      await page
        .getByRole("link", { name: title, exact: true })
        .locator("visible=true")
        .first()
        .waitFor({ timeout: 3000 });
    }
    console.log("✓ a second row can complete while the first mutation is pending");

    pagePostDelay = 100;
    await createIdea(page, "Reorder A");
    await createIdea(page, "Reorder B");
    await createIdea(page, "Reorder C");
    for (const title of ["Reorder A", "Reorder B", "Reorder C"]) {
      await addIdeaToQueue(page, title);
    }

    const secondPage = await browser.newPage({ viewport: { width: 1280, height: 850 } });
    await secondPage.route("**/*", async (route) => {
      if (route.request().method() === "POST") {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      await route.continue();
    });
    await Promise.all([
      page.goto(BASE + "/queue", { waitUntil: "domcontentloaded" }),
      secondPage.goto(BASE + "/queue", { waitUntil: "domcontentloaded" }),
    ]);
    await page.waitForTimeout(500);
    await secondPage.waitForTimeout(500);

    const readyTitles = async (current: Page) =>
      current
        .locator("section[aria-label='Ready'] > div > div.rounded-xl")
        .locator("a.text-base")
        .allTextContents();
    assert.deepEqual(await readyTitles(page), ["Reorder A", "Reorder B", "Reorder C"]);
    const move = (current: Page, title: string, button: string) =>
      current
        .locator("section[aria-label='Ready'] > div > div.rounded-xl")
        .filter({ hasText: title })
        .getByRole("button", { name: button, exact: true })
        .click();
    await Promise.all([
      move(page, "Reorder A", "Move down"),
      move(secondPage, "Reorder C", "Move up"),
    ]);
    await page.waitForTimeout(3000);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForTimeout(500);
    const finalOrder = await readyTitles(page);
    const serialOutcomes = [
      ["Reorder B", "Reorder C", "Reorder A"],
      ["Reorder C", "Reorder A", "Reorder B"],
    ];
    assert.ok(
      serialOutcomes.some((outcome) => JSON.stringify(outcome) === JSON.stringify(finalOrder)),
      `concurrent reorders lost a move; final order: ${finalOrder.join(" | ")}`,
    );
    console.log("✓ concurrent queue reorders preserve both moves");
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error("CONCURRENCY REGRESSION FAILED:", error.message);
  process.exit(1);
});
