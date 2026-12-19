import assert from "node:assert/strict";
import { chromium, type Page } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const failures: string[] = [];

async function check(name: string, run: () => Promise<void>) {
  try {
    await run();
    console.log(`✓ ${name}`);
  } catch (error) {
    failures.push(name);
    console.error(`✗ ${name}: ${(error as Error).message}`);
  }
}

async function createItem(page: Page, kind: "project" | "idea", title: string) {
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page
    .getByRole("menuitem", { name: kind === "project" ? "New Project" : "New Idea" })
    .click();
  await page.locator("#item-title").fill(title);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.locator("#item-title").waitFor({ state: "hidden" });
}

async function main() {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 850 } });
  try {
    // This suite expects a fresh database and creates its own fixtures.
    await page.goto(BASE + "/queue", { waitUntil: "domcontentloaded" });
    await createItem(page, "project", "UI Project");
    await createItem(page, "project", "UI Detail Project");
    await createItem(page, "idea", "UI Backlog Idea");
    await createItem(page, "idea", "UI Ready Item");
    await page.getByRole("link", { name: "Ideas", exact: true }).first().click();
    await page.waitForURL("**/ideas");
    await page
      .getByRole("link", { name: "UI Ready Item", exact: true })
      .locator("visible=true")
      .first()
      .click();
    await page.getByRole("heading", { level: 1, name: "UI Ready Item" }).waitFor();
    await page.getByRole("button", { name: "Add to queue", exact: true }).click();
    await page.waitForTimeout(500);
    await page.goto(BASE + "/queue", { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(500);

    await check("Geist is the computed application font", async () => {
      const font = await page.evaluate(() => getComputedStyle(document.body).fontFamily);
      assert.match(font, /Geist/i);
    });

    await check("Queue has a page-level h1", async () => {
      await page
        .getByRole("heading", { level: 1, name: "Work Queue", exact: true })
        .waitFor({ timeout: 2000 });
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(BASE + "/queue", { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(500);
    await page.getByRole("button", { name: "New item", exact: true }).click();
    await page
      .getByRole("button", { name: "New Project", exact: true })
      .locator("visible=true")
      .first()
      .click();
    const dialog = page
      .locator('[role="dialog"]:has(#item-title)')
      .locator("visible=true")
      .first();
    await dialog.waitFor();
    await page.waitForTimeout(500);

    await check("Mobile create dialog uses the full screen", async () => {
      const box = await dialog.boundingBox();
      assert.ok(box, "dialog should have a bounding box");
      assert.ok(box.width >= 380, `expected full width, got ${box.width}`);
      assert.ok(box.height >= 800, `expected full height, got ${box.height}`);
    });

    await check("Mobile form buttons have a 44px touch target", async () => {
      const box = await dialog
        .getByRole("button", { name: "Save", exact: true })
        .boundingBox();
      assert.ok(box, "Save button should have a bounding box");
      assert.ok(box.height >= 44, `expected at least 44px, got ${box.height}`);
    });

    await check("Title validation is associated with the input", async () => {
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      const describedBy = await dialog.locator("#item-title").getAttribute("aria-describedby");
      assert.ok(describedBy, "title input should reference its validation error");
      await dialog.locator(`#${describedBy}`).waitFor();
    });

    await check("Project status changes show success feedback", async () => {
      await page.setViewportSize({ width: 1280, height: 850 });
      await page.goto(BASE + "/projects", { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(500);
      await page
        .getByRole("button", { name: "Complete", exact: true })
        .locator("visible=true")
        .first()
        .click();
      await page
        .getByText("Status updated", { exact: true })
        .first()
        .waitFor({ timeout: 2500 });
    });

    await check("Idea status changes show success feedback", async () => {
      await page.goto(BASE + "/ideas", { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(500);
      await page
        .getByRole("button", { name: "Add to queue", exact: true })
        .locator("visible=true")
        .first()
        .click();
      await page
        .getByText("Status updated", { exact: true })
        .first()
        .waitFor({ timeout: 2500 });
    });

    await check("Item detail status changes show success feedback", async () => {
      await page.goto(BASE + "/queue", { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(500);
      await page
        .locator("section[aria-label='In progress'] a.text-base")
        .locator("visible=true")
        .first()
        .click();
      await page.waitForTimeout(500);
      await page
        .getByRole("button", { name: "Complete", exact: true })
        .locator("visible=true")
        .first()
        .click();
      await page
        .getByText("Status updated", { exact: true })
        .first()
        .waitFor({ timeout: 2500 });
    });

    await check("Queue cards group secondary actions", async () => {
      await page.goto(BASE + "/queue", { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(500);
      const card = page
        .locator("section[aria-label='Ready'] > div > div.rounded-xl")
        .locator("visible=true")
        .first();
      await card.getByRole("button", { name: "More actions", exact: true }).click();
      await page.getByRole("menuitem", { name: "Drop", exact: true }).waitFor({
        timeout: 2000,
      });
    });
  } finally {
    await browser.close();
  }
  if (failures.length > 0) {
    throw new Error(`UI regression checks failed: ${failures.join(", ")}`);
  }
}

main().catch((error) => {
  console.error("UI REGRESSION FAILED:", error.message);
  process.exit(1);
});
