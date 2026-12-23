# OsmiumVault V4 demo

Open [dashboard.html](dashboard.html) for the populated workspace or [OsmiumVault-V4-Replica.html](OsmiumVault-V4-Replica.html) for the complete story. The replica is self-contained and can be moved by itself. Append `#vault` to its URL for the workspace. The examples reset on reload. Export JSON includes active private examples.

## Reading the frontend

Start with [pages/index.jsx](pages/index.jsx). Next.js renders the React page, then loads the browser script once the markup is available. [components/Demo.jsx](components/Demo.jsx) lists the page sections in display order at the end of the file. Each section has its own component. [design.css](design.css) contains the layout, animation styles and responsive rules.

The interactive examples share [public/demo.js](public/demo.js) so the exported site and the standalone file run the same logic. Search for these functions to follow a feature.

| Feature | Where to start | What happens |
| --- | --- | --- |
| Initial data | `resetDemo` | Builds sample records from the scenarios and sets each assistant's collection access. |
| Cube | `renderCube`, `alignLaser` | Chooses the active layer, moves each slab, then measures the engraving to position the label. |
| Capture | `createDrafts`, `saveStoryDrafts` | Makes editable copies of the study assistant facts and saves approved changes. |
| Sandbox | `renderTour`, `saveTourDrafts`, `resolveConflict` | Displays one of six steps, checks permissions, skips duplicates and asks about conflicting changes. |
| Recall | `readableMemories`, `runComparison` | Filters by assistant access and displays the scripted comparison. |
| Vault | `renderWorkspace`, `editMemory`, `downloadMemories` | Shows the selected tab, records revisions and exports active memories. |

For example, editing a memory calls `editMemory`. It passes the new text to `updateMemoryText`, which appends a revision and logs the change. Then `refreshMemoryViews` updates the cube, sharing controls and comparison, and `renderMemoryList` refreshes the visible results.

The public demo simulates permissions and activity within one browser session. Reloading restores its sample data.

## Signed-in workspace

Use My vault in the Next.js site to reach the protected memory feed and the signup and login pages. The feed reads the account and records from the existing API. The browser keeps the session in session storage for the current tab. See [Phase 2 local setup](../docs/phase-2-auth-setup.md) for Supabase, Google, and the end-to-end test.

## Local development

Run `npm.cmd ci` and `npm.cmd run dev` in this folder. The Next.js entry is `pages/index.jsx`. Edit the React sections in `components/Demo.jsx`, global styles in `design.css`, and the shared browser interactions and canvas drawing in `public/demo.js`. The bridge artwork lives in `public/bridge.webp`. All data stays in memory.

Build and verify from this folder with Node 22 or 24.

```powershell
npm.cmd ci
npx.cmd playwright install chromium
npm.cmd run build
npm.cmd test
npm.cmd run test:export
npm.cmd run visual -- "C:\path\to\OsmiumVault-demo_reference.html"
npm.cmd run visual
npm.cmd run visual -- --export
```

You can instead set CHROME_PATH to an installed Chromium executable. The build generates the static Next.js site in `out/` and packages its rendered sections as two offline files. Keep `index.html` with its stylesheet and public directory. The replica embeds all three assets. Rebuild after edits since both HTML files are generated.

The tests exercise the offline demo and the exported React site. Playwright serves the latter directly from `out/` by intercepting requests for demo.test. Cube checks scroll in both directions at 13 viewport sizes and measure the beam against each active engraving. The visual script freezes drawing time and transitions, saves previews and records scroll positions, overflow and screenshot hashes for 26 states at six sizes. The first visual command reads the supplied file and writes baseline captures. The next two compare the offline and exported sites with that baseline.

## Intentional changes from the sample

The cube has six named slabs directly above the engraved base. Each beam starts beside its engraving. Access activates before the stack closes. Compact layouts reserve room for the expanded stack, which also removes the reference's faint text behind the landscape header at the start of Connect.

Unchecked drafts preserve saved records. Denied collections disable individual sharing controls. Save feedback counts duplicates and skipped drafts. Keyboard focus previews categories. Custom draft edits survive backward navigation. The recall toggle clears results immediately when switched off. The demo suspends continuous drawing outside visible animated scenes.
