# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What is Agimut

Agimut is a Chrome extension (Manifest V3) for adding design review annotations to web pages and local HTML files. Users hover elements or select text, add comments, optionally reference nearby elements, and export structured markdown for agent-assisted fixes. The extension loads `dist/agimut-ui.js` (a small committed build: UI SDK web components + the Phosphor icon map), then `content.js` and `tune.js`, plus `content.css`, as content scripts. `content.js` and `tune.js` are not bundled.

## Loading for development

1. Open `chrome://extensions`
2. Enable "Developer mode"
3. Click "Load unpacked" and select this directory
4. Optional: enable "Allow access to file URLs" to test local HTML files

Edit `content.js` / `tune.js` / `content.css` and reload the extension. Only when `src/` (UI layer, icon map) or `scripts/build.mjs` changes: `npm install && npm run build`, which rewrites `dist/agimut-ui.js` (committed, never edited by hand). `npm run check` runs `node --check` on every script. Dev dependencies are pinned to exact versions in `package.json`; `node_modules/` is gitignored.

## Architecture

**Core files:**
- `src/ui.js`, `src/ce-shim.js`, `src/icons.js`, `scripts/build.mjs` -> `dist/agimut-ui.js` (esbuild IIFE). See "UI SDK layer" below
- `manifest.json` - MV3 config, popup entry, icons, permissions, and content script matches (`content_scripts.js` order: `dist/agimut-ui.js`, `content.js`, `tune.js`)
- `content.js` - single IIFE with the in-page annotation UI and persistence logic
- `content.css` - in-page annotation UI styles, scoped under `#pinpoint-root` (Tune styles live in the `tune tool` section at the end)
- `tune.js` - Tune tool (live style editing), loaded after `content.js` in the same content-script world
- `popup.html`, `popup.js`, `popup.css` - extension popup controls for enablement, dev-only mode, theme, and toolbar position
- `logo.svg`, `logo.png`, `banner.png`, `icons/` - extension and README assets

**Internal naming:** The DOM/CSS namespace is `pinpoint` / `pp-` (the original project name). The extension name facing users is "Agimut".

**content.js structure (single IIFE):**
- State variables at top (`active`, `commenting`, `annotations`, etc.)
- `TAG` map for friendly element names
- Icons: `icon(name, size)` / `pi(name, size)` from the shared Phosphor map (see "Icons")
- Storage helpers wrapping `chrome.storage.local`, with legacy `localStorage` fallback/migration
- DOM scaffolding: creates `#pinpoint-root` with overlay, text highlight layer, pin layer, toolbar, menu, toast, navigator, and toggle button
- Core flows: `activate()`/`deactivate()`, `startCommenting()`/`stopCommenting()`
- Targeting: element hover, text selections, keyboard navigation, and inline reference picking
- Annotation CRUD: `addAnnotation()`, `deleteAnnotation()`, `deleteAll()`, renumbering, orphan handling, pins via `createPin()`/`positionPin()`
- Undo system: 5-second window after delete-all, triggered by Z key or clicking the undo button
- Popover: `showPopover()` for adding/editing comments, multiple notes per target, contenteditable comment editor, and inline reference chips
- Copy: `formatMarkdown()` exports as markdown; `copyAll()` (A key) and `copyAndClear()` (Shift+A)
- Persistence: `chrome.storage.local` keyed by `pinpoint:{origin}{pathname}{search}`, with localStorage fallback and LRU pruning
- Selector builder: `buildSelector()` generates CSS selectors, filters out generated class names (CSS-in-JS)
- SPA support: monkey-patches `history.pushState`/`replaceState`, watches popstate/hash/pageshow/visibility changes, and polls for route changes
- Keyboard shortcuts: V (cursor, no tool), C (toggle comment mode), P (draw), T (tune), F (freeze), A (copy), Shift+A (copy & clear), XXX (delete all), Z (undo), Esc (close), arrows/Tab/Enter for keyboard targeting

