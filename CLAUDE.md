# CLAUDE.md

**OloPDF** — modern, portable PDF editor built as a frameless Electron app with a Vue 3 + TypeScript renderer. Edit text/bookmarks/page order, merge multiple PDFs, and compare two PDFs side-by-side. Ships as an NSIS one-click installer (with auto-updates via GitHub Releases) and a single-file Windows portable `.exe`.

## Standards

MUST FOLLOW THESE RULES, NO EXCEPTIONS

- Stack: Electron (main: JS), Vue 3, TypeScript, TailwindCSS v4, Vue Router 4 + unplugin-vue-router, Pinia, Vite, vitest. **No Pinia Colada** — this app has no remote data fetching.
- Patterns: ALWAYS use Composition API + `<script setup>`, NEVER use Options API
- ALWAYS keep types alongside your code; prefer `interface` over `type` for object shapes
- Tests live alongside the file they test: `src/composables/useToast.ts` + `src/composables/useToast.spec.ts`
- ALWAYS use TailwindCSS classes rather than manual CSS. The exception is the canvas/text-layer area where precise pixel-level positioning is required — those still use scoped `<style>` blocks.
- DO NOT hard code colors; use the tokens defined in `src/assets/main.css` (`--color-accent`, `--color-fg-dim`, etc.) which are exposed as Tailwind utilities (`bg-accent`, `text-fg-dim`, …)
- ONLY add comments that explain *why* something is done, not what it does
- ALWAYS use named functions when declaring methods; arrow functions only for callbacks
- ALWAYS prefer named exports over default exports — except `.vue` SFCs, which export the component as default by language convention
- ALWAYS define props with `defineProps<{ … }>()` and TypeScript types, WITHOUT `const props =` (use `const props =` only if props are read in the script block)
- Destructure props to declare default values
- ALWAYS define emits with `const emit = defineEmits<{ eventName: [arg: T] }>()`
- Use `defineModel<T>()` for two-way bindings, never manual `modelValue`/`update:modelValue` pairs
- Component file names PascalCase (`TitleBar.vue`); compose from general to specific (`WelcomeRecents.vue`, not `RecentsWelcome.vue`)
- Dev server runs on `http://localhost:5173`; HMR is on. Use `npm run dev` (orchestrates Vite + Electron). Do NOT launch `npm start` or `electron .` directly while developing — that loads the prod-built renderer.

## Project Commands

- `npm run dev` — start Vite + Electron with HMR (loads `VITE_DEV_SERVER_URL` in main.js)
- `npm run dev:vite` — Vite alone, useful for browser-only tweaks (no Electron APIs available)
- `npm run start:legacy` — run the pre-Vue vanilla-JS renderer in `renderer/` (kept side-by-side during the migration; sets `LEGACY_RENDERER=1` so main.js loads `renderer/index.html`)
- `npm run build:renderer` — `vite build` → `dist-renderer/`
- `npm run build` — Windows NSIS installer + portable build via electron-builder (runs `prebuild` which builds the renderer)
- `npm run build:icons` — regenerate `build/icon.ico` + `build/icon.png` from `build/icon.svg`
- `npm run release [-- patch|minor|major|x.y.z]` — bump version, build, publish draft to GitHub Releases, tag, push (requires `GH_TOKEN`)
- `npm run type-check` — `vue-tsc --noEmit`
- `npm run test` / `npm run test:watch` — vitest

## Project Structure

