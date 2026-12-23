import { chromium } from "playwright";
import { mountExport } from "./export-test.mjs";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
});
try {
  const page = await browser.newPage();
  if (process.argv[2] === "https://demo.test/") await mountExport(page);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(process.argv[2] || pathToFileURL("index.html").href);
  await page.waitForSelector("#layers button", {
    state: "attached",
    timeout: 10000,
  });
  await page.evaluate(() => bridgeImage.decode());
  const stack = await page
    .locator(".stack .slab")
    .evaluateAll((slabs) => slabs.map((slab) => slab.dataset.layer));
  assert.deepEqual(stack, [
    "base",
    "Access",
    "Preferences",
    "Next task",
    "Progress",
    "Knowledge",
    "Project",
  ]);
  await page.addStyleTag({ content: "html{scroll-behavior:auto!important}" });
  for (const [width, height] of [
    [1440, 900],
    [1280, 800],
    [768, 1024],
    [390, 844],
    [360, 800],
    [844, 390],
    [320, 568],
    [375, 667],
    [667, 375],
    [740, 360],
    [1024, 600],
    [1920, 1080],
    [2560, 1440],
  ]) {
    await page.setViewportSize({ width, height });
    const labels = [
      "Project",
      "Knowledge",
      "Progress",
      "Next task",
      "Preferences",
      "Access",
      "base",
    ];
    for (const index of [0, 1, 2, 3, 4, 5, 6, 5, 4, 3, 2, 1, 0]) {
      const result = await page.evaluate(async (i) => {
        const el = document.querySelector("#core");
        const pin = el.querySelector(".pin");
        scrollTo(
          0,
          el.offsetTop -
            document.querySelector("header").offsetHeight +
            (i === 6 ? 0.98 : 0.18 + 0.12 * i) *
              (el.offsetHeight - pin.offsetHeight),
        );
        await new Promise((r) =>
          requestAnimationFrame(() => requestAnimationFrame(r)),
        );
        const hot = document.querySelector(".hot");
        const origin = hot
          .querySelector(".laserOrigin")
          .getBoundingClientRect();
        const label = document.querySelector(".annotation");
        const bounds = label.getBoundingClientRect();
        const beam = parseFloat(getComputedStyle(label, "::before").width);
        const heights = Array.from(
          document.querySelectorAll(".slab"),
          (slab) => new DOMMatrix(getComputedStyle(slab).transform).m43,
        );
        const gaps = heights
          .slice(1)
          .map((height, index) => height - heights[index]);
        return {
          gapVariation: Math.max(...gaps) - Math.min(...gaps),
          name: hot.dataset.layer,
          control: document.querySelector("#layers .on")?.textContent ?? null,
          caption: label.textContent,
          dy: Math.abs(bounds.top + bounds.height / 2 - origin.top),
          dx: Math.abs(bounds.left - beam - origin.left),
          visible:
            bounds.right <= innerWidth + 1 &&
            bounds.bottom <= innerHeight &&
            bounds.top >= document.querySelector("header").offsetHeight,
          separation:
            parseFloat(hot.style.transform.split("translateZ(")[1]) /
            hot.offsetWidth,
        };
      }, index);
      assert.equal(result.name, labels[index]);
      assert.equal(result.control, index === 6 ? null : result.name);
      assert.ok(result.gapVariation < 0.01);
      assert.ok(
        result.caption.endsWith(index === 6 ? "OsmiumVault" : result.name) &&
          result.dy < 1 &&
          result.dx < 1 &&
          result.visible,
        JSON.stringify({ width, result }),
      );
      if (index === 5) assert.ok(result.separation < -0.17);
    }
    console.log(width, "scroll alignment passed");
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
