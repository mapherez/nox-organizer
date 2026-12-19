/**
 * E2E regression suite. Requires a fresh disposable SQLite database.
 * Do not run against the developer's real data/nox.db.
 */
import assert from "node:assert/strict";
import { chromium, type Browser, type Page } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";

async function createItem(
  page: Page,
  kind: "project" | "idea",
  title: string,
  linkToProjectTitle?: string,
) {
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page
    .getByRole("menuitem", { name: kind === "project" ? "New Project" : "New Idea" })
    .click();
  await page.locator("#item-title").fill(title);
  if (linkToProjectTitle) {
    await page.getByRole("combobox", { name: "Link to project" }).click();
    await page.getByRole("option", { name: linkToProjectTitle }).first().click();
  }
  await page.getByRole("button", { name: "Save" }).click();
  await page
    .getByText(kind === "project" ? "Project created" : "Idea created", { exact: true })
    .first()
    .waitFor();
}

async function waitForVisibleComboboxText(
  page: Page,
  name: string,
  text: string,
) {
  await page.waitForFunction(
    ({ name, text }) =>
      [...document.querySelectorAll('[role="combobox"]')].some((element) => {
        const rect = element.getBoundingClientRect();
        return (
          rect.width > 0 &&
          element.getAttribute("aria-label") === name &&
          element.textContent?.includes(text)
        );
      }),
    { name, text },
    { timeout: 5000 },
  );
}