```
main.js                       # Electron main (JS — kept as-is, low churn)
scripts/dev.js                # Dev orchestrator: starts Vite, launches Electron with VITE_DEV_SERVER_URL
index.html                    # Vite entry; mounts <div id="app"> + /src/main.ts
vite.config.ts                # Externalizes electron/fs/path/pdfjs-dist/pdf-lib so window.require() resolves at runtime
src/
├── main.ts                   # Vue app entry — installs Pinia + router, mounts App
├── App.vue                   # Root: titlebar + background + <RouterView> with screen transition
├── vite-env.d.ts             # Ambient types (vite/client, unplugin-vue-router/client, __APP_VERSION__)
├── assets/
│   └── main.css              # Tailwind v4 import + @theme tokens + base resets + .glass utility
├── router/
│   └── index.ts              # createMemoryHistory + auto-routes from unplugin-vue-router
├── stores/
│   └── pdf.ts                # Pinia store: pdfBytes, pageOrder, annotations, repeats, bookmarks, compare, mergeFiles
├── pages/                    # File-based routes (unplugin-vue-router)
│   ├── (welcome).vue         # /  — welcome screen (route name "welcome")
│   ├── editor.vue            # /editor
│   ├── merge.vue             # /merge
│   └── compare.vue           # /compare
├── components/
│   ├── ui/                   # Reusable primitives — UiButton, UiSegmented, UiDialog, UiEmptyState, AppConfirm, AppToast, …
│   ├── layout/               # TitleBar, ScreenHeader, AppLogo
│   └── features/<feature>/   # Feature-specific composites: features/welcome/WelcomeRecents.vue, …
├── composables/              # useOpenPdf, useSavePdf, useEditHistory, useTextOverlay, useTextSearch, usePdfEngine, useUnsavedChanges, …
└── utils/
    ├── electron.ts           # window.require wrappers for ipcRenderer/shell/fs/path
    ├── pdf.ts                # hexToRgb01, cssFontFamily, pickStandardFont, formatBytes
    ├── annotationGeometry.ts # Where inserted text goes, shared by the preview and the saved file
    ├── pdfCopyPages.ts       # copyPagesInto: copies pages with working links/forms and no trace of deleted pages
    ├── pdfFonts.ts           # createFontPicker: standard font if it covers the text, else an embedded Windows font
    ├── textSelection.ts      # Which character a point on the page means: blocks, lines, words
    ├── textSearch.ts         # Matching across the runs a PDF splits its text into
    ├── errors.ts             # describeError: turns fs/IPC/pdf-lib errors into something a user can act on
    ├── pdfEncryption.ts      # loadPdfDocument: the one entry point for reading a user's PDF (decrypt + repair)
    ├── pdfPageTree.ts        # repairPageTree: rebuilds a page tree pdf-lib can't walk (bad /Type, cycles, stray /Parent)
    └── pdfRepair.ts          # loadDamagedPdf: second-chance parse for files pdf-lib rejects (bad header/xref/trailer)
```

## Architecture

A frameless Electron app: one main process (`main.js`), Vue 3 renderer under `src/`. `nodeIntegration: true, contextIsolation: false` — the renderer uses `window.require()` directly to access Electron and Node modules. Don't introduce a preload bridge unless the threat model changes.

### Cross-component communication

1. **Pinia store** (`src/stores/pdf.ts`) — single source of truth for the open document, annotations, page order, compare state, merge files. Components subscribe reactively; mutations go through actions where the change is non-trivial.
2. **Composables for reusable logic** — `useOpenPdf`, `useToast`, `useLoading`, `useRecents`, `usePdfjs`, `useChromeZoomDefense`. Return `ref`s for state, named functions for actions.
3. **Custom events on `window`** — kept for cross-cutting concerns where coupling a producer to a consumer would create a cycle. Current events:
   - `pdf:wheel-zoom` — emitted by `useChromeZoomDefense`, handled by the editor and the compare screen.
   - `pdf:zoom-key` — same source, fires on Ctrl+=/Ctrl+−/Ctrl+0.
   - `pdf:page-rendered` — emitted by the viewer after each canvas render; the text overlay and the search highlights listen.

Prefer the store for shared state, composables for shared behavior, events only for fan-out notifications.

### Two PDF libraries, two purposes