**Sidebar (content.js "sidebar shell" / "sidebar placement"):**
- While Agimut is open, one fixed `.pp-side` panel holds a header (drag grip, selection title/path, actions, collapse), a scrollable body (the Tune inspector), and the toolbar (`bar`) pinned as its footer. Collapsed, only the footer shows at natural width (looks like the old toolbar).
- Docks left/right at `SIDE_INSET` (14px), anchored top or bottom with an offset; drag by header or footer empty area snaps to the nearest edge. State is global in `chrome.storage.local.agimutSidebar` (`side`, `anchor`, `offset`, `collapsed`); a drag also writes the corner to `toolbarPosition` so the popup stays in sync, and a popup corner change resets the offset.
- Menu, nav pill, and toast sit beside the sidebar (`layoutSatellites()`). Tooltips prefer above the control.
- Cursor mode (`.pp-btn-cursor`, first toolbar button, key V): no tool on, the page behaves as if Agimut were not there. Agimut opens in cursor mode (`cursorMode = true` in `activate()`); `enterCursorMode()` stops comment/draw and calls `onToolStart('cursor')`; starting any tool calls `leaveCursorMode()` (tune.js through `core.leaveCursor`); `syncCursorBtn()` keeps the button state.
- Design mode (formerly Tune/Inspector) is the idle tool once picked: re-entered whenever comment and draw stop (`enterIdleTool()` -> hook `idle`), except in cursor mode.
- Radii are concentric, derived in CSS from `--pp-radius-outer` and `--pp-shell-pad` (`--pp-side-r1/r2/r3`).

**Send + agent bridge:** The footer Send button (`.pp-btn-send`, key A / Shift+A) sends the markdown prompt to a connected MCP agent through `background.js` -> local server in `mcp/` (see `mcp/README.md`), and falls back to the clipboard when none is attached. Copy prompt (`.pp-btn-copy`) always copies. Status is polled via `{type:'agimut:status'}`; a green dot on Send means connected.

**UI SDK layer (`dist/agimut-ui.js`):** UI SDK (`@ui-sdk/web` + `@ui-sdk/core`, beta, pinned) web components, no React. Content scripts run in an isolated world where `window.customElements` is `null`, so `src/ce-shim.js` loads the `@webcomponents/custom-elements` polyfill there (plus an inert `attachInternals()` and an upgrading `replaceChildren`); the page cannot see the tags, element APIs, `window.__agimutUI` or `window.__pinpointCore`. The build's `quiet-styles` plugin stops UI SDK from writing `<style>` into the page; the equivalent rules live at the end of `content.css` (`/* ── UI SDK parts */`, scoped, `:where()`). Popups (menu, popover, tooltip, combobox, color picker) render inside `#pinpoint-root` in the top layer. Used parts: footer `ui-toolbar` (buttons wrapped by `barBtn()`; `syncToolbarItems()` unwraps the ones the expanded footer hides so roving focus skips them), Settings `ui-popover` + `ui-switch`, More `ui-menu` (rows rebuilt on open, an item clicks the real button), one shared `ui-tooltip` for every `[data-tip]` control, and in tune.js `ui-collapsible` sections, `ui-segmented-control` (`segControl()`, text-align, layout flow, color format), `ui-number-input` scrub labels, the opacity `ui-slider`, `ui-combobox` (font picker, property search) and a `ui-color-picker` popover on every color field (`colorField()`: area, hue/alpha, eyedropper, HEX/RGB/HSL/OKLCH, page color swatches that write `var(--name)`).

**Icons:** Phosphor only (regular weight, `@phosphor-icons/core` 2.1.1). `src/icons.js` is the one map (semantic name -> Phosphor file name, plus entries keyed by their Phosphor name); the build inlines only the listed SVGs. `icon(name, size)` in `content.js` (via `__agimutUI.icon`) accepts either form, `pi(name, size)` is the same with toolbar size 18; tune.js uses `ic()` -> `core.icon`; the plugin API's `icon(name, size)` takes the same names (raw 256-grid path data still renders). Add an icon to `src/icons.js` and rebuild; never hand-draw SVGs. Only the Agimut logo (`logoSvg`) is brand art.

**Google Fonts:** `google-fonts.json` ([family, generic, wght spec]) ships with the extension. The font picker in Typography asks `background.js` (`agimut:fonts`, `agimut:font`) for the list and font bytes, and registers `FontFace` objects, so page CSP cannot block them. The prompt export names the Google Font and its weights.

