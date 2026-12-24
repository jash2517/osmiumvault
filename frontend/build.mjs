import { readFileSync, writeFileSync } from "node:fs";

function readText(relativePath) {
  const file = new URL(relativePath, import.meta.url);
  return readFileSync(file, "utf8");
}

// Reuse the markup rendered by Next.js. Offline pages only need the shared
// browser script, so leave out the Next.js runtime and hydration data.
function extractDemo(html) {
  const start = html.indexOf('<canvas class="starfield"');
  const end = html.indexOf("</footer>");
  const title = html.match(/<title[^>]*>.*?<\/title>/);

  if (start < 0 || end < start || !title) {
    throw new Error("Next export is missing the starfield, footer or title.");
  }

  return {
    title: title[0],
    body: html.slice(start, end + "</footer>".length),
  };
}

function offlineDocument(demo, styles, script, logo, heroVideo) {
  return [
    '<!doctype html><html lang="en"><head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    demo.title,
    `<link rel="icon" type="image/png" href="${logo}">`,
    styles,
    "</head><body>",
    demo.body
      .replaceAll("/keyhole-constellation.png", logo)
      .replaceAll(
        "/osmiumvault-hero-enhanced-1080p.mp4",
        heroVideo,
      )
      .replace(/<a class="account-nav"[^>]*>My vault<\/a>/, ""),
    script,
    "</body></html>",
  ].join("");
}

const demo = extractDemo(readText("out/index.html"));
const localPage = offlineDocument(
  demo,
  '<link rel="stylesheet" href="design.css">',
  '<script src="public/demo.js"></script>',
  "public/keyhole-constellation.png",
  "public/osmiumvault-hero-enhanced-1080p.mp4",
);
writeFileSync("index.html", localPage);

// The portable copy embeds the image so it can be opened without the public folder.
const bridgeImage = readFileSync("public/bridge.webp").toString("base64");
const script = readText("public/demo.js").replace(
  "bridge.webp",
  () => "data:image/webp;base64," + bridgeImage,
);
const standalonePage = offlineDocument(
  demo,
  "<style>" + readText("design.css") + "</style>",
  "<script>" + script + "</script>",
  "data:image/png;base64," +
    readFileSync("public/keyhole-constellation.png").toString("base64"),
  "public/osmiumvault-hero-enhanced-1080p.mp4",
);
writeFileSync("OsmiumVault-V4-Replica.html", standalonePage);