- **pdf.js (`pdfjs-dist/legacy/build/pdf.js`)** — rendering only (canvas + text extraction). Wrapped by `composables/usePdfEngine.ts`. Worker is loaded by reading `pdf.worker.js` from `node_modules` with `fs.readFileSync` and wrapping it as a `Blob` URL — this works in dev (Vite externalizes both `fs` and `pdfjs-dist`, so `require.resolve` runs against Node's resolver) and in the packaged asar. Don't replace it with a path-based `workerSrc`; that breaks under asar.
  **Always open documents with `openPdfjsDocument()`** and release them with `releasePdfjsDocument()`; never call `getDocument` directly. It sets `isEvalSupported: false`, which closes CVE-2024-4367: pdf.js 3.x compiles strings from the PDF's fonts into JavaScript, and with `nodeIntegration` on that means a crafted PDF runs with full access to the computer. The CSP in `index.html` (no `unsafe-eval`, no inline scripts) is the second barrier. Don't loosen either.
- **pdf-lib** — all editing (page reordering/deletion, merging, drawing text, building the outline). Used only at save time, never during preview. Load user-supplied bytes with `loadPdfDocument()` from `utils/pdfEncryption.ts`, never `PDFDocument.load()` directly: pdf-lib can't decrypt, and owner-locked PDFs (empty user password) are common. Its `ignoreEncryption` option is not a fix — copied pages come out blank. Password-protected files throw `PdfPasswordError`.

### `loadPdfDocument` is the only way in

pdf-lib is stricter than pdf.js, so files the viewer renders can still be unreadable to it. `loadPdfDocument` closes that gap in three steps and reports what it had to do (`{ doc, decrypted, repaired }`):

1. `PDFDocument.load(…, { ignoreEncryption: true })`. On failure only, `loadDamagedPdf()` (`utils/pdfRepair.ts`) re-parses, stepping over a damaged header/xref/trailer and completing the page tree the way pdf.js reads it. It refuses encrypted files, so pages can never be copied as ciphertext.
2. Encrypted → `decryptPdf()`.
3. `repairPageTree()` (`utils/pdfPageTree.ts`) runs on the loaded document. Its gate mirrors the lookups pdf-lib's `getPages()`/`copyPages()` make and is a strict no-op on well-formed files (verified over the pdf.js corpus); it only rebuilds when pdf-lib would crash or silently drop pages. It must run **before** anything calls `getPages()`/`getPageCount()`, which pdf-lib caches.

Both repairs wrap private pdf-lib members (guarded by `typeof` checks) because pdf-lib 1.17.1 exposes no hooks; it is frozen, and their specs fail loudly if that changes. Verify any change here against the pdf.js test corpus (`test/pdfs`, ~982 files), comparing merged output hashes before and after — not just the files you meant to fix.

### Copy pages with `copyPagesInto`, not `copyPages`

pdf-lib's `copyPages()` follows a link to its target page and copies that page too, so a *deleted* page's content stayed in the saved file; links pointed at the hidden copy, and form fields were lost. `copyPagesInto()` maps every source page to its copy (or to null) before copying, inlines named destinations, and rebuilds the form. Signature fields are left out on purpose: they can't be valid in an edited file. Editor saves pass `keepDocumentInfo: true`; merges don't.

### The merge screen checks files up front

Every file added to the merge list is run through the real merge steps (load → `copyPagesInto` → `save`) on its own, and the row shows the page count, an "Unlocked"/"Repaired" badge, or the reason it can't be merged. A merge only fails as a whole for reasons no single file explains (e.g. the output file being locked). Keep new failure paths attributable to a file: "no indication which file" is the bug this replaced.

Both libraries are loaded with `window.require(...)` at runtime — never imported. The bundler sees nothing to resolve, so they stay out of the asar bundle and load straight from `node_modules` via Electron's Node integration. Don't add them to `rollupOptions.external` — that combination forced `format: 'cjs'` historically and crashed the renderer in production with `exports is not defined`.

### Page identity through edits

The renderer never mutates the source PDF in memory. The store holds:

- `pdfBytes` — original `ArrayBuffer` (immutable)
- `pageOrder` — array of *original* page indices, mutated by reorder/delete
- All annotations/bookmarks reference `pageOriginalIdx`, not UI position

Deleting page 3 from the UI just splices `pageOrder`; annotations on still-present pages survive. On save, `copyPagesInto(newDoc, srcDoc, pageOrder)` reconstructs the document in the new order, and an `origToNewIdx` map applies text/bookmarks to their new positions.

`pageRotations` holds *absolute* rotations, seeded from each page's `/Rotate` on open. Always render with `rotationFor(origIdx)` and write it back as is; adding it to the page's own rotation applies it twice.

### Undo and unsaved changes

`useEditHistory` keeps whole snapshots of the editable state. After a finished gesture (not per mouse move) call `recordEdit()` once; anything that changes the document without it can't be undone and is lost without a prompt. `confirmLeavingDocument()` guards every way out: opening another file, leaving the route, closing the window.

### Coordinate systems

The viewer uses **top-left** origin (CSS pixels, scaled by `pdf.zoom`). PDF user space is **bottom-left**. Conversion happens only at save time:

- Page texts: stored in the *unrotated* page plus the `rotation` they were placed at, so they turn with the page
- Repeating texts: stored in *displayed* page coordinates, so a header lands in the same corner on rotated pages too
- Bookmark anchors: stored top-left; written into `/XYZ` Dest
- All of these are relative to the crop box, whose origin isn't always 0,0

`utils/annotationGeometry.ts` does the maths for both the preview and the save. Keep it that way: two copies is how the saved file stopped matching the screen.

If you add another spatial feature, follow the same convention: store top-left, flip on save.

### Two text-annotation arrays, on purpose

- `pdf.textAnnotations[]` — per-page (has `pageOriginalIdx`)
- `pdf.repeatTexts[]` — header/footer (no page index; applied to every output page)

They render together in the overlay. Don't merge them; the separation is what makes "drag a footer" move it everywhere.

### The text layer is rendered manually

The viewer does **not** call `pdfjsLib.renderTextLayer`. It iterates `page.getTextContent().items`, composes `viewport.transform × item.transform` via `pdfjsLib.Util.transform`, and emits its own `<span>` per text run. Reason: pdf.js's renderer plus our global chrome `user-select: none` produced an unselectable layer regardless of override. Manual spans + `!important user-select: text` is the working combination — keep it. Because the layer is imperative, render it inside `onMounted`/`watch` callbacks with a Vue `ref` to the container `<div>`, not as reactive template content.

Search marks are painted with the CSS Custom Highlight API (`::highlight(search-hit)`), not by wrapping text in elements, so they can span runs and never disturb the layer.

### Mouse selection is ours, not the browser's

`useTextSelection` works out which character a pointer means and sets the selection itself; `utils/textSelection.ts` holds the geometry (runs → lines → blocks). Don't go back to native drag selection: the space between spans belongs to no text, so Chromium falls back to document order and the selection leaps across the page (measured: 28–43% of mouse steps selected the wrong text). The renderer registers each layer's runs through `registerLayerText` and must swap content with `replaceLayerContent`, which keeps a selection alive through a zoom. A page scrolled out of view keeps its text while it's part of the selection, or copying would skip it.

### Mousedown priority on the canvas wrapper

A single handler enforces the order:

1. `pdf.pendingTextPlacement` set → place text and return
2. A text is being edited → commit it and return
3. Hand mode → start a pan
4. Select mode → `startTextSelection`, from anywhere on or beside a page (scrollbars excepted)

Placed-text elements have their own mousedown that calls `stopPropagation`, so they never reach this handler. Preserve this order if you add interactions; the design is "placement beats everything, dragging a placed text beats selecting and panning."

### Bookmarks (PDF outline)

The save logic hand-builds the `/Outlines` tree using `pdfDoc.context.nextRef()`, `PDFArray.withContext`, and assignments via `ctx.assign`. pdf-lib has no high-level outline API. The Dest array uses `/XYZ` with `x,y` when the bookmark was anchored to a text selection (captured via `window.getSelection()` before the modal opens), or `null` `x,y` for plain page bookmarks.

### Layout invariant: `min-height: 0`

The flex chain editor → content → canvas-wrap, plus the sidebars, all need `min-height: 0` (or `flex-shrink: 0` for individual scrollable items). Without it, a zoomed canvas pushes the bottom toolbar off-screen because flex items default to `min-height: auto` and grow to fit content. If you add a new scrolling region, replicate the pattern. With Tailwind v4, this is `min-h-0`.

### Recents

Persisted to `app.getPath('userData')/recents.json` via three IPC handlers (`recents:get/add/remove`) in [main.js](main.js). The renderer filters the list against `fs.access` on every render so deleted files don't appear. Capped at 5, deduplicated, newest first. `addRecent` runs only on a successful open (so failures don't pollute the list).

