/* Agimut UI layer: UI SDK web components + Phosphor icons for the content
 * script. Built by `npm run build` into dist/agimut-ui.js (an IIFE), which
 * manifest.json loads before content.js and tune.js. Everything here lives
 * in the extension's isolated world; content.js / tune.js reach it through
 * `window.__agimutUI` (the page cannot see that global or the element APIs).
 */
import { polyfilled } from './ce-shim.js';
import '@ui-sdk/web/toolbar';
import '@ui-sdk/web/tooltip';
import '@ui-sdk/web/menu';
import '@ui-sdk/web/popover';
import '@ui-sdk/web/switch';
import '@ui-sdk/web/segmented-control';
import '@ui-sdk/web/number-input';
import '@ui-sdk/web/slider';
import '@ui-sdk/web/collapsible';
import '@ui-sdk/web/combobox';
import '@ui-sdk/web/color-picker';
import { icon, ICONS, DEFAULT_SIZE } from './icons.js';

const TAGS = [
  'ui-toolbar', 'ui-tooltip', 'ui-menu', 'ui-popover', 'ui-switch', 'ui-segmented-control',
  'ui-number-input', 'ui-slider', 'ui-collapsible', 'ui-combobox', 'ui-color-picker',
];

const api = {
  version: '0.1.0-beta.13',
  polyfilled,
  icon,
  icons: ICONS,
  iconSize: DEFAULT_SIZE,
  // CSS UI SDK would add to the page (see scripts/build.mjs `quiet-styles`).
  // Collected for debugging only; the equivalent rules live in content.css.
  styles: globalThis.__agimutUiStyles || {},
  ready: Promise.all(TAGS.map((t) => window.customElements.whenDefined(t))).then(() => true),
  defined: (tag) => !!window.customElements.get(tag),
};

try {
  Object.defineProperty(window, '__agimutUI', { configurable: true, value: Object.freeze(api) });
} catch (e) { /* content.js falls back to plain controls */ }
