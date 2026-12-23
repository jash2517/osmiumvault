import { extname, resolve, sep } from "node:path";

// Load Next's generated assets with their browser URLs even without a web server.
export async function mountExport(page) {
  const root = resolve("out");
  await page.route("https://demo.test/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    const relative = path.slice(1).replace(/\/$/, "");
    const file = resolve(
      root,
      !relative
        ? "index.html"
        : extname(relative)
          ? relative
          : relative + ".html",
    );
    if (!file.startsWith(root + sep)) return route.abort();
    return route.fulfill({ path: file });
  });
}