### Look and theme

Flat neutral surfaces, one accent (the icon's violet) reserved for the primary action, the selection and focus. Light and dark follow Windows through `prefers-color-scheme`; both sets of tokens are in `src/assets/main.css` and every text pair holds 4.5:1. Marks drawn on a page use the `paper-*`/`diff-*` tokens, which don't change with the theme because the page doesn't. Icons come from `@lucide/vue`. Electron 28 is Chromium 120: no `light-dark()`, and `::backdrop` can't read custom properties.

### Window chrome and the three-layer zoom defense

`frame: false` with custom title bar; drag region via `-webkit-app-region: drag` on the title-bar drag area, no-drag on the buttons. Chrome zoom is locked three ways:

1. **Renderer** — `webFrame.setZoomFactor(1)` + `setVisualZoomLevelLimits(1, 1)` in `TitleBar.vue` `onMounted`
2. **Main** — `webContents.setZoomFactor(1)` + `zoom-changed` reset in `main.js`
3. **Capture-phase intercepts** — `useChromeZoomDefense` listens for Ctrl+=/Ctrl+−/Ctrl+0/Ctrl+wheel at the `window` level with `{ capture: true }`, prevents default, and dispatches `pdf:zoom-key` / `pdf:wheel-zoom` for the editor or compare screen to handle.

All three layers exist intentionally — Chromium leaks zoom through any single defense. Don't remove any of them.

## Research & Documentation

- NEVER hallucinate URLs.
- For Vue/Pinia/Vue Router/Tailwind, follow the existing patterns in this repo first; check `https://vuejs.org/llms.txt` and `https://router.vuejs.org/llms.txt` if you need to verify an API.
- Verify examples and patterns from documentation before using.
