# Agimut

![Agimut](banner.png)

Annotate live pages. Copy the output. Paste it into Claude Code, Codex, or whatever agent you use.

Agimut is a Chrome extension for design review. It lets you pin comments on UI elements or text selections and export them as structured text with selectors, rendered HTML, quotes, and page context.

## Install

**Chrome Web Store:** [Agimut](https://chromewebstore.google.com/detail/kjkhilpfobeadgnhnoomknmblnccakmf)

**Manual install:**

1. Clone this repo
2. Open `chrome://extensions`
3. Enable **Developer mode**
4. Click **Load unpacked** and select the repo directory
5. Optional: enable **Allow access to file URLs** if you want to annotate local HTML files

The UI layer (`dist/agimut-ui.js`: [UI SDK](https://ui-sdk.dev/) web components and the Phosphor icon map) is a committed build, so a fresh clone loads as is. After changing anything in `src/`, rebuild with `npm install && npm run build` (Node 18+), then reload the extension. `content.js`, `tune.js` and `content.css` are not bundled: edit them and reload. `npm run check` syntax-checks every script.

## React Grab demo

The repository includes a small React page for testing React Grab alongside Agimut:

1. Load the extension using the manual install steps above
2. Start a local server from the `demo` directory: `python3 -m http.server 8000`
3. Open [http://127.0.0.1:8000/react-grab.html](http://127.0.0.1:8000/react-grab.html)
4. Hover an element and press **Cmd/Ctrl+C** to copy its React Grab context

The demo loads React, ReactDOM, and React Grab from their public CDNs. It is intentionally separate from Agimut so the two tools can be tested on the same page.


## Why

Instead of describing UI issues in words and hoping the agent finds the right element, you annotate it directly and the export bridges the gap between what you see in the browser and what the agent sees in your code.

Agimut is designed for AI-assisted workflows. Tools like Claude Code, Cursor, and Codex can read the structured output and immediately understand what you're pointing at. Each annotation gives them:

- **CSS selectors** that map directly to elements in your source code
- **Component localisation on every page** from landmarks, roles, labels, Web Components, test hooks, and meaningful classes
- **React / React Native component paths** as richer metadata when fiber data is available (Pressable, screens, etc.)
- **Rendered HTML with stable attributes** that work across any framework
- **Text previews or exact quotes** depending on whether you annotate an element or a text selection
- **Ancestor context** showing where the target sits in the page structure
- **Your comments** explaining what needs to change and why

## Popup controls

The popup lets you:

- enable or disable Agimut for the current site
- limit the extension to dev environments (`localhost`, `127.0.0.1`, `.local`)
- switch between dark and light theme
- choose the toolbar corner

## Export format

Feedback leads on the number line (no `Feedback:` label) so multi-agent previews show the human note first. A marker closes the note, then structural details. URL and viewport trail at the end so they don't dominate the preview.

```
1. Spacing between nav items is inconsistent, should be 16px
   - end of feedback -
   HTML: <li role="listitem" class="nav-item">
   Text: "Products"
   Component: React: ShopScreen > NavBar > NavItem
   Component context: navigation "Shop" > list > list item "Products"
   Selector: nav > ul > li:nth-of-type(2)
   Context: nav#site-nav > ul
   Near: h1 "Shop"

2. Make only this phrase more prominent
   - end of feedback -
   Target: text selection (partial quote inside an element)
   Important: Edit ONLY the quoted substring below. Do not restyle, replace, or rewrite the entire containing element unless the quote is the element's full text.
   Quote: "Start free for 14 days"
   Quote context: "...hero copy. [Start free for 14 days] then upgrade."
   Quote offsets: characters 12-34 of 58 in the containing element
   Containing HTML: <p class="hero-sub">
   Containing element: main > section > p
   Context: main > section.hero
   Near: h2 "Get started"
URL: https://example.com/page
Viewport: 680px Width (Mobile)
```

If a saved target no longer exists, Agimut keeps the comment as an orphan and exports it with `Status: Element not found`.

## How it works

1. Open the popup and enable Agimut for the current site
2. Click the floating Agimut button to open the toolbar
3. Hover elements or select text to target what you want to annotate
4. Add comments
5. Hit **A** to copy everything
6. Paste into your agent, ticket, or chat

Annotations persist per page and restore on reload. Hash-only changes keep the current page's annotations in place. Route changes swap to the annotation set for that page.

## Keyboard shortcuts

| Key | Action |
|---|---|
| **C** | Toggle comment mode |
| **T** | Toggle Tune (live style editing) |
| **A** | Copy all annotations |
| **Shift+A** | Copy all & clear |
| **XXX** | Delete all annotations |
| **Z** | Undo delete (5s window) |
| **Esc** | Close / exit comment mode |

### Sidebar and Tune

While Agimut is open it shows one sidebar: the inspector on top, all toolbar buttons pinned at the bottom. Drag it by its header (or the footer's empty area) and it snaps to the nearest left or right edge. The chevron collapses it to the toolbar row; the up arrow in the footer expands it again. Position and collapsed state are remembered.

Agimut opens with no tool active, so your cursor works normally until you pick a tool (and toggling any active tool off returns to normal cursor). **T** toggles Tune (design mode): clicking an element inspects it, double-clicking text edits it in place.

- **Spacing:** padding and margin (linked or per side), gap for flex and grid, with a box-model overlay while you edit
- **Size, layout, typography, appearance:** width/height/min/max, display, direction, align, justify, wrap, grid columns, font size/weight, line height, letter spacing, alignment, color, fill, radius, border, opacity, shadow
- **Controls:** drag a label to scrub, Arrow Up/Down to step (Shift x10, Alt x0.1), click the unit to switch px/rem/%
- **Undo:** Cmd/Ctrl+Z and Shift+Cmd/Ctrl+Z inside Tune. The orange dot resets one property; **Discard** in the changes row reverts every design change on the page in one undoable step
- **Tokens and utilities:** when a value matches a CSS custom property on `:root`/`html`/`body`, Tune suggests it (click to use it). Elements styled with Tailwind-like classes also get the matching utility (`p-4`, `gap-2`, `rounded-lg`, `text-sm`)

Previews are inline `!important` styles on the target only. They are removed when the toolbar closes and come back on open or reload. **A** copies them in the same prompt as notes and drawings:

```
Style changes (previewed live in the browser with Agimut Tune, not saved to source):
S1. <section aria-label="Cards" class="cards"
   Component: DOM: main > section.cards "Cards"
   Selector: section[aria-label="Cards"]
   Changes:
   - padding: 0px -> 16px  (token var(--space-4))
   - border-radius: 0px -> 12px  (token var(--radius-lg), utility rounded-xl)
Apply these style changes in the source code with the project's existing styling approach (design tokens, utility classes, CSS modules, or styled components). Prefer the suggested tokens or utilities. Do not add inline styles.
```

Test pages: `demo/tune-test.html` (tokens, flex, grid, utility classes) and `demo/tune-react.html` (React from a CDN).

### Keyboard navigation

Keyboard navigation is enabled by default. Toggle it in the in-page menu (click the sliders icon on the toolbar). When active in comment mode or Tune (Enter selects the element in Tune):

| Key | Action |
|---|---|
| **Arrow keys** | Move selection spatially (up/down/left/right) |
| **Shift+Up/Down** | Select parent or child element |
| **Tab / Shift+Tab** | Cycle through elements in DOM order |
| **Enter** | Annotate the selected element |

This lets you select a card container vs. the text inside it, which matters for precise design review.

## Current version (v1.7)

- deferred mount so Next.js / React hydration is not disturbed
- per-domain disable persists until re-enabled in the popup
- React / React Native fiber-aware targeting and Component export lines
- DOM-derived component localisation for pages without framework metadata
- text selection annotations
- per-page persistence with route-aware restore
- orphan handling when saved targets disappear
- floating annotation navigator
- site-level popup controls for enable/disable, dev-only mode, theme, and toolbar position

## License

MIT