**Tune (`tune.js`, shown as "Design mode"):**
- Panel: header has only Remove element + collapse; sections Layout (flow buttons are icon + label: Block / Row / Column / Wrap / Grid), Position (positioned elements only), Typography, Appearance, or CSS for non-text elements. Selected states are neutral, not accent.
- Delete/Backspace (or the header trash) removes the selected element: previewed as `display:none`, exported as "Remove this element from the markup". Undo restores it.
- The sticky changes row (`.pp-tune-send`: "N changes", Discard, send/copy) shows while there are design changes. Discard (`discardAll()`) reverts every design change on the page (styles, text edits, removed elements) as one history step (`beginEdit()` first, so Cmd/Ctrl+Z restores it all), then updates count, panel, chrome and persistence and toasts "Design changes discarded". Annotations and drawings are not touched.
- The property search (Typography / CSS section) adds any CSS property as a live row.
- `content.js` defines `window.__pinpointCore` (isolated world only, the page cannot see it): helpers (`buildSelector`, `getCleanTag`, `persist`, `showToast`, overlay, targeting) plus `register(hooks)`.
- `content.js` calls hooks through `extCall(name)` at fixed points: `onToolStart`, `activate`/`deactivate`, `key` (T), `escape`, `undoKey` (Cmd/Ctrl+Z), `enterKey`, `isEditingText`, `wantsKeyNav`/`navSelect`, `count`, `exportLines` (in `formatMarkdown`/`formatHtml`), `serialize`/`restoreData` (persistence under the page key, field `tune`), `snapshot`/`restoreSnapshot` (delete-all undo), `clear`, `resetPage` (route change), `refresh`. Every call is try/catch wrapped.
- Previews: `style.setProperty(prop, value, 'important')` on the target; original inline values are kept in a WeakMap and restored on reset, clear, and toolbar close (an empty `style` attribute that was not there before is removed).
- Diffs per element: `{ selector, html, component, props: { prop: { from, to } }, texts: { node: { from, to } } }`. `from` is the computed value before the first change. A change that renders the same as `from` is dropped. `changedCount()` counts props + texts.
- Selection chrome: `.pp-tune-sel` carries corner handles, a name chip (`.pp-tune-tag`) and a live size pill (`.pp-tune-size`), placed by `placeChrome()`. Hover in design mode is a plain outline (`#pinpoint-root.pp-tune-on .pp-overlay`).

**Text editing (design mode, tune.js "text content"):**
- Double-click (or Enter on a selection) edits text in place: `startTextEdit()` makes the element `contenteditable="plaintext-only"` (whole element when it holds only text/`<br>`, node `-1`), or wraps only the text node under the caret in a temporary `span[data-pp-text-edit="wrap"]` (mixed content, node = index among direct text nodes) so child elements are never touched. Esc / click outside / Tab / Enter on one-line elements / tool switch commit (`endTextEdit()`); route change and clear discard.
- While editing, window-capture listeners (`onEditEvent`) stop key, pointer, click, paste and input events from reaching the page or Agimut's shortcuts, prevent link/button activation, paste plain text only. `inputFocused()` in content.js also returns true via hook `isEditingText`; hook `enterKey` starts editing before keyboard targeting's Enter.
- `item.texts['<node>'] = { from, to }` (visible text, whitespace collapsed, `<br>` = `\n`). `writeText()` changes the page's own text nodes in place (original nodes + values kept in `origText` for `revertText()`), `applyTexts()` re-applies on re-render only when the node shows `from` again. Snapshots, persistence (`sanitizeTexts`, 5000-char cap) and export (`- Text: "old" -> "new"` plus an "edit the copy in the source / i18n" line) include it. The Typography section starts with a `Text` row (`textRow()`) for elements with one text run.

**CSS isolation:** All styles use `#pinpoint-root` selector prefix. Max z-index (`2147483647 !important`) with `isolation: isolate` keeps UI above host page content.

**Hydration safety:** The UI tree stays detached until after React hydration, then mounts onto `document.body`. Disabled domains never mount.
