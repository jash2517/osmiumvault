import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";

export async function verifyWorkspace(page, db, owner, worker) {
  await mkdir("preview", { recursive: true });
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("dialog", (dialog) => dialog.accept());
  page.on("response", (response) => {
    if (response.status() >= 400)
      console.log("HTTP", response.status(), new URL(response.url()).pathname);
  });
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const label = (name) => page.getByLabel(name);
  await page.addStyleTag({ content: "*{scroll-behavior:auto!important}" });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const see = (text) => page.getByText(text, { exact: true }).first().waitFor();
  const fits = async () =>
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      ),
      0,
    );
  const card = (title) =>
    page
      .locator(".vault-memories>.vault-memory")
      .filter({ hasText: title })
      .first();
  await click("Start setup");
  await label("AI tool").waitFor();
  await click("Finish setup");
  await see("Setup complete.");
  for (const [section, noun, name] of [
    ["Collections", "collection", "Science"],
    ["Projects", "project", "Orion"],
  ]) {
    await click(section);
    await click("New " + noun);
    await label("Name").fill("Temporary");
    await click("Save " + noun);
    await see("Temporary");
    await click("Edit " + noun);
    await label("Name").fill(name);
    await click("Save " + noun);
    await see(name);
    await fits();
  }
  await click("Settings");
  await label("Daily request usage").waitFor();
  await label("Default memory type").selectOption("decision");
  await label("Default collection").selectOption({ label: "Science" });
  await label("Feed spacing").selectOption("compact");
  await label("Stale after (days)").fill("12");
  await click("Save preferences");
  await see("Preferences saved.");
  await page.reload();
  await page.locator('[data-density="compact"]').waitFor();
  assert.equal(await page.getByText("Start setup").count(), 0);
  await click("New memory");
  assert.equal(await label("Memory type").inputValue(), "decision");
  await label("Title").fill("Observatory");
  await label("Memory text").fill("We chose a blue telescope.");
  await page.locator("select[name=projectId]").selectOption({ label: "Orion" });
  await label("Expires at (local time)").fill("2099-01-01T10:30");
  await click("Save memory");
  await see("Memory saved.");
  const {
    rows: [original],
  } = await db.query("SELECT * FROM osmiumvault.memories WHERE owner_id=$1", [
    owner,
  ]);
  assert.ok(original.project_id && original.expires_at);
  console.log(
    "Onboarding, project and collection editing, persisted preferences, usage and expiry passed.",
  );
  const json = {
    version: 1,
    collections: [{ id: original.collection_id, name: "Science" }],
    projects: [{ id: original.project_id, name: "Orion" }],
    memories: ["We chose a blue telescope.", "We chose a red telescope."].map(
      (content, i) => ({
        id: randomUUID(),
        title: i ? "Observatory" : "Copy",
        content,
        collectionId: original.collection_id,
        projectId: original.project_id,
      }),
    ),
  };
  await click("Import");
  await page
    .locator("input[type=file]")
    .setInputFiles({
      name: "notes.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(json)),
    });
  await click("Restore JSON");
  await page.getByText(/Imported 2 memories/).waitFor();
  await click("Graph");
  await label("First memory").selectOption(original.id);
  await label("Second memory").selectOption({ label: "Copy" });
  await click("Connect memories");
  await see("Memories connected.");
  await fits();
  await click("Advanced search");
  await click("Graph");
  await label("First memory").selectOption(original.id);
  await label("Second memory").selectOption({ label: "Copy (connected)" });
  await click("Remove connection");
  await see("Connection removed.");
  await click("Advanced search");
  await label("Captured by").waitFor();
  await label("Project filter").selectOption({ label: "Orion" });
  await label("Created from").fill("2020-01-01");
  await label("Created through").fill("2099-01-01");
  await page.screenshot({ path: "preview/phase10-mobile.png" });
  await click("Search");
  await card("Copy").locator("summary").first().click();
  await click("Related memories");
  await page.locator(".related .vault-inset").first().waitFor();
  await fits();
  await page.setViewportSize({ width: 1366, height: 900 });
  await click("Memory health");
  await page
    .locator("summary")
    .filter({ hasText: "Review conflict" })
    .first()
    .click();
  await click("Mark resolved");
  await see("Review resolved.");
  await page
    .locator("summary")
    .filter({ hasText: "matching memories" })
    .first()
    .click();
  await page.getByRole("button", { name: "Keep first and merge" }).waitFor();
  await page.screenshot({ path: "preview/phase10-health.png" });
  await click("Keep first and merge");
  await page.getByText(/Memories merged/).waitFor();
  await fits();
  assert.equal(
    (
      await db.query(
        "SELECT id FROM osmiumvault.memories WHERE owner_id=$1 AND archived_at IS NOT NULL",
        [owner],
      )
    ).rows.length,
    1,
  );
  await db.query(
    "INSERT INTO osmiumvault.jobs(owner_id,kind,job_key,payload) VALUES ($1,'digest','phase11',$2)",
    [owner, { end: new Date(Date.now() + 60_000).toISOString() }],
  );
  for (let i = 0; i < 20 && (await worker.step()); i++) {}
  const { rows: reports } = await db.query(
    "SELECT report FROM osmiumvault.reports WHERE owner_id=$1 AND kind='digest'",
    [owner],
  );
  assert.ok(reports[0].report.entries.some(entry => entry.id === original.id));
  await click("Weekly digest");
  await page.locator("summary").filter({ hasText: "Observatory" }).first().waitFor();
  console.log(
    "JSON import, advanced filters, related memories, conflict review, merging and digest passed.",
  );
  await click("Review inbox");
  await label("OpenAI API key").fill("sk-" + "a".repeat(32));
  await click("Enable OpenAI");
  await page.getByRole("button", { name: "Remove key" }).waitFor();
  await click("Import");
  await label("Import source").selectOption("gemini");
  await label("Destination").selectOption({ label: "Science" });
  await page
    .locator("input[type=file]")
    .setInputFiles({
      name: "activity.json",
      mimeType: "application/json",
      buffer: Buffer.from(
        '[{"title":"Prompted Record a calibration decision."}]',
      ),
    });
  await click("Send for review");
  await page.getByText(/1 extraction jobs queued/).waitFor();
  for (let i = 0; i < 12 && (await worker.step()); i++) {}
  await click("Open review inbox");
  await see("Lab checklist");
  await page
    .getByRole("button", { name: "Dismiss suggestion" })
    .first()
    .click();
  await click("Settings");
  await page.locator(".danger-zone summary").click();
  const erase = page.getByRole("button", {
    name: "Permanently delete memories",
  });
  assert.ok(await erase.isDisabled());
  await label("Type DELETE ALL MEMORIES").fill("DELETE ALL MEMORIES");
  await erase.click();
  await see("Deleted 3 memories.");
  assert.equal(
    (
      await db.query("SELECT id FROM osmiumvault.memories WHERE owner_id=$1", [
        owner,
      ])
    ).rows.length,
    0,
  );
  await click("Projects");
  await click("Delete project");
  await see("Removed project.");
  await click("Collections");
  await click("Delete collection");
  await see("Removed collection.");
  assert.deepEqual(errors, []);
  console.log(
    "Conversation import, draft review, confirmed deletion and organizer cleanup passed.",
  );
}
