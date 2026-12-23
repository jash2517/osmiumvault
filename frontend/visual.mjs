import { chromium } from "playwright";
import { mountExport } from "./export-test.mjs";
import { pathToFileURL } from "node:url";
import fs from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
const exported = process.argv[2] === "--export";
const original = !exported && process.argv[2];
const target = original || "OsmiumVault-V4-Replica.html";
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
  args: [
    "--disable-lcd-text",
    "--disable-partial-raster",
    "--disable-smooth-scrolling",
  ],
});
const output = original ? "baseline" : exported ? "preview/next" : "preview";
fs.mkdirSync(output, { recursive: true });
const records = {};
try {
  for (const [width, height] of [
    [1440, 900],
    [1280, 800],
    [768, 1024],
    [390, 844],
    [360, 800],
    [844, 390],
  ]) {
    const page = await browser.newPage({ viewport: { width, height } });
    if (exported) await mountExport(page);
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("request", (r) => {
      if (
        /^https?:/.test(r.url()) &&
        !(exported && r.url().startsWith("https://demo.test/"))
      )
        errors.push(r.url());
    });
    await page.addInitScript(() => {
      performance.now = () => 2000;
      window.requestAnimationFrame = () => 0;
      Date.prototype.toLocaleTimeString = () => "12:00:00";
    });
    await page.mouse.move(width - 2, 2);
    await page.goto(
      exported ? "https://demo.test/" : pathToFileURL(target).href,
    );
    if (exported)
      await page.waitForSelector("#layers button", { state: "attached" });
    await page.evaluate(() =>
      typeof bridgeImage === "undefined" ? img.decode() : bridgeImage.decode(),
    );
    await page.addStyleTag({
      content:
        "* {animation:none!important;transition:none!important;scroll-behavior:auto!important}",
    });
    async function capture(name, section, p = 0) {
      const data = await page.evaluate(
        ({ section, p }) => {
          let el = document.querySelector(section);
          let top =
            el.getBoundingClientRect().top +
            scrollY -
            document.querySelector("header").offsetHeight;
          if (el.classList.contains("story"))
            top +=
              p *
              (el.offsetHeight - document.querySelector(".pin").offsetHeight);
          scrollTo(0, Math.round(top));
          if (typeof renderScene === "function") {
            renderScene(2);
          } else {
            render(2);
          }
          return [scrollY, document.documentElement.scrollWidth - innerWidth];
        },
        { section, p },
      );
      const key = width + "-" + name;
      if (!original && section === "#core") {
        const active = await page.evaluate(() => ({
          count: document.querySelectorAll(".slab").length,
          label: document.querySelector(".annotation").textContent,
          hot: document.querySelector(".slab.hot .etch").textContent,
          selected:
            document.querySelector("#layers .on")?.textContent ?? "OsmiumVault",
        }));
        assert.equal(active.count, 7);
        assert.equal(active.hot, active.label.toUpperCase());
        assert.ok(active.label.endsWith(active.selected));
      }
      await page.waitForTimeout(100);
      const image = await page.screenshot({ timeout: 10000 });
      records[key] = {
        scroll: data[0],
        overflow: data[1],
        hash: createHash("sha256").update(image).digest("hex"),
      };
      if (
        [1440, 390, 844].includes(width) &&
        [
          "universe0",
          "core0.5",
          "flow",
          "save",
          "recall",
          "step0",
          "tab0",
        ].includes(name)
      )
        fs.writeFileSync(output + "/" + key + ".png", image);
    }
    for (const section of ["universe", "core"])
      for (const p of [0, 0.25, 0.5, 0.75, 1])
        await capture(section + p, "#" + section, p);
    for (const section of ["flow", "save", "recall", "try"])
      await capture(section, "#" + section);
    for (let i = 0; i < 6; i++) {
      await page.evaluate((i) => {
        if (typeof renderTour === "function") {
          tourStep = i;
          renderTour();
          if (i === 4) {
            renderRecall();
          }
          return;
        }
        step = i;
        screen4();
        if (i === 4) response();
      }, i);
      await capture("step" + i, ".work");
    }
    for (let i = 0; i < 5; i++) {
      await page.evaluate((i) => {
        if (typeof selectVaultTab === "function") {
          selectVaultTab(i);
          return;
        }
        tab = i;
        screen4();
      }, i);
      await capture("tab" + i, ".work");
    }
    await capture("closing", ".end");
    assert.deepEqual(errors, []);
    await page.close();
    console.log(width, "checked");
  }
  fs.writeFileSync(
    output + "/positions.json",
    JSON.stringify(records, null, 2),
  );
  if (!original && fs.existsSync("baseline/positions.json")) {
    const base = JSON.parse(fs.readFileSync("baseline/positions.json"));
    const changed = Object.keys(records).filter(
      (key) => records[key].hash !== base[key].hash,
    );
    console.log(
      "Changed:",
      changed,
      "Overflow:",
      Object.keys(records).filter((key) => records[key].overflow),
    );
  }
} finally {
  await browser.close();
}