async function main() {
  const browser: Browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 850 } });
  try {
    await page.goto(BASE + "/queue", { waitUntil: "domcontentloaded" });
    await createItem(page, "project", "Regression Project");
    await createItem(page, "idea", "Regression Linked Idea", "Regression Project");

    await page.getByRole("link", { name: "Ideas", exact: true }).first().click();
    await page.waitForURL("**/ideas");
    await page
      .getByRole("link", { name: "Regression Linked Idea", exact: true })
      .locator("visible=true")
      .first()
      .click();
    await page.getByRole("heading", { level: 1, name: "Regression Linked Idea" }).waitFor();

    const linkedProject = page.getByRole("combobox", { name: "Linked project" });
    await linkedProject.click();
    await page.getByRole("option", { name: "Standalone idea", exact: true }).click();
    await page.waitForTimeout(600);

    assert.match(
      await linkedProject.innerText(),
      /Standalone idea/,
      "Standalone idea should be selected after unlinking",
    );
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { level: 1, name: "Regression Linked Idea" }).waitFor();
    await waitForVisibleComboboxText(page, "Linked project", "Standalone idea");
    console.log("✓ standalone idea unlink works and persists");

    await createItem(page, "project", "Regression Edit Project");
    await createItem(page, "project", "Regression Other Project");
    await createItem(page, "idea", "Regression Edit Idea", "Regression Edit Project");
    await page.getByRole("link", { name: "Ideas", exact: true }).first().click();
    await page.waitForURL("**/ideas");
    await page
      .getByRole("link", { name: "Regression Edit Idea", exact: true })
      .locator("visible=true")
      .first()
      .click();
    await page.getByRole("heading", { level: 1, name: "Regression Edit Idea" }).waitFor();
    await page
      .getByRole("button", { name: "More actions", exact: true })
      .locator("visible=true")
      .first()
      .click();
    await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
    const editProject = page
      .getByRole("combobox", { name: "Link to project" })
      .locator("visible=true")
      .first();
    await editProject.click();
    await page.getByRole("option", { name: "Regression Other Project", exact: true }).click();
    assert.match(
      await editProject.innerText(),
      /Regression Other Project/,
      "Edit select should display the newly chosen project",
    );
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.locator("#item-title").waitFor({ state: "hidden" });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { level: 1, name: "Regression Edit Idea" }).waitFor();
    await waitForVisibleComboboxText(page, "Linked project", "Regression Other Project");
    console.log("✓ editing a linked idea updates the select and persists");

    await createItem(page, "idea", "Queue Ready One");
    await createItem(page, "idea", "Queue Blocked Middle");
    await createItem(page, "idea", "Queue Ready Two");
    for (const title of ["Queue Ready One", "Queue Blocked Middle", "Queue Ready Two"]) {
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
    await page.getByRole("link", { name: "Ideas", exact: true }).first().click();
    await page.waitForURL("**/ideas");
    await page
      .getByRole("link", { name: "Queue Blocked Middle", exact: true })
      .locator("visible=true")
      .first()
      .click();
    await page.getByRole("heading", { level: 1, name: "Queue Blocked Middle" }).waitFor();
    await page.getByRole("button", { name: "Add dependency", exact: true }).click();
    await page.getByRole("combobox", { name: "Item to depend on" }).click();
    await page.getByRole("option", { name: /Queue Ready One/ }).click();
    await page.getByText("Dependency added", { exact: true }).waitFor();
    await page.getByRole("link", { name: "Work Queue", exact: true }).first().click();
    await page.waitForURL("**/queue");
    const readyCards = page.locator("section[aria-label='Ready'] > div > div.rounded-xl");
    await readyCards.first().waitFor();
    const orderBefore = await readyCards.locator("a.text-base").allTextContents();
    await readyCards
      .filter({ hasText: "Queue Ready Two" })
      .getByRole("button", { name: "Move up", exact: true })
      .click();
    await page.waitForTimeout(600);
    const orderAfter = await readyCards.locator("a.text-base").allTextContents();
    assert.notDeepEqual(
      orderAfter,
      orderBefore,
      "Move up should change the visible Ready order when a Blocked item is between them",
    );
    console.log("✓ reordering Ready items remains visible across Blocked items");

    await createItem(page, "project", "Queue Return Project");
    await createItem(page, "idea", "Queue Existing Item");
    await page.getByRole("link", { name: "Ideas", exact: true }).first().click();
    await page.waitForURL("**/ideas");
    await page
      .getByRole("link", { name: "Queue Existing Item", exact: true })
      .locator("visible=true")
      .first()
      .click();
    await page.getByRole("heading", { level: 1, name: "Queue Existing Item" }).waitFor();
    await page.getByRole("button", { name: "Add to queue", exact: true }).click();
    await page.waitForTimeout(400);
    await page.getByRole("link", { name: "Work Queue", exact: true }).first().click();
    await page.waitForURL("**/queue");
    const returnCard = page
      .locator("section[aria-label='In progress'] > div > div.rounded-xl")
      .filter({ hasText: "Queue Return Project" });
    await returnCard.getByRole("button", { name: "More actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Return to queue", exact: true }).click();
    await page.waitForTimeout(600);
    const readyAfterReturn = await page
      .locator("section[aria-label='Ready'] > div > div.rounded-xl")
      .locator("a.text-base")
      .allTextContents();
    assert.equal(
      readyAfterReturn.at(-1),
      "Queue Return Project",
      "Returning to queue should append the item instead of sorting a null position first",
    );
    console.log("✓ returning a new project to queue appends it");

    await page
      .locator("section[aria-label='Ready'] > div > div.rounded-xl")
      .filter({ hasText: "Queue Return Project" })
      .getByRole("button", { name: "Start", exact: true })
      .click();
    await page
      .getByText("Status updated", { exact: true })
      .first()
      .waitFor({ timeout: 2500 });
    console.log("✓ status changes show success feedback");

    await page.getByRole("link", { name: "Ideas", exact: true }).first().click();
    await page.waitForURL("**/ideas");
    await page
      .getByRole("link", { name: "Queue Ready One", exact: true })
      .locator("visible=true")
      .first()
      .click();
    await page.getByRole("heading", { level: 1, name: "Queue Ready One" }).waitFor();
    const removeOutgoing = page.getByRole("button", {
      name: "Remove dependency from Queue Blocked Middle",
      exact: true,
    });
    await removeOutgoing.waitFor({ timeout: 2500 });
    await removeOutgoing.click();
    await page.getByText("Dependency removed", { exact: true }).first().waitFor();
    console.log("✓ dependencies can be removed from the Blocks direction");
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error("REGRESSION FAILED:", error.message);
  process.exit(1);
});
