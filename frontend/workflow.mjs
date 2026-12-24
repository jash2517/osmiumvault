import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import fs from "node:fs";
import { mountExport } from "./export-test.mjs";
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
});
const site = process.argv[2];
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
    reducedMotion: "reduce",
    offline: !site,
  });
  page.setDefaultTimeout(4000);
  if (site === "https://demo.test/") await mountExport(page);
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("request", (req) => {
    if (
      /^https?:/.test(req.url()) &&
      (!site || new URL(req.url()).origin !== new URL(site).origin)
    )
      errors.push(req.url());
  });
  const $ = (s) => page.locator(s);
  const click = (s) => $(s).first().click();
  const next = () => click("#moves .primary");
  const count = () => $("#stage .route").textContent();
  await page.goto(
    (site || pathToFileURL("OsmiumVault-V4-Replica.html").href) + "#vault",
  );
  await page.waitForSelector("#matches .memo");
  assert.equal(await $("#matches .memo").count(), 16);
  const collection = $("#workspace select").first();
  await collection.selectOption({ label: "Preferences" });
  assert.equal(await $("#matches .memo").count(), 1);
  await collection.selectOption({ label: "All collections" });
  const search = $("#workspace input[type=search]");
  await search.fill("study assistant");
  assert.equal(await $("#matches .memo").count(), 1);
  await search.fill("");
  await $("#matches input").first().fill("Updated assistant");
  await click("#matches button");
  await page.evaluate(() => {
    selectedLayer = 0;
    renderScene();
  });
  assert.equal(await $(".readout").textContent(), "Updated assistant");
  assert.match(await $("#shares").textContent(), /Updated assistant/);
  assert.match(await $("#used").textContent(), /Updated assistant/);
  await click("#matches .memo button:last-child");
  assert.equal(await $("#matches button").first().textContent(), "Restore");
  await click("#matches button");
  await $("#stage .tabs button").nth(3).click();
  assert.match(await $("#workspace").textContent(), /v2/);
  await $("#stage .tabs button").nth(4).click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    click("#workspace button"),
  ]);
  assert.equal(
    JSON.parse(fs.readFileSync(await download.path()))[0].memory,
    "Updated assistant",
  );
  await click("#reset");
  await next();
  await next();
  await next();
  assert.match(await count(), /5 of 5/);
  await $("#stage .chip").nth(3).click();
  assert.match(await count(), /4 of 5/);
  await next();
  assert.doesNotMatch(await $("#out").textContent(), /Generate quizzes next/);
  await click("#stage .flex button");
  assert.equal(await $("#out .token").count(), 0);
  await click("#moves button");
  await click("#stage input");
  assert.match(await count(), /1 of 5/);
  assert.equal(await $("#shares button:disabled").count(), 4);
  await click("#stage input");
  await $("#stage .chip").nth(3).click();
  assert.match(await count(), /5 of 5/);
  await click("#extract");
  await click("#extracted .token button");
  await click("#extracted .primary");
  assert.equal(await $("#shares button").count(), 5);
  for (let i = 0; i < 6; i++) {
    await $("#cases button").nth(i).click();
    assert.equal(await $("#preview .mini").count(), 1);
    assert.ok((await $("#preview .mini").textContent()).trim().length > 0);
  }
  await click("#preview button");
  assert.match(await $("#preview button").first().textContent(), /^✓/);
  await $("#cases button").nth(1).click();
  await click("#preview button");
  assert.match(await $("#preview button").textContent(), /Key–value pairs/);
  await $("#cases button").nth(2).click();
  await $("#preview select").selectOption({ index: 1 });
  assert.match(await $("#preview p").textContent(), /similar meaning/);
  await click("#cases button");
  await click("#preview button");
  await click("#preview button");
  assert.match(await $("#preview output").textContent(), /Correct/);
  await click("#reset");
  await next();
  await $("#stage .tabs button").last().click();
  await $("#stage textarea").fill(
    "🧭中文".repeat(250) + "\n<em>dark theme</em>",
  );
  await next();
  await next();
  await next();
  assert.equal(await $("#out em").count(), 0);
  await next();
  await next();
  await next();
  await next();
  await next();
  assert.match(await $("#status").textContent(), /2 already saved/);
  await page.evaluate(() => {
    resetDemo();
    memories.forEach((memory) => {
      memory.deleted = true;
    });
    refreshMemoryViews();
    runComparison(0, true);
  });
  assert.equal(await $("#shares button").count(), 0);
  assert.equal(await $("#preview .mini").count(), 0);
  await page.evaluate(() => {
    resetDemo();
    selectScenario(CUSTOM_SCENARIO);
    tourStep = 2;
    customConversation = "dark theme";
    tourDrafts = [
      { text: "dark theme", layerIndex: 0, collectionIndex: 0, selected: true },
    ];
    saveTourDrafts();
    tourStep = 2;
    tourDrafts[0].text = "light theme";
    saveTourDrafts();
  });
  assert.equal(await page.evaluate(() => activeMemories(CUSTOM_SCENARIO).filter(memory => /^(dark|light) theme$/.test(memory.text)).length), 2);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.evaluate(() => {
    runComparison(0);
    runComparison(3);
    runComparison(1, true);
  });
  await page.waitForTimeout(900);
  assert.match(await $("#preview").textContent(), /hash map/);
  await page.reload();
  assert.equal(
    await $("#matches input").first().inputValue(),
    "AI Study Assistant",
  );
  assert.deepEqual(errors, []);
  console.log(
    site || "Offline",
    "workspace, tour, scenarios, permissions, custom input, history, export, reset and replay passed",
  );
} finally {
  await browser.close();
}
