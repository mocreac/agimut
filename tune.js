/* Agimut - Tune tool.
 *
 * Click any element and tweak its styles live in a compact inspector panel.
 * Previews are inline `!important` declarations on the target only; the
 * original inline values are kept and restored on reset, on exit of the
 * toolbar, and on clear. Every change is tracked as a per-element diff
 * (computed value before -> new value) and exported with notes and drawings.
 *
 * Loads after content.js (see manifest.json) and talks to it only through
 * window.__pinpointCore, which content.js defines in the shared isolated
 * world. Controls are UI SDK web components from dist/agimut-ui.js (loaded
 * first): collapsible sections, segmented controls, scrubbing through
 * number inputs, the opacity slider, comboboxes for the font and property
 * search, and a color picker popover on every color field. This file is not
 * bundled; the build only produces dist/agimut-ui.js.
 */
(function () {
  'use strict';

  var core = window.__pinpointCore;
  if (!core || core.tuneLoaded) return;
  core.tuneLoaded = true;

  var root = core.root;
  var SVG_NS = 'http://www.w3.org/2000/svg';

  /* ── state ─────────────────────────────────────────────── */
  var S = {
    on: false,          // Tune mode active (click targets elements)
    sel: null,          // selected element (primary: the panel shows its values)
    multi: [],          // further selected elements (Shift/Cmd/Ctrl+click, select matching)
    items: [],          // [{ el, selector, html, text, component, hint, cls, props: { prop: { from, to } }, orphaned }]
    wraps: [],          // [{ id, el, selector, children: [{ el, selector, html, origParent, origNext }], initial }]
    wrapSeq: 0,
    aspectLock: new WeakMap(), // node -> aspect ratio (w / h) when locked
    minMaxOpen: new WeakMap(), // node -> { 'min-width': bool, ... }
    undo: [],           // snapshots before each edit gesture
    redo: [],
    collapsed: {},      // section id -> collapsed
    linked: {},         // 'padding' / 'margin' -> bool for the current selection
    varsOpen: {},       // color field key -> variable list open
    fields: [],         // controls of the open panel
    boxMode: null,      // 'padding' | 'margin' | 'gap' | null
    lastHover: null,
    mouseX: -1,
    mouseY: -1,
    deepKey: false,
    editKey: '',
    editAt: 0,
  };

  // el -> { hadStyle, props: { prop: { v, p } } } - inline values before Tune touched them.
  var orig = new WeakMap();
  var persistTimer = null;
  var watchTimer = null;

  /* ── small helpers ─────────────────────────────────────── */
  function safe(fn, fallback) {
    try { return fn(); } catch (e) { return fallback; }
  }

  function round(n, d) {
    var m = Math.pow(10, d === undefined ? 3 : d);
    var r = Math.round(n * m) / m;
    return Object.is(r, -0) ? 0 : r;
  }

  // Round every decimal number inside a CSS value (12.3456px -> 12.35px).
  function roundCss(val) {
    return String(val == null ? '' : val).replace(/-?\d*\.\d+/g, function (m) {
      return String(round(parseFloat(m), 2));
    });
  }

  // Phosphor icons only, from the shared icon module (src/icons.js, exposed
  // by content.js as core.icon). 12px in field labels, 14px in controls.
  function ic(name, size) { return safe(function () { return core.icon(name, size); }, ''); }

  var IC = {
    close: ic('close', 14),
    reset: ic('reset', 14),
    chevron: ic('caret', 12),
    plus: ic('plus', 12),
    vars: ic('vars', 13),
    eyedropper: ic('eyedropper', 14),
    fontFamily: ic('fontFamily', 12),
    minus: ic('minus', 12),
    trash: ic('removeEl', 14),
    link: ic('link', 13),
    unlink: ic('unlink', 13),
    sides: ic('sides', 13),
    padX: ic('padX', 12),
    padY: ic('padY', 12),
    gap: ic('gap', 12),
    cols: ic('cols', 12),
    dist: ic('dist', 12),
    pin: ic('position', 12),
    opacity: ic('opacity', 12),
    radius: ic('radius', 12),
    fontSize: ic('fontSize', 12),
    weight: ic('weight', 12),
    leading: ic('leading', 12),
    tracking: ic('tracking', 12),
    strokeW: ic('strokeW', 12),
    shadow: ic('shadow', 12),
    flowBlock: ic('flowBlock', 14),
    flowRow: ic('flowRow', 14),
    flowCol: ic('flowCol', 14),
    flowWrap: ic('flowWrap', 14),
    flowGrid: ic('flowGrid', 14),
    stack: ic('rows', 14),
    rows: ic('rows', 12),
    search: ic('search', 14),
    check: ic('check', 12),
    alignStart: ic('align-left', 12),
    alignMid: ic('align-center-horizontal', 12),
    alignEnd: ic('align-right', 12),
    alignLeft: ic('alignLeft', 14),
    alignCenter: ic('alignCenter', 14),
    alignRight: ic('alignRight', 14),
    alignJustify: ic('alignJustify', 14),
    // Figma-style panel (Auto layout / Typography / Appearance / Fill / Stroke)
    plusH: ic('plus', 14),
    minusH: ic('minus', 14),
    dirCol: ic('flowCol', 14),
    dirRow: ic('flowRow', 14),
    dirWrap: ic('flowWrap', 14),
    dirGrid: ic('grid-four', 14),
    gapH: ic('arrows-in-line-horizontal', 14),
    gapV: ic('arrows-in-line-vertical', 14),
    more: ic('more', 14),
    sidesH: ic('sides', 14),
    padH: ic('padX', 14),
    padV: ic('padY', 14),
    padL: ic('arrow-line-left', 14),
    padT: ic('arrow-line-up', 14),
    padR: ic('arrow-line-right', 14),
    padB: ic('arrow-line-down', 14),
    rTL: ic('arrow-line-up-left', 14),
    rTR: ic('arrow-line-up-right', 14),
    rBL: ic('arrow-line-down-left', 14),
    rBR: ic('arrow-line-down-right', 14),
    eye: ic('eye', 14),
    eyeOff: ic('eye-slash', 14),
    drop: ic('drop', 14),
    checker: ic('checkerboard', 14),
    radiusL: ic('radius', 14),
    styles: ic('circles-four', 14),
    sliders: ic('settings', 14),
    weightL: ic('list', 14),
    leadingL: ic('leading', 14),
    trackingL: ic('tracking', 14),
    sizeL: ic('fontSize', 14),
    vTop: ic('align-top', 14),
    vMid: ic('align-center-vertical', 14),
    vBot: ic('align-bottom', 14),
    caretS: ic('caret', 12),
    checkS: ic('check', 14),
    shadowL: ic('shadow', 14),
    colsL: ic('cols', 14),
    rowsL: ic('rows', 14),
    ignoreLayout: ic('ignoreLayout', 14),
    angle: ic('angle', 14),
    wrapFrame: ic('wrapFrame', 14),
    unwrapFrame: ic('unwrapFrame', 14),
    alLeft: ic('align-left', 14),
    alCenterH: ic('dist', 14),
    alRight: ic('align-right', 14),
    alTop: ic('align-top', 14),
    alCenterV: ic('align-center-vertical', 14),
    alBottom: ic('align-bottom', 14),
  };

  function esc(t) {
    return String(t == null ? '' : t).replace(/[&<>"]/g, function (c) {
      return c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&quot;';
    });
  }

  function el(tag, cls, html) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (html != null) n.innerHTML = html;
    return n;
  }

  function cs(node) {
    return safe(function () { return getComputedStyle(node); }, null);
  }

  function rootFontSize() {
    var c = cs(document.documentElement);
    return (c && parseFloat(c.fontSize)) || 16;
  }

  /* ── computed reads ────────────────────────────────────── */
  // Shorthands we write as one property read back from their first longhand.
  var READ_AS = {
    'border-radius': 'border-top-left-radius',
    'border-width': 'border-top-width',
    'border-color': 'border-top-color',
    'border-style': 'border-top-style',
    'gap': 'row-gap',
  };

  function readComputed(node, prop) {
    var c = cs(node);
    if (!c) return '';
    return roundCss(c.getPropertyValue(READ_AS[prop] || prop).trim());
  }

  function parseLen(v) {
    var m = /^(-?\d*\.?\d+)([a-z%]*)$/i.exec(String(v).trim());
    return m ? { n: parseFloat(m[1]), u: m[2].toLowerCase() } : null;
  }

  function supports(prop, value) {
    return safe(function () { return CSS.supports(prop, value); }, true);
  }

  /* ── colors ────────────────────────────────────────────── */
  function hex2(n) { var h = Math.round(n).toString(16); return h.length < 2 ? '0' + h : h; }

  function parseColor(str) {
    var m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+%?))?\s*\)/i.exec(str || '');
    if (!m) return null;
    var a = m[4] === undefined ? 1 : (m[4].indexOf('%') !== -1 ? parseFloat(m[4]) / 100 : parseFloat(m[4]));
    return { r: +m[1], g: +m[2], b: +m[3], a: a };
  }

  function colorDisplay(str) {
    var c = parseColor(str);
    if (!c) return str || '';
    if (c.a === 0) return 'transparent';
    if (c.a >= 1) return '#' + hex2(c.r) + hex2(c.g) + hex2(c.b);
    return 'rgba(' + c.r + ', ' + c.g + ', ' + c.b + ', ' + round(c.a, 2) + ')';
  }

  /* ── probe (resolves tokens / typed values to px or rgb) ── */
  var probe = el('span', 'pp-tune-probe');
  probe.setAttribute('aria-hidden', 'true');
  root.appendChild(probe);

  function probeLength(value) {
    return safe(function () {
      probe.style.width = '';
      probe.style.width = value;
      if (!probe.style.width) return null;
      var px = parseFloat(getComputedStyle(probe).width);
      return isFinite(px) ? px : null;
    }, null);
  }

  function probeColor(value) {
    return safe(function () {
      probe.style.color = '';
      probe.style.color = value;
      if (!probe.style.color) return null;
      return colorDisplay(getComputedStyle(probe).color);
    }, null);
  }

  /* ── design tokens ─────────────────────────────────────── */
  // Custom properties declared on :root / html / body / :host in same-origin
  // sheets (cross-origin sheets throw and are skipped), resolved once per
  // Tune session through the probe.
  var tokens = null;
  var ROOT_SEL = /^(?::root|html|body|:host)(?![\w-])/;

  function scanTokens() {
    if (tokens) return tokens;
    tokens = { len: [], color: [], num: [] };
    var names = {};
    var seen = 0;
    function walk(rules, depth) {
      if (!rules || depth > 4) return;
      for (var i = 0; i < rules.length && seen < 6000; i++) {
        seen++;
        var r = rules[i];
        try {
          if (r.selectorText) {
            var parts = r.selectorText.split(',');
            var hit = parts.some(function (p) { return ROOT_SEL.test(p.trim()); });
            if (hit) {
              for (var j = 0; j < r.style.length; j++) {
                var n = r.style[j];
                if (n.indexOf('--') === 0) names[n] = 1;
              }
            }
          } else if (r.cssRules) {
            walk(r.cssRules, depth + 1);
          }
        } catch (e) { /* hostile rule */ }
      }
    }
    var sheets = safe(function () { return Array.prototype.slice.call(document.styleSheets); }, []);
    safe(function () { if (document.adoptedStyleSheets) sheets = sheets.concat(Array.prototype.slice.call(document.adoptedStyleSheets)); });
    sheets.forEach(function (sh) { try { walk(sh.cssRules, 0); } catch (e) { /* cross-origin */ } });
    [document.documentElement, document.body].forEach(function (n) {
      safe(function () {
        for (var j = 0; j < n.style.length; j++) if (n.style[j].indexOf('--') === 0) names[n.style[j]] = 1;
      });
    });
    var c = cs(document.body || document.documentElement);
    if (!c) return tokens;
    Object.keys(names).slice(0, 800).forEach(function (name) {
      if (name.indexOf('--pp-') === 0) return;
      var raw = c.getPropertyValue(name).trim();
      if (!raw || raw.length > 120) return;
      var chan = /^\d+(?:\.\d+)?\s+\d+(?:\.\d+)?%\s+\d+(?:\.\d+)?%(?:\s*\/\s*[\d.%]+)?$/.test(raw) ? 'hsl'
        : (/^\d{1,3}\s+\d{1,3}\s+\d{1,3}$/.test(raw) ? 'rgb' : '');
      if (chan) {
        // Channel triplets (shadcn style) are used as hsl(var(--x)) / rgb(var(--x)).
        var wrapped = chan + '(var(' + name + '))';
        var cc = probeColor(wrapped);
        if (cc) tokens.color.push({ name: name, v: cc, use: wrapped });
      } else if (/^(#|rgb|hsl|hwb|lab|lch|oklab|oklch|color\(|color-mix\(|light-dark\(|var\()/i.test(raw) || /^(white|black)$/i.test(raw)) {
        var col = probeColor(raw);
        if (col) tokens.color.push({ name: name, v: col });
      } else if (/^-?\d*\.?\d+$/.test(raw)) {
        tokens.num.push({ name: name, v: parseFloat(raw) });
      } else if (/\d/.test(raw) && /(px|rem|em|calc|clamp|min\(|max\()/.test(raw) && !/(%|vw|vh|vmin|vmax|dvh|svh)/.test(raw)) {
        var px = probeLength(raw);
        if (px !== null) tokens.len.push({ name: name, v: round(px, 2) });
      }
    });
    return tokens;
  }

  // Name hints so a 16px padding suggests --space-4, not --font-size-base.
  var TOKEN_NAME = {
    space: /space|spacing|gap|gutter|pad|margin|inset|^--(?:s|sp)-?\d/i,
    size: /size|width|height|container|^--w-|^--h-|space|spacing/i,
    radius: /radius|rounded|corner/i,
    fontSize: /font-size|text|fs-|type|^--size/i,
    leading: /leading|line/i,
    tracking: /tracking|letter/i,
    weight: /weight/i,
    opacity: /opacity|alpha/i,
    border: /border|stroke|width/i,
  };

  var PROP_KIND = {
    'padding-top': 'space', 'padding-right': 'space', 'padding-bottom': 'space', 'padding-left': 'space',
    'margin-top': 'space', 'margin-right': 'space', 'margin-bottom': 'space', 'margin-left': 'space',
    'gap': 'space', 'padding': 'space', 'margin': 'space',
    'padding-inline': 'space', 'padding-block': 'space', 'margin-inline': 'space', 'margin-block': 'space',
    'top': 'space', 'right': 'space', 'bottom': 'space', 'left': 'space',
    'width': 'size', 'height': 'size', 'min-width': 'size', 'max-width': 'size', 'min-height': 'size', 'max-height': 'size',
    'border-radius': 'radius', 'font-size': 'fontSize', 'line-height': 'leading', 'letter-spacing': 'tracking',
    'font-weight': 'weight', 'opacity': 'opacity', 'border-width': 'border',
  };

  var LONGHAND = { 'padding-inline': 'padding-left', 'padding-block': 'padding-top', 'margin-inline': 'margin-left', 'margin-block': 'margin-top', 'padding': 'padding-top', 'margin': 'margin-top' };

  var COLOR_PROPS = { 'color': /text|fg|foreground|ink|content|^--color/i, 'background-color': /bg|background|surface|fill|^--color/i, 'border-color': /border|stroke|line|outline|^--color/i };

  function valuePx(item, prop, value) {
    var p = parseLen(value);
    if (p && p.u === 'px') return p.n;
    if (p && p.u === 'rem') return p.n * rootFontSize();
    if (p && p.u === 'em' && item && item.el && item.el.isConnected) {
      var c = cs(item.el);
      return p.n * ((c && parseFloat(c.fontSize)) || 16);
    }
    if (p && p.n === 0 && !p.u) return 0;
    if (item && item.el && item.el.isConnected && !item.orphaned) {
      var live = parseLen(readComputed(item.el, LONGHAND[prop] || prop));
      if (live && live.u === 'px') return live.n;
    }
    return null;
  }

  function tokenHints(item, prop, value) {
    if (/var\(/.test(value)) return [];
    var t = scanTokens();
    var out = [];
    if (COLOR_PROPS[prop]) {
      var col = probeColor(value);
      if (!col) return [];
      var pref = COLOR_PROPS[prop];
      t.color.filter(function (k) { return k.v === col; })
        .sort(function (a, b) { return (pref.test(b.name) ? 1 : 0) - (pref.test(a.name) ? 1 : 0); })
        .slice(0, 2).forEach(function (k) { out.push(k.name); });
      return out;
    }
    var kind = PROP_KIND[prop];
    if (!kind) return [];
    var re = TOKEN_NAME[kind];
    var p = parseLen(value);
    if ((kind === 'leading' && p && !p.u) || kind === 'weight' || kind === 'opacity') {
      if (!p) return [];
      t.num.forEach(function (k) { if (Math.abs(k.v - p.n) < 0.001 && re.test(k.name) && out.length < 2) out.push(k.name); });
      return out;
    }
    var px = valuePx(item, prop, value);
    if (px === null) return [];
    t.len.forEach(function (k) { if (Math.abs(k.v - px) < 0.05 && re.test(k.name) && out.length < 2) out.push(k.name); });
    return out;
  }

  /* ── Tailwind-like utilities ───────────────────────────── */
  // Utility hints only for elements styled with utility classes (on the
  // element or its two nearest ancestors), so BEM / CSS-module pages get none.
  var TW_LIKE = /^(?:[a-z0-9-]+:)*-?(?:p[trblxy]?|m[trblxy]?|gap(?:-[xy])?|space-[xy]|w|h|min-[wh]|max-[wh]|size|rounded(?:-[a-z]+)?|text|font|leading|tracking|bg|border(?:-[a-z])?|shadow|opacity|flex|grid|items|justify|cols?|grid-cols)(?:-|$)/;

  function countUtilities(cls) {
    return String(cls || '').split(/\s+/).filter(function (c) { return c && TW_LIKE.test(c); }).length;
  }

  function nodeUsesUtilities(node) {
    for (var cur = node, d = 0; cur && cur.nodeType === 1 && d < 3; cur = cur.parentElement, d++) {
      if (countUtilities(typeof cur.className === 'string' ? cur.className : '') >= 2) return true;
    }
    return false;
  }

  function usesUtilities(item) { return !!item.tw; }

  var TW_SPACE_KEYS = [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 16, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 60, 64, 72, 80, 96];
  var TW_PREFIX = {
    'padding': 'p', 'padding-top': 'pt', 'padding-right': 'pr', 'padding-bottom': 'pb', 'padding-left': 'pl',
    'padding-inline': 'px', 'padding-block': 'py', 'margin-inline': 'mx', 'margin-block': 'my',
    'top': 'top', 'right': 'right', 'bottom': 'bottom', 'left': 'left',
    'margin': 'm', 'margin-top': 'mt', 'margin-right': 'mr', 'margin-bottom': 'mb', 'margin-left': 'ml',
    'gap': 'gap', 'width': 'w', 'height': 'h', 'min-width': 'min-w', 'max-width': 'max-w', 'min-height': 'min-h', 'max-height': 'max-h',
  };
  var TW_TEXT = { 12: 'xs', 14: 'sm', 16: 'base', 18: 'lg', 20: 'xl', 24: '2xl', 30: '3xl', 36: '4xl', 48: '5xl', 60: '6xl', 72: '7xl', 96: '8xl', 128: '9xl' };
  var TW_RADIUS = { 0: 'rounded-none', 2: 'rounded-sm', 4: 'rounded', 6: 'rounded-md', 8: 'rounded-lg', 12: 'rounded-xl', 16: 'rounded-2xl', 24: 'rounded-3xl' };
  var TW_WEIGHT = { 100: 'thin', 200: 'extralight', 300: 'light', 400: 'normal', 500: 'medium', 600: 'semibold', 700: 'bold', 800: 'extrabold', 900: 'black' };
  var TW_LEADING = { '1': 'none', '1.25': 'tight', '1.375': 'snug', '1.5': 'normal', '1.625': 'relaxed', '2': 'loose' };
  var TW_TRACKING = { '-0.05': 'tighter', '-0.025': 'tight', '0': 'normal', '0.025': 'wide', '0.05': 'wider', '0.1': 'widest' };
  var TW_KEYWORD = {
    'text-align': { left: 'text-left', center: 'text-center', right: 'text-right', justify: 'text-justify', start: 'text-start', end: 'text-end' },
    'flex-direction': { row: 'flex-row', column: 'flex-col', 'row-reverse': 'flex-row-reverse', 'column-reverse': 'flex-col-reverse' },
    'align-items': { 'flex-start': 'items-start', start: 'items-start', center: 'items-center', 'flex-end': 'items-end', end: 'items-end', stretch: 'items-stretch', baseline: 'items-baseline' },
    'justify-content': { 'flex-start': 'justify-start', start: 'justify-start', center: 'justify-center', 'flex-end': 'justify-end', end: 'justify-end', 'space-between': 'justify-between', 'space-around': 'justify-around', 'space-evenly': 'justify-evenly' },
    'flex-wrap': { wrap: 'flex-wrap', nowrap: 'flex-nowrap', 'wrap-reverse': 'flex-wrap-reverse' },
    'display': { block: 'block', 'inline-block': 'inline-block', inline: 'inline', flex: 'flex', 'inline-flex': 'inline-flex', grid: 'grid', 'inline-grid': 'inline-grid', none: 'hidden' },
  };
  var SHADOWS = {
    sm: '0 1px 2px 0 rgba(0, 0, 0, 0.05)',
    md: '0 4px 6px -1px rgba(0, 0, 0, 0.1), 0 2px 4px -2px rgba(0, 0, 0, 0.1)',
    lg: '0 10px 15px -3px rgba(0, 0, 0, 0.1), 0 4px 6px -4px rgba(0, 0, 0, 0.1)',
    xl: '0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 8px 10px -6px rgba(0, 0, 0, 0.1)',
  };

  function twArbitrary(prefix, value) { return prefix + '-[' + String(value).replace(/\s+/g, '_') + ']'; }

  function utilityHint(item, prop, value) {
    var v = String(value).trim();
    if (/var\(/.test(v)) return '';
    var kw = TW_KEYWORD[prop];
    if (kw) return kw[v] || '';
    var px;
    if (TW_PREFIX[prop]) {
      var pre = TW_PREFIX[prop];
      if (v === 'auto') return pre + '-auto';
      if (v === '100%') return pre + '-full';
      if (v === 'none' && /^max-/.test(prop)) return pre + '-none';
      if (/%$/.test(v)) return twArbitrary(pre, v);
      px = valuePx(item, prop, v);
      if (px === null) return '';
      var neg = px < 0 && /^m/.test(pre) ? '-' : '';
      var key = round(Math.abs(px) / rootFontSize() * 4, 3);
      if (Math.abs(px) === 1) return neg + pre + '-px';
      if (TW_SPACE_KEYS.indexOf(key) !== -1) return neg + pre + '-' + key;
      return twArbitrary(neg + pre, round(px, 2) + 'px');
    }
    if (prop === 'font-size') {
      px = valuePx(item, prop, v);
      if (px === null) return '';
      var k16 = round(px / rootFontSize() * 16, 2);
      return TW_TEXT[k16] ? 'text-' + TW_TEXT[k16] : twArbitrary('text', round(px, 2) + 'px');
    }
    if (prop === 'border-radius') {
      if (/^9{3,}|^50%$/.test(v)) return 'rounded-full';
      px = valuePx(item, prop, v);
      if (px === null) return '';
      if (px >= 9999) return 'rounded-full';
      var r16 = round(px / rootFontSize() * 16, 2);
      return TW_RADIUS[r16] || twArbitrary('rounded', round(px, 2) + 'px');
    }
    if (prop === 'font-weight') return TW_WEIGHT[v] ? 'font-' + TW_WEIGHT[v] : '';
    if (prop === 'line-height') {
      var lp = parseLen(v);
      if (lp && !lp.u) return TW_LEADING[String(lp.n)] ? 'leading-' + TW_LEADING[String(lp.n)] : twArbitrary('leading', lp.n);
      return lp ? twArbitrary('leading', v) : '';
    }
    if (prop === 'letter-spacing') {
      var tp = parseLen(v);
      if (tp && tp.u === 'em' && TW_TRACKING[String(tp.n)]) return 'tracking-' + TW_TRACKING[String(tp.n)];
      return tp ? twArbitrary('tracking', v) : '';
    }
    if (prop === 'border-width') {
      px = valuePx(item, prop, v);
      if (px === null) return '';
      return px === 1 ? 'border' : ([0, 2, 4, 8].indexOf(px) !== -1 ? 'border-' + px : twArbitrary('border', round(px, 2) + 'px'));
    }
    if (prop === 'opacity') {
      var o = Math.round(parseFloat(v) * 100);
      return isFinite(o) ? (o % 5 === 0 ? 'opacity-' + o : twArbitrary('opacity', v)) : '';
    }
    if (prop === 'grid-template-columns' || prop === 'grid-template-rows') {
      var m = /^repeat\((\d+),\s*minmax\(0,\s*1fr\)\)$/.exec(v);
      return m ? (prop === 'grid-template-columns' ? 'grid-cols-' : 'grid-rows-') + m[1] : '';
    }
    if (prop === 'box-shadow') {
      if (v === 'none') return 'shadow-none';
      for (var s in SHADOWS) if (SHADOWS[s] === v) return 'shadow-' + s;
      return '';
    }
    if (COLOR_PROPS[prop]) {
      var col = probeColor(v);
      if (!col || col === 'transparent') return col === 'transparent' ? ({ color: 'text', 'background-color': 'bg', 'border-color': 'border' })[prop] + '-transparent' : '';
      return twArbitrary(({ color: 'text', 'background-color': 'bg', 'border-color': 'border' })[prop], col.replace(/\s+/g, ''));
    }
    return '';
  }

  /* ── framework hints (attributes visible from any world) ── */
  function frameworkHint(node) {
    return safe(function () {
      var hint = '';
      // Vue / Svelte / Angular leave scope markers in the DOM even in production.
      for (var cur = node, depth = 0; cur && cur.nodeType === 1 && depth < 6 && !hint; cur = cur.parentElement, depth++) {
        var attrs = cur.attributes;
        for (var i = 0; i < attrs.length; i++) {
          var n = attrs[i].name;
          if (/^data-v-[0-9a-f]{6,}$/.test(n)) { hint = 'Vue (scoped style ' + n + ')'; break; }
          if (/^_ngcontent-/.test(n)) { hint = 'Angular (component styles ' + n + ')'; break; }
        }
        if (!hint && typeof cur.className === 'string') {
          var sv = /(?:^|\s)(svelte-[a-z0-9]+)/.exec(cur.className);
          if (sv) hint = 'Svelte (scoped class ' + sv[1] + ')';
        }
      }
      // Component names from framework expandos. They are only visible when
      // this script shares the page's JS world (tests / harness).
      var vue = node.__vueParentComponent;
      if (vue && vue.type) {
        var vn = vue.type.name || vue.type.__name || '';
        if (vn) hint = 'Vue: ' + vn;
      } else if (node.__vue__ && node.__vue__.$options) {
        var v2 = node.__vue__.$options.name || node.__vue__.$options._componentTag || '';
        if (v2) hint = 'Vue: ' + v2;
      }
      return hint;
    }, '');
  }

  function reactSource(node) {
    return safe(function () {
      for (var key in node) {
        if (key.indexOf('__reactFiber$') !== 0) continue;
        for (var f = node[key], d = 0; f && d < 20; f = f.return, d++) {
          var src = f._debugSource;
          if (src && src.fileName) {
            var file = String(src.fileName).split(/[\\/]/).slice(-3).join('/');
            return file + (src.lineNumber ? ':' + src.lineNumber : '');
          }
        }
      }
      return '';
    }, '');
  }

  /* ── preview: apply / revert inline !important ─────────── */
  function applyProp(node, prop, value) {
    safe(function () {
      var o = orig.get(node);
      if (!o) { o = { hadStyle: node.hasAttribute('style'), props: {} }; orig.set(node, o); }
      if (!Object.prototype.hasOwnProperty.call(o.props, prop)) {
        o.props[prop] = { v: node.style.getPropertyValue(prop), p: node.style.getPropertyPriority(prop) };
      }
      node.style.setProperty(prop, value, 'important');
    });
  }

  function revertProp(node, prop) {
    safe(function () {
      var o = orig.get(node);
      if (!o || !Object.prototype.hasOwnProperty.call(o.props, prop)) return;
      var r = o.props[prop];
      delete o.props[prop];
      node.style.removeProperty(prop);
      if (r.v) node.style.setProperty(prop, r.v, r.p);
      if (!Object.keys(o.props).length) {
        if (!o.hadStyle && node.getAttribute('style') === '') node.removeAttribute('style');
        orig.delete(node);
      }
    });
  }

  function itemFor(node) {
    for (var i = 0; i < S.items.length; i++) if (S.items[i].el === node) return S.items[i];
    return null;
  }

  function describe(node) {
    return {
      selector: safe(function () { return core.buildSelector(node); }, node.tagName.toLowerCase()),
      html: safe(function () { return core.getCleanTag(node); }, ''),
      text: safe(function () { return core.getTextPreview(node); }, ''),
      component: safe(function () { return core.getComponentExportLabel(node); }, ''),
      hint: frameworkHint(node),
      source: reactSource(node),
      cls: typeof node.className === 'string' ? node.className.slice(0, 600) : '',
      tw: safe(function () { return nodeUsesUtilities(node); }, false),
    };
  }

  function ensureItem(node) {
    var it = itemFor(node);
    if (it) return it;
    it = describe(node);
    it.el = node;
    it.props = {};
    it.texts = {};
    it.orphaned = false;
    S.items.push(it);
    return it;
  }

  function changedCount(it) { return it ? Object.keys(it.props).length + Object.keys(it.texts || {}).length : 0; }

  // Live value write. Records the computed value before the first change of a
  // property; drops the change again when the result equals the original.
  // Multi-select: a write on the primary selection goes to every selected
  // element (each keeps its own "from").
  function others(node) { return node === S.sel && !S.noFan ? S.multi.filter(function (n) { return n.isConnected; }) : []; }
  function allSel() { return S.sel ? [S.sel].concat(S.multi) : []; }

  function setValue(node, prop, value) {
    others(node).forEach(function (n) { setValue1(n, prop, value); });
    setValue1(node, prop, value);
  }

  function setValue1(node, prop, value) {
    var it = ensureItem(node);
    if (!it.props[prop]) it.props[prop] = { from: readComputed(node, prop), to: value };
    it.props[prop].to = value;
    applyProp(node, prop, value);
    // A border width only renders with a border style.
    if (prop === 'border-width' && parseFloat(value) > 0 && readComputed(node, 'border-style') === 'none') {
      setValue1(node, 'border-style', 'solid');
    }
    if (it.props[prop].from !== '' && readComputed(node, prop) === it.props[prop].from && !/var\(/.test(value)) {
      // Same rendered value as before: not a change.
      revertProp(node, prop);
      delete it.props[prop];
      if (prop === 'border-width' && it.props['border-style']) { revertProp(node, 'border-style'); delete it.props['border-style']; }
    }
    if (!changedCount(it)) dropItem(it);
  }

  function resetProp(node, prop) {
    others(node).forEach(function (n) { resetProp1(n, prop); });
    resetProp1(node, prop);
  }

  function resetProp1(node, prop) {
    var it = itemFor(node);
    if (!it || !it.props[prop]) return;
    revertProp(node, prop);
    delete it.props[prop];
    if (prop === 'border-width' && it.props['border-style']) { revertProp(node, 'border-style'); delete it.props['border-style']; }
    if (!changedCount(it)) dropItem(it);
  }

  function dropItem(it) {
    var i = S.items.indexOf(it);
    if (i !== -1) S.items.splice(i, 1);
  }

  function revertItem(it) {
    if (!it.el) return;
    Object.keys(it.props).forEach(function (p) { revertProp(it.el, p); });
    Object.keys(it.texts || {}).forEach(function (k) { revertText(it.el, +k, it.texts[k]); });
  }

  function wrapFor(node) {
    for (var i = 0; i < S.wraps.length; i++) if (S.wraps[i].el === node) return S.wraps[i];
    return null;
  }

  function applyWrap(w) {
    if (!w) return;
    if (!w.el) {
      w.el = document.createElement('div');
      w.el.setAttribute('data-pp-wrap', w.id);
    }
    w.children.forEach(function (c) {
      if (!c.el || !c.el.isConnected) {
        var found = safe(function () { return document.querySelector(c.selector); }, null);
        if (found && !core.isOurUI(found)) {
          c.el = found;
          if (!c.origParent) { c.origParent = found.parentNode; c.origNext = found.nextSibling; }
        }
      }
    });
    var kids = w.children.filter(function (c) { return c.el && c.el.isConnected && !w.el.contains(c.el); });
    if (!w.el.isConnected) {
      var first = w.children.filter(function (c) { return c.el && c.el.isConnected && c.el.parentNode; })[0];
      if (!first) return;
      first.el.parentNode.insertBefore(w.el, first.el);
    }
    kids.forEach(function (c) { w.el.appendChild(c.el); });
  }

  function revertWrap(w) {
    if (!w || !w.el || !w.el.isConnected) return;
    for (var i = w.children.length - 1; i >= 0; i--) {
      var c = w.children[i];
      if (!c.el || !c.origParent || !c.origParent.isConnected) continue;
      if (c.origNext && c.origNext.parentNode === c.origParent) c.origParent.insertBefore(c.el, c.origNext);
      else c.origParent.appendChild(c.el);
    }
    if (w.el.parentNode) w.el.parentNode.removeChild(w.el);
  }

  function applyWraps() { S.wraps.forEach(applyWrap); }
  function revertWraps() { for (var i = S.wraps.length - 1; i >= 0; i--) revertWrap(S.wraps[i]); }

  function revertAll() { S.items.forEach(revertItem); revertWraps(); }

  // Re-resolve an item's element (after reload / re-render) and (re)apply.
  function applyItem(it) {
    if (!it.el || !it.el.isConnected) {
      var found = safe(function () { return document.querySelector(it.selector); }, null);
      if (found && core.isOurUI(found)) found = null;
      it.el = found;
    }
    it.orphaned = !it.el;
    if (!it.el) return;
    ensureItemFonts(it);
    Object.keys(it.props).forEach(function (p) {
      var cur = safe(function () { return it.el.style.getPropertyValue(p); }, '');
      var pri = safe(function () { return it.el.style.getPropertyPriority(p); }, '');
      if (cur !== it.props[p].to || pri !== 'important') applyProp(it.el, p, it.props[p].to);
    });
    applyTexts(it);
  }

  function applyAll() { applyWraps(); S.items.forEach(applyItem); }

  /* ── text content ──────────────────────────────────────── */
  // Text changes live in item.texts: { '<node>': { from, to } }. node -1 is
  // the whole element (only text and <br> children, a <br> is '\n'); node
  // k >= 0 is the k-th direct text node of an element with mixed content,
  // so child elements are never touched. Writes keep the page's own text
  // nodes (frameworks hold references to them): values change in place and
  // the original node list + values are kept for revert.
  var origText = new WeakMap();   // el -> { nodes: [Node], vals: [string|null], pure: bool }
  var TE = null;                  // live inline edit, see startTextEdit
  var TEXT_MAX = 5000;

  function isPre(node) {
    var c = cs(node);
    return !!c && /^(pre|pre-wrap|pre-line|break-spaces)$/.test(c.whiteSpace);
  }

  function textNodesOf(node) {
    return Array.prototype.filter.call(node.childNodes, function (n) { return n.nodeType === 3; });
  }

  function isPureText(node) {
    return Array.prototype.every.call(node.childNodes, function (n) {
      return n.nodeType === 3 || n.nodeType === 8 || (n.nodeType === 1 && n.tagName === 'BR');
    });
  }

  // Visible text of a container: whitespace collapsed as rendered (unless
  // white-space keeps it), <br> as '\n'. `trim` trims each line (whole
  // elements); a text node inside mixed content keeps its edge spaces.
  function readContainer(node, pre, trim) {
    var out = '';
    var lastBr = false;
    Array.prototype.forEach.call(node.childNodes, function (n) {
      if (n.nodeType === 3) {
        out += pre ? n.nodeValue : n.nodeValue.replace(/[ \t\r\n\f]+/g, ' ');
        if (n.nodeValue.trim()) lastBr = false;
      } else if (n.nodeType === 1 && n.tagName === 'BR') {
        out += '\n';
        lastBr = true;
      } else if (n.nodeType === 1) {
        // Browsers may add a <div> / <span> while editing: read it as text.
        out += readContainer(n, pre, false);
        lastBr = false;
      }
    });
    if (!pre && trim) out = out.split('\n').map(function (l) { return l.replace(/^ +| +$/g, ''); }).join('\n');
    // A trailing <br> does not render a line of its own.
    if (lastBr) out = out.replace(/\n$/, '');
    return out;
  }

  function readText(node, k) {
    if (!node || !node.isConnected) return null;
    var pre = isPre(node);
    if (k >= 0) {
      var t = textNodesOf(node)[k];
      if (!t) return null;
      return pre ? t.nodeValue : t.nodeValue.replace(/[ \t\r\n\f]+/g, ' ');
    }
    return readContainer(node, pre, true);
  }

  function snapNodes(node) {
    var nodes = Array.prototype.slice.call(node.childNodes);
    return { nodes: nodes, vals: nodes.map(function (n) { return n.nodeType === 3 ? n.nodeValue : null; }), pure: isPureText(node) };
  }

  // Back to a snapshot: same node objects, same values.
  function restoreNodes(node, snap) {
    var now = node.childNodes;
    var same = now.length === snap.nodes.length && snap.nodes.every(function (n, i) { return now[i] === n; });
    if (!same && snap.pure) {
      while (node.firstChild) node.removeChild(node.firstChild);
      snap.nodes.forEach(function (n) { node.appendChild(n); });
    }
    snap.nodes.forEach(function (n, i) {
      if (snap.vals[i] !== null && n.parentNode === node && n.nodeValue !== snap.vals[i]) n.nodeValue = snap.vals[i];
    });
  }

  function writeText(node, k, value) {
    if (!node || !node.isConnected) return false;
    if (!origText.has(node)) origText.set(node, snapNodes(node));
    var pre = isPre(node);
    if (k >= 0) {
      var t = textNodesOf(node)[k];
      if (!t) return false;
      var v = pre ? value : value.replace(/\n/g, ' ');
      if (t.nodeValue !== v) t.nodeValue = v;
      return true;
    }
    var lines = String(value).split('\n');
    var texts = textNodesOf(node);
    var brs = Array.prototype.filter.call(node.childNodes, function (n) { return n.nodeType === 1; });
    if (pre || (lines.length === 1 && !brs.length)) {
      // One run: first text node holds it all, the others empty but kept.
      if (!texts.length) { texts = [document.createTextNode('')]; node.appendChild(texts[0]); }
      texts.forEach(function (t, i) { var nv = i ? '' : value; if (t.nodeValue !== nv) t.nodeValue = nv; });
      return true;
    }
    var seq = [];
    lines.forEach(function (l, i) {
      if (i) seq.push(brs.shift() || document.createElement('br'));
      var t = texts.shift() || document.createTextNode('');
      t.nodeValue = l;
      seq.push(t);
    });
    Array.prototype.slice.call(node.childNodes).forEach(function (n) { if (n.nodeType !== 8) node.removeChild(n); });
    seq.forEach(function (n) { node.appendChild(n); });
    return true;
  }

  // Undo a write, but only while the page still shows our text (a page that
  // changed the text itself keeps its own value).
  function revertText(node, k, change) {
    var snap = node && origText.get(node);
    if (!snap) return;
    if (change && readText(node, k) !== change.to) {
      if (!otherTexts(node, k)) origText.delete(node);
      return;
    }
    if (k >= 0 && !snap.pure) {
      var origNode = snap.nodes.filter(function (n) { return n.nodeType === 3; })[k];
      var i = snap.nodes.indexOf(origNode);
      if (origNode && origNode.parentNode === node) origNode.nodeValue = snap.vals[i];
    } else {
      restoreNodes(node, snap);
    }
    if (!otherTexts(node, k)) origText.delete(node);
  }

  function otherTexts(node, k) {
    var it = itemFor(node);
    return !!it && Object.keys(it.texts || {}).some(function (x) { return +x !== k; });
  }

  function applyTexts(it) {
    if (!it.texts || !it.el || it.removed) return;
    if (TE && TE.el === it.el) return;
    Object.keys(it.texts).forEach(function (key) {
      var k = +key;
      var c = it.texts[key];
      var now = readText(it.el, k);
      // Re-rendered with the original copy: apply again. Anything else is
      // the page's own new text and is left alone.
      if (now !== null && now !== c.to && now === c.from) writeText(it.el, k, c.to);
    });
  }

  function sameText(a, b) { return String(a) === String(b); }

  // Commit a text value for one node of an element (history is the caller's).
  function setText(node, k, value) {
    others(node).forEach(function (n) { setText1(n, k, value); });
    setText1(node, k, value);
  }

  function setText1(node, k, value) {
    value = String(value).slice(0, TEXT_MAX);
    var it = ensureItem(node);
    it.texts = it.texts || {};
    var key = String(k);
    var cur = it.texts[key];
    var from = cur ? cur.from : readText(node, k);
    if (from === null) { if (!changedCount(it)) dropItem(it); return; }
    if (sameText(value, from)) {
      if (cur) revertText(node, k, null);
      delete it.texts[key];
    } else {
      it.texts[key] = { from: from, to: value };
      writeText(node, k, value);
    }
    if (!changedCount(it)) dropItem(it);
  }

  function resetText(node, k) {
    others(node).forEach(function (n) { resetText1(n, k); });
    resetText1(node, k);
  }

  function resetText1(node, k) {
    var it = itemFor(node);
    if (!it || !it.texts || !it.texts[String(k)]) return;
    revertText(node, k, null);
    delete it.texts[String(k)];
    if (!changedCount(it)) dropItem(it);
  }

  function editableHost(node) {
    if (!node || node.nodeType !== 1 || core.isOurUI(node) || core.isSkippable(node)) return false;
    if (node.namespaceURI !== 'http://www.w3.org/1999/xhtml') return false;
    if (/^(SCRIPT|STYLE|NOSCRIPT|TEXTAREA|INPUT|SELECT|OPTION|TITLE|IFRAME)$/.test(node.tagName)) return false;
    // The page's own editors keep their own editing.
    if (node.isContentEditable) return false;
    return true;
  }

  function firstTextIn(node) {
    var w = safe(function () { return document.createTreeWalker(node, NodeFilter.SHOW_TEXT); }, null);
    for (var t = w && w.nextNode(); t; t = w.nextNode()) {
      if (t.nodeValue.trim() && editableHost(t.parentElement) && !core.isOurUI(t)) return t;
    }
    return null;
  }

  // The text a user means: the text node under the pointer (or the first one
  // inside the element), edited as its whole element when that element only
  // holds text, else as that single text node.
  function textTarget(hit, caret) {
    var t = caret && caret.node && caret.node.nodeType === 3 && caret.node.nodeValue.trim() ? caret.node : null;
    var offset = t ? caret.offset : -1;
    if (t && hit && !(hit.contains(t) || (t.parentElement && t.parentElement.contains(hit)))) t = null;
    if (!t && hit) { t = firstTextIn(hit); offset = -1; }
    if (!t) return null;
    var host = t.parentElement;
    if (!editableHost(host)) return null;
    return { el: host, node: isPureText(host) ? -1 : textNodesOf(host).indexOf(t), text: t, offset: offset };
  }

  // Text the panel row edits for a selected element: the whole element, or
  // its only non-blank text node.
  function panelTextNode(node) {
    if (!editableHost(node)) return null;
    if (isPureText(node)) return (node.textContent || '').trim() ? -1 : null;
    var idx = [];
    textNodesOf(node).forEach(function (t, i) { if (t.nodeValue.trim()) idx.push(i); });
    return idx.length === 1 ? idx[0] : null;
  }

  function caretAt(x, y) {
    return safe(function () {
      if (document.caretPositionFromPoint) {
        var p = document.caretPositionFromPoint(x, y);
        return p ? { node: p.offsetNode, offset: p.offset } : null;
      }
      var r = document.caretRangeFromPoint && document.caretRangeFromPoint(x, y);
      return r ? { node: r.startContainer, offset: r.startOffset } : null;
    }, null);
  }

  // Elements where Enter starts a new line; elsewhere Enter finishes editing
  // (Shift+Enter still breaks a line in a whole-element edit).
  var MULTILINE = /^(P|LI|DIV|BLOCKQUOTE|TD|TH|DD|DT|FIGCAPTION|PRE|ARTICLE|SECTION|ASIDE|ADDRESS|CAPTION|SUMMARY|DETAILS|FOOTER|HEADER|MAIN)$/;

  /* inline editing (double-click / Enter) */
  var EDIT_EVENTS = ['keydown', 'keyup', 'keypress', 'beforeinput', 'input', 'pointerdown', 'mousedown', 'pointerup', 'mouseup',
    'click', 'dblclick', 'auxclick', 'contextmenu', 'paste', 'drop', 'dragstart', 'focusout', 'compositionstart', 'compositionend'];

  function startTextEdit(target, x, y, selectAll) {
    if (!S.on || !target || !target.el || !target.el.isConnected) return false;
    endTextEdit();
    var e = target.el;
    if (S.sel !== e) select(e);
    // Text editing is single-element: the rest of a multi-selection drops.
    if (S.multi.length) { S.multi = []; renderPanel(); updateGeometry(); }
    var k = target.node;
    var host = e;
    var wrap = null;
    var t = target.text;
    if (k >= 0) {
      t = textNodesOf(e)[k];
      if (!t) return false;
      // Only this text node becomes editable: a transparent inline wrapper,
      // removed again on commit with the original node put back.
      wrap = document.createElement('span');
      wrap.setAttribute('data-pp-text-edit', 'wrap');
      e.insertBefore(wrap, t);
      wrap.appendChild(t);
      host = wrap;
    } else {
      host.setAttribute('data-pp-text-edit', 'el');
    }
    TE = {
      el: e, node: k, host: host, wrap: wrap, text: t, textVal: t ? t.nodeValue : '',
      snap: k >= 0 ? null : snapNodes(e),
      start: readText(e, k) || '',
      ce: host.getAttribute('contenteditable'),
      multiline: k < 0 && (isPre(e) || MULTILINE.test(e.tagName)),
    };
    host.setAttribute('contenteditable', 'plaintext-only');
    if (host.contentEditable !== 'plaintext-only') host.setAttribute('contenteditable', 'true');
    EDIT_EVENTS.forEach(function (n) { window.addEventListener(n, onEditEvent, true); });
    document.documentElement.classList.add('pp-tune-texting');
    selBox.classList.add('pp-tune-sel-editing');
    core.hideOverlay();
    S.lastHover = null;
    safe(function () { host.focus({ preventScroll: true }); });
    safe(function () {
      var sel = window.getSelection();
      var r = document.createRange();
      if (!selectAll && t && t.parentNode && target.offset >= 0 && host.contains(t)) {
        r.setStart(t, Math.min(target.offset, t.nodeValue.length));
        r.collapse(true);
      } else if (selectAll) {
        r.selectNodeContents(host);
      } else {
        r.selectNodeContents(host);
        r.collapse(false);
      }
      sel.removeAllRanges();
      sel.addRange(r);
    });
    updateGeometry();
    return true;
  }

  function editValue(t) {
    var pre = isPre(t.el);
    if (t.wrap) {
      var v = readContainer(t.wrap, pre, false);
      return pre ? v : v.replace(/\n/g, ' ');
    }
    return readContainer(t.el, pre, true);
  }

  // Esc, a click outside, Enter on a one-line element, a tool switch: the
  // text is kept (Figma). `discard` drops it (route change, clear).
  function endTextEdit(discard) {
    var t = TE;
    if (!t) return;
    TE = null;
    EDIT_EVENTS.forEach(function (n) { window.removeEventListener(n, onEditEvent, true); });
    var value = safe(function () { return editValue(t); }, t.start);
    var host = t.host;
    safe(function () {
      var sel = window.getSelection();
      if (sel && sel.rangeCount && host.contains(sel.anchorNode)) sel.removeAllRanges();
    });
    if (document.activeElement === host) safe(function () { host.blur(); });
    safe(function () {
      if (t.ce === null) host.removeAttribute('contenteditable'); else host.setAttribute('contenteditable', t.ce);
      host.removeAttribute('data-pp-text-edit');
      // Put the page's own nodes back exactly as they were, then write the
      // value through the same path as every other text change.
      if (t.wrap) {
        if (t.wrap.parentNode) {
          t.wrap.parentNode.insertBefore(t.text, t.wrap);
          t.wrap.parentNode.removeChild(t.wrap);
        }
        t.text.nodeValue = t.textVal;
      } else {
        restoreNodes(t.el, t.snap);
      }
    });
    document.documentElement.classList.remove('pp-tune-texting');
    selBox.classList.remove('pp-tune-sel-editing');
    if (!discard && t.el.isConnected && value !== t.start) {
      beginEdit();
      setText1(t.el, t.node, value);
      afterChange();
    } else {
      updateGeometry();
      refreshTextRow();
    }
  }

  function inEdit(n) { return !!(TE && n && n.nodeType && TE.host.contains(n)); }

  function onEditEvent(e) {
    if (!TE) return;
    var inside = inEdit(e.target);
    var type = e.type;
    if (type === 'focusout') {
      if (e.target === TE.host && !inEdit(e.relatedTarget)) {
        // Focus moved elsewhere (another field, another window): finish.
        setTimeout(function () { if (TE && document.activeElement !== TE.host) endTextEdit(); }, 0);
      }
      return;
    }
    if (type === 'pointerdown' || type === 'mousedown') {
      if (!inside) { endTextEdit(); return; }   // outside: commit, then the click selects as usual
      e.stopPropagation();
      return;
    }
    if (!inside) return;
    e.stopPropagation();
    e.stopImmediatePropagation();
    if (type === 'click' || type === 'auxclick' || type === 'dblclick') {
      // Links don't navigate, buttons don't submit.
      e.preventDefault();
      return;
    }
    if (type === 'dragstart' || type === 'drop') { e.preventDefault(); return; }
    if (type === 'paste') {
      e.preventDefault();
      var txt = safe(function () { return e.clipboardData.getData('text/plain'); }, '') || '';
      txt = txt.replace(/\r\n?/g, '\n');
      if (!TE.multiline && !isPre(TE.el)) txt = txt.replace(/\s*\n\s*/g, ' ');
      safe(function () { document.execCommand('insertText', false, txt); });
      return;
    }
    if (type === 'input') {
      updateGeometry();
      refreshTextRow(editValue(TE));
      return;
    }
    if (type !== 'keydown') return;
    var key = e.key;
    if (key === 'Escape') {
      e.preventDefault();
      endTextEdit();
      return;
    }
    if (key === 'Tab') {
      e.preventDefault();
      endTextEdit();
      return;
    }
    // Inside a button / summary, Space is the control's activation key and
    // never types: insert it ourselves.
    if (key === ' ' && !e.metaKey && !e.ctrlKey && !e.isComposing && TE.host.closest('button, summary')) {
      e.preventDefault();
      safe(function () { document.execCommand('insertText', false, ' '); });
      return;
    }
    if (key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      var lineBreak = !(e.metaKey || e.ctrlKey) && TE.node < 0 && (e.shiftKey || TE.multiline);
      if (lineBreak) safe(function () { document.execCommand('insertLineBreak'); });
      else endTextEdit();
    }
  }

  /* ── snapshots / history ───────────────────────────────── */
  function cloneItem(it) {
    var copy = {};
    Object.keys(it).forEach(function (k) { copy[k] = it[k]; });
    copy.props = {};
    Object.keys(it.props).forEach(function (p) { copy.props[p] = { from: it.props[p].from, to: it.props[p].to }; });
    copy.texts = {};
    Object.keys(it.texts || {}).forEach(function (k) { copy.texts[k] = { from: it.texts[k].from, to: it.texts[k].to }; });
    return copy;
  }

  function cloneWrap(w) {
    return {
      id: w.id,
      el: w.el,
      selector: w.selector,
      initial: w.initial ? { direction: w.initial.direction, gap: w.initial.gap, align: w.initial.align } : null,
      children: w.children.map(function (c) {
        return { el: c.el, selector: c.selector, html: c.html, origParent: c.origParent, origNext: c.origNext };
      }),
    };
  }

  function snapshot() { return { items: S.items.map(cloneItem), wraps: S.wraps.map(cloneWrap) }; }

  function snapKey(snap) {
    var items = Array.isArray(snap) ? snap : (snap && snap.items) || [];
    var wraps = Array.isArray(snap) ? [] : (snap && snap.wraps) || [];
    return JSON.stringify([
      items.map(function (it) { return [it.selector, it.props, it.texts || {}]; }),
      wraps.map(function (w) { return [w.id, w.children.map(function (c) { return c.selector; })]; }),
    ]);
  }

  function loadSnapshot(snap) {
    endTextEdit(true);
    revertAll();
    var items = Array.isArray(snap) ? snap : (snap && snap.items) || [];
    var wraps = Array.isArray(snap) ? [] : (snap && snap.wraps) || [];
    S.wraps = wraps.map(cloneWrap);
    S.items = items.map(cloneItem);
    if (core.isActive()) applyAll();
  }

  // One history entry per gesture: a scrub, a typed commit, or a run of
  // arrow presses on the same property.
  function beginEdit(key) {
    var now = Date.now();
    if (key && key === S.editKey && now - S.editAt < 900) { S.editAt = now; return; }
    S.editKey = key || '';
    S.editAt = now;
    S.undo.push(snapshot());
    if (S.undo.length > 100) S.undo.shift();
    S.redo = [];
  }

  function undoStep(redo) {
    var from = redo ? S.redo : S.undo;
    var to = redo ? S.undo : S.redo;
    if (!from.length) return false;
    to.push(snapshot());
    loadSnapshot(from.pop());
    S.editKey = '';
    afterChange(true);
    // Structure (auto layout on/off, direction, stroke kind) can change.
    if (S.sel) renderPanel();
    return true;
  }

  /* ── persistence / count ───────────────────────────────── */
  function persistSoon() {
    clearTimeout(persistTimer);
    persistTimer = setTimeout(function () { safe(core.persist); }, 250);
  }

  function serialize() {
    var list = S.items.filter(function (it) { return changedCount(it); }).map(function (it) {
      return {
        selector: it.selector, html: it.html, text: it.text, component: it.component,
        hint: it.hint, source: it.source, cls: it.cls, tw: !!it.tw, removed: !!it.removed, props: it.props,
        texts: it.texts && Object.keys(it.texts).length ? it.texts : undefined,
      };
    });
    var wraps = S.wraps.map(function (w) {
      return {
        id: w.id, selector: w.selector, initial: w.initial,
        children: w.children.map(function (c) { return { selector: c.selector, html: c.html }; }),
      };
    });
    return (list.length || wraps.length) ? { items: list, wraps: wraps.length ? wraps : undefined } : null;
  }

  function sanitizeTexts(raw) {
    var out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    Object.keys(raw).slice(0, 50).forEach(function (k) {
      var c = raw[k];
      if (!/^(?:-1|\d{1,3})$/.test(k) || !c || typeof c.from !== 'string' || typeof c.to !== 'string') return;
      if (c.from.length > TEXT_MAX || c.to.length > TEXT_MAX || c.from === c.to) return;
      out[k] = { from: c.from, to: c.to };
    });
    return out;
  }

  function sanitize(data) {
    var list = data && Array.isArray(data.items) ? data.items : [];
    return list.filter(function (it) { return it && typeof it.selector === 'string' && it.props && typeof it.props === 'object'; })
      .map(function (it) {
        var props = {};
        Object.keys(it.props).forEach(function (p) {
          var c = it.props[p];
          if (/^[a-z-]+$/.test(p) && c && typeof c.to === 'string' && c.to.length < 400) props[p] = { from: String(c.from || ''), to: c.to };
        });
        return {
          el: null, selector: it.selector, html: String(it.html || ''), text: String(it.text || ''),
          component: String(it.component || ''), hint: String(it.hint || ''), source: String(it.source || ''),
          cls: String(it.cls || ''), tw: !!it.tw, removed: !!it.removed, props: props, texts: sanitizeTexts(it.texts), orphaned: false,
        };
      })
      .filter(function (it) { return changedCount(it); });
  }

  function sanitizeWraps(data) {
    var list = data && Array.isArray(data.wraps) ? data.wraps : [];
    return list.filter(function (w) { return w && typeof w.id === 'string' && Array.isArray(w.children) && w.children.length; })
      .map(function (w) {
        return {
          id: String(w.id).slice(0, 24),
          el: null,
          selector: '[data-pp-wrap="' + String(w.id).slice(0, 24) + '"]',
          initial: w.initial && typeof w.initial === 'object' ? {
            direction: String(w.initial.direction || 'row'),
            gap: String(w.initial.gap || '0px'),
            align: String(w.initial.align || 'flex-start'),
          } : null,
          children: w.children.filter(function (c) { return c && typeof c.selector === 'string'; }).map(function (c) {
            return { el: null, selector: c.selector, html: String(c.html || ''), origParent: null, origNext: null };
          }),
        };
      })
      .filter(function (w) { return w.children.length > 0; });
  }

  function afterChange(skipDedupe) {
    if (!skipDedupe && S.undo.length && snapKey(S.undo[S.undo.length - 1]) === snapKey(snapshot())) {
      S.undo.pop();
      S.editKey = '';
    }
    if (S.sel && !S.sel.isConnected) deselect();
    updateFields();
    updateGeometry();
    persistSoon();
    safe(core.updateCount);
    syncWatch();
  }

  // Frameworks may re-render a node (new element) or rewrite its style
  // attribute. While previews exist, re-check them once a second.
  function syncWatch() {
    var need = core.isActive() && S.items.length > 0;
    if (need && !watchTimer) {
      watchTimer = setInterval(function () {
        if (!core.isActive() || !S.items.length) { syncWatch(); return; }
        if (scrub) return;
        var wasOrphan = S.items.map(function (it) { return it.orphaned; });
        applyAll();
        var changed = S.items.some(function (it, i) { return it.orphaned !== wasOrphan[i]; });
        if (changed && S.sel) updateGeometry();
      }, 1000);
    } else if (!need && watchTimer) {
      clearInterval(watchTimer);
      watchTimer = null;
    }
  }

  /* ── export ────────────────────────────────────────────── */
  var SIDES = ['top', 'right', 'bottom', 'left'];
  var LOGICAL = { 'padding-x': 'padding-inline', 'padding-y': 'padding-block', 'margin-x': 'margin-inline', 'margin-y': 'margin-block' };

  // Collapse four equal sides into the shorthand for a shorter prompt.
  function exportChanges(it) {
    if (it.removed) return [{ remove: true }];
    var props = {};
    Object.keys(it.props).forEach(function (p) { props[p] = it.props[p]; });
    var out = [];
    ['padding', 'margin'].forEach(function (g) {
      var all = SIDES.map(function (s) { return props[g + '-' + s]; });
      if (all.every(Boolean) &&
          all.every(function (c) { return c.to === all[0].to && c.from === all[0].from; })) {
        out.push({ prop: g, from: all[0].from, to: all[0].to });
        SIDES.forEach(function (s) { delete props[g + '-' + s]; });
      }
    });
    // Equal left/right or top/bottom pairs export as the logical shorthand.
    ['padding', 'margin'].forEach(function (g) {
      [['left', 'right', '-inline'], ['top', 'bottom', '-block']].forEach(function (pair) {
        var a = props[g + '-' + pair[0]], b = props[g + '-' + pair[1]];
        if (a && b && a.to === b.to && a.from === b.from) {
          out.push({ prop: g + pair[2], from: a.from, to: a.to });
          delete props[g + '-' + pair[0]];
          delete props[g + '-' + pair[1]];
        }
      });
    });
    Object.keys(props).forEach(function (p) { out.push({ prop: p, from: props[p].from, to: props[p].to }); });
    return out;
  }

  function prettyValue(prop, v) {
    if (COLOR_PROPS[prop]) return colorDisplay(v) || v;
    return roundCss(v);
  }

  // Tag + classes of an exported item (from its html), for grouping.
  function sigItem(it) {
    var m = /^<([a-z0-9-]+)/i.exec(it.html || '');
    return (m ? m[1].toLowerCase() : '') + '|' + String(it.cls || '').trim().split(/\s+/).sort().join(' ');
  }

  function exportLines() {
    var wrapEls = S.wraps.map(function (w) { return w.el; });
    var list = S.items.filter(function (it) {
      if (!changedCount(it)) return false;
      if (it.el && wrapEls.indexOf(it.el) !== -1) return false;
      if (/^\[data-pp-wrap=/.test(it.selector || '')) return false;
      return true;
    });
    if (!list.length && !S.wraps.length) return [];
    var lines = ['Design changes (previewed live in the browser with Agimut design mode, not saved to source):'];
    var anyText = false;
    var idx = 0;
    S.wraps.forEach(function (w) {
      idx++;
      var wit = w.el ? itemFor(w.el) : S.items.filter(function (it) { return it.selector === w.selector; })[0];
      var props = wit ? wit.props : {};
      var disp = (props.display && props.display.to) || 'flex';
      var dir = (props['flex-direction'] && props['flex-direction'].to) || (w.initial && w.initial.direction) || 'row';
      var gap = (props.gap && props.gap.to) || (w.initial && w.initial.gap) || '0px';
      var align = (props['align-items'] && props['align-items'].to) || (w.initial && w.initial.align) || 'flex-start';
      var names = w.children.map(function (c) { return c.selector; }).join(', ');
      var summary = (/grid/.test(disp) ? 'grid' : 'flex') + ' container: ' + dir + ', gap ' + gap + ', align ' + align.replace(/^flex-/, '');
      lines.push('S' + idx + '. Wrap ' + names + ' in a new ' + summary);
      lines.push('   Children:');
      w.children.forEach(function (c) { lines.push('   - ' + c.selector + (c.html ? '  ' + c.html : '')); });
      lines.push('   Changes:');
      lines.push('   - Wrap these elements in a new container (' + summary + ')');
      if (wit) {
        var skip = { display: 1, 'flex-direction': 1, gap: 1, 'align-items': 1 };
        exportChanges(wit).forEach(function (c) {
          if (c.remove || skip[c.prop]) return;
          lines.push('   - Wrapper ' + c.prop + ': ' + prettyValue(c.prop, c.to));
        });
      }
    });
    // Elements edited together (multi-select) with identical changes export
    // as one change on N elements, listing each selector.
    var groups = [], byKey = {};
    list.forEach(function (it) {
      var key = JSON.stringify([sigItem(it), it.removed, it.props, it.texts || {}]);
      if (byKey[key]) byKey[key].push(it);
      else { byKey[key] = [it]; groups.push(byKey[key]); }
    });
    groups.forEach(function (grp) {
      grp.sort(function (a, b) {
        if (!a.el || !b.el || a === b) return 0;
        var pos = a.el.compareDocumentPosition(b.el);
        return pos & 4 ? -1 : pos & 2 ? 1 : 0;
      });
    });
    groups.forEach(function (grp, i) {
      var it = grp[0];
      if (it.el && it.el.isConnected) {
        var fresh = describe(it.el);
        it.html = fresh.html || it.html;
        it.component = fresh.component || it.component;
        it.hint = fresh.hint || it.hint;
        it.source = fresh.source || it.source;
      }
      lines.push('S' + (idx + i + 1) + '. ' + (it.html || it.selector) + (grp.length > 1 ? '  (same change on ' + grp.length + ' elements)' : ''));
      if (it.component) lines.push('   Component: ' + it.component);
      if (it.source) lines.push('   Source: ' + it.source);
      if (it.hint) lines.push('   Framework: ' + it.hint);
      if (grp.length > 1) {
        lines.push('   Selectors:');
        grp.forEach(function (g) { lines.push('   - ' + g.selector + (g.orphaned ? '  (element not found)' : '')); });
      } else lines.push('   Selector: ' + it.selector);
      var textKeys = it.removed ? [] : Object.keys(it.texts || {});
      // A whole-element text change already names the old copy below.
      if (grp.length === 1 && it.text && !(it.texts || {})['-1']) lines.push('   Text: ' + safe(function () { return core.quoteExportValue(it.text); }, '"' + it.text + '"'));
      if (it.orphaned && grp.length === 1) lines.push('   Status: Element not found');
      lines.push(it.removed ? '   Change:' : '   Changes:');
      textKeys.forEach(function (k) {
        anyText = true;
        lines.push('   - Text' + (+k >= 0 ? ' (one text run inside this element; keep its child elements)' : '') + ': ' +
          quoteCopy(it.texts[k].from) + ' -> ' + quoteCopy(it.texts[k].to));
      });
      var util = usesUtilities(it);
      exportChanges(it).forEach(function (c) {
        if (c.remove) {
          lines.push('   - Remove this element from the markup (previewed live with display: none)');
          return;
        }
        var hints = [];
        if (c.prop === 'font-family' && GF.byName[firstFamily(c.to)]) {
          var ge = GF.byName[firstFamily(c.to)];
          hints.push('Google Font "' + ge[0] + '"' + (ge[2] ? ', ' + ge[2].replace('wght@', 'weights ') : '') + ' - load it with the project\'s font setup (next/font, <link>, or @import)');
        }
        tokenHints(it, c.prop, c.to).forEach(function (n) { hints.push('token var(' + n + ')'); });
        if (util) {
          var u = utilityHint(it, c.prop, c.to);
          if (u) hints.push('utility ' + u);
        }
        lines.push('   - ' + c.prop + ': ' + prettyValue(c.prop, c.from) + ' -> ' + prettyValue(c.prop, c.to) +
          (hints.length ? '  (' + hints.join(', ') + ')' : ''));
      });
    });
    lines.push('Apply these changes in the source code with the project\'s existing styling approach (design tokens, utility classes, CSS modules, or styled components). Prefer the suggested tokens or utilities. Do not add inline styles. Removed elements should be deleted from the markup or template, not hidden.');
    if (anyText) lines.push('Text changes: update the copy where it is defined in the source (the JSX/template, a content or CMS file, or the i18n/translation file when the text comes from a translation key; update every locale you can). Do not hardcode the new text inline or bypass the translation layer. "\\n" is a line break.');
    lines.push('');
    return lines;
  }

  function quoteCopy(s) {
    return '"' + String(s).replace(/^[ \t]+|[ \t]+$/g, '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n') + '"';
  }

  /* ── overlays: selection outline + box model ──────────── */
  var selBox = el('div', 'pp-tune-sel pp-hidden');
  var boxLayer = el('div', 'pp-tune-box pp-hidden');
  boxLayer.setAttribute('aria-hidden', 'true');
  selBox.setAttribute('aria-hidden', 'true');
  var handleLayer = el('div', 'pp-tune-handles pp-hidden');
  handleLayer.setAttribute('aria-hidden', 'true');
  root.appendChild(boxLayer);
  root.appendChild(selBox);
  root.appendChild(handleLayer);
  // Figma-style selection chrome: corner handles (visual only), the
  // element's name above and its live size below.
  ['nw', 'ne', 'sw', 'se'].forEach(function (c) { selBox.appendChild(el('span', 'pp-tune-handle pp-tune-handle-' + c)); });
  var selTag = el('div', 'pp-tune-tag');
  var selTagIcon = el('span', 'pp-tune-tag-icon', ic('text-t', 11));
  var selTagName = el('span', 'pp-tune-tag-name');
  selTag.appendChild(selTagIcon);
  selTag.appendChild(selTagName);
  var selSize = el('div', 'pp-tune-size');
  selBox.appendChild(selTag);
  selBox.appendChild(selSize);
  var selName = '';
  var selObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(function () {
    if (S.sel) requestAnimationFrame(updateGeometry);
  }) : null;

  function placeChrome(r) {
    var vh = window.innerHeight;
    selTagName.textContent = selName;
    selSize.textContent = Math.round(r.width) + ' \u00d7 ' + Math.round(r.height);
    // Above the box; inside its top edge when there is no room above.
    var tagTop = r.top >= 24 ? -21 : Math.min(Math.max(2, 2 - r.top), Math.max(2, r.height - 20));
    selTag.style.top = tagTop + 'px';
    // Below the box; inside its bottom edge near the viewport bottom.
    var below = vh - r.bottom >= 24;
    selSize.style.top = (below ? r.height + 5 : Math.max(2, Math.min(r.height, vh - r.top) - 21)) + 'px';
  }

  function place(n, l, t, w, h) {
    n.style.left = l + 'px';
    n.style.top = t + 'px';
    n.style.width = Math.max(0, w) + 'px';
    n.style.height = Math.max(0, h) + 'px';
  }

  function addRect(cls, l, t, w, h) {
    if (w < 0.5 || h < 0.5) return;
    var r = el('div', 'pp-tune-area ' + cls);
    place(r, l, t, w, h);
    boxLayer.appendChild(r);
  }

  function gapRects(node, c) {
    var isFlex = /flex/.test(c.display);
    var isGrid = /grid/.test(c.display);
    if (!isFlex && !isGrid) return;
    var kids = Array.prototype.filter.call(node.children, function (k) {
      var kc = cs(k);
      return kc && kc.display !== 'none' && kc.position !== 'absolute' && kc.position !== 'fixed';
    }).map(function (k) { return k.getBoundingClientRect(); });
    if (kids.length < 2) return;
    var pr = node.getBoundingClientRect();
    var col = isFlex && /column/.test(c.flexDirection);
    for (var i = 0; i < kids.length - 1; i++) {
      var a = kids[i], b = kids[i + 1];
      if (col || (isGrid && b.top >= a.bottom - 0.5)) {
        if (b.top > a.bottom + 0.5) addRect('pp-tune-area-gap', pr.left, a.bottom, pr.width, b.top - a.bottom);
      } else if (b.left > a.right + 0.5) {
        addRect('pp-tune-area-gap', a.right, Math.min(a.top, b.top), b.left - a.right, Math.max(a.bottom, b.bottom) - Math.min(a.top, b.top));
      }
    }
  }

  // Outlines for the further selected elements (same frame, no chips).
  var extraBoxes = [];
  function placeExtras() {
    var list = S.sel && S.sel.isConnected && !TE ? S.multi.filter(function (n) { return n.isConnected; }) : [];
    while (extraBoxes.length < list.length) {
      var b = el('div', 'pp-tune-sel pp-tune-sel-extra pp-hidden');
      b.setAttribute('aria-hidden', 'true');
      root.appendChild(b);
      extraBoxes.push(b);
    }
    extraBoxes.forEach(function (b, i) {
      var n = list[i];
      if (!n) { b.classList.add('pp-hidden'); return; }
      var r = n.getBoundingClientRect();
      place(b, r.left, r.top, r.width, r.height);
      b.classList.remove('pp-hidden');
    });
  }

  function updateGeometry() {
    placeExtras();
    var node = S.sel;
    if (!node || !node.isConnected) {
      selBox.classList.add('pp-hidden');
      boxLayer.classList.add('pp-hidden');
      handleLayer.classList.add('pp-hidden');
      handleLayer.innerHTML = '';
      return;
    }
    var r = node.getBoundingClientRect();
    place(selBox, r.left, r.top, r.width, r.height);
    placeChrome(r);
    selBox.classList.toggle('pp-tune-sel-multi', S.multi.length > 0);
    selBox.classList.remove('pp-hidden');
    updateHandles();
    boxLayer.innerHTML = '';
    var mode = S.boxMode;
    var c = cs(node);
    if (!mode || !c) { boxLayer.classList.add('pp-hidden'); return; }
    var pt = parseFloat(c.paddingTop) || 0, pr = parseFloat(c.paddingRight) || 0;
    var pb = parseFloat(c.paddingBottom) || 0, pl = parseFloat(c.paddingLeft) || 0;
    var bt = parseFloat(c.borderTopWidth) || 0, br = parseFloat(c.borderRightWidth) || 0;
    var bb = parseFloat(c.borderBottomWidth) || 0, bl = parseFloat(c.borderLeftWidth) || 0;
    var mt = parseFloat(c.marginTop) || 0, mr = parseFloat(c.marginRight) || 0;
    var mb = parseFloat(c.marginBottom) || 0, ml = parseFloat(c.marginLeft) || 0;
    if (mode === 'padding' || mode === 'spacing') {
      var il = r.left + bl, it = r.top + bt, iw = r.width - bl - br, ih = r.height - bt - bb;
      addRect('pp-tune-area-pad', il, it, iw, pt);
      addRect('pp-tune-area-pad', il, it + ih - pb, iw, pb);
      addRect('pp-tune-area-pad', il, it + pt, pl, ih - pt - pb);
      addRect('pp-tune-area-pad', il + iw - pr, it + pt, pr, ih - pt - pb);
    }
    if (mode === 'margin' || mode === 'spacing') {
      if (mt > 0) addRect('pp-tune-area-margin', r.left - Math.max(0, ml), r.top - mt, r.width + Math.max(0, ml) + Math.max(0, mr), mt);
      if (mb > 0) addRect('pp-tune-area-margin', r.left - Math.max(0, ml), r.bottom, r.width + Math.max(0, ml) + Math.max(0, mr), mb);
      if (ml > 0) addRect('pp-tune-area-margin', r.left - ml, r.top, ml, r.height);
      if (mr > 0) addRect('pp-tune-area-margin', r.right, r.top, mr, r.height);
    }
    if (mode === 'gap' || mode === 'spacing') gapRects(node, c);
    boxLayer.classList.toggle('pp-hidden', !boxLayer.firstChild);
  }

  /* ── canvas spacing handles (gap + padding) ────────────── */
  var canvasDrag = null;

  function startCanvasDrag(e, opts) {
    e.stopPropagation();
    e.preventDefault();
    var c = cs(opts.target);
    var startVal = Math.round(parseFloat(c && c[opts.csProp]) || 0);
    canvasDrag = {
      kind: opts.kind,
      id: opts.id,
      target: opts.target,
      prop: opts.prop,
      axis: opts.axis,
      sign: opts.sign || 1,
      startX: e.clientX,
      startY: e.clientY,
      startVal: startVal,
      val: startVal,
    };
    beginEdit('canvas-' + opts.kind + '-' + opts.prop);
    document.documentElement.classList.add(opts.axis === 'h' ? 'pp-tune-drag-h' : 'pp-tune-drag-v');
    updateHandles();
    window.addEventListener('pointermove', onCanvasMove, true);
    window.addEventListener('pointerup', endCanvasDrag, true);
    window.addEventListener('pointercancel', endCanvasDrag, true);
  }

  function onCanvasMove(e) {
    if (!canvasDrag) return;
    e.preventDefault();
    var delta = (canvasDrag.axis === 'h' ? e.clientX - canvasDrag.startX : e.clientY - canvasDrag.startY) * canvasDrag.sign;
    var next = Math.max(0, canvasDrag.startVal + delta);
    if (e.shiftKey) next = Math.round(next / 8) * 8;
    else if (e.altKey) next = Math.round(next);
    else next = Math.round(next);
    if (next === canvasDrag.val) return;
    canvasDrag.val = next;
    S.noFan = true;
    try {
      // If dragging main gap on a space-between container, switch back to packed.
      if (canvasDrag.kind === 'gap' && canvasDrag.target === S.sel && isDistributed()) {
        setValue1(canvasDrag.target, 'justify-content', packMem.get(canvasDrag.target) || 'flex-start');
      }
      setValue1(canvasDrag.target, canvasDrag.prop, next + 'px');
    } finally { S.noFan = false; }
    updateFields();
    updateGeometry();
  }

  function endCanvasDrag() {
    if (!canvasDrag) return;
    var d = canvasDrag;
    canvasDrag = null;
    document.documentElement.classList.remove('pp-tune-drag-h', 'pp-tune-drag-v');
    window.removeEventListener('pointermove', onCanvasMove, true);
    window.removeEventListener('pointerup', endCanvasDrag, true);
    window.removeEventListener('pointercancel', endCanvasDrag, true);
    afterChange();
    if (d.target === S.sel) updateFields();
  }

  function addHandleStrip(opts) {
    var l = opts.l, t = opts.t, w = opts.w, h = opts.h;
    var minHit = 8;
    if (opts.axis === 'h' && w < minHit) { l -= (minHit - w) / 2; w = minHit; }
    if (opts.axis === 'v' && h < minHit) { t -= (minHit - h) / 2; h = minHit; }
    if (w < 2 || h < 2) return;
    var active = canvasDrag && canvasDrag.id === opts.id;
    var d = el('div', 'pp-tune-hstrip pp-tune-h' + opts.kind + ' pp-tune-h' + opts.axis +
      (opts.thin ? ' pp-tune-hthin' : '') + (active ? ' pp-tune-hactive' : ''));
    place(d, l, t, w, h);
    d.innerHTML = '<span class="pp-tune-hbar"></span><span class="pp-tune-hval">' + Math.round(opts.val) + '</span>';
    d.addEventListener('pointerdown', function (e) {
      if (e.button !== 0) return;
      startCanvasDrag(e, opts);
    });
    handleLayer.appendChild(d);
  }

  function updateHandles() {
    handleLayer.innerHTML = '';
    var node = S.sel;
    if (!S.on || !node || !node.isConnected || TE || S.multi.length) {
      handleLayer.classList.add('pp-hidden');
      return;
    }
    var c = cs(node);
    if (!c) { handleLayer.classList.add('pp-hidden'); return; }
    var isLayout = function (sc) { return sc && (/flex/.test(sc.display) || /grid/.test(sc.display)); };

    // 1. Gap handles: on selected flex/grid container, or on its flex/grid parent.
    var gapHost = null, gapC = null;
    if (isLayout(c)) { gapHost = node; gapC = c; }
    else if (node.parentElement && !core.isOurUI(node.parentElement)) {
      var pc = cs(node.parentElement);
      if (isLayout(pc)) { gapHost = node.parentElement; gapC = pc; }
    }
    if (gapHost && gapC) {
      var isFlex = /flex/.test(gapC.display);
      var isGrid = /grid/.test(gapC.display);
      var isWrap = isFlex && /wrap/.test(gapC.flexWrap) && gapC.flexWrap !== 'nowrap';
      var isCol = isFlex && /column/.test(gapC.flexDirection);
      var kids = Array.prototype.filter.call(gapHost.children, function (k) {
        var kc = cs(k);
        return kc && kc.display !== 'none' && kc.position !== 'absolute' && kc.position !== 'fixed';
      }).map(function (k) { return k.getBoundingClientRect(); });
      if (kids.length >= 2) {
        var pr = gapHost.getBoundingClientRect();
        var colGapVal = parseFloat(gapC.columnGap) || 0;
        var rowGapVal = parseFloat(gapC.rowGap) || 0;
        for (var i = 0; i < kids.length - 1; i++) {
          var a = kids[i], b = kids[i + 1];
          if (isCol || ((isGrid || isWrap) && b.top >= a.bottom - 1)) {
            var vSpan = b.top - a.bottom;
            if (vSpan >= 0) {
              var vProp = (isGrid || isWrap) ? 'row-gap' : 'gap';
              var vLeft = Math.min(a.left, b.left);
              var vWidth = Math.max(a.right, b.right) - vLeft;
              addHandleStrip({
                kind: 'gap', id: 'gap-v-' + i, target: gapHost, prop: vProp, csProp: 'rowGap',
                axis: 'v', sign: 1, val: rowGapVal, thin: vSpan < 4,
                l: Math.max(pr.left, vLeft), t: a.bottom, w: Math.min(pr.width, vWidth), h: vSpan,
              });
            }
          } else if (b.left >= a.right - 1) {
            var hSpan = b.left - a.right;
            var hProp = (isGrid || isWrap) ? 'column-gap' : 'gap';
            var hTop = Math.min(a.top, b.top);
            var hHeight = Math.max(a.bottom, b.bottom) - hTop;
            addHandleStrip({
              kind: 'gap', id: 'gap-h-' + i, target: gapHost, prop: hProp, csProp: 'columnGap',
              axis: 'h', sign: 1, val: colGapVal, thin: hSpan < 4,
              l: a.right, t: Math.max(pr.top, hTop), w: hSpan, h: Math.min(pr.height, hHeight),
            });
          }
        }
      }
    }

    // 2. Padding handles on the selected container's edges.
    var r = node.getBoundingClientRect();
    var pt = parseFloat(c.paddingTop) || 0, prp = parseFloat(c.paddingRight) || 0;
    var pb = parseFloat(c.paddingBottom) || 0, pl = parseFloat(c.paddingLeft) || 0;
    var bt = parseFloat(c.borderTopWidth) || 0, br = parseFloat(c.borderRightWidth) || 0;
    var bb = parseFloat(c.borderBottomWidth) || 0, bl = parseFloat(c.borderLeftWidth) || 0;
    var showPad = isLayout(c) || pt > 0 || prp > 0 || pb > 0 || pl > 0;
    if (showPad && r.width >= 36 && r.height >= 24) {
      var il = r.left + bl, it = r.top + bt, iw = r.width - bl - br, ih = r.height - bt - bb;
      if (pt > 0 || isLayout(c)) addHandleStrip({
        kind: 'pad', id: 'pad-top', target: node, prop: 'padding-top', csProp: 'paddingTop',
        axis: 'v', sign: 1, val: pt, thin: pt < 4, l: il + pl, t: it, w: Math.max(12, iw - pl - prp), h: pt,
      });
      if (pb > 0 || isLayout(c)) addHandleStrip({
        kind: 'pad', id: 'pad-bottom', target: node, prop: 'padding-bottom', csProp: 'paddingBottom',
        axis: 'v', sign: -1, val: pb, thin: pb < 4, l: il + pl, t: it + ih - pb, w: Math.max(12, iw - pl - prp), h: pb,
      });
      if (pl > 0 || isLayout(c)) addHandleStrip({
        kind: 'pad', id: 'pad-left', target: node, prop: 'padding-left', csProp: 'paddingLeft',
        axis: 'h', sign: 1, val: pl, thin: pl < 4, l: il, t: it + pt, w: pl, h: Math.max(12, ih - pt - pb),
      });
      if (prp > 0 || isLayout(c)) addHandleStrip({
        kind: 'pad', id: 'pad-right', target: node, prop: 'padding-right', csProp: 'paddingRight',
        axis: 'h', sign: -1, val: prp, thin: prp < 4, l: il + iw - prp, t: it + pt, w: prp, h: Math.max(12, ih - pt - pb),
      });
    }
    handleLayer.classList.toggle('pp-hidden', !handleLayer.firstChild);
  }

  /* ── panel (lives in the sidebar body) ────────────────── */
  // content.js owns the sidebar shell; Tune fills its header (title, path,
  // actions) and body (inspector sections or the empty state).
  var SIDE = core.side;
  var panel = el('div', 'pp-tune-panel pp-hidden');
  panel.setAttribute('aria-label', 'Design mode');
  var body = panel;
  var titleEl = SIDE.title;
  function headBtn(icon, tip, keys) {
    var b = el('button', 'pp-side-hbtn pp-tune-hbtn', icon);
    b.type = 'button';
    b.setAttribute('data-tip', tip);
    if (keys) b.setAttribute('data-keys', keys);
    b.setAttribute('aria-label', tip);
    b.classList.add('pp-hidden');
    SIDE.actions.appendChild(b);
    return b;
  }
  // Undo is Cmd/Ctrl+Z, parent is Alt+Up or a click on the path; the header
  // keeps one button: remove element.
  var IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);
  var MOD = IS_MAC ? '\u2318' : 'Ctrl+';
  var ALT = /Mac|iPhone|iPad/.test(navigator.platform) ? '\u2325' : 'Alt+';
  var btnWrap = headBtn(IC.wrapFrame, 'Wrap in auto layout', MOD + ALT + 'G');
  var btnMatch = headBtn(ic('selectMatching', 14), 'Select matching', MOD + ALT + 'A');
  var btnRemove = headBtn(IC.trash, 'Remove element', 'Del');

  // Figma-style layer path breadcrumb, pinned directly under the sidebar header.
  var crumbsEl = el('nav', 'pp-tune-crumbs pp-hidden');
  crumbsEl.setAttribute('aria-label', 'Layer path');
  crumbsEl.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
  crumbsEl.addEventListener('mousedown', function (e) { e.stopPropagation(); });
  SIDE.head.parentNode.insertBefore(crumbsEl, SIDE.body);

  function cleanFirstClass(node) {
    var cl = classesOf(node);
    for (var i = 0; i < cl.length; i++) {
      var c = cl[i];
      if (!/^(css-|sc-|jsx-|emotion-|_|[a-z]{1,3}-[a-f0-9]{5,})/i.test(c) && c.length <= 28) return c;
    }
    return '';
  }

  function crumbLabel(node) {
    if (!node || !node.tagName) return '';
    var aria = node.getAttribute && node.getAttribute('aria-label');
    if (aria && aria.trim()) {
      var t = aria.trim();
      return t.length > 18 ? t.slice(0, 17) + '\u2026' : t;
    }
    var tag = node.tagName.toLowerCase();
    var cls = cleanFirstClass(node);
    if (cls) return tag + '.' + cls;
    var role = node.getAttribute && node.getAttribute('role');
    if (role && role.trim()) return tag + '[' + role.trim() + ']';
    return tag;
  }

  function ancestorChain(node) {
    var list = [];
    var cur = node;
    while (cur && !core.isSkippable(cur)) {
      list.unshift(cur);
      cur = meaningfulParent(cur);
    }
    return list;
  }

  function renderCrumbs() {
    crumbsEl.innerHTML = '';
    if (!S.on || !S.sel || !S.sel.isConnected) {
      crumbsEl.classList.add('pp-hidden');
      return;
    }
    var chain = ancestorChain(S.sel);
    if (!chain.length) {
      crumbsEl.classList.add('pp-hidden');
      return;
    }
    crumbsEl.classList.remove('pp-hidden');
    var shown = chain;
    var hidden = [];
    var totalLen = chain.reduce(function (sum, n) { return sum + crumbLabel(n).length; }, 0);
    if (chain.length > 4 || (chain.length === 4 && totalLen > 36)) {
      hidden = chain.slice(1, chain.length - 2);
      shown = [chain[0], null, chain[chain.length - 2], chain[chain.length - 1]];
    }
    var chev = ic('caret-right', 10);
    shown.forEach(function (node, idx) {
      if (idx > 0) {
        var sep = el('span', 'pp-tune-crumb-sep', chev);
        sep.setAttribute('aria-hidden', 'true');
        crumbsEl.appendChild(sep);
      }
      if (!node) {
        var ell = el('button', 'pp-tune-crumb pp-tune-crumb-more');
        ell.type = 'button';
        ell.textContent = '\u2026';
        ell.title = hidden.map(crumbLabel).join(' \u203a ');
        ell.setAttribute('aria-label', 'Show ' + hidden.length + ' hidden ancestors');
        ell.addEventListener('click', function (e) {
          e.stopPropagation();
          popMenu(ell, hidden.map(function (h) {
            return { value: h, label: crumbLabel(h) };
          }), function (picked) { select(picked); }, { label: 'Parent layers' });
        });
        crumbsEl.appendChild(ell);
        return;
      }
      var isLast = idx === shown.length - 1;
      var btnC = el('button', 'pp-tune-crumb' + (isLast ? ' pp-tune-crumb-cur' : ''));
      btnC.type = 'button';
      var lbl = crumbLabel(node);
      btnC.textContent = lbl;
      btnC.title = lbl;
      if (isLast) btnC.setAttribute('aria-current', 'location');
      if (!isLast) {
        btnC.addEventListener('pointerenter', function () {
          if (node.isConnected && core.isHoverHighlightable(node)) core.hoverEl(node);
        });
        btnC.addEventListener('pointerleave', function () { core.hideOverlay(); });
      }
      btnC.addEventListener('click', function (e) {
        e.stopPropagation();
        core.hideOverlay();
        select(node);
      });
      crumbsEl.appendChild(btnC);
    });
  }

  SIDE.body.appendChild(panel);
  var shadowList = el('datalist');
  shadowList.id = 'pp-tune-shadows';
  ['none'].concat(Object.keys(SHADOWS).map(function (k) { return SHADOWS[k]; })).forEach(function (v) {
    var o = document.createElement('option');
    o.value = v;
    shadowList.appendChild(o);
  });
  root.appendChild(shadowList);

  function setHead() {
    SIDE.el.classList.toggle('pp-side-paused', !S.on);
    var on = !!S.sel;
    var isWrap = on && !S.multi.length && !!wrapFor(S.sel);
    btnWrap.classList.toggle('pp-hidden', !on);
    btnWrap.innerHTML = isWrap ? IC.unwrapFrame : IC.wrapFrame;
    btnWrap.setAttribute('data-tip', isWrap ? 'Remove auto layout wrapper' : 'Wrap in auto layout');
    btnWrap.setAttribute('aria-label', isWrap ? 'Remove auto layout wrapper' : 'Wrap in auto layout');
    btnRemove.classList.toggle('pp-hidden', !on);
    btnMatch.classList.toggle('pp-hidden', !on);
    btnRemove.setAttribute('data-tip', S.multi.length ? 'Remove ' + (S.multi.length + 1) + ' elements' : 'Remove element');
    SIDE.empty.classList.toggle('pp-hidden', on);
    panel.classList.toggle('pp-hidden', !on);
    SIDE.body.classList.toggle('pp-hidden', !on);
    renderCrumbs();
    if (!on) {
      titleEl.textContent = 'Design Mode: Click an element';
      titleEl.title = '';
      SIDE.empty.textContent = '';
      return;
    }
    if (S.multi.length) {
      titleEl.textContent = (S.multi.length + 1) + ' selected \u00b7 ' + shortSig(S.sel);
      titleEl.title = allSel().map(function (n) { return safe(function () { return core.buildSelector(n); }, ''); }).join('\n');
      return;
    }
    titleEl.textContent = safe(function () { return core.getDisplayName(S.sel); }, S.sel.tagName.toLowerCase());
    titleEl.title = titleEl.textContent;
  }

  var UNIT_STEP = { px: 1, rem: 0.125, em: 0.01, '%': 1, '': 0.05 };

  function toPx(n, u, node, prop) {
    if (u === 'px') return n;
    if (u === 'rem') return n * rootFontSize();
    var c = cs(node);
    var fs = (c && parseFloat(c.fontSize)) || 16;
    if (u === 'em' || u === '') return n * fs;
    if (u === '%') return n / 100 * percentBase(node, prop);
    return n;
  }

  function fromPx(px, u, node, prop) {
    if (u === 'px') return px;
    if (u === 'rem') return px / rootFontSize();
    var c = cs(node);
    var fs = (c && parseFloat(c.fontSize)) || 16;
    if (u === 'em' || u === '') return px / fs;
    if (u === '%') { var b = percentBase(node, prop); return b ? px / b * 100 : 0; }
    return px;
  }

  function percentBase(node, prop) {
    if (prop === 'border-radius') return node.getBoundingClientRect().width || 1;
    // Figma units: line height % and letter spacing % are of the font size.
    if (prop === 'line-height' || prop === 'letter-spacing') { var cf = cs(node); return (cf && parseFloat(cf.fontSize)) || 16; }
    var p = node.parentElement;
    if (!p) return 1;
    var c = cs(p);
    if (/height/.test(prop)) return (p.clientHeight - (parseFloat(c.paddingTop) || 0) - (parseFloat(c.paddingBottom) || 0)) || 1;
    return (p.clientWidth - (parseFloat(c.paddingLeft) || 0) - (parseFloat(c.paddingRight) || 0)) || 1;
  }

  function fmtNum(n) { return String(round(n, 3)); }

  function isChanged(f) {
    var it = itemFor(S.sel);
    return !!it && f.props.some(function (p) { return !!it.props[p]; });
  }

  function currentValue(f) {
    var it = itemFor(S.sel);
    var p = f.props[0];
    if (it && it.props[p]) return it.props[p].to;
    return readComputed(S.sel, p);
  }

  // Text for the input: numbers shown in the field's unit, keywords as-is.
  function displayValue(f) {
    var node = S.sel;
    if (f.display) { var dv = f.display(f); if (dv) return dv; }
    if (f.props.length > 1) {
      var vals = f.props.map(function (p) {
        var it = itemFor(node);
        return it && it.props[p] ? it.props[p].to : readComputed(node, p);
      });
      if (vals.some(function (v) { return v !== vals[0]; })) return { mixed: true };
    }
    var v = currentValue(f);
    if (S.multi.length && f.props.length) {
      var p0 = f.props[0];
      var differs = S.multi.some(function (n) {
        if (!n.isConnected) return false;
        var oi = itemFor(n);
        return (oi && oi.props[p0] ? oi.props[p0].to : readComputed(n, p0)) !== v;
      });
      if (differs) return { mixed: true };
    }
    if (f.kind === 'color') return { text: colorDisplay(v) };
    if (f.kind === 'font') return { text: firstFamily(v) };
    if (f.kind === 'cols') {
      if (/^repeat\((\d+)/.test(v)) return { text: /^repeat\((\d+)/.exec(v)[1] };
      var n = 0;
      String(v).replace(/\[[^\]]*\]/g, '').replace(/\([^)]*\)/g, 'x').split(/\s+/).forEach(function (t) { if (t && t !== 'none') n++; });
      return { text: String(n || '') };
    }
    if (f.kind !== 'len' && f.kind !== 'num') return { text: v };
    if (/^(normal)$/.test(v) && f.props[0] === 'letter-spacing') v = '0px';
    var pl = parseLen(v);
    if (!pl) return { text: v };
    if (f.kind === 'num') return { text: fmtNum(pl.n * f.scale) };
    if (f.emPct && pl.u === 'em' && isChanged(f)) { f.unit = '%'; return { text: fmtNum(pl.n * 100) }; }
    if (isChanged(f) && f.units.indexOf(pl.u) !== -1) {
      f.unit = pl.u;
      return { text: fmtNum(pl.n) };
    }
    if (pl.u === 'px' || (pl.u === '' && pl.n === 0)) return { text: fmtNum(fromPx(pl.n, f.unit, node, f.props[0])) };
    return { text: v };
  }

  function numericNow(f) {
    if (f.readNum) return f.readNum();
    var d = displayValue(f);
    var p = d.text != null ? parseLen(d.text) : null;
    if (p && !p.u) return p.n;
    var prop = f.props[0];
    var c = parseLen(readComputed(S.sel, prop));
    if (c && c.u === 'px' && f.kind === 'len') return fromPx(c.n, f.unit, S.sel, prop);
    if (c) return c.n;
    // Keywords (auto, none, normal): start from the rendered size.
    var r = S.sel.getBoundingClientRect();
    if (/width/.test(prop)) return fromPx(r.width, f.unit, S.sel, prop);
    if (/height/.test(prop)) return fromPx(r.height, f.unit, S.sel, prop);
    if (prop === 'line-height') return f.unit === '' ? 1.2 : fromPx(1.2 * toPx(1, '', S.sel, prop), f.unit, S.sel, prop);
    return 0;
  }

  function writeField(f, value) {
    var node = S.sel;
    if (!node) return;
    f.props.forEach(function (p) {
      if (value === null) resetProp(node, p);
      else setValue(node, p, value);
    });
    if (f.onWrite) f.onWrite(f, value);
  }

  function valueFromNumber(f, n) {
    if (f.min !== undefined) n = Math.max(f.min, n);
    if (f.max !== undefined) n = Math.min(f.max, n);
    n = round(n, 3);
    if (f.toValue) return f.toValue(n);
    if (f.emPct && f.unit === '%') return round(n / 100, 4) + 'em';
    if (f.kind === 'cols') return 'repeat(' + Math.max(1, Math.round(n)) + ', minmax(0, 1fr))';
    if (f.kind === 'num') return String(round(n / f.scale, 4));
    if (f.unit === '') return String(n);
    return n + f.unit;
  }

  function commitText(f, text) {
    text = String(text).trim();
    if (f.commit && f.commit(f, text)) return;
    if (!text) { if (isChanged(f)) { beginEdit(); writeField(f, null); afterChange(); } else refreshField(f); return; }
    var v = text;
    if (/^-?\d*\.?\d+$/.test(text)) v = valueFromNumber(f, parseFloat(text));
    else if (f.kind === 'cols') { refreshField(f, true); return; }
    var probeProp = f.props[0];
    if (!supports(probeProp, v)) { refreshField(f, true); return; }
    beginEdit();
    writeField(f, v);
    afterChange();
  }

  function nudge(f, dir, e) {
    var step = f.step || UNIT_STEP[f.unit] || 1;
    if (e && e.shiftKey) step *= 10;
    if (e && e.altKey) step /= 10;
    beginEdit('nudge:' + f.key);
    writeField(f, valueFromNumber(f, numericNow(f) + dir * step));
    afterChange();
  }

  function refreshField(f, invalid) {
    var changed = isChanged(f);
    f.row.classList.toggle('pp-tune-changed', changed);
    if (f.dot) f.dot.classList.toggle('pp-hidden', !changed);
    if (invalid) {
      f.row.classList.remove('pp-tune-invalid');
      void f.row.offsetWidth;
      f.row.classList.add('pp-tune-invalid');
    }
    if (f.kind === 'select') {
      var v = currentValue(f);
      if (!Array.prototype.some.call(f.input.options, function (o) { return o.value === v; })) {
        var o = document.createElement('option');
        o.value = v;
        o.textContent = f.optLabel ? f.optLabel(v) : v;
        f.input.appendChild(o);
      }
      f.input.value = v;
    } else if (f.kind === 'seg') {
      var sv = currentValue(f);
      if (sv === 'start') sv = 'left';
      if (sv === 'end') sv = 'right';
      setSeg(f.seg, sv);
    } else if (document.activeElement !== f.input || invalid || !f.editing) {
      var d = displayValue(f);
      if (f.cb) safe(function () { f.cb.query = d.mixed ? '' : d.text; });
      f.input.value = d.mixed ? '' : d.text;
      f.input.placeholder = d.mixed ? 'Mixed' : (f.placeholder || '');
      var numeric = !d.mixed && /^-?\d*\.?\d+$/.test(d.text || '');
      if (f.unitBtn) {
        f.unitBtn.textContent = f.unit || '\u00d7';
        f.unitBtn.classList.toggle('pp-hidden', !numeric && !d.mixed);
      }
      if (f.unitEl) f.unitEl.classList.toggle('pp-hidden', !numeric);
      if (f.cp) syncPicker(f);
      if (f.slider && !f.sliding && numeric) safe(function () { f.slider.value = parseFloat(d.text); });
    }
    renderHints(f);
    if (f.refreshVars && f.row.parentNode) f.refreshVars();
  }

  function renderHints(f) {
    if (!f.hintEl) return;
    f.hintEl.innerHTML = '';
    var it = itemFor(S.sel);
    var p = f.props[0];
    if (!it || !it.props[p] || (f.props.length > 1 && displayValue(f).mixed)) { f.hintEl.classList.add('pp-hidden'); return; }
    var to = it.props[p].to;
    var groupProp = f.props.length > 1 ? LOGICAL[f.key] || f.key : p;
    var names = tokenHints(it, p, to);
    var util = usesUtilities(it) ? utilityHint(it, groupProp, to) : '';
    if (!names.length && !util) { f.hintEl.classList.add('pp-hidden'); return; }
    names.forEach(function (n) {
      var b = el('button', 'pp-tune-hint');
      b.type = 'button';
      b.textContent = 'var(' + n + ')';
      b.setAttribute('data-tip', 'Use token');
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        beginEdit();
        writeField(f, 'var(' + n + ')');
        afterChange();
      });
      f.hintEl.appendChild(b);
    });
    if (util) {
      var u = el('span', 'pp-tune-hint pp-tune-hint-util');
      u.textContent = util;
      f.hintEl.appendChild(u);
    }
    f.hintEl.classList.remove('pp-hidden');
  }

  function updateFields() {
    if (!S.sel) return;
    S.fields.forEach(function (f) { refreshField(f); });
    (S.refreshers || []).forEach(function (fn) { safe(fn); });
    refreshTextRow();
    var it = itemFor(S.sel);
    if (S.sendBar && S.sendBar.el.isConnected) {
      var n = S.items.filter(function (x) { return changedCount(x); }).length;
      var agent = safe(core.agentName, '');
      S.sendBar.el.classList.toggle('pp-hidden', !n);
      S.sendBar.text.textContent = n + (n === 1 ? ' change' : ' changes');
      S.sendBar.label.textContent = agent ? 'Send to ' + agent : 'Copy for agent';
    }
    panel.querySelectorAll('.pp-tune-sec').forEach(function (sec) {
      var n = sec.querySelectorAll('.pp-tune-changed').length;
      sec.classList.toggle('pp-tune-sec-changed', n > 0);
    });
  }

  /* ── field builders ────────────────────────────────────── */
  // UI SDK parts carry the interaction: segmented controls, scrubbing (a
  // number input around each numeric row), the opacity slider and the color
  // picker. The text input stays a plain <input> so any CSS value (keywords,
  // var(), calc()) can still be typed, with the unit button beside it.
  var scrub = null;

  function ui(tag, cls, html) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (html != null) n.innerHTML = html;
    return n;
  }

  function stopClick(n) { n.addEventListener('click', function (e) { e.stopPropagation(); }); }

  // Live property writes fire no change event, so this never loops.
  function setSeg(seg, value) {
    if (!seg) return;
    var has = seg.querySelector('ui-segmented-control-item[value="' + String(value).replace(/"/g, '') + '"]');
    safe(function () { seg.value = has ? value : null; });
  }

  function segControl(label, options, value, onPick, stretch) {
    var seg = ui('ui-segmented-control', 'pp-tune-seg' + (stretch ? ' pp-tune-seg-stretch' : ''));
    seg.setAttribute('aria-label', label);
    if (value) seg.setAttribute('default-value', value);
    seg.innerHTML = '<ui-segmented-control-indicator class="pp-tune-seg-ind"></ui-segmented-control-indicator>' +
      options.map(function (o) {
        return '<ui-segmented-control-item class="pp-tune-seg-btn' + (o.cls ? ' ' + o.cls : '') + '" value="' + esc(o.v) + '" aria-label="' + esc(o.tip || o.v) +
          '" data-tip="' + esc(o.tip || o.v) + '">' + o.icon + '</ui-segmented-control-item>';
      }).join('');
    seg.addEventListener('valuechange', function (e) {
      var v = e.detail && e.detail.value;
      if (v == null || (e.detail.reason === 'imperative')) return;
      onPick(v);
    });
    stopClick(seg);
    return seg;
  }

  function scrubStep(f) {
    return f.step || UNIT_STEP[f.unit] || 1;
  }

  // Before a scrub starts, the number input takes the field's current number
  // and step; UI SDK then owns the drag (pointer lock where available,
  // Shift = large step, Alt = small step) and reports each step.
  function armScrub(f) {
    var ni = f.ni;
    if (!ni || !S.sel) return;
    var step = scrubStep(f);
    ni.setAttribute('step', String(step));
    ni.setAttribute('large-step', String(step * 10));
    ni.setAttribute('small-step', String(round(step / 10, 4)));
    safe(function () { ni.value = round(numericNow(f), 4); });
  }

  function endScrub(f) {
    if (!scrub || (f && scrub.f !== f)) return;
    scrub = null;
    document.documentElement.classList.remove('pp-tune-scrubbing');
    afterChange();
  }

  function numberRow(f, def, row, label) {
    // The row itself is the UI SDK number input; the label is its scrub area.
    var ni = row;
    ni.classList.add('pp-tune-ni');
    if (def.min !== undefined) ni.setAttribute('min', String(def.min));
    if (def.max !== undefined) ni.setAttribute('max', String(def.max));
    f.ni = ni;
    label.setAttribute('pixels-per-step', '2');
    label.classList.add('pp-tune-scrub');
    label.addEventListener('pointerdown', function (e) {
      if (e.button !== 0) return;
      if (document.activeElement && panel.contains(document.activeElement)) document.activeElement.blur();
      armScrub(f);
      scrub = { f: f };
      document.documentElement.classList.add('pp-tune-scrubbing');
      beginEdit('scrub:' + f.key + ':' + Date.now());
    }, true);
    ni.addEventListener('valuechange', function (e) {
      var d = e.detail || {};
      if (d.reason !== 'scrub' || d.value == null || !S.sel) return;
      if (!scrub) { scrub = { f: f }; beginEdit('scrub:' + f.key + ':' + Date.now()); }
      writeField(f, valueFromNumber(f, d.value));
      updateFields();
      updateGeometry();
    });
    ni.addEventListener('valuecommit', function () { endScrub(f); });
    var release = function () { setTimeout(function () { endScrub(f); }, 0); };
    label.addEventListener('pointerup', release);
    label.addEventListener('pointercancel', release);
    label.addEventListener('lostpointercapture', release);
  }

  // Opacity: a UI SDK slider beside the number. Drags preview live and are
  // one undo step; keys step by 1 (Shift 10).
  function sliderFor(f, def) {
    var sl = ui('ui-slider', 'pp-tune-slider');
    sl.setAttribute('min', String(def.min || 0));
    sl.setAttribute('max', String(def.max || 100));
    sl.setAttribute('step', String(def.step || 1));
    sl.setAttribute('large-step', '10');
    sl.innerHTML = '<ui-slider-control class="pp-tune-slider-ctl"><ui-slider-track class="pp-tune-slider-track">' +
      '<ui-slider-indicator class="pp-tune-slider-ind"></ui-slider-indicator>' +
      '<ui-slider-thumb class="pp-tune-slider-thumb" aria-label="' + esc(def.title || f.key) + '"></ui-slider-thumb>' +
      '</ui-slider-track></ui-slider-control>';
    sl.addEventListener('valuechange', function (e) {
      var d = e.detail || {};
      if (d.reason === 'imperative' || d.value == null || !S.sel) return;
      f.sliding = true;
      beginEdit('slider:' + f.key);
      writeField(f, valueFromNumber(f, Array.isArray(d.value) ? d.value[0] : d.value));
      updateFields();
      updateGeometry();
    });
    sl.addEventListener('valuecommit', function () { f.sliding = false; afterChange(); });
    stopClick(sl);
    f.slider = sl;
    return sl;
  }

  /* ── color picker ──────────────────────────────────────── */
  // UI SDK ColorPicker in a popover on each color field's swatch: area,
  // hue + alpha sliders, HEX / RGB / HSL / OKLCH (format switch), channel
  // inputs, eyedropper, and the page's color variables as presets. Every
  // change previews through writeField; one popover session = one undo step
  // per gesture (drag, key run, typed color).
  var CP_FORMATS = [
    { v: 'hex', label: 'HEX', space: 'hsv', format: 'hex', channels: [] },
    { v: 'rgb', label: 'RGB', space: 'srgb', format: 'srgb', channels: [['red', 'R'], ['green', 'G'], ['blue', 'B']] },
    { v: 'hsl', label: 'HSL', space: 'hsl', format: 'hsl', channels: [['hue', 'H'], ['saturation', 'S'], ['lightness', 'L']] },
    { v: 'oklch', label: 'OKLCH', space: 'oklch', format: 'oklch', channels: [['lightness', 'L'], ['chroma', 'C'], ['hue', 'H']] },
  ];
  S.cpFormat = 'hex';

  function cpFormat(v) {
    for (var i = 0; i < CP_FORMATS.length; i++) if (CP_FORMATS[i].v === v) return CP_FORMATS[i];
    return CP_FORMATS[0];
  }

  // The color the picker shows: the field's value when it is a plain color,
  // else (var(), currentColor, keywords) what the element renders.
  function pickerColor(f) {
    var v = currentValue(f);
    if (v && !/var\(|currentcolor|inherit|initial|unset|revert/i.test(v) && supports('color', v)) return v;
    return (S.sel && readComputed(S.sel, f.props[0])) || probeColor(v) || '#000000';
  }

  function syncPicker(f) {
    if (!f.cp || f.cpOpen) return;
    var c = pickerColor(f);
    safe(function () { if (f.cp.value !== c) f.cp.value = c; });
  }

  function channelInputs(fmt) {
    return fmt.channels.map(function (c) {
      return '<label class="pp-cp-ch"><span class="pp-cp-ch-l">' + c[1] + '</span>' +
        '<ui-color-picker-channel-input channel="' + c[0] + '"><input class="pp-cp-ch-in" aria-label="' + c[0] + '"></ui-color-picker-channel-input></label>';
    }).join('');
  }

  function applyFormat(f, v) {
    var fmt = cpFormat(v);
    S.cpFormat = fmt.v;
    f.cp.setAttribute('space', fmt.space);
    f.cp.setAttribute('format', fmt.format);
    var area = f.cp.querySelector('ui-color-picker-area');
    if (area) area.classList.toggle('pp-cp-area-canvas', fmt.space === 'oklch');
    var text = f.cp.querySelector('.pp-cp-text');
    if (text) text.setAttribute('aria-label', fmt.label);
    var sel = f.cp.querySelector('.pp-cp-fmt-sel');
    if (sel && sel.value !== fmt.v) sel.value = fmt.v;
    // Re-express the current color in the new format (display only: an
    // imperative change is not written to the element).
    safe(function () { f.cp.api.setValue(f.cp.value, { reason: 'imperative' }); });
  }

  function groupColorTokens(list) {
    var map = {};
    var order = [];
    list.forEach(function (t) {
      var clean = String(t.name || '').replace(/^--/, '');
      var parts = clean.split('-');
      var g = parts.length > 2 ? parts[0] + '-' + parts[1] : (parts.length === 2 ? parts[0] : 'Colors');
      if (!map[g]) { map[g] = []; order.push(g); }
      map[g].push({ name: clean, raw: t.name, v: t.v, use: t.use || 'var(' + t.name + ')' });
    });
    return order.map(function (g) { return { name: g, items: map[g] }; });
  }

  function renderTokenGroups(host, list, query, linkedUse) {
    var q = (query || '').trim().toLowerCase();
    var filtered = q ? list.filter(function (t) {
      return t.name.toLowerCase().indexOf(q) !== -1 || t.v.toLowerCase().indexOf(q) !== -1;
    }) : list;
    if (!filtered.length) {
      host.innerHTML = '<div class="pp-cp-tempty">No variables match “' + esc(query.trim()) + '”</div>';
      return;
    }
    var groups = groupColorTokens(filtered);
    host.innerHTML = groups.map(function (g) {
      return '<div class="pp-cp-tgroup" role="group" aria-label="' + esc(g.name) + '">' +
        '<div class="pp-cp-tgtitle">' + esc(g.name) + '</div>' +
        '<div class="pp-cp-trows">' +
        g.items.map(function (t) {
          var on = linkedUse && linkedUse.trim() === t.use;
          return '<button type="button" class="pp-cp-trow' + (on ? ' pp-cp-trow-on' : '') + '" data-use="' + esc(t.use) + '" data-val="' + esc(t.v) + '" aria-current="' + (on ? 'true' : 'false') + '">' +
            '<span class="pp-cp-tswatch" style="background:' + esc(t.v) + '"></span>' +
            '<span class="pp-cp-tname">' + esc(t.name) + '</span>' +
            (on ? '<span class="pp-cp-tcheck">' + IC.check + '</span>' : '') +
          '</button>';
        }).join('') +
        '</div></div>';
    }).join('');
  }

  function colorTitle(def, f) {
    var prop = f.props && f.props[0];
    if (prop === 'background-color') return 'Fill';
    if (prop === 'border-color') return 'Stroke';
    if (prop === 'color') return 'Color';
    return def.label || def.title || 'Color';
  }

  function colorField(f, def, row, insertBefore) {
    var fmt = cpFormat(S.cpFormat);
    var title = colorTitle(def, f);
    var cp = ui('ui-color-picker', 'pp-tune-cp');
    cp.setAttribute('aria-label', title);
    cp.setAttribute('space', fmt.space);
    cp.setAttribute('format', fmt.format);
    cp.setAttribute('default-value', '#000000');
    cp.innerHTML =
      '<ui-popover class="pp-cp-pop">' +
        '<ui-popover-trigger><button type="button" class="pp-tune-swatch" aria-label="Edit ' + esc(title) + '" data-tip="Color picker">' +
          '<ui-color-picker-swatch class="pp-tune-swatch-fill"></ui-color-picker-swatch></button></ui-popover-trigger>' +
        '<ui-popover-content class="pp-cp-panel" side="right" align="start" side-offset="12" collision-padding="12" initial-focus="none" aria-label="' + esc(title) + '">' +
          '<div class="pp-cp-head">' +
            '<span class="pp-cp-title">' + esc(title) + '</span>' +
            '<button type="button" class="pp-cp-close" aria-label="Close ' + esc(title.toLowerCase()) + '" data-tip="Close">' + IC.close + '</button>' +
          '</div>' +
          '<div class="pp-cp-body">' +
            '<ui-color-picker-area class="pp-cp-area' + (fmt.space === 'oklch' ? ' pp-cp-area-canvas' : '') + '">' +
              '<ui-color-picker-area-canvas class="pp-cp-canvas"></ui-color-picker-area-canvas>' +
              '<ui-color-picker-area-thumb class="pp-cp-thumb"></ui-color-picker-area-thumb></ui-color-picker-area>' +
            '<div class="pp-cp-row">' +
              '<ui-color-picker-eye-dropper><button type="button" class="pp-cp-btn" aria-label="Pick from screen" data-tip="Pick from screen">' + IC.eyedropper + '</button></ui-color-picker-eye-dropper>' +
              '<div class="pp-cp-sliders">' +
                '<ui-color-picker-slider class="pp-cp-slider" channel="hue"><ui-color-picker-slider-thumb class="pp-cp-sthumb"></ui-color-picker-slider-thumb></ui-color-picker-slider>' +
                '<ui-color-picker-slider class="pp-cp-slider pp-cp-alpha" channel="alpha"><ui-color-picker-slider-thumb class="pp-cp-sthumb"></ui-color-picker-slider-thumb></ui-color-picker-slider>' +
              '</div>' +
            '</div>' +
            '<div class="pp-cp-inputs">' +
              '<div class="pp-cp-fmt-wrap">' +
                '<select class="pp-cp-fmt-sel" aria-label="Color format">' +
                  CP_FORMATS.map(function (o) {
                    return '<option value="' + esc(o.v) + '"' + (o.v === fmt.v ? ' selected' : '') + '>' + esc(o.label) + '</option>';
                  }).join('') +
                '</select>' +
                '<span class="pp-cp-fmt-caret">' + IC.chevron + '</span>' +
              '</div>' +
              '<div class="pp-cp-val">' +
                '<ui-color-picker-swatch class="pp-cp-val-swatch"></ui-color-picker-swatch>' +
                '<ui-color-picker-input><input class="pp-cp-text" spellcheck="false" autocomplete="off" aria-label="' + esc(fmt.label) + '"></ui-color-picker-input>' +
              '</div>' +
              '<label class="pp-cp-ch pp-cp-ch-a">' +
                '<ui-color-picker-channel-input channel="alpha"><input class="pp-cp-ch-in" aria-label="Alpha"></ui-color-picker-channel-input>' +
                '<span class="pp-cp-ch-l">%</span>' +
              '</label>' +
            '</div>' +
          '</div>' +
          '<div class="pp-cp-tokens pp-hidden">' +
            '<label class="pp-cp-search">' +
              '<span class="pp-cp-search-ico">' + IC.search + '</span>' +
              '<input type="search" class="pp-cp-search-in" placeholder="Search..." aria-label="Search color variables" autocomplete="off" spellcheck="false">' +
            '</label>' +
            '<div class="pp-cp-tlist"></div>' +
          '</div>' +
        '</ui-popover-content>' +
      '</ui-popover>';
    f.cp = cp;
    f.cpPop = cp.querySelector('ui-popover');
    var content = cp.querySelector('ui-popover-content');
    var fmtSel = cp.querySelector('.pp-cp-fmt-sel');
    var closeBtn = cp.querySelector('.pp-cp-close');
    var tokensBox = cp.querySelector('.pp-cp-tokens');
    var searchIn = cp.querySelector('.pp-cp-search-in');
    var tokenListEl = cp.querySelector('.pp-cp-tlist');
    var cachedColors = [];

    fmtSel.addEventListener('change', function () { applyFormat(f, fmtSel.value); });
    closeBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      safe(function () { f.cpPop.api.close(); });
    });

    function refreshTokens() {
      cachedColors = scanTokens().color || [];
      tokensBox.classList.toggle('pp-hidden', !cachedColors.length);
      if (cachedColors.length) renderTokenGroups(tokenListEl, cachedColors, searchIn.value, currentValue(f));
    }
    searchIn.addEventListener('input', function () {
      renderTokenGroups(tokenListEl, cachedColors, searchIn.value, currentValue(f));
    });
    searchIn.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && searchIn.value) {
        e.stopPropagation();
        searchIn.value = '';
        renderTokenGroups(tokenListEl, cachedColors, '', currentValue(f));
      }
    });

    // Beside the sidebar, on its page side, lined up with this field.
    var trigger = cp.querySelector('.pp-tune-swatch');
    function placePanel() {
      var sr = SIDE.el.getBoundingClientRect();
      var tr = trigger.getBoundingClientRect();
      var right = sr.left + sr.width / 2 < window.innerWidth / 2;
      content.setAttribute('side', right ? 'right' : 'left');
      content.setAttribute('side-offset', String(Math.round(right ? sr.right - tr.right + 12 : tr.left - sr.left + 12)));
    }
    trigger.addEventListener('pointerdown', placePanel, true);
    trigger.addEventListener('keydown', placePanel, true);
    f.cpPop.addEventListener('openchange', function (e) {
      var open = !!(e.detail && e.detail.value);
      if (open) {
        f.cpOpen = false;
        placePanel();
        syncPicker(f);
        searchIn.value = '';
        refreshTokens();
        if (cpFormat(S.cpFormat).space !== cp.getAttribute('space')) applyFormat(f, S.cpFormat);
        else if (fmtSel.value !== S.cpFormat) fmtSel.value = S.cpFormat;
        core.hideOverlay();
      }
      f.cpOpen = open;
      row.classList.toggle('pp-tune-cp-on', open);
    });

    var lastVar = 0;
    function pickVar(item) {
      var use = item && item.getAttribute('data-use');
      if (!use || Date.now() - lastVar < 120) return;
      lastVar = Date.now();
      beginEdit();
      writeField(f, use);
      afterChange();
      var resolved = item.getAttribute('data-val');
      if (resolved) safe(function () { f.cp.api.setValue(resolved, { reason: 'imperative' }); });
      refreshTokens();
    }
    cp.addEventListener('valuechange', function (e) {
      var d = e.detail || {};
      if (!S.sel || !d.value) return;
      if (d.reason === 'imperative') return;
      beginEdit('color:' + f.key);
      writeField(f, d.value);
      updateFields();
      updateGeometry();
      if (cachedColors.length) renderTokenGroups(tokenListEl, cachedColors, searchIn.value, currentValue(f));
    });
    cp.addEventListener('valuecommit', function () { afterChange(); });
    tokenListEl.addEventListener('click', function (e) {
      var item = e.target.closest && e.target.closest('.pp-cp-trow');
      if (item) { e.stopPropagation(); pickVar(item); }
    });
    stopClick(cp);
    row.insertBefore(cp, insertBefore);
  }

  function makeField(def) {
    var f = {
      key: def.key || def.props[0],
      props: def.props,
      kind: def.kind || 'len',
      units: def.units || ['px'],
      unit: def.unit !== undefined ? def.unit : (def.units ? def.units[0] : 'px'),
      step: def.step,
      min: def.min,
      max: def.max,
      box: def.box || null,
      scale: def.scale || 1,
      display: def.display,
      commit: def.commit,
      onWrite: def.onWrite,
      toValue: def.toValue,
      readNum: def.readNum,
      emPct: !!def.emPct,
      optLabel: def.optLabel,
    };
    var numeric = f.kind === 'len' || f.kind === 'num' || f.kind === 'cols';
    var row = ui(numeric ? 'ui-number-input' : 'div', 'pp-tune-field pp-input-shell' + (def.full ? ' pp-tune-full' : ''));
    f.row = row;
    var label = ui(numeric ? 'ui-number-input-scrub-area' : 'span', 'pp-tune-label');
    if (/</.test(def.label || '')) { label.innerHTML = def.label; label.classList.add('pp-tune-label-icon'); }
    else label.textContent = def.label || '';
    if (!def.label) label.classList.add('pp-hidden');
    if (def.tip) label.setAttribute('data-tip', def.tip);
    else label.title = def.title || def.props.join(', ');
    row.appendChild(label);
    if (def.placeholder) f.placeholder = def.placeholder;

    if (f.kind === 'select') {
      var sel = document.createElement('select');
      sel.className = 'pp-tune-select';
      sel.setAttribute('aria-label', def.title || f.key);
      def.options.forEach(function (v) {
        var o = document.createElement('option');
        o.value = Array.isArray(v) ? v[0] : v;
        o.textContent = Array.isArray(v) ? v[1] : v;
        sel.appendChild(o);
      });
      sel.addEventListener('change', function () {
        beginEdit();
        writeField(f, sel.value);
        afterChange();
      });
      f.input = sel;
      row.appendChild(sel);
      row.classList.add('pp-tune-selrow');
      row.appendChild(el('span', 'pp-tune-caret', IC.caretS));
    } else if (f.kind === 'seg') {
      row.classList.add('pp-tune-segrow');
      f.seg = segControl(def.title || f.key, def.options, '', function (v) {
        beginEdit();
        writeField(f, v);
        afterChange();
      }, def.stretch);
      row.appendChild(f.seg);
    } else {
      var input = document.createElement('input');
      input.type = 'text';
      input.className = 'pp-tune-input';
      input.spellcheck = false;
      input.autocomplete = 'off';
      input.setAttribute('aria-label', def.title || def.label);
      if (def.list) input.setAttribute('list', def.list);
      f.input = input;
      if (f.kind === 'font') {
        // Google Fonts search: a UI SDK combobox around the field's input.
        var cb = ui('ui-combobox', 'pp-tune-cb');
        cb.setAttribute('filter', 'false');
        cb.setAttribute('auto-highlight', '');
        var cbIn = ui('ui-combobox-input');
        cbIn.appendChild(input);
        cb.appendChild(cbIn);
        cb.appendChild(ui('ui-combobox-content', 'pp-tune-results pp-tune-fontlist',
          '<ui-combobox-empty class="pp-tune-result-none">No matching font</ui-combobox-empty><ui-combobox-list></ui-combobox-list>'));
        cb.lastChild.setAttribute('hidden', '');
        f.cb = cb;
        row.appendChild(cb);
      } else {
        row.appendChild(input);
      }
      input.addEventListener('focus', function () { f.editing = true; input.select(); });
      input.addEventListener('input', function () { f.editing = true; });
      input.addEventListener('blur', function () {
        if (S.rendering) { f.editing = false; return; }
        if (f.editing) { f.editing = false; commitText(f, input.value); }
      });
      input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          // An open combobox with a highlighted option chooses it instead.
          if (f.cb && f.cb.querySelector('ui-combobox-item[data-highlighted]')) return;
          e.preventDefault();
          f.editing = false;
          commitText(f, input.value);
          input.select();
        } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && numeric) {
          e.preventDefault();
          f.editing = false;
          nudge(f, e.key === 'ArrowUp' ? 1 : -1, e);
          input.select();
        }
      });
      if (f.kind === 'color') {
        colorField(f, def, row, input);
        colorVarsButton(f, row);
      }
      if (def.slider) row.insertBefore(sliderFor(f, def), input);
      if (f.kind === 'len' && f.units.length > 1) {
        var ub = el('button', 'pp-tune-unit');
        ub.type = 'button';
        ub.setAttribute('aria-label', 'Change unit');
        ub.setAttribute('data-tip', 'Change unit');
        ub.addEventListener('click', function (e) {
          e.stopPropagation();
          var node = S.sel;
          var px = toPx(numericNow(f), f.unit, node, f.props[0]);
          f.unit = f.units[(f.units.indexOf(f.unit) + 1) % f.units.length];
          if (isChanged(f) && parseLen(currentValue(f))) {
            // Re-express the change in the new unit; the rendered size stays.
            beginEdit();
            var it = itemFor(node);
            var nv = valueFromNumber(f, fromPx(px, f.unit, node, f.props[0]));
            f.props.forEach(function (p) { if (it && it.props[p]) { it.props[p].to = nv; applyProp(node, p, nv); } });
            afterChange();
          } else {
            refreshField(f);
          }
        });
        f.unitBtn = ub;
        row.appendChild(ub);
      } else if (f.kind === 'len' || def.suffix) {
        var us = el('span', 'pp-tune-unit pp-tune-unit-static');
        us.textContent = def.suffix || f.unit;
        f.unitEl = us;
        row.appendChild(us);
      }
      if (numeric) numberRow(f, def, row, label);
    }

    var dot = el('button', 'pp-tune-dot pp-hidden');
    dot.type = 'button';
    dot.setAttribute('aria-label', 'Reset ' + f.key);
    dot.setAttribute('data-tip', 'Reset ' + f.key);
    dot.addEventListener('click', function (e) {
      e.stopPropagation();
      beginEdit();
      writeField(f, null);
      afterChange();
    });
    row.appendChild(dot);
    f.dot = dot;

    if (f.box) {
      row.addEventListener('mouseenter', function () { setBox(f.box); });
      row.addEventListener('mouseleave', function () { if (!scrub && !row.contains(document.activeElement)) setBox(null); });
      row.addEventListener('focusin', function () { setBox(f.box); });
      row.addEventListener('focusout', function () { setBox(null); });
    }

    S.fields.push(f);
    var wrap = el('div', 'pp-tune-cell' + (def.full ? ' pp-tune-full' : '') + (def.col ? ' pp-tune-c' + def.col : '') + (def.cls ? ' ' + def.cls : ''));
    wrap.appendChild(row);
    f.cell = wrap;
    if (def.inputCls && f.input) f.input.classList.add(def.inputCls);
    if (f.kind !== 'select' && f.kind !== 'seg') {
      f.hintEl = el('div', 'pp-tune-hints pp-hidden');
      wrap.appendChild(f.hintEl);
    }
    return wrap;
  }

  /* ── Google Fonts ──────────────────────────────────────── */
  // The family list ships with the extension; files are fetched by the
  // background worker and registered here as FontFace objects (bytes, so the
  // page's CSP cannot block them).
  var GF = { list: null, byName: {}, loading: false, loaded: {}, pending: {} };

  function firstFamily(v) {
    var m = /^\s*(?:"([^"]+)"|'([^']+)'|([^,]+))/.exec(v || '');
    return m ? (m[1] || m[2] || m[3] || '').trim() : '';
  }

  function fontValue(entry) {
    var q = /[\s\d]/.test(entry[0]) ? '"' + entry[0] + '"' : entry[0];
    return q + ', ' + entry[1];
  }

  function loadFontList(done) {
    if (GF.list) { if (done) done(GF.list); return; }
    if (GF.loading) { if (done) (GF.waiters = GF.waiters || []).push(done); return; }
    GF.loading = true;
    core.ext({ type: 'agimut:fonts' }, function (res) {
      GF.loading = false;
      GF.list = res && res.ok && Array.isArray(res.list) ? res.list : [];
      GF.list.forEach(function (e) { GF.byName[e[0]] = e; });
      (GF.waiters || []).concat(done ? [done] : []).forEach(function (fn) { safe(function () { fn(GF.list); }); });
      GF.waiters = [];
    }, 8000);
  }

  function b64ToBuffer(b64) {
    var bin = atob(b64);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out.buffer;
  }

  function ensureFont(family, done) {
    var entry = GF.byName[family];
    if (!entry) { if (done) done(false); return; }
    if (GF.loaded[family]) { if (done) done(true); return; }
    if (GF.pending[family]) { if (done) GF.pending[family].push(done); return; }
    GF.pending[family] = done ? [done] : [];
    core.ext({ type: 'agimut:font', family: family, spec: entry[2] }, function (res) {
      var ok = !!(res && res.ok && res.faces && res.faces.length);
      var waits = GF.pending[family] || [];
      delete GF.pending[family];
      if (!ok) { waits.forEach(function (fn) { fn(false); }); return; }
      Promise.all(res.faces.map(function (f) {
        var face = new FontFace(family, b64ToBuffer(f.data), { style: f.style, weight: f.weight, unicodeRange: f.range || 'U+0-10FFFF', display: 'swap' });
        return face.load().then(function () { document.fonts.add(face); });
      })).then(function () {
        GF.loaded[family] = true;
        waits.forEach(function (fn) { fn(true); });
        if (S.sel) updateGeometry();
      }, function () { waits.forEach(function (fn) { fn(false); }); });
    }, 20000);
  }

  // Restored / re-applied changes bring their fonts back too.
  function ensureItemFonts(it) {
    var c = it && it.props && it.props['font-family'];
    if (!c) return;
    var name = firstFamily(c.to);
    if (GF.byName[name]) ensureFont(name);
    else if (!GF.list) loadFontList(function () { if (GF.byName[name]) ensureFont(name); });
  }

  function fontPicker(grid) {
    var cell = makeField({ props: ['font-family'], label: '', title: 'Font family', kind: 'font', full: true, cls: 'pp-tune-fontcell' });
    grid.appendChild(cell);
    var f = S.fields[S.fields.length - 1];
    var fcaret = el('span', 'pp-tune-caret', IC.caretS);
    fcaret.addEventListener('click', function (e) { e.stopPropagation(); f.input.focus(); });
    f.row.insertBefore(fcaret, f.dot);
    var input = f.input;
    var cb = f.cb;
    var list = cb.querySelector('ui-combobox-list');
    var empty = cb.querySelector('ui-combobox-empty');
    f.placeholder = 'Search Google Fonts';
    input.placeholder = f.placeholder;

    var limit = 60;
    var query = '';

    function matches() {
      var q = query.trim().toLowerCase();
      var all = GF.list || [];
      if (!q) return all;
      var starts = [], has = [];
      all.forEach(function (e) {
        var n = e[0].toLowerCase();
        if (n.indexOf(q) === 0) starts.push(e); else if (n.indexOf(q) !== -1) has.push(e);
      });
      return starts.concat(has);
    }

    function pick(entry) {
      if (!entry) return;
      beginEdit();
      writeField(f, fontValue(entry));
      afterChange();
      f.editing = false;
      ensureFont(entry[0]);
    }

    // UI SDK renders, highlights and announces the options; this keeps the
    // family filtering (prefix first) and pages in 60 at a time.
    function paint() {
      empty.textContent = GF.list ? (GF.list.length ? 'No matching font' : 'Google Fonts unavailable') : 'Loading fonts\u2026';
      var all = GF.list ? matches() : [];
      list.innerHTML = all.slice(0, limit).map(function (e) {
        return '<ui-combobox-item class="pp-tune-result" value="' + esc(e[0]) + '" label="' + esc(e[0]) + '">' +
          '<span class="pp-tune-result-name">' + esc(e[0]) + '</span><span class="pp-tune-result-hint">' + esc(e[1]) + '</span></ui-combobox-item>';
      }).join('');
    }

    cb.addEventListener('querychange', function (e) {
      var d = e.detail || {};
      if (d.reason !== 'input-change') return;
      query = d.value || '';
      limit = 60;
      paint();
    });
    cb.addEventListener('openchange', function (e) {
      if (!(e.detail && e.detail.value)) return;
      if ((e.detail.reason || '') !== 'input-change') { query = ''; limit = 60; }
      paint();
      if (!GF.list) loadFontList(function () { paint(); });
    });
    cb.addEventListener('loadmore', function () {
      if (GF.list && limit < matches().length) { limit += 60; paint(); }
    });
    cb.addEventListener('valuechange', function (e) {
      var v = e.detail && e.detail.value;
      if (v && e.detail.reason !== 'imperative') pick(GF.byName[v]);
    });
    // Focus opens the full list, as before.
    input.addEventListener('focus', function () {
      setTimeout(function () { if (document.activeElement === input && cb.api && !cb.api.isOpen()) safe(function () { cb.api.open(); }); }, 0);
    });
    loadFontList();
  }

  /* ── color variables ───────────────────────────────────── */
  // The page's own color custom properties (see scanTokens), as swatches that
  // apply var(--name). Hidden when the page declares none.
  function colorVarsButton(f, row) {
    var list = scanTokens().color;
    if (!list.length) return;
    var b = el('button', 'pp-tune-vars', IC.vars);
    b.type = 'button';
    b.setAttribute('aria-label', 'Color variables');
    b.setAttribute('data-tip', 'Color variables');
    b.addEventListener('click', function (e) {
      e.stopPropagation();
      S.varsOpen[f.key] = !S.varsOpen[f.key];
      refreshVars(f);
    });
    f.varsBtn = b;
    row.appendChild(b);
    f.refreshVars = function () { refreshVars(f); };
  }

  function refreshVars(f) {
    var open = !!S.varsOpen[f.key];
    if (f.varsBtn) f.varsBtn.classList.toggle('pp-tune-vars-on', open);
    var cell = f.varsHost || f.row.parentNode;
    if (!cell) return;
    var old = cell.querySelector('.pp-tune-varlist');
    if (old) old.remove();
    if (!open) return;
    var list = scanTokens().color;
    var now = currentValue(f);
    var box = el('div', 'pp-tune-varlist');
    box.setAttribute('role', 'listbox');
    box.setAttribute('aria-label', 'Color variables');
    list.forEach(function (t) {
      var use = t.use || 'var(' + t.name + ')';
      var chip = el('button', 'pp-tune-var' + (now === use ? ' pp-tune-var-on' : ''));
      chip.type = 'button';
      chip.setAttribute('role', 'option');
      chip.setAttribute('aria-label', t.name + ' ' + t.v);
      chip.setAttribute('data-tip', t.name + '  ' + t.v);
      chip.style.background = t.v;
      chip.addEventListener('click', function (e) {
        e.stopPropagation();
        beginEdit();
        writeField(f, use);
        afterChange();
      });
      box.appendChild(chip);
    });
    var cur = list.filter(function (t) { return now === (t.use || 'var(' + t.name + ')'); })[0];
    var cap = el('div', 'pp-tune-varname');
    cap.textContent = cur ? cur.name : list.length + ' color variable' + (list.length === 1 ? '' : 's');
    box.appendChild(cap);
    if (f.varsHost) f.varsHost.appendChild(box);
    else f.row.insertAdjacentElement('afterend', box);
  }

  /* ── Text row (top of Typography) ──────────────────────── */
  // One line of the selected element's copy, edited live through setText.
  // A line break shows as NL so a single-line input round-trips it.
  var NL = '\u21b5';

  function textRow(grid) {
    var node = S.sel;
    var k = panelTextNode(node);
    if (k === null) return;
    var wrap = el('div', 'pp-tune-cell pp-tune-full');
    var row = el('div', 'pp-tune-field pp-input-shell pp-tune-full pp-tune-textrow');
    var label = el('span', 'pp-tune-label');
    label.textContent = 'Text';
    label.title = 'Text content';
    var input = document.createElement('input');
    input.type = 'text';
    input.className = 'pp-tune-input';
    input.spellcheck = false;
    input.autocomplete = 'off';
    input.setAttribute('aria-label', 'Text');
    input.title = 'Text. Double-click it on the page to edit in place';
    var dot = el('button', 'pp-tune-dot pp-hidden');
    dot.type = 'button';
    dot.setAttribute('aria-label', 'Reset text');
    dot.setAttribute('data-tip', 'Reset text');
    row.appendChild(label);
    row.appendChild(input);
    row.appendChild(dot);
    wrap.appendChild(row);
    grid.appendChild(wrap);
    var r = { node: node, k: k, row: row, input: input, dot: dot, began: false };
    S.textRow = r;

    function done() {
      if (!r.began) return;
      r.began = false;
      afterChange();
    }
    input.addEventListener('input', function () {
      if (!node.isConnected) return;
      if (!r.began) { beginEdit(); r.began = true; }
      setText(node, k, input.value.split(NL).join('\n'));
      updateGeometry();
      persistSoon();
      safe(core.updateCount);
      syncWatch();
      refreshTextRow(input.value.split(NL).join('\n'));
    });
    input.addEventListener('focus', function () { endTextEdit(); });
    input.addEventListener('blur', done);
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); done(); input.select(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(); input.blur(); }
      else if ((e.metaKey || e.ctrlKey) && (e.key || '').toLowerCase() === 'z') r.began = false;
    });
    dot.addEventListener('click', function (e) {
      e.stopPropagation();
      beginEdit();
      resetText(node, k);
      afterChange();
    });
  }

  function refreshTextRow(liveValue) {
    var r = S.textRow;
    if (!r || r.node !== S.sel || !r.row.isConnected) return;
    var it = itemFor(r.node);
    var changed = !!(it && it.texts && it.texts[String(r.k)]);
    r.row.classList.toggle('pp-tune-changed', changed);
    r.dot.classList.toggle('pp-hidden', !changed);
    if (liveValue === undefined && document.activeElement === r.input) return;
    if (liveValue !== undefined && TE && (TE.el !== r.node || TE.node !== r.k)) return;
    var v = liveValue !== undefined ? liveValue : readText(r.node, r.k);
    var mixed = liveValue === undefined && S.multi.some(function (n) { return n.isConnected && readText(n, r.k) !== v; });
    r.input.placeholder = mixed ? 'Mixed' : '';
    if (mixed) { r.input.value = ''; return; }
    var shown = String(v == null ? '' : v).split('\n').join(NL);
    if (r.input.value !== shown) r.input.value = shown;
  }

  function setBox(mode) {
    if (scrub && !mode) return;
    S.boxMode = mode;
    updateGeometry();
  }

  // Section: hairline-divided, a UI SDK collapsible (button with
  // aria-expanded, Enter / Space), title left, actions + chevron right.
  // Open / closed is remembered per section id for the session.
  function section(id, title, actions) {
    var sec = ui('ui-collapsible', 'pp-tune-sec');
    if (!S.collapsed[id]) sec.setAttribute('default-open', '');
    var head = el('div', 'pp-tune-sec-head');
    var trig = ui('ui-collapsible-trigger');
    var hb = el('button', 'pp-tune-sec-toggle');
    hb.type = 'button';
    hb.innerHTML = '<span class="pp-tune-sec-title"></span><span class="pp-tune-sec-dot"></span><span class="pp-tune-sec-chev">' + IC.chevron + '</span>';
    hb.firstChild.textContent = title;
    trig.appendChild(hb);
    var act = el('div', 'pp-tune-sec-actions');
    (actions || []).forEach(function (a) { act.appendChild(a); });
    sec.addEventListener('openchange', function (e) {
      S.collapsed[id] = !(e.detail && e.detail.value);
    });
    hb.addEventListener('click', function (e) { e.stopPropagation(); });
    head.appendChild(trig);
    head.appendChild(act);
    var grid = ui('ui-collapsible-panel', 'pp-tune-grid');
    if (S.collapsed[id]) grid.setAttribute('hidden', '');
    sec.appendChild(head);
    sec.appendChild(grid);
    body.appendChild(sec);
    return grid;
  }

  function caption(grid, text, actions) {
    var c = el('div', 'pp-tune-caption pp-tune-full');
    var t = el('span');
    t.textContent = text;
    c.appendChild(t);
    (actions || []).forEach(function (a) { c.appendChild(a); });
    grid.appendChild(c);
  }

  function iconBtn(icon, tip, on, onClick) {
    var b = el('button', 'pp-tune-ibtn' + (on ? ' pp-tune-ibtn-on' : ''), icon);
    b.type = 'button';
    b.setAttribute('data-tip', tip);
    b.setAttribute('aria-label', tip);
    if (on !== undefined) b.setAttribute('aria-pressed', on ? 'true' : 'false');
    b.addEventListener('click', function (e) { e.stopPropagation(); onClick(); });
    return b;
  }

  function writeMany(map) {
    var node = S.sel;
    if (!node) return;
    beginEdit();
    Object.keys(map).forEach(function (p) {
      if (map[p] === null) resetProp(node, p); else setValue(node, p, map[p]);
    });
    afterChange();
    renderPanel();
  }

  /* ── Figma-style property grid ─────────────────────────── */
  // Every section is a three-column grid: two field columns and one 28px
  // icon column (pp-tune-c1 / c2 / c3, c12 = both field columns, c123 = all).
  // Captions sit above their field, Figma UI3 style.
  function captions(grid, a, b) {
    [a, b].forEach(function (t, i) {
      if (t == null) return;
      var c = el('div', 'pp-tune-caption pp-tune-c' + (i + 1));
      c.textContent = t;
      grid.appendChild(c);
    });
  }

  function cellIn(grid, cls) {
    var c = el('div', 'pp-tune-cell ' + cls);
    grid.appendChild(c);
    return c;
  }

  // Small floating menu (distribution, font sizes, text styles). One open at
  // a time; closes on pick, Esc, outside press or panel scroll.
  var menuEl = null;
  function closeMenu() {
    if (!menuEl) return;
    var a = menuEl._anchor;
    var wasLayer = !!menuEl._layerMenu;
    menuEl.remove();
    menuEl = null;
    if (a) a.classList.remove('pp-tune-ibtn-open');
    if (wasLayer) core.hideOverlay();
    document.removeEventListener('pointerdown', menuOutside, true);
  }
  function menuOutside(e) {
    if (menuEl && !menuEl.contains(e.target) && !(menuEl._anchor && menuEl._anchor.contains(e.target))) closeMenu();
  }
  function popMenu(anchor, items, onPick, opts) {
    opts = opts || {};
    var same = menuEl && menuEl._anchor === anchor;
    closeMenu();
    if (same) return;
    var m = el('div', 'pp-tune-menu');
    m.setAttribute('role', 'menu');
    if (opts.label) m.setAttribute('aria-label', opts.label);
    m._anchor = anchor;
    if (opts.title) {
      var t = el('div', 'pp-tune-menu-title');
      t.textContent = opts.title;
      m.appendChild(t);
    }
    items.forEach(function (it) {
      if (it.sep) { m.appendChild(el('div', 'pp-tune-menu-sep')); return; }
      var b = el('button', 'pp-tune-menu-item' + (it.on ? ' pp-tune-menu-on' : ''));
      b.type = 'button';
      b.setAttribute('role', 'menuitemradio');
      b.setAttribute('aria-checked', it.on ? 'true' : 'false');
      b.innerHTML = '<span class="pp-tune-menu-check">' + (it.on ? IC.checkS : '') + '</span><span class="pp-tune-menu-label"></span>' +
        (it.hint ? '<span class="pp-tune-menu-hint"></span>' : '');
      b.children[1].textContent = it.label;
      if (it.hint) b.children[2].textContent = it.hint;
      b.addEventListener('click', function (e) { e.stopPropagation(); closeMenu(); onPick(it.value, it); });
      m.appendChild(b);
    });
    m.addEventListener('keydown', function (e) {
      e.stopPropagation();
      var list = Array.prototype.slice.call(m.querySelectorAll('.pp-tune-menu-item'));
      var i = list.indexOf(document.activeElement);
      if (e.key === 'Escape') { e.preventDefault(); closeMenu(); anchor.focus(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); (list[i + 1] || list[0]).focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); (list[i - 1] || list[list.length - 1]).focus(); }
      else if (e.key === 'Tab') closeMenu();
    });
    ['keyup', 'keypress', 'click'].forEach(function (t) { m.addEventListener(t, function (e) { e.stopPropagation(); }); });
    root.appendChild(m);
    var r = anchor.getBoundingClientRect();
    var w = m.offsetWidth, h = m.offsetHeight;
    var left = opts.alignRight ? r.right - w : r.left;
    left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
    var top = r.bottom + 4;
    if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 4);
    m.style.left = Math.round(left) + 'px';
    m.style.top = Math.round(top) + 'px';
    anchor.classList.add('pp-tune-ibtn-open');
    menuEl = m;
    document.addEventListener('pointerdown', menuOutside, true);
    var first = m.querySelector('.pp-tune-menu-on') || m.querySelector('.pp-tune-menu-item');
    if (first) safe(function () { first.focus({ preventScroll: true }); });
  }
  SIDE.body.addEventListener('scroll', closeMenu, { passive: true });

  function selectCell(grid, cls, title, options, value, onChange) {
    var cell = cellIn(grid, cls);
    var row = el('div', 'pp-tune-field pp-input-shell pp-tune-selrow');
    var s = document.createElement('select');
    s.className = 'pp-tune-select';
    s.setAttribute('aria-label', title);
    options.forEach(function (o) {
      var op = document.createElement('option');
      op.value = o[0];
      op.textContent = o[1];
      s.appendChild(op);
    });
    s.value = value;
    s.addEventListener('change', function () { onChange(s.value); });
    row.appendChild(s);
    row.appendChild(el('span', 'pp-tune-caret', IC.caretS));
    cell.appendChild(row);
    return s;
  }

  // Padding / margin, Figma style: horizontal + vertical fields and a square
  // toggle for independent sides (left, top / right, bottom).
  function spacingGroup(grid, group, label) {
    var node = S.sel;
    var it = itemFor(node);
    var val = function (p) { return it && it.props[p] ? it.props[p].to : readComputed(node, p); };
    if (S.linked[group] === undefined) {
      S.linked[group] = val(group + '-left') === val(group + '-right') && val(group + '-top') === val(group + '-bottom');
    }
    var linked = S.linked[group];
    captions(grid, label);
    var common = { units: ['px', 'rem'], min: group === 'padding' ? 0 : undefined, box: group, cls: 'pp-tune-spacing' };
    var name = group === 'padding' ? 'padding' : 'margin';
    var toggle = iconBtn(IC.sidesH, linked ? 'Independent ' + name : 'Horizontal / vertical ' + name, !linked, function () {
      S.linked[group] = !S.linked[group];
      renderPanel();
    });
    toggle.classList.add('pp-tune-c3', 'pp-tune-sq');
    var Cap = name.charAt(0).toUpperCase() + name.slice(1);
    if (linked) {
      grid.appendChild(makeField(Object.assign({ key: group + '-x', props: [group + '-left', group + '-right'], label: IC.padH, tip: 'Horizontal ' + name, title: group + '-left / ' + group + '-right', col: 1 }, common)));
      grid.appendChild(makeField(Object.assign({ key: group + '-y', props: [group + '-top', group + '-bottom'], label: IC.padV, tip: 'Vertical ' + name, title: group + '-top / ' + group + '-bottom', col: 2 }, common)));
      grid.appendChild(toggle);
    } else {
      var side = function (d, icon, col) {
        grid.appendChild(makeField(Object.assign({ props: [group + '-' + d], label: icon, tip: d.charAt(0).toUpperCase() + d.slice(1) + ' ' + name, title: group + '-' + d, col: col }, common)));
      };
      side('left', IC.padL, 1);
      side('top', IC.padT, 2);
      grid.appendChild(toggle);
      side('right', IC.padR, 1);
      side('bottom', IC.padB, 2);
    }
  }

  function hasText(node) {
    if (/^(IMG|svg|VIDEO|CANVAS|IFRAME|HR|BR)$/i.test(node.tagName)) return false;
    return !!(node.textContent || '').trim() || /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(node.tagName);
  }

  function cur(prop) {
    var it = itemFor(S.sel);
    return it && it.props[prop] ? it.props[prop].to : readComputed(S.sel, prop);
  }

  // Auto layout flow: block / row / column / wrap / grid, one control.
  function flowOf() {
    var d = cur('display');
    if (/grid/.test(d)) return 'grid';
    if (!/flex/.test(d)) return 'block';
    if (/wrap/.test(cur('flex-wrap')) && cur('flex-wrap') !== 'nowrap') return 'wrap';
    return /column/.test(cur('flex-direction')) ? 'column' : 'row';
  }

  function layoutModeOf() {
    var d = cur('display');
    if (/grid/.test(d)) return 'grid';
    if (/flex/.test(d)) return 'stack';
    return 'block';
  }

  /* ── Auto layout ───────────────────────────────────────── */
  // Figma auto layout mapped to CSS: + / − = display flex / block; direction
  // vertical / horizontal / wrap / grid; the 3x3 box = justify-content +
  // align-items (swapped for columns; justify-items + align-items in grid);
  // gap "Auto" = justify-content: space-between.
  var FLEXPOS = ['flex-start', 'center', 'flex-end'];
  var GRIDPOS = ['start', 'center', 'end'];
  var packMem = new WeakMap();

  function axisPos(v) {
    v = String(v || '');
    if (/center/.test(v)) return 1;
    if (/end|right|bottom/.test(v)) return 2;
    return 0;
  }

  function isDistributed(jc) { return /^space-/.test(jc || cur('justify-content')); }

  function toggleAuto(on) {
    var inl = /^inline/.test(cur('display'));
    if (on) {
      writeMany({ display: inl ? 'inline-flex' : 'flex', 'flex-direction': 'row', 'flex-wrap': 'nowrap' });
      return;
    }
    var it = itemFor(S.sel);
    var d = it && it.props.display;
    var m = { 'flex-direction': null, 'flex-wrap': null, 'justify-content': null, 'align-items': null, 'justify-items': null, 'grid-template-columns': null, 'grid-template-rows': null };
    // Auto layout added here: drop it again; else the page's own flex/grid becomes block.
    if (d && !/flex|grid/.test(d.from)) m.display = null;
    else m.display = inl ? 'inline-block' : 'block';
    writeMany(m);
  }

  function setDirection(v) {
    var inl = /^inline/.test(cur('display'));
    var it = itemFor(S.sel);
    var m;
    if (v === 'grid') {
      m = { display: inl ? 'inline-grid' : 'grid' };
      if (cur('grid-template-columns') === 'none') m['grid-template-columns'] = 'repeat(2, minmax(0, 1fr))';
    } else {
      m = { display: inl ? 'inline-flex' : 'flex', 'flex-direction': v === 'column' ? 'column' : 'row', 'flex-wrap': v === 'wrap' ? 'wrap' : 'nowrap' };
      if (it && it.props['grid-template-columns']) m['grid-template-columns'] = null;
      if (it && it.props['justify-items']) m['justify-items'] = null;
    }
    writeMany(m);
  }

  function directionControl(grid) {
    var cell = cellIn(grid, 'pp-tune-c12');
    var row = el('div', 'pp-tune-field pp-tune-segrow pp-tune-segbox pp-tune-dir pp-input-shell');
    var seg = segControl('Direction', [
      { v: 'column', icon: IC.dirCol, tip: 'Vertical layout' },
      { v: 'row', icon: IC.dirRow, tip: 'Horizontal layout' },
      { v: 'wrap', icon: IC.dirWrap, tip: 'Wrap' },
      { v: 'grid', icon: IC.dirGrid, tip: 'Grid' },
    ], flowOf(), function (v) { setTimeout(function () { setDirection(v); }, 0); });
    row.appendChild(seg);
    cell.appendChild(row);
  }

  function alignState() {
    if (layoutModeOf() === 'grid') return { grid: true, col: false, dist: false, x: axisPos(cur('justify-items')), y: axisPos(cur('align-items')) };
    var col = flowOf() === 'column';
    var jc = cur('justify-content');
    var main = axisPos(jc), cross = axisPos(cur('align-items'));
    return { col: col, dist: isDistributed(jc), x: col ? cross : main, y: col ? main : cross };
  }

  function pickAlign(x, y) {
    var st = alignState();
    if (st.grid) { writeMany({ 'justify-items': GRIDPOS[x], 'align-items': GRIDPOS[y] }); return; }
    var m = {};
    if (st.col) { m['align-items'] = FLEXPOS[x]; if (!st.dist) m['justify-content'] = FLEXPOS[y]; }
    else { m['align-items'] = FLEXPOS[y]; if (!st.dist) m['justify-content'] = FLEXPOS[x]; }
    writeMany(m);
  }

  var AL_NAMES = [['Top left', 'Top center', 'Top right'], ['Left', 'Center', 'Right'], ['Bottom left', 'Bottom center', 'Bottom right']];

  // The 3x3 box. The active cell shows Figma's three bars (CSS boxes); in
  // space-between the active line shows one bar per cell.
  function buildAlignBox() {
    var st = alignState();
    var box = el('div', 'pp-tune-al pp-input-shell ' + (st.col ? 'pp-tune-al-col' : 'pp-tune-al-row') + (st.dist ? ' pp-tune-al-dist' : ''));
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', 'Alignment');
    box._key = JSON.stringify(st);
    for (var y = 0; y < 3; y++) {
      for (var x = 0; x < 3; x++) {
        var on = st.dist ? (st.col ? x === st.x : y === st.y) : (x === st.x && y === st.y);
        var b = el('button', 'pp-tune-al-cell pp-tune-al-i' + (st.col ? y : x) + (on ? ' pp-tune-al-on' : ''));
        b.type = 'button';
        var tip = st.dist ? (st.col ? AL_NAMES[1][x] : AL_NAMES[y][1].replace('Center', 'Middle')) : AL_NAMES[y][x];
        if (st.dist) tip = (st.col ? ['Left', 'Center', 'Right'][x] : ['Top', 'Middle', 'Bottom'][y]) + ' (space between)';
        b.setAttribute('aria-label', 'Align ' + tip.toLowerCase());
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
        b.setAttribute('data-tip', tip);
        var g = el('span', 'pp-tune-al-g', '<i></i><i></i><i></i>');
        g.style.alignItems = FLEXPOS[st.col ? x : y];
        b.appendChild(g);
        (function (cx, cy) { b.addEventListener('click', function (e) { e.stopPropagation(); pickAlign(cx, cy); }); })(x, y);
        box.appendChild(b);
      }
    }
    return box;
  }

  function setDistribution(v) {
    var node = S.sel;
    var jc = cur('justify-content');
    if (v === 'packed') {
      if (isDistributed(jc)) writeMany({ 'justify-content': packMem.get(node) || 'flex-start' });
      return;
    }
    if (!isDistributed(jc)) packMem.set(node, jc);
    writeMany({ 'justify-content': v });
  }

  function alignControl(grid) {
    var cell = cellIn(grid, 'pp-tune-c1 pp-tune-alcell');
    var box = buildAlignBox();
    cell.appendChild(box);
    if (layoutModeOf() !== 'grid') {
      var more = iconBtn(IC.more, 'Distribution', undefined, function () {
        var jc = cur('justify-content');
        var d = isDistributed(jc) ? jc : 'packed';
        popMenu(more, [
          { value: 'packed', label: 'Packed', on: d === 'packed' },
          { value: 'space-between', label: 'Space between', on: d === 'space-between' },
          { value: 'space-around', label: 'Space around', on: d === 'space-around' },
          { value: 'space-evenly', label: 'Space evenly', on: d === 'space-evenly' },
        ], setDistribution, { label: 'Distribution', title: 'Spacing mode' });
      });
      more.classList.add('pp-tune-sq');
      cell.appendChild(more);
    }
    S.refreshers.push(function () {
      if (!box.isConnected) return;
      var st = JSON.stringify(alignState());
      if (st === box._key) return;
      var n = buildAlignBox();
      box.replaceWith(n);
      box = n;
    });
  }

  // Gap ("spacing between items"); the main-axis gap can be Auto.
  function gapField(host, props, icon, tip, main) {
    var def = { props: props, label: icon, tip: tip, title: props.join(' / '), units: ['px', 'rem'], min: 0, box: 'gap', cls: 'pp-tune-gap', placeholder: 'Auto' };
    if (main) {
      def.display = function () { return isDistributed() ? { text: 'Auto' } : null; };
      def.commit = function (f, text) {
        if (!/^auto$/i.test(text)) return false;
        if (!isDistributed()) {
          beginEdit();
          packMem.set(S.sel, cur('justify-content'));
          setValue(S.sel, 'justify-content', 'space-between');
          afterChange();
        } else refreshField(f);
        return true;
      };
      // A number returns the distribution to packed.
      def.onWrite = function (f, value) {
        if (value !== null && isDistributed()) setValue(S.sel, 'justify-content', packMem.get(S.sel) || 'flex-start');
      };
    }
    host.appendChild(makeField(def));
  }

  /* ── Sizing (Figma Layout: Fixed / Hug / Fill + Min/Max) ─ */
  function parentLayoutOf(node) {
    if (!node) return { kind: 'block', dir: null, el: null };
    var nc = cs(node);
    if (nc && (nc.position === 'absolute' || nc.position === 'fixed')) {
      return { kind: 'abs', dir: null, el: node.parentElement };
    }
    var p = node.parentElement;
    if (!p || p === document.documentElement) return { kind: 'block', dir: null, el: p };
    var pc = cs(p);
    if (!pc) return { kind: 'block', dir: null, el: p };
    if (/flex/.test(pc.display)) return { kind: 'flex', dir: /column/.test(pc.flexDirection) ? 'column' : 'row', el: p };
    if (/grid/.test(pc.display)) return { kind: 'grid', dir: null, el: p };
    return { kind: 'block', dir: null, el: p };
  }

  function propVal(node, prop) {
    var it = itemFor(node);
    return it && it.props[prop] ? it.props[prop].to : readComputed(node, prop);
  }

  function rawVal(node, prop) {
    var it = itemFor(node);
    if (it && it.props[prop]) return it.props[prop].to;
    return safe(function () { return node.style.getPropertyValue(prop); }, '') || '';
  }

  function detectSizeMode(node, axis) {
    var prop = axis === 'w' ? 'width' : 'height';
    var pl = parentLayoutOf(node);
    var isMain = pl.kind === 'flex' && ((pl.dir === 'row' && axis === 'w') || (pl.dir === 'column' && axis === 'h'));
    var rv = rawVal(node, prop).trim();
    var rf = rawVal(node, 'flex').trim();
    var c = cs(node) || {};
    if (isMain) {
      if (/^1\b/.test(rf) || (parseFloat(c.flexGrow) > 0 && !/^0\b/.test(rf))) return 'fill';
      if (rv === 'fit-content' || rv === 'max-content' || ((!rv || rv === 'auto') && /^0\s+0\s+auto/.test(rf))) return 'hug';
      if (rv === '100%') return 'fill';
      if (rv && /\d/.test(rv)) return 'fixed';
    }
    if (pl.kind === 'flex' && !isMain) {
      if (rv === 'fit-content' || rv === 'max-content') return 'hug';
      if (rv && /\d/.test(rv) && rv !== '100%') return 'fixed';
      if (propVal(node, 'align-self') === 'stretch') return 'fill';
    }
    if (pl.kind === 'grid') {
      var sp = axis === 'w' ? 'justify-self' : 'align-self';
      if (rv === 'fit-content' || rv === 'max-content') return 'hug';
      if (rv && /\d/.test(rv) && rv !== '100%') return 'fixed';
      if (propVal(node, sp) === 'stretch') return 'fill';
    }
    if (rv === '100%') return 'fill';
    if (rv === 'fit-content' || rv === 'max-content' || rv === 'auto') return 'hug';
    if (rv && /\d/.test(rv)) return 'fixed';
    if (axis === 'w') return /^inline/.test(c.display || '') ? 'hug' : 'fixed';
    return /^(IMG|SVG|VIDEO|CANVAS|IFRAME)$/i.test(node.tagName) ? 'fixed' : 'hug';
  }

  function applySizeMode1(node, axis, mode, fixedVal) {
    var prop = axis === 'w' ? 'width' : 'height';
    var minProp = axis === 'w' ? 'min-width' : 'min-height';
    var pl = parentLayoutOf(node);
    var isMain = pl.kind === 'flex' && ((pl.dir === 'row' && axis === 'w') || (pl.dir === 'column' && axis === 'h'));
    var r = node.getBoundingClientRect();
    var it = itemFor(node);
    if (mode === 'fixed') {
      var val = fixedVal || (Math.round(axis === 'w' ? r.width : r.height) + 'px');
      setValue1(node, prop, val);
      if (isMain) {
        if (it && it.props.flex) resetProp1(node, 'flex');
        if (parseFloat(cs(node).flexGrow) > 0) setValue1(node, 'flex-grow', '0');
        if (cs(node).flexBasis !== 'auto') setValue1(node, 'flex-basis', 'auto');
        setValue1(node, 'flex-shrink', '0');
      } else if (pl.kind === 'flex' && propVal(node, 'align-self') === 'stretch') {
        setValue1(node, 'align-self', 'flex-start');
      } else if (pl.kind === 'grid' && propVal(node, axis === 'w' ? 'justify-self' : 'align-self') === 'stretch') {
        setValue1(node, axis === 'w' ? 'justify-self' : 'align-self', 'start');
      }
      return;
    }
    if (mode === 'hug') {
      if (isMain) {
        resetProp1(node, 'flex-grow');
        resetProp1(node, 'flex-shrink');
        resetProp1(node, 'flex-basis');
        setValue1(node, 'flex', '0 0 auto');
        setValue1(node, prop, 'auto');
      } else {
        setValue1(node, prop, 'fit-content');
        if (pl.kind === 'flex' && it && it.props['align-self'] && it.props['align-self'].to === 'stretch') resetProp1(node, 'align-self');
        if (pl.kind === 'grid') {
          var gp = axis === 'w' ? 'justify-self' : 'align-self';
          if (it && it.props[gp] && it.props[gp].to === 'stretch') resetProp1(node, gp);
        }
      }
      return;
    }
    if (mode === 'fill') {
      if (isMain) {
        resetProp1(node, 'flex-grow');
        resetProp1(node, 'flex-shrink');
        resetProp1(node, 'flex-basis');
        setValue1(node, 'flex', '1 1 0');
        setValue1(node, minProp, '0px');
        setValue1(node, prop, 'auto');
      } else if (pl.kind === 'flex') {
        setValue1(node, 'align-self', 'stretch');
        setValue1(node, prop, 'auto');
      } else if (pl.kind === 'grid') {
        setValue1(node, axis === 'w' ? 'justify-self' : 'align-self', 'stretch');
        setValue1(node, prop, 'auto');
      } else {
        setValue1(node, prop, '100%');
      }
    }
  }

  function applySizeMode(axis, mode, fixedVal) {
    beginEdit();
    S.noFan = true;
    try {
      allSel().forEach(function (n) { applySizeMode1(n, axis, mode, fixedVal); });
    } finally { S.noFan = false; }
    afterChange();
    renderPanel();
  }

  function minMaxState(node) {
    var m = S.minMaxOpen.get(node);
    if (!m) { m = {}; S.minMaxOpen.set(node, m); }
    return m;
  }

  function hasMinMax(node, prop) {
    if (!node) return false;
    var m = S.minMaxOpen.get(node);
    if (m && m[prop] === true) return true;
    if (m && m[prop] === false) return false;
    var it = itemFor(node);
    var isMin = /^min-/.test(prop);
    if (it && it.props[prop]) {
      var v = it.props[prop].to;
      if (isMin && (v === '0px' || v === '0')) return false;
      if (!isMin && v === 'none') return false;
      return true;
    }
    var cv = readComputed(node, prop);
    if (isMin) return cv && cv !== 'auto' && parseFloat(cv) > 0;
    return cv && cv !== 'none' && cv !== 'auto';
  }

  function toggleMinMax(prop, show) {
    var m = minMaxState(S.sel);
    if (show) {
      m[prop] = true;
      S.focusProp = prop;
      renderPanel();
      return;
    }
    m[prop] = false;
    beginEdit();
    S.noFan = true;
    try {
      var isMin = /^min-/.test(prop);
      allSel().forEach(function (n) {
        var nm = minMaxState(n);
        nm[prop] = false;
        var it = itemFor(n);
        if (it && it.props[prop]) resetProp1(n, prop);
        var cv = readComputed(n, prop);
        var pageHas = isMin ? (cv && cv !== 'auto' && parseFloat(cv) > 0) : (cv && cv !== 'none' && cv !== 'auto');
        if (pageHas) setValue1(n, prop, isMin ? '0px' : 'none');
      });
    } finally { S.noFan = false; }
    afterChange();
    renderPanel();
  }

  function sizeField(grid, axis) {
    var prop = axis === 'w' ? 'width' : 'height';
    var otherAxis = axis === 'w' ? 'h' : 'w';
    var otherProp = axis === 'w' ? 'height' : 'width';
    var label = axis === 'w' ? 'W' : 'H';
    var minP = 'min-' + prop, maxP = 'max-' + prop;
    var hasBound = hasMinMax(S.sel, minP) || hasMinMax(S.sel, maxP);
    var fRow = makeField({
      props: [prop],
      label: label,
      tip: axis === 'w' ? 'Width' : 'Height',
      title: prop,
      units: ['px', '%', 'rem'],
      min: 0,
      col: axis === 'w' ? 1 : 2,
      display: function () {
        var modes = allSel().map(function (n) { return detectSizeMode(n, axis); });
        var first = modes[0];
        if (modes.some(function (m) { return m !== first; })) return { text: 'Mixed', mixed: true };
        if (first === 'hug') return { text: 'Hug' };
        if (first === 'fill') return { text: 'Fill' };
        return null;
      },
      commit: function (f, text) {
        var t = text.trim().toLowerCase();
        if (t === 'hug') { applySizeMode(axis, 'hug'); return true; }
        if (t === 'fill') { applySizeMode(axis, 'fill'); return true; }
        return false;
      },
      onWrite: function (f, value) {
        if (value === null) return;
        S.noFan = true;
        try {
          allSel().forEach(function (n) {
            applySizeMode1(n, axis, 'fixed', value);
            var ratio = S.aspectLock.get(n);
            if (ratio && /^\d/.test(value)) {
              var px = toPx(parseFloat(value), (value.match(/[a-z%]+$/i) || ['px'])[0], n, prop);
              if (px > 0) {
                var linked = Math.max(1, Math.round(axis === 'w' ? px / ratio : px * ratio)) + 'px';
                applySizeMode1(n, otherAxis, 'fixed', linked);
              }
            }
          });
        } finally { S.noFan = false; }
      },
    });
    if (hasBound) fRow.classList.add('pp-tune-has-bounds');
    var drop = el('button', 'pp-tune-drop', IC.caretS);
    drop.type = 'button';
    drop.setAttribute('aria-label', (axis === 'w' ? 'Width' : 'Height') + ' resizing');
    drop.addEventListener('click', function (e) {
      e.stopPropagation();
      var mode = detectSizeMode(S.sel, axis);
      var pl = parentLayoutOf(S.sel);
      var canFill = pl.kind === 'flex' || pl.kind === 'grid' || axis === 'w' || pl.kind === 'block';
      var minOn = hasMinMax(S.sel, minP);
      var maxOn = hasMinMax(S.sel, maxP);
      var items = [
        { value: 'fixed', label: axis === 'w' ? 'Fixed width' : 'Fixed height', on: mode === 'fixed' },
        { value: 'hug', label: 'Hug contents', on: mode === 'hug' },
      ];
      if (canFill) items.push({ value: 'fill', label: 'Fill container', on: mode === 'fill' });
      items.push({ sep: true });
      items.push({ value: 'min', label: (minOn ? 'Remove ' : 'Add ') + 'min ' + prop });
      items.push({ value: 'max', label: (maxOn ? 'Remove ' : 'Add ') + 'max ' + prop });
      popMenu(drop, items, function (v) {
        if (v === 'min') toggleMinMax(minP, !minOn);
        else if (v === 'max') toggleMinMax(maxP, !maxOn);
        else applySizeMode(axis, v);
      }, { alignRight: true, label: prop + ' resizing' });
    });
    var fieldEl = fRow.querySelector('.pp-tune-field') || fRow;
    fieldEl.classList.add('pp-tune-has-drop');
    fieldEl.appendChild(drop);
    grid.appendChild(fRow);
  }

  function sizeBlock(grid) {
    captions(grid, 'Dimensions');
    sizeField(grid, 'w');
    sizeField(grid, 'h');
    var locked = S.aspectLock.has(S.sel);
    var lockBtn = iconBtn(locked ? IC.link : IC.unlink, locked ? 'Unlock aspect ratio' : 'Lock aspect ratio', locked, function () {
      var next = !S.aspectLock.has(S.sel);
      allSel().forEach(function (n) {
        if (next) {
          var r = n.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) S.aspectLock.set(n, r.width / r.height);
        } else S.aspectLock.delete(n);
      });
      renderPanel();
    });
    cellIn(grid, 'pp-tune-c3').appendChild(lockBtn);

    [['min-width', 'Min W'], ['max-width', 'Max W'], ['min-height', 'Min H'], ['max-height', 'Max H']].forEach(function (pair) {
      var p = pair[0], lbl = pair[1];
      if (!hasMinMax(S.sel, p)) return;
      grid.appendChild(makeField({ props: [p], label: lbl, tip: p, title: p, units: ['px', '%', 'rem'], min: 0, col: '12', cls: 'pp-tune-minmax' }));
      cellIn(grid, 'pp-tune-c3').appendChild(iconBtn(IC.minusH, 'Remove ' + p, undefined, function () { toggleMinMax(p, false); }));
    });
  }

  /* ── Position (Figma UI3: Align, X/Y, Absolute, Constraints, Rotation) ─ */
  function readRotation(node) {
    var v = propVal(node, 'transform');
    if (!v || v === 'none') return 0;
    var rm = /rotate\(\s*([-+]?[\d.]+)deg\s*\)/i.exec(v);
    if (rm) return Math.round(parseFloat(rm[1]));
    var mm = /matrix\(\s*([-+]?[\d.eE+-]+)\s*,\s*([-+]?[\d.eE+-]+)/i.exec(v);
    if (mm) return Math.round(Math.atan2(parseFloat(mm[2]), parseFloat(mm[1])) * 180 / Math.PI);
    return 0;
  }

  function parseTranslate(v) {
    if (!v || v === 'none') return ['0px', '0px'];
    var parts = String(v).trim().split(/\s+/);
    return [parts[0] || '0px', parts[1] || '0px'];
  }

  function writeTranslate1(node, tx, ty) {
    var zx = !tx || tx === '0' || tx === '0px' || tx === '0%';
    var zy = !ty || ty === '0' || ty === '0px' || ty === '0%';
    if (zx && zy) {
      var it = itemFor(node);
      if (it && it.props.translate) resetProp1(node, 'translate');
      else setValue1(node, 'translate', 'none');
    } else {
      setValue1(node, 'translate', (tx || '0px') + ' ' + (ty || '0px'));
    }
  }

  function alignToParent(dir) {
    beginEdit();
    S.noFan = true;
    try {
      allSel().forEach(function (n) {
        var pos = propVal(n, 'position');
        var isAbs = pos === 'absolute' || pos === 'fixed';
        var tr = parseTranslate(propVal(n, 'translate'));
        if (isAbs) {
          if (dir === 'left') { setValue1(n, 'left', '0px'); setValue1(n, 'right', 'auto'); writeTranslate1(n, '0px', tr[1]); }
          else if (dir === 'center-h') { setValue1(n, 'left', '50%'); setValue1(n, 'right', 'auto'); writeTranslate1(n, '-50%', tr[1]); }
          else if (dir === 'right') { setValue1(n, 'right', '0px'); setValue1(n, 'left', 'auto'); writeTranslate1(n, '0px', tr[1]); }
          else if (dir === 'top') { setValue1(n, 'top', '0px'); setValue1(n, 'bottom', 'auto'); writeTranslate1(n, tr[0], '0px'); }
          else if (dir === 'center-v') { setValue1(n, 'top', '50%'); setValue1(n, 'bottom', 'auto'); writeTranslate1(n, tr[0], '-50%'); }
          else if (dir === 'bottom') { setValue1(n, 'bottom', '0px'); setValue1(n, 'top', 'auto'); writeTranslate1(n, tr[0], '0px'); }
          return;
        }
        var pl = parentLayoutOf(n);
        if (pl.kind === 'flex') {
          var row = pl.dir === 'row';
          if (dir === 'left') { if (row) { setValue1(n, 'margin-left', '0px'); setValue1(n, 'margin-right', 'auto'); } else setValue1(n, 'align-self', 'flex-start'); }
          else if (dir === 'center-h') { if (row) { setValue1(n, 'margin-left', 'auto'); setValue1(n, 'margin-right', 'auto'); } else setValue1(n, 'align-self', 'center'); }
          else if (dir === 'right') { if (row) { setValue1(n, 'margin-left', 'auto'); setValue1(n, 'margin-right', '0px'); } else setValue1(n, 'align-self', 'flex-end'); }
          else if (dir === 'top') { if (!row) { setValue1(n, 'margin-top', '0px'); setValue1(n, 'margin-bottom', 'auto'); } else setValue1(n, 'align-self', 'flex-start'); }
          else if (dir === 'center-v') { if (!row) { setValue1(n, 'margin-top', 'auto'); setValue1(n, 'margin-bottom', 'auto'); } else setValue1(n, 'align-self', 'center'); }
          else if (dir === 'bottom') { if (!row) { setValue1(n, 'margin-top', 'auto'); setValue1(n, 'margin-bottom', '0px'); } else setValue1(n, 'align-self', 'flex-end'); }
        } else if (pl.kind === 'grid') {
          if (dir === 'left') setValue1(n, 'justify-self', 'start');
          else if (dir === 'center-h') setValue1(n, 'justify-self', 'center');
          else if (dir === 'right') setValue1(n, 'justify-self', 'end');
          else if (dir === 'top') setValue1(n, 'align-self', 'start');
          else if (dir === 'center-v') setValue1(n, 'align-self', 'center');
          else if (dir === 'bottom') setValue1(n, 'align-self', 'end');
        } else {
          if (dir === 'left') { setValue1(n, 'margin-left', '0px'); setValue1(n, 'margin-right', 'auto'); }
          else if (dir === 'center-h') { setValue1(n, 'margin-left', 'auto'); setValue1(n, 'margin-right', 'auto'); }
          else if (dir === 'right') { setValue1(n, 'margin-left', 'auto'); setValue1(n, 'margin-right', '0px'); }
        }
      });
    } finally { S.noFan = false; }
    afterChange();
  }

  function toggleAbsolute() {
    var curPos = propVal(S.sel, 'position');
    var turnOn = curPos !== 'absolute' && curPos !== 'fixed';
    beginEdit();
    S.noFan = true;
    try {
      allSel().forEach(function (n) {
        if (turnOn) {
          var r = n.getBoundingClientRect();
          var p = n.parentElement;
          var pr = p ? p.getBoundingClientRect() : { left: 0, top: 0 };
          if (p && p !== document.body && p !== document.documentElement && cs(p).position === 'static') {
            setValue1(p, 'position', 'relative');
          }
          setValue1(n, 'position', 'absolute');
          setValue1(n, 'left', Math.round(r.left - pr.left) + 'px');
          setValue1(n, 'top', Math.round(r.top - pr.top) + 'px');
        } else {
          var it = itemFor(n);
          if (it && it.props.position) resetProp1(n, 'position');
          else setValue1(n, 'position', 'static');
          ['left', 'top', 'right', 'bottom', 'translate'].forEach(function (p) { resetProp1(n, p); });
        }
      });
    } finally { S.noFan = false; }
    afterChange();
    renderPanel();
  }

  function detectConstraint(node, axis) {
    var a = axis === 'h' ? 'left' : 'top';
    var b = axis === 'h' ? 'right' : 'bottom';
    var va = rawVal(node, a).trim();
    var vb = rawVal(node, b).trim();
    var tr = parseTranslate(propVal(node, 'translate'));
    var tAxis = axis === 'h' ? tr[0] : tr[1];
    if (va === '50%' && /^-50%$/.test(tAxis)) return 'center';
    if (/%$/.test(va) && /%$/.test(vb)) return 'scale';
    if (va && va !== 'auto' && vb && vb !== 'auto') return axis === 'h' ? 'lr' : 'tb';
    if (vb && vb !== 'auto' && (!va || va === 'auto')) return b;
    return a;
  }

  function applyConstraint(axis, mode) {
    beginEdit();
    S.noFan = true;
    try {
      allSel().forEach(function (n) {
        var r = n.getBoundingClientRect();
        var p = n.offsetParent || n.parentElement;
        var pr = p ? p.getBoundingClientRect() : { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight, width: window.innerWidth, height: window.innerHeight };
        var tr = parseTranslate(propVal(n, 'translate'));
        if (axis === 'h') {
          var lPx = Math.round(r.left - pr.left);
          var rPx = Math.round(pr.right - r.right);
          if (mode === 'left') { setValue1(n, 'left', lPx + 'px'); setValue1(n, 'right', 'auto'); writeTranslate1(n, '0px', tr[1]); }
          else if (mode === 'right') { setValue1(n, 'right', rPx + 'px'); setValue1(n, 'left', 'auto'); writeTranslate1(n, '0px', tr[1]); }
          else if (mode === 'lr') { setValue1(n, 'left', lPx + 'px'); setValue1(n, 'right', rPx + 'px'); setValue1(n, 'width', 'auto'); writeTranslate1(n, '0px', tr[1]); }
          else if (mode === 'center') { setValue1(n, 'left', '50%'); setValue1(n, 'right', 'auto'); writeTranslate1(n, '-50%', tr[1]); }
          else if (mode === 'scale') {
            var lp = pr.width ? round((r.left - pr.left) / pr.width * 100, 1) : 0;
            var rp = pr.width ? round((pr.right - r.right) / pr.width * 100, 1) : 0;
            setValue1(n, 'left', lp + '%'); setValue1(n, 'right', rp + '%'); setValue1(n, 'width', 'auto'); writeTranslate1(n, '0px', tr[1]);
          }
        } else {
          var tPx = Math.round(r.top - pr.top);
          var bPx = Math.round(pr.bottom - r.bottom);
          if (mode === 'top') { setValue1(n, 'top', tPx + 'px'); setValue1(n, 'bottom', 'auto'); writeTranslate1(n, tr[0], '0px'); }
          else if (mode === 'bottom') { setValue1(n, 'bottom', bPx + 'px'); setValue1(n, 'top', 'auto'); writeTranslate1(n, tr[0], '0px'); }
          else if (mode === 'tb') { setValue1(n, 'top', tPx + 'px'); setValue1(n, 'bottom', bPx + 'px'); setValue1(n, 'height', 'auto'); writeTranslate1(n, tr[0], '0px'); }
          else if (mode === 'center') { setValue1(n, 'top', '50%'); setValue1(n, 'bottom', 'auto'); writeTranslate1(n, tr[0], '-50%'); }
          else if (mode === 'scale') {
            var tp = pr.height ? round((r.top - pr.top) / pr.height * 100, 1) : 0;
            var bp = pr.height ? round((pr.bottom - r.bottom) / pr.height * 100, 1) : 0;
            setValue1(n, 'top', tp + '%'); setValue1(n, 'bottom', bp + '%'); setValue1(n, 'height', 'auto'); writeTranslate1(n, tr[0], '0px');
          }
        }
      });
    } finally { S.noFan = false; }
    afterChange();
  }

  function positionSection() {
    var pos = cur('position');
    var isPos = pos && pos !== 'static';
    var isAbs = pos === 'absolute' || pos === 'fixed';
    var g = section('position', 'Position');

    // Alignment-to-parent bar (6 icon buttons: H left/center/right | V top/center/bottom).
    var alRow = el('div', 'pp-tune-albar pp-tune-c123');
    var pl = parentLayoutOf(S.sel);
    var vOff = !isAbs && pl.kind === 'block';
    [
      ['left', IC.alLeft, 'Align left', false],
      ['center-h', IC.alCenterH, 'Align horizontal centers', false],
      ['right', IC.alRight, 'Align right', false],
      ['sep'],
      ['top', IC.alTop, 'Align top', vOff],
      ['center-v', IC.alCenterV, 'Align vertical centers', vOff],
      ['bottom', IC.alBottom, 'Align bottom', vOff],
    ].forEach(function (b) {
      if (b[0] === 'sep') { alRow.appendChild(el('span', 'pp-tune-albar-sep')); return; }
      var btn = el('button', 'pp-tune-albar-btn', b[1]);
      btn.type = 'button';
      btn.setAttribute('data-tip', b[2]);
      btn.setAttribute('aria-label', b[2]);
      if (b[3]) btn.disabled = true;
      btn.addEventListener('click', function (e) { e.stopPropagation(); alignToParent(b[0]); });
      alRow.appendChild(btn);
    });
    g.appendChild(alRow);

    // X / Y fields (disabled unless positioned — never faked with translate) + Absolute position toggle.
    var xRow = makeField({
      props: ['left'], label: 'X', tip: isPos ? 'X (left)' : 'X (enable Absolute position to edit)', title: 'left', units: ['px', 'rem', '%'], col: 1,
      display: !isPos ? function () { return { text: String(Math.round(S.sel.offsetLeft || 0)) }; } : undefined,
    });
    var yRow = makeField({
      props: ['top'], label: 'Y', tip: isPos ? 'Y (top)' : 'Y (enable Absolute position to edit)', title: 'top', units: ['px', 'rem', '%'], col: 2,
      display: !isPos ? function () { return { text: String(Math.round(S.sel.offsetTop || 0)) }; } : undefined,
    });
    if (!isPos) {
      [xRow, yRow].forEach(function (r) {
        r.classList.add('pp-tune-disabled');
        var inp = r.querySelector('input');
        if (inp) inp.disabled = true;
      });
    }
    g.appendChild(xRow);
    g.appendChild(yRow);
    cellIn(g, 'pp-tune-c3').appendChild(iconBtn(
      IC.ignoreLayout,
      isAbs ? 'Return to layout flow' : 'Absolute position (ignore auto layout)',
      isAbs,
      toggleAbsolute
    ));

    // Constraints (shown for absolute / fixed elements).
    if (isAbs) {
      captions(g, 'Constraints');
      var hSel = selectCell(g, 'pp-tune-c1', 'Horizontal constraint', [
        ['left', 'Left'], ['right', 'Right'], ['lr', 'Left & Right'], ['center', 'Center'], ['scale', 'Scale'],
      ], detectConstraint(S.sel, 'h'), function (v) { applyConstraint('h', v); });
      var vSel = selectCell(g, 'pp-tune-c2', 'Vertical constraint', [
        ['top', 'Top'], ['bottom', 'Bottom'], ['tb', 'Top & Bottom'], ['center', 'Center'], ['scale', 'Scale'],
      ], detectConstraint(S.sel, 'v'), function (v) { applyConstraint('v', v); });
      S.refreshers.push(function () {
        hSel.value = detectConstraint(S.sel, 'h');
        vSel.value = detectConstraint(S.sel, 'v');
      });
    }

    // Rotation (transform: rotate) + Z-index when positioned.
    g.appendChild(makeField({
      props: ['transform'], key: 'rotation', label: IC.angle, tip: 'Rotation', title: 'transform: rotate',
      kind: 'num', step: 1, col: 1,
      readNum: function () { return readRotation(S.sel); },
      display: function () {
        var degs = allSel().map(readRotation);
        if (degs.some(function (d) { return d !== degs[0]; })) return { text: 'Mixed', mixed: true };
        return { text: degs[0] + '°' };
      },
      toValue: function (n) {
        var r = Math.round(n);
        return r === 0 ? 'none' : 'rotate(' + r + 'deg)';
      },
      commit: function (f, text) {
        var n = parseFloat(String(text).replace(/°|deg/gi, '').trim());
        if (isNaN(n)) return false;
        beginEdit();
        var r = Math.round(n);
        writeField(f, r === 0 ? 'none' : 'rotate(' + r + 'deg)');
        afterChange();
        return true;
      },
    }));
    if (isPos) {
      g.appendChild(makeField({ props: ['z-index'], label: 'Z', tip: 'Z-index', title: 'z-index', kind: 'num', step: 1, col: 2 }));
    }
  }

  function autoLayoutSection() {
    var auto = layoutModeOf() !== 'block';
    var isWrap = !S.multi.length && !!wrapFor(S.sel);
    var acts = [];
    if (isWrap) {
      acts.push(iconBtn(IC.unwrapFrame, 'Remove auto layout wrapper', undefined, function () { unwrapSelected(S.sel); }));
    } else if (S.multi.length || !auto) {
      acts.push(iconBtn(IC.wrapFrame, 'Wrap in auto layout', undefined, function () { wrapSelected(); }));
    }
    acts.push(iconBtn(auto ? IC.minusH : IC.plusH, auto ? 'Remove auto layout' : 'Add auto layout', undefined, function () { toggleAuto(!auto); }));
    var g = section('layout', auto ? 'Auto layout' : 'Layout', acts);
    if (auto) directionControl(g);
    sizeBlock(g);
    if (auto) {
      var mode = layoutModeOf(), fl = flowOf();
      captions(g, 'Alignment', 'Gap');
      alignControl(g);
      var gaps = cellIn(g, 'pp-tune-c2 pp-tune-stack');
      if (mode === 'grid') {
        gapField(gaps, ['column-gap'], IC.gapH, 'Horizontal gap', false);
        gapField(gaps, ['row-gap'], IC.gapV, 'Vertical gap', false);
        captions(g, 'Columns', 'Rows');
        g.appendChild(makeField({ props: ['grid-template-columns'], key: 'grid-template-columns', label: IC.colsL, tip: 'Columns', title: 'grid-template-columns', kind: 'cols', step: 1, min: 1, col: 1 }));
        g.appendChild(makeField({ props: ['grid-template-rows'], key: 'grid-template-rows', label: IC.rowsL, tip: 'Rows', title: 'grid-template-rows', kind: 'cols', step: 1, min: 1, col: 2 }));
      } else if (fl === 'wrap') {
        gapField(gaps, ['column-gap'], IC.gapH, 'Horizontal gap between items', true);
        gapField(gaps, ['row-gap'], IC.gapV, 'Vertical gap between rows', false);
      } else {
        gapField(gaps, ['gap'], fl === 'column' ? IC.gapV : IC.gapH, 'Spacing between items', true);
      }
    }
    spacingGroup(g, 'padding', 'Padding');
    spacingGroup(g, 'margin', 'Margin');
    clipControl(g, true);
  }

  /* ── Typography helpers ────────────────────────────────── */
  var WEIGHTS = { 100: 'Thin', 200: 'Extra Light', 300: 'Light', 400: 'Regular', 500: 'Medium', 600: 'Semi Bold', 700: 'Bold', 800: 'Extra Bold', 900: 'Black' };
  function weightName(v) {
    if (v === 'normal') v = '400';
    if (v === 'bold') v = '700';
    return WEIGHTS[v] ? WEIGHTS[v] : String(v);
  }

  // The family's Google Fonts weights when known, else the full scale.
  function fontWeights() {
    var all = [100, 200, 300, 400, 500, 600, 700, 800, 900];
    var e = GF.byName[firstFamily(cur('font-family'))];
    if (!e) return all;
    var m = /wght@([\d.;]+)/.exec(e[2] || '');
    if (!m) return [400];
    var r = /^(\d+)\.\.(\d+)$/.exec(m[1]);
    if (r) return all.filter(function (w) { return w >= +r[1] && w <= +r[2]; });
    var l = m[1].split(';').map(Number).filter(function (w) { return WEIGHTS[w]; });
    return l.length ? l : all;
  }

  var FONT_SIZES = [10, 11, 12, 13, 14, 16, 18, 20, 24, 28, 32, 36, 40, 48, 64, 72, 96];

  // Vertical text alignment: flex -> align-items (row) / justify-content
  // (column); table-cell / inline -> vertical-align; a block with free height
  // and only text becomes a flex column; anything else is disabled.
  function vAlignMode() {
    var node = S.sel;
    var d = cur('display');
    if (/flex/.test(d)) return /column/.test(cur('flex-direction')) ? 'jc' : 'ai';
    if (/grid/.test(d)) return 'ai';
    if (/table-cell|^inline/.test(d)) return 'va';
    if (!/^(block|flow-root|list-item)$/.test(d)) return null;
    if (node.children.length && !isPureText(node)) return null;
    var c = cs(node);
    var inner = node.clientHeight - (parseFloat(c.paddingTop) || 0) - (parseFloat(c.paddingBottom) || 0);
    var h = safe(function () { var r = document.createRange(); r.selectNodeContents(node); return r.getBoundingClientRect().height; }, inner);
    return inner - h > 2 ? 'make' : null;
  }

  var VNAMES = ['top', 'middle', 'bottom'];
  function vAlignValue(mode) {
    if (mode === 'ai') return VNAMES[axisPos(cur('align-items'))];
    if (mode === 'jc') return VNAMES[axisPos(cur('justify-content'))];
    if (mode === 'va') { var v = cur('vertical-align'); return VNAMES.indexOf(v) !== -1 ? v : null; }
    return null;
  }

  function setVAlign(mode, v) {
    var i = VNAMES.indexOf(v);
    if (i < 0) return;
    if (mode === 'ai') writeMany({ 'align-items': FLEXPOS[i] });
    else if (mode === 'jc') writeMany({ 'justify-content': FLEXPOS[i] });
    else if (mode === 'va') writeMany({ 'vertical-align': v });
    else if (mode === 'make') writeMany({ display: 'flex', 'flex-direction': 'column', 'justify-content': FLEXPOS[i] });
  }

  function vAlignCell(grid) {
    var mode = vAlignMode();
    var cell = cellIn(grid, 'pp-tune-c2');
    var row = el('div', 'pp-tune-field pp-tune-segrow pp-tune-segbox pp-input-shell' + (mode ? '' : ' pp-tune-disabled'));
    if (!mode) row.setAttribute('data-tip', 'Vertical alignment needs flex, table-cell, inline or a block with a set height');
    var seg = segControl('Vertical alignment', [
      { v: 'top', icon: IC.vTop, tip: 'Align top' },
      { v: 'middle', icon: IC.vMid, tip: 'Align middle' },
      { v: 'bottom', icon: IC.vBot, tip: 'Align bottom' },
    ], vAlignValue(mode), function (v) { setTimeout(function () { setVAlign(mode, v); }, 0); }, true);
    row.appendChild(seg);
    cell.appendChild(row);
    S.refreshers.push(function () { if (mode) setSeg(seg, vAlignValue(mode)); });
  }

  // Text styles used on the page (Figma's styles button): pick one to copy it.
  function pageTextStyles() {
    var seen = {}, out = [];
    var nodes = document.body ? document.body.querySelectorAll('h1,h2,h3,h4,h5,h6,p,li,a,button,label,small,strong,blockquote,figcaption,td,th,span') : [];
    for (var i = 0, n = 0; i < nodes.length && n < 800; i++) {
      var nd = nodes[i];
      if (root.contains(nd) || !(nd.textContent || '').trim()) continue;
      n++;
      var c = cs(nd);
      if (!c || c.display === 'none') continue;
      var st = { 'font-family': c.fontFamily, 'font-size': c.fontSize, 'font-weight': c.fontWeight, 'line-height': c.lineHeight, 'letter-spacing': c.letterSpacing };
      var key = [firstFamily(st['font-family']), st['font-size'], st['font-weight'], st['line-height'], st['letter-spacing']].join('|');
      if (!seen[key]) { seen[key] = { n: 0, tag: nd.tagName.toLowerCase(), st: st, key: key }; out.push(seen[key]); }
      seen[key].n++;
    }
    out.sort(function (x, y) { return parseFloat(y.st['font-size']) - parseFloat(x.st['font-size']) || y.n - x.n; });
    return out.slice(0, 12);
  }

  function textStylesMenu(btn) {
    var list = pageTextStyles();
    var mine = [firstFamily(cur('font-family')), cur('font-size'), cur('font-weight'), cur('line-height'), cur('letter-spacing')].join('|');
    popMenu(btn, list.map(function (s) {
      var lh = s.st['line-height'] === 'normal' ? 'Auto' : fmtNum(parseFloat(s.st['line-height']));
      return { value: s, on: s.key === mine, label: firstFamily(s.st['font-family']) + ' ' + weightName(s.st['font-weight']) + ' \u00b7 ' + fmtNum(parseFloat(s.st['font-size'])) + '/' + lh, hint: s.tag };
    }), function (s) { writeMany(s.st); }, { alignRight: true, label: 'Text styles', title: 'Text styles on this page' });
  }

  function typographySection() {
    var stylesBtn = iconBtn(IC.styles, 'Text styles on this page', undefined, function () { textStylesMenu(stylesBtn); });
    var g = section('type', 'Typography', [stylesBtn]);
    textRow(g);
    fontPicker(g);
    // Weight: any numeric value (variable fonts take e.g. 450), scrubbable,
    // arrows step 10 (Shift 100); names like "semibold" also work; the caret
    // lists the family's named weights.
    var wf = makeField({ props: ['font-weight'], label: ic('weight', 14), tip: 'Font weight', title: 'font-weight', kind: 'num', step: 10, min: 1, max: 1000, col: 1,
      commit: function (f, text) {
        var key = String(text).toLowerCase().replace(/[\s_-]/g, '');
        var named = { thin: 100, hairline: 100, extralight: 200, ultralight: 200, light: 300, regular: 400, normal: 400, book: 400, medium: 500, semibold: 600, demibold: 600, bold: 700, extrabold: 800, ultrabold: 800, black: 900, heavy: 900 }[key];
        if (!named) return false;
        beginEdit(); writeField(f, String(named)); afterChange();
        return true;
      } });
    g.appendChild(wf);
    var wfield = S.fields[S.fields.length - 1];
    var wcaret = el('button', 'pp-tune-caret pp-tune-caret-btn', IC.caretS);
    wcaret.type = 'button';
    wcaret.setAttribute('aria-label', 'Font weights');
    wcaret.setAttribute('data-tip', 'Font weights');
    wcaret.addEventListener('click', function (e) {
      e.stopPropagation();
      var now = parseFloat(readComputed(S.sel, 'font-weight'));
      popMenu(wcaret, fontWeights().map(function (w) { return { value: w, label: WEIGHTS[w] || String(w), hint: String(w), on: Math.abs(now - w) < 0.01 }; }), function (w) {
        beginEdit();
        writeField(wfield, String(w));
        afterChange();
      }, { alignRight: true, label: 'Font weights' });
    });
    wfield.row.insertBefore(wcaret, wfield.dot);
    var sizeCell = makeField({ props: ['font-size'], label: IC.sizeL, tip: 'Font size', title: 'font-size', units: ['px', 'rem'], min: 0, col: 2 });
    g.appendChild(sizeCell);
    var sf = S.fields[S.fields.length - 1];
    var caret = el('button', 'pp-tune-caret pp-tune-caret-btn', IC.caretS);
    caret.type = 'button';
    caret.setAttribute('aria-label', 'Font sizes');
    caret.setAttribute('data-tip', 'Font sizes');
    caret.addEventListener('click', function (e) {
      e.stopPropagation();
      var now = parseFloat(readComputed(S.sel, 'font-size'));
      popMenu(caret, FONT_SIZES.map(function (n) { return { value: n, label: String(n), on: Math.abs(now - n) < 0.01 }; }), function (n) {
        beginEdit();
        writeField(sf, sf.unit === 'rem' ? fmtNum(n / rootFontSize()) + 'rem' : n + 'px');
        afterChange();
      }, { alignRight: true, label: 'Font sizes' });
    });
    sf.row.insertBefore(caret, sf.dot);

    captions(g, 'Line height', 'Letter spacing');
    g.appendChild(makeField({ props: ['line-height'], label: IC.leadingL, tip: 'Line height', title: 'line-height', units: ['%', 'px', ''], unit: '%', min: 0, col: 1,
      display: function () { return cur('line-height') === 'normal' ? { text: 'Auto' } : null; },
      commit: function (f, text) {
        if (!/^auto$/i.test(text)) return false;
        beginEdit(); writeField(f, 'normal'); afterChange();
        return true;
      } }));
    g.appendChild(makeField({ props: ['letter-spacing'], label: IC.trackingL, tip: 'Letter spacing', title: 'letter-spacing', units: ['%', 'px'], unit: '%', emPct: true, col: 2,
      commit: function (f, text) {
        var m = /^(-?\d*\.?\d+)\s*%$/.exec(text);
        if (!m) return false;
        beginEdit(); writeField(f, round(parseFloat(m[1]) / 100, 4) + 'em'); afterChange();
        return true;
      } }));

    captions(g, 'Alignment');
    g.appendChild(makeField({ props: ['text-align'], label: '', title: 'text-align', kind: 'seg', col: 1, stretch: true, cls: 'pp-tune-segcell', options: [
      { v: 'left', icon: IC.alignLeft, tip: 'Align left' }, { v: 'center', icon: IC.alignCenter, tip: 'Align center' },
      { v: 'right', icon: IC.alignRight, tip: 'Align right' }] }));
    vAlignCell(g);
    var det = iconBtn(IC.sliders, S.typeDetails ? 'Hide type details' : 'Type details', !!S.typeDetails, function () {
      S.typeDetails = !S.typeDetails;
      renderPanel();
    });
    det.classList.add('pp-tune-c3', 'pp-tune-sq');
    g.appendChild(det);
    if (S.typeDetails) {
      captions(g, 'Case', 'Decoration');
      g.appendChild(makeField({ props: ['text-transform'], title: 'Case (text-transform)', kind: 'select', col: 1,
        options: [['none', 'As typed'], ['uppercase', 'Uppercase'], ['lowercase', 'Lowercase'], ['capitalize', 'Title case']] }));
      g.appendChild(makeField({ props: ['text-decoration-line'], title: 'Decoration (text-decoration-line)', kind: 'select', col: 2,
        options: [['none', 'None'], ['underline', 'Underline'], ['line-through', 'Strikethrough'], ['overline', 'Overline']] }));
    }
    captions(g, 'Color');
    paintRow(g, 'color', { title: 'Text color' });
    return g;
  }

  /* ── Paint rows (Fill, Stroke, text color) ─────────────── */
  // [swatch HEX | opacity %] [eye] [−]. The eye previews the paint as
  // transparent and remembers it; − removes the paint.
  var paintHid = new WeakMap(); // node -> { prop: { prev, shown } }

  function paintHidden(prop) {
    var m = paintHid.get(S.sel);
    var h = m && m[prop];
    if (!h) return null;
    var it = itemFor(S.sel);
    if (!it || !it.props[prop] || it.props[prop].to !== 'transparent') { delete m[prop]; return null; }
    return h;
  }

  function paintColor(prop) {
    var h = paintHidden(prop);
    return parseColor(h ? h.shown : readComputed(S.sel, prop));
  }

  function paintOn(prop) {
    if (paintHidden(prop)) return true;
    var v = readComputed(S.sel, prop);
    var c = parseColor(v);
    return c ? c.a > 0 : !!v && v !== 'transparent';
  }

  function paintHex(prop) {
    var it = itemFor(S.sel);
    var to = it && it.props[prop] && !paintHidden(prop) ? it.props[prop].to : '';
    var vm = /^var\((--[\w-]+)/.exec(to);
    if (vm) return vm[1];
    var c = paintColor(prop);
    if (!c) return readComputed(S.sel, prop);
    return (hex2(c.r) + hex2(c.g) + hex2(c.b)).toUpperCase();
  }

  function togglePaint(prop) {
    var node = S.sel;
    var h = paintHidden(prop);
    var m = paintHid.get(node) || {};
    paintHid.set(node, m);
    beginEdit();
    if (h) {
      delete m[prop];
      if (h.prev === null) resetProp(node, prop); else setValue(node, prop, h.prev);
    } else {
      var it = itemFor(node);
      m[prop] = { prev: it && it.props[prop] ? it.props[prop].to : null, shown: readComputed(node, prop) };
      setValue(node, prop, 'transparent');
    }
    afterChange();
    renderPanel();
  }

  function paintRow(grid, prop, opts) {
    var hid = paintHidden(prop);
    var icons = !!(opts.eye || opts.onRemove);
    var line = el('div', 'pp-tune-paintline ' + (icons ? 'pp-tune-c123' : 'pp-tune-c12') + (hid ? ' pp-tune-paint-off' : ''));
    var box = el('div', 'pp-tune-paint');
    var hexCell = makeField({ props: [prop], kind: 'color', title: opts.title, label: '', inputCls: 'pp-tune-mono', cls: 'pp-tune-paint-hex',
      display: function () { return { text: paintHex(prop) }; },
      commit: function (f, text) {
        var h = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text);
        if (!h) return false;
        var hex = h[1].length === 3 ? h[1].replace(/./g, '$&$&') : h[1];
        var c = paintColor(prop);
        var a = c && c.a > 0 ? c.a : 1;
        beginEdit();
        var pm = paintHid.get(S.sel);
        if (pm) delete pm[prop];
        writeField(f, '#' + hex.toLowerCase() + (a < 1 ? hex2(a * 255) : ''));
        afterChange();
        return true;
      } });
    var hf = S.fields[S.fields.length - 1];
    var alphaCell = makeField({ props: [prop], key: prop + ':alpha', kind: 'num', title: opts.title + ' opacity', label: '', suffix: '%', min: 0, max: 100, step: 1, cls: 'pp-tune-paint-alpha',
      display: function () { var c = paintColor(prop); return { text: c ? fmtNum(round(c.a * 100, 0)) : '100' }; },
      toValue: function (n) {
        var c = paintColor(prop) || { r: 0, g: 0, b: 0 };
        var a = Math.max(0, Math.min(100, n)) / 100;
        var pm = paintHid.get(S.sel);
        if (pm) delete pm[prop];
        return a >= 1 ? '#' + hex2(c.r) + hex2(c.g) + hex2(c.b) : 'rgb(' + c.r + ' ' + c.g + ' ' + c.b + ' / ' + round(a, 2) + ')';
      } });
    box.appendChild(hexCell);
    box.appendChild(el('span', 'pp-tune-paint-div'));
    box.appendChild(alphaCell);
    line.appendChild(box);
    if (opts.eye) {
      var eb = iconBtn(hid ? IC.eyeOff : IC.eye, hid ? 'Show ' + opts.title.toLowerCase() : 'Hide ' + opts.title.toLowerCase(), !!hid, function () { togglePaint(prop); });
      eb.classList.add('pp-tune-sq');
      line.appendChild(eb);
    }
    if (opts.onRemove) {
      var rb = iconBtn(IC.minusH, 'Remove ' + opts.title.toLowerCase(), undefined, opts.onRemove);
      rb.classList.add('pp-tune-sq');
      line.appendChild(rb);
    }
    grid.appendChild(line);
    // Hints (tokens, Tailwind) and the variable list sit below the row.
    var extra = el('div', 'pp-tune-c123 pp-tune-paint-extra');
    if (hf.hintEl) extra.appendChild(hf.hintEl);
    var af = S.fields[S.fields.length - 1];
    if (af.hintEl) { af.hintEl.remove(); af.hintEl = null; }
    hf.varsHost = extra;
    grid.appendChild(extra);
    // The section's styles button opens this field's variable list.
    if (hf.varsBtn) hf.varsBtn.classList.add('pp-hidden');
    return hf;
  }

  function stylesButton(getField, title) {
    if (!(scanTokens().color || []).length) return null;
    var b = iconBtn(IC.styles, title, undefined, function () {
      var f = getField();
      if (f && f.varsBtn) {
        f.varsBtn.click();
        b.setAttribute('aria-pressed', S.varsOpen[f.key] ? 'true' : 'false');
        b.classList.toggle('pp-tune-ibtn-on', !!S.varsOpen[f.key]);
      }
    });
    return b;
  }

  function fillSection() {
    var on = paintOn('background-color');
    var f = null;
    var acts = [];
    var sb = on ? stylesButton(function () { return f; }, 'Color variables') : null;
    if (sb) acts.push(sb);
    if (!on) acts.push(iconBtn(IC.plusH, 'Add fill', undefined, function () { writeMany({ 'background-color': '#ffffff' }); }));
    var g = section('fill', 'Fill', acts);
    if (on) {
      f = paintRow(g, 'background-color', { title: 'Fill', eye: true, onRemove: function () {
        var m = paintHid.get(S.sel);
        if (m) delete m['background-color'];
        writeMany({ 'background-color': 'transparent' });
      } });
      if (sb && S.varsOpen[f.key]) { sb.classList.add('pp-tune-ibtn-on'); sb.setAttribute('aria-pressed', 'true'); }
    }
  }

  /* ── Stroke ────────────────────────────────────────────── */
  // Inside = border (box-sizing: border-box, the usual web stroke);
  // Center = outline + outline-offset: -weight/2; Outside = outline, offset 0.
  var SIDES = ['top', 'right', 'bottom', 'left'];

  function strokeState() {
    var bw = 0;
    SIDES.forEach(function (s) {
      if (cur('border-' + s + '-style') !== 'none') bw = Math.max(bw, parseFloat(cur('border-' + s + '-width')) || 0);
    });
    if (bw > 0) return { kind: 'border', pos: 'inside', w: bw };
    var ow = parseFloat(cur('outline-width')) || 0;
    if (cur('outline-style') !== 'none' && ow > 0) return { kind: 'outline', pos: (parseFloat(cur('outline-offset')) || 0) < 0 ? 'center' : 'outside', w: ow };
    return { kind: null };
  }

  function borderResets() {
    var m = { 'border-width': null, 'border-color': null, 'box-sizing': null };
    SIDES.forEach(function (s) { m['border-' + s + '-width'] = null; });
    return m;
  }

  function addStroke() {
    var m = { 'border-style': 'solid', 'border-width': '1px', 'border-color': '#000000' };
    if (cur('box-sizing') !== 'border-box') m['box-sizing'] = 'border-box';
    writeMany(m);
  }

  function removeStroke() {
    var st = strokeState();
    var m;
    if (st.kind === 'border') { m = borderResets(); m['border-style'] = 'none'; }
    else m = { 'outline-width': null, 'outline-color': null, 'outline-offset': null, 'outline-style': 'none' };
    var pm = paintHid.get(S.sel);
    if (pm) { delete pm['border-color']; delete pm['outline-color']; }
    writeMany(m);
  }

  function setStrokePos(pos) {
    var st = strokeState();
    if (!st.kind || pos === st.pos) return;
    var m;
    if (st.kind === 'border') {
      var bc = cur('border-top-color');
      m = borderResets();
      m['border-style'] = 'none';
      m['outline-style'] = 'solid';
      m['outline-width'] = st.w + 'px';
      m['outline-color'] = bc;
      m['outline-offset'] = pos === 'center' ? (-st.w / 2) + 'px' : '0px';
    } else if (pos === 'inside') {
      var oc = cur('outline-color');
      m = { 'outline-width': null, 'outline-color': null, 'outline-offset': null, 'outline-style': 'none',
        'border-style': 'solid', 'border-width': st.w + 'px', 'border-color': oc };
      if (cur('box-sizing') !== 'border-box') m['box-sizing'] = 'border-box';
    } else {
      m = { 'outline-offset': pos === 'center' ? (-st.w / 2) + 'px' : '0px' };
    }
    writeMany(m);
  }

  function strokeSection() {
    var st = strokeState();
    var f = null;
    var acts = [];
    var sb = st.kind ? stylesButton(function () { return f; }, 'Color variables') : null;
    if (sb) acts.push(sb);
    if (!st.kind) acts.push(iconBtn(IC.plusH, 'Add stroke', undefined, addStroke));
    var g = section('stroke', 'Stroke', acts);
    if (!st.kind) return;
    var cprop = st.kind === 'border' ? 'border-color' : 'outline-color';
    f = paintRow(g, cprop, { title: 'Stroke', eye: true, onRemove: removeStroke });
    if (sb && S.varsOpen[f.key]) { sb.classList.add('pp-tune-ibtn-on'); sb.setAttribute('aria-pressed', 'true'); }
    captions(g, 'Position', 'Weight');
    selectCell(g, 'pp-tune-c1', 'Stroke position', [['inside', 'Inside'], ['center', 'Center'], ['outside', 'Outside']], st.pos, function (v) {
      setTimeout(function () { setStrokePos(v); }, 0);
    });
    var border = st.kind === 'border';
    g.appendChild(makeField({ props: [border ? 'border-width' : 'outline-width'], label: IC.weightL, tip: 'Stroke weight', title: border ? 'border-width' : 'outline-width', units: ['px'], min: 0, col: 2,
      display: border ? function () {
        var v = SIDES.map(function (s) { return cur('border-' + s + '-width'); });
        return v.some(function (x) { return x !== v[0]; }) ? { mixed: true } : null;
      } : null,
      onWrite: border ? null : function (fw, value) {
        if (value !== null && strokeState().pos === 'center') setValue(S.sel, 'outline-offset', (-(parseFloat(value) || 0) / 2) + 'px');
      } }));
    var sides = iconBtn(IC.sliders, border ? 'Individual sides' : 'Individual sides need Inside (border)', border && !!S.strokeSides, function () {
      if (!border) return;
      S.strokeSides = !S.strokeSides;
      renderPanel();
    });
    sides.classList.add('pp-tune-c3', 'pp-tune-sq');
    if (!border) sides.classList.add('pp-tune-ibtn-off');
    g.appendChild(sides);
    if (border && S.strokeSides) {
      [['left', IC.padL, 1], ['top', IC.padT, 2], ['right', IC.padR, 1], ['bottom', IC.padB, 2]].forEach(function (d) {
        g.appendChild(makeField({ props: ['border-' + d[0] + '-width'], label: d[1], tip: d[0].charAt(0).toUpperCase() + d[0].slice(1) + ' stroke', title: 'border-' + d[0] + '-width', units: ['px'], min: 0, col: d[2] }));
      });
    }
  }

  /* ── Appearance ────────────────────────────────────────── */
  var CORNERS = [['top-left', IC.rTL, 'Top left'], ['top-right', IC.rTR, 'Top right'], ['bottom-left', IC.rBL, 'Bottom left'], ['bottom-right', IC.rBR, 'Bottom right']];

  function appearanceSection() {
    var node = S.sel;
    var hidden = cur('visibility') === 'hidden';
    var it = itemFor(node);
    var blend = S.blendOpen || !!(it && it.props['mix-blend-mode']) || cur('mix-blend-mode') !== 'normal';
    var eyeB = iconBtn(hidden ? IC.eyeOff : IC.eye, hidden ? 'Show element' : 'Hide element', hidden, function () {
      writeMany({ visibility: hidden ? 'visible' : 'hidden' });
    });
    var dropB = iconBtn(IC.drop, blend ? 'Hide blend mode' : 'Blend mode', blend, function () {
      S.blendOpen = !blend;
      renderPanel();
    });
    var g = section('appearance', 'Appearance', [eyeB, dropB]);
    captions(g, 'Opacity', 'Corner radius');
    g.appendChild(makeField({ props: ['opacity'], label: IC.checker, tip: 'Opacity', title: 'opacity', kind: 'num', scale: 100, suffix: '%', step: 1, min: 0, max: 100, col: 1 }));
    var rad = CORNERS.map(function (c) { return cur('border-' + c[0] + '-radius'); });
    var same = rad.every(function (v) { return v === rad[0]; });
    if (S.linked.radius === undefined) S.linked.radius = same;
    g.appendChild(makeField({ props: ['border-radius'], label: IC.radiusL, tip: 'Corner radius', title: 'border-radius', units: ['px', 'rem', '%'], min: 0, col: 2,
      display: function () {
        var r = CORNERS.map(function (c) { return cur('border-' + c[0] + '-radius'); });
        return r.every(function (v) { return v === r[0]; }) ? null : { mixed: true };
      } }));
    var ind = iconBtn(IC.sidesH, S.linked.radius ? 'Independent corners' : 'One radius for all corners', !S.linked.radius, function () {
      S.linked.radius = !S.linked.radius;
      renderPanel();
    });
    ind.classList.add('pp-tune-c3', 'pp-tune-sq');
    g.appendChild(ind);
    if (!S.linked.radius) {
      CORNERS.forEach(function (c, i) {
        g.appendChild(makeField({ props: ['border-' + c[0] + '-radius'], label: c[1], tip: c[2] + ' radius', title: 'border-' + c[0] + '-radius', units: ['px', 'rem', '%'], min: 0, col: (i % 2) + 1 }));
      });
    }
    if (blend) {
      captions(g, 'Blend mode');
      g.appendChild(makeField({ props: ['mix-blend-mode'], title: 'Blend mode (mix-blend-mode)', kind: 'select', full: true,
        options: ['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity'].map(function (v) {
          return [v, v.charAt(0).toUpperCase() + v.slice(1).replace(/-/g, ' ')];
        }) }));
    }
    captions(g, 'Shadow');
    g.appendChild(makeField({ props: ['box-shadow'], label: IC.shadowL, tip: 'Drop shadow', title: 'box-shadow', kind: 'text', full: true, list: 'pp-tune-shadows' }));
  }

  function clipControl(grid, full) {
    var clipped = /^(hidden|clip)$/.test(cur('overflow'));
    var cell = el('div', 'pp-tune-cell' + (full ? ' pp-tune-full' : ''));
    var btn = el('button', 'pp-tune-check' + (clipped ? ' pp-tune-check-on' : ''));
    btn.type = 'button';
    btn.setAttribute('role', 'checkbox');
    btn.setAttribute('aria-checked', clipped ? 'true' : 'false');
    btn.innerHTML = '<span class="pp-tune-check-box">' + (clipped ? IC.check : '') + '</span><span class="pp-tune-check-lbl">Clip content</span>';
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      var next = btn.getAttribute('aria-checked') !== 'true';
      writeMany({ overflow: next ? 'hidden' : 'visible' });
    });
    cell.appendChild(btn);
    grid.appendChild(cell);
  }

  /* ── CSS property search ───────────────────────────────── */
  // Any property can be tried live: search the list (typography first on text)
  // or type a name. Spec: 'len' | 'color' | 'num' | 'text[:a;b]' | 'a/b/c' keywords.
  var CSS_CATALOG_SRC = [
    'text-wrap|type|wrap/nowrap/balance/pretty/stable',
    'text-box-trim|type|none/trim-start/trim-end/trim-both',
    'text-box-edge|type|auto/leading/text/cap alphabetic/ex alphabetic/text alphabetic/cap text',
    'text-transform|type|none/uppercase/lowercase/capitalize/full-width',
    'text-decoration-line|type|none/underline/overline/line-through/underline line-through',
    'text-decoration-style|type|solid/double/dotted/dashed/wavy',
    'text-decoration-color|type|color',
    'text-decoration-thickness|type|len',
    'text-underline-offset|type|len',
    'text-underline-position|type|auto/under/left/right',
    'text-indent|type|len',
    'text-overflow|type|clip/ellipsis',
    'text-align-last|type|auto/start/end/left/right/center/justify',
    'text-justify|type|auto/inter-word/inter-character/none',
    'text-shadow|type|text:none;0 1px 2px rgb(0 0 0 / 0.25);0 0 8px currentColor',
    'text-rendering|type|auto/optimizeSpeed/optimizeLegibility/geometricPrecision',
    'text-emphasis-style|type|none/dot/circle/double-circle/triangle/sesame',
    'text-emphasis-color|type|color',
    'text-spacing-trim|type|normal/space-all/space-first/trim-start',
    'text-autospace|type|normal/no-autospace/ideograph-alpha/ideograph-numeric',
    'white-space|type|normal/nowrap/pre/pre-wrap/pre-line/break-spaces',
    'word-break|type|normal/break-all/keep-all/break-word',
    'overflow-wrap|type|normal/break-word/anywhere',
    'hyphens|type|none/manual/auto',
    'line-break|type|auto/loose/normal/strict/anywhere',
    'word-spacing|type|len',
    'tab-size|type|num',
    'vertical-align|type|baseline/sub/super/top/text-top/middle/bottom/text-bottom',
    'hanging-punctuation|type|none/first/last/force-end/allow-end',
    'writing-mode|type|horizontal-tb/vertical-rl/vertical-lr',
    'text-orientation|type|mixed/upright/sideways',
    'direction|type|ltr/rtl',
    'unicode-bidi|type|normal/embed/isolate/bidi-override/isolate-override/plaintext',
    'font-style|type|normal/italic/oblique',
    'font-variant-numeric|type|normal/tabular-nums/proportional-nums/lining-nums/oldstyle-nums/slashed-zero/diagonal-fractions/ordinal',
    'font-variant-caps|type|normal/small-caps/all-small-caps/petite-caps/all-petite-caps/unicase/titling-caps',
    'font-variant-ligatures|type|normal/none/common-ligatures/no-common-ligatures/discretionary-ligatures',
    'font-kerning|type|auto/normal/none',
    'font-optical-sizing|type|auto/none',
    'font-synthesis|type|auto/none/weight/style/small-caps',
    'font-stretch|type|text:75%;100%;125%;condensed;expanded',
    'font-size-adjust|type|text:none;0.5;ex-height 0.5',
    'font-feature-settings|type|text:"tnum";"ss01";"cv11";"liga" 0;"case"',
    'font-variation-settings|type|text:"wght" 600;"wdth" 90;"opsz" 24',
    'font-family|type|text:system-ui;ui-sans-serif;ui-serif;ui-monospace;ui-rounded;sans-serif;serif;monospace;cursive',
    '-webkit-font-smoothing|type|auto/antialiased/subpixel-antialiased',
    '-webkit-text-stroke-width|type|len',
    '-webkit-text-stroke-color|type|color',
    '-webkit-text-fill-color|type|color',
    'paint-order|type|normal/stroke/fill/markers/stroke fill',
    'caret-color|type|color',
    'display|box|block/inline/inline-block/flex/inline-flex/grid/inline-grid/flow-root/contents/none',
    'visibility|box|visible/hidden/collapse',
    'overflow|box|visible/hidden/clip/scroll/auto',
    'overflow-x|box|visible/hidden/clip/scroll/auto',
    'overflow-y|box|visible/hidden/clip/scroll/auto',
    'box-sizing|box|content-box/border-box',
    'float|box|none/left/right/inline-start/inline-end',
    'clear|box|none/left/right/both',
    'aspect-ratio|box|text:auto;1 / 1;4 / 3;16 / 9',
    'object-fit|box|fill/contain/cover/none/scale-down',
    'object-position|box|text:center;top;bottom;left top',
    'align-items|box|normal/stretch/flex-start/center/flex-end/baseline',
    'align-self|box|auto/stretch/flex-start/center/flex-end/baseline',
    'align-content|box|normal/flex-start/center/flex-end/space-between/space-around/space-evenly/stretch',
    'justify-self|box|auto/start/center/end/stretch',
    'flex-direction|box|row/row-reverse/column/column-reverse',
    'flex-wrap|box|nowrap/wrap/wrap-reverse',
    'flex-grow|box|num',
    'flex-shrink|box|num',
    'flex-basis|box|text:auto;0;100%;content',
    'order|box|num',
    'row-gap|box|len',
    'column-gap|box|len',
    'column-count|box|num',
    'outline-style|box|none/solid/dashed/dotted/double',
    'outline-width|box|len',
    'outline-color|box|color',
    'outline-offset|box|len',
    'background-image|box|text:none;linear-gradient(135deg, #e85102, #ffb199);radial-gradient(circle, #fff, #000)',
    'background-size|box|auto/cover/contain',
    'background-position|box|text:center;top;bottom;left top',
    'background-repeat|box|repeat/no-repeat/repeat-x/repeat-y/space/round',
    'background-clip|box|border-box/padding-box/content-box/text',
    'background-blend-mode|box|normal/multiply/screen/overlay/darken/lighten/difference',
    'mix-blend-mode|box|normal/multiply/screen/overlay/darken/lighten/color-dodge/color-burn/hard-light/soft-light/difference/exclusion/hue/saturation/color/luminosity',
    'isolation|box|auto/isolate',
    'filter|box|text:none;blur(4px);brightness(1.2);grayscale(1);drop-shadow(0 2px 4px rgb(0 0 0 / 0.3))',
    'backdrop-filter|box|text:none;blur(8px);blur(12px) saturate(1.4)',
    'transform|box|text:none;rotate(3deg);scale(1.05);translateY(-2px)',
    'transform-origin|box|text:center;top left;bottom right',
    'rotate|box|text:none;3deg;-3deg',
    'scale|box|text:none;1.05;0.95',
    'translate|box|text:none;0 -2px;4px 0',
    'transition|box|text:none;all 200ms ease;opacity 150ms ease-out',
    'clip-path|box|text:none;inset(0 round 8px);circle(50%)',
    'mask-image|box|text:none;linear-gradient(#000, transparent)',
    'cursor|box|auto/default/pointer/text/move/grab/not-allowed/crosshair/zoom-in',
    'pointer-events|box|auto/none',
    'user-select|box|auto/none/text/all',
    'accent-color|box|color',
    'color-scheme|box|normal/light/dark/light dark',
    'scroll-behavior|box|auto/smooth',
    'resize|box|none/both/horizontal/vertical',
    'list-style-type|box|none/disc/circle/square/decimal/lower-alpha/upper-roman',
    'contain|box|none/layout/paint/size/strict/content',
    'content-visibility|box|visible/auto/hidden',
    'will-change|box|text:auto;transform;opacity',
  ];

  var catalogCache = null;
  function catalog() {
    if (catalogCache) return catalogCache;
    catalogCache = [];
    CSS_CATALOG_SRC.forEach(function (row) {
      var a = row.split('|');
      var spec = a[2];
      var def = { p: a[0], g: a[1], kind: 'select', opts: [], sug: [] };
      if (spec === 'len' || spec === 'color' || spec === 'num') def.kind = spec;
      else if (/^text/.test(spec)) { def.kind = 'text'; def.sug = spec.length > 5 ? spec.slice(5).split(';') : []; }
      else def.opts = spec.split('/').filter(function (v) { return supports(a[0], v); });
      if (!supports(a[0], 'inherit')) return;
      if (def.kind === 'select' && !def.opts.length) return;
      catalogCache.push(def);
    });
    return catalogCache;
  }

  function catalogEntry(prop) {
    var list = catalog();
    for (var i = 0; i < list.length; i++) if (list[i].p === prop) return list[i];
    return null;
  }

  var extraProps = new WeakMap();

  function extraList(node) {
    var l = extraProps.get(node);
    if (!l) { l = []; extraProps.set(node, l); }
    return l;
  }

  function extraField(prop) {
    var d = catalogEntry(prop) || { p: prop, kind: 'text', sug: [] };
    var def = { props: [prop], label: prop, title: prop, full: true };
    if (d.kind === 'select') { def.kind = 'select'; def.options = d.opts; }
    else if (d.kind === 'len') { def.kind = 'len'; def.units = ['px', 'em', 'rem']; }
    else if (d.kind === 'color') def.kind = 'color';
    else if (d.kind === 'num') { def.kind = 'num'; def.step = 1; }
    else {
      def.kind = 'text';
      if (d.sug.length) {
        var id = 'pp-tune-dl-' + prop.replace(/[^a-z0-9]/gi, '');
        if (!root.querySelector('#' + id)) {
          var dl = el('datalist');
          dl.id = id;
          d.sug.forEach(function (v) { var o = document.createElement('option'); o.value = v; dl.appendChild(o); });
          root.appendChild(dl);
        }
        def.list = id;
      }
    }
    var cell = makeField(def);
    cell.classList.add('pp-tune-extra');
    var rm = el('button', 'pp-tune-dot-x', IC.minus);
    rm.type = 'button';
    rm.setAttribute('aria-label', 'Remove ' + prop);
    rm.setAttribute('data-tip', 'Remove');
    rm.addEventListener('click', function (e) {
      e.stopPropagation();
      beginEdit();
      resetProp(S.sel, prop);
      var l = extraList(S.sel);
      if (l.indexOf(prop) !== -1) l.splice(l.indexOf(prop), 1);
      afterChange();
      renderPanel();
    });
    cell.firstChild.appendChild(rm);
    return cell;
  }

  function searchMatches(query, group, taken) {
    var q = query.trim().toLowerCase().replace(/\s+/g, '-');
    var flat = q.replace(/-/g, '');
    var list = catalog().filter(function (d) { return !taken[d.p]; });
    if (q) {
      list = list.filter(function (d) { return d.p.indexOf(q) !== -1 || d.p.replace(/-/g, '').indexOf(flat) !== -1; });
      list.sort(function (a, b) {
        var as = a.p.replace(/^-webkit-/, '').indexOf(q) === 0 ? 0 : 1;
        var bs = b.p.replace(/^-webkit-/, '').indexOf(q) === 0 ? 0 : 1;
        if (as !== bs) return as - bs;
        if ((a.g === group) !== (b.g === group)) return a.g === group ? -1 : 1;
        return a.p < b.p ? -1 : 1;
      });
    } else if (group) {
      list = list.filter(function (d) { return d.g === group; });
    }
    return list.slice(0, 60);
  }

  // A UI SDK combobox: the list, highlight, aria-activedescendant and
  // keyboard (arrows, Enter, Escape) are UI SDK's; matching stays ours.
  function propSearch(grid, group, taken) {
    var wrap = el('div', 'pp-tune-find pp-tune-full');
    var cb = ui('ui-combobox', 'pp-tune-cb');
    cb.setAttribute('filter', 'false');
    cb.setAttribute('auto-highlight', '');
    var box = el('div', 'pp-tune-field pp-input-shell pp-tune-findbox');
    var ico = el('span', 'pp-tune-label pp-tune-label-icon', IC.plus);
    var cbIn = ui('ui-combobox-input');
    var input = document.createElement('input');
    input.type = 'text';
    input.className = 'pp-tune-input';
    input.placeholder = group === 'type' ? 'Add text property\u2026  text-wrap, trim\u2026' : 'Add CSS property\u2026';
    input.spellcheck = false;
    input.autocomplete = 'off';
    input.setAttribute('aria-label', 'Search CSS properties');
    cbIn.appendChild(input);
    box.appendChild(ico);
    box.appendChild(cbIn);
    cb.appendChild(box);
    var results = ui('ui-combobox-content', 'pp-tune-results',
      '<ui-combobox-empty class="pp-tune-result-none">No matching property</ui-combobox-empty><ui-combobox-list></ui-combobox-list>');
    results.setAttribute('hidden', '');
    cb.appendChild(results);
    wrap.appendChild(cb);
    grid.appendChild(wrap);
    var list = results.querySelector('ui-combobox-list');

    function pick(prop) {
      var l = extraList(S.sel);
      if (l.indexOf(prop) === -1) l.push(prop);
      S.focusProp = prop;
      // renderPanel replaces this combobox: leave UI SDK's event first.
      setTimeout(renderPanel, 0);
    }

    function paint(q) {
      var shown = searchMatches(q, group, taken);
      var typed = q.trim().toLowerCase();
      var custom = /^-?[a-z][a-z-]*$/.test(typed) && !taken[typed] && !catalogEntry(typed) && supports(typed, 'inherit');
      if (custom) shown = shown.concat([{ p: typed, g: '', kind: 'text', sug: [], custom: true }]);
      list.innerHTML = shown.map(function (d) {
        var hint = d.custom ? 'custom' : (d.kind === 'select' ? d.opts.slice(0, 3).join(' \u00b7 ') : (d.kind === 'text' && d.sug.length ? d.sug[0] : d.kind === 'text' ? '' : d.kind));
        return '<ui-combobox-item class="pp-tune-result" value="' + esc(d.p) + '" label="' + esc(d.p) + '">' +
          '<span class="pp-tune-result-name">' + esc(d.p) + '</span><span class="pp-tune-result-hint">' + esc(hint) + '</span></ui-combobox-item>';
      }).join('');
    }

    cb.addEventListener('querychange', function (e) {
      var d = e.detail || {};
      if (d.reason === 'input-change') paint(d.value || '');
    });
    cb.addEventListener('openchange', function (e) {
      if (e.detail && e.detail.value && e.detail.reason !== 'input-change') paint(input.value || '');
    });
    cb.addEventListener('valuechange', function (e) {
      var v = e.detail && e.detail.value;
      if (v && e.detail.reason !== 'imperative') pick(v);
    });
    input.addEventListener('focus', function () {
      paint(input.value || '');
      setTimeout(function () { if (document.activeElement === input && cb.api && !cb.api.isOpen()) safe(function () { cb.api.open(); }); }, 0);
    });
    stopClick(cb);
  }

  // Rows for properties added through the search, plus any other changed
  // property the fixed controls don't cover (so nothing edited stays hidden).
  function propExtras(grid, group, noSearch) {
    var node = S.sel;
    var known = { 'border-style': 1, 'display': 1, 'flex-direction': 1, 'flex-wrap': 1, 'justify-content': 1, 'align-items': 1, 'justify-items': 1,
      'visibility': 1, 'vertical-align': 1, 'box-sizing': 1, 'outline-style': 1, 'outline-offset': 1, 'outline-width': 1, 'outline-color': 1,
      'border-width': 1, 'border-color': 1, 'border-radius': 1, 'mix-blend-mode': 1, 'gap': 1, 'row-gap': 1, 'column-gap': 1,
      'grid-template-columns': 1, 'grid-template-rows': 1 };
    ['top', 'right', 'bottom', 'left'].forEach(function (s) { known['border-' + s + '-width'] = 1; });
    ['top-left', 'top-right', 'bottom-left', 'bottom-right'].forEach(function (s) { known['border-' + s + '-radius'] = 1; });
    S.fields.forEach(function (f) { f.props.forEach(function (p) { known[p] = 1; }); });
    var it = itemFor(node);
    var l = extraList(node);
    if (it) Object.keys(it.props).forEach(function (p) { if (!known[p] && l.indexOf(p) === -1) l.push(p); });
    l.forEach(function (p) { if (!known[p]) grid.appendChild(extraField(p)); });
    var taken = {};
    Object.keys(known).forEach(function (p) { taken[p] = 1; });
    l.forEach(function (p) { taken[p] = 1; });
    if (!noSearch) propSearch(grid, group, taken);
  }

  function renderPanel() {
    var node = S.sel;
    if (!node) return;
    var focusKey = null;
    var scrollTop = SIDE.body.scrollTop;
    S.fields.forEach(function (f) { if (f.input === document.activeElement) focusKey = f.key; });
    if (S.focusProp) { focusKey = S.focusProp; S.focusProp = null; }
    S.fields = [];
    // Removing a focused input fires blur: that must not commit a stale value.
    S.rendering = true;
    body.innerHTML = '';
    S.rendering = false;
    var c = cs(node) || {};
    var flow = flowOf();
    setHead();

    // Figma UI3-style sections: Position, Layout (Dimensions + Auto layout),
    // Typography, Appearance, Fill, Stroke (+ CSS for non-text elements).
    closeMenu();
    S.refreshers = [];
    positionSection();
    autoLayoutSection();

    // Typography (text elements); type details hold the CSS property search.
    var texty = hasText(node);
    var typeGrid = null;
    S.textRow = null;
    if (texty) typeGrid = typographySection();

    appearanceSection();
    fillSection();
    strokeSection();

    // Properties for non-text elements; text elements get theirs in Typography.
    if (typeGrid) propExtras(typeGrid, 'type', !S.typeDetails);
    else propExtras(section('css', 'CSS'), 'box');

    // Every change is one click from the agent: a quiet sticky row.
    var bar = el('div', 'pp-tune-send pp-hidden');
    var barText = el('span', 'pp-tune-send-text');
    var barActs = el('div', 'pp-tune-send-acts');
    var discardBtn = el('button', 'pp-tune-discard-btn', ic('undo', 13) + '<span>Discard</span>');
    discardBtn.type = 'button';
    discardBtn.setAttribute('data-tip', 'Discard all design changes');
    discardBtn.addEventListener('click', function (e) { e.stopPropagation(); discardAll(); });
    var barBtn = el('button', 'pp-tune-send-btn', '<span></span>');
    barBtn.type = 'button';
    barBtn.addEventListener('click', function (e) { e.stopPropagation(); safe(core.sendFeedback); });
    bar.appendChild(barText);
    barActs.appendChild(discardBtn);
    barActs.appendChild(barBtn);
    bar.appendChild(barActs);
    body.appendChild(bar);
    S.sendBar = { el: bar, text: barText, label: barBtn.lastChild };

    updateFields();
    SIDE.body.scrollTop = scrollTop;
    if (focusKey) S.fields.forEach(function (f) { if (f.key === focusKey && f.input && f.input.focus) { f.input.focus(); f.editing = false; } });
  }

  btnRemove.addEventListener('click', function (e) { e.stopPropagation(); removeSelected(); });
  // Keys typed into the panel never reach the page's own handlers.
  function stopKeys(e) { e.stopPropagation(); }
  panel.addEventListener('keydown', function (e) {
    e.stopPropagation();
    if (e.defaultPrevented) return;
    var k = (e.key || '').toLowerCase();
    if (e.key === 'Escape') {
      e.preventDefault();
      // This listener stops keys before UI SDK's document-level Escape, so
      // an open color popover is closed here first.
      var openCp = S.fields.filter(function (x) { return x.cpOpen && x.cpPop && x.cpPop.api; })[0];
      if (openCp) { openCp.cpPop.api.close(); return; }
      var f = null;
      S.fields.forEach(function (x) { if (x.input === document.activeElement) f = x; });
      if (f && f.editing) { f.editing = false; refreshField(f); f.input.blur(); return; }
      if (document.activeElement && panel.contains(document.activeElement)) document.activeElement.blur();
      deselect();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && !e.altKey && (k === 'z' || (k === 'y' && e.ctrlKey && !e.metaKey))) {
      var redo = (k === 'z' && e.shiftKey) || k === 'y';
      S.fields.forEach(function (x) { if (x.input === document.activeElement) x.editing = false; });
      if (undoStep(redo)) e.preventDefault();
    }
  });
  panel.addEventListener('keyup', stopKeys);
  panel.addEventListener('keypress', stopKeys);
  panel.addEventListener('click', function (e) { e.stopPropagation(); });
  panel.addEventListener('mousemove', function () {
    if (S.lastHover) { S.lastHover = null; core.hideOverlay(); }
  });

  /* ── discard all design changes ─────────────────────────── */
  // Every design change on the page (styles, text, removed elements) back to
  // the original in one undoable step; annotations and drawings are untouched.
  /* ── wrap / unwrap in auto layout ──────────────────────── */
  function wrapSelected() {
    var raw = allSel().filter(function (n) { return n && n.isConnected && n.parentNode && n !== document.body && n !== document.documentElement; });
    if (!raw.length) return false;
    // Drop any node contained inside another selected node.
    var nodes = raw.filter(function (n) {
      return !raw.some(function (other) { return other !== n && other.contains(n); });
    });
    if (!nodes.length) return false;
    // Sort in DOM order so the wrapper lands at the first element's position.
    nodes.sort(function (a, b) {
      var pos = a.compareDocumentPosition(b);
      return pos & 4 ? -1 : pos & 2 ? 1 : 0;
    });
    var rects = nodes.map(function (n) { return n.getBoundingClientRect(); });
    var dir = 'column', gap = 0, align = 'flex-start';
    if (nodes.length >= 2) {
      var rowPairs = 0, colPairs = 0;
      for (var i = 0; i < rects.length - 1; i++) {
        var a = rects[i], b = rects[i + 1];
        var hDist = Math.max(b.left - a.right, a.left - b.right);
        var vDist = Math.max(b.top - a.bottom, a.top - b.bottom);
        if (hDist >= vDist) rowPairs++; else colPairs++;
      }
      var xs = rects.map(function (r) { return r.left + r.width / 2; });
      var ys = rects.map(function (r) { return r.top + r.height / 2; });
      var dx = Math.max.apply(null, xs) - Math.min.apply(null, xs);
      var dy = Math.max.apply(null, ys) - Math.min.apply(null, ys);
      dir = (rowPairs > colPairs || (rowPairs === colPairs && dx >= dy)) ? 'row' : 'column';
      var sorted = rects.slice().sort(function (a, b) { return dir === 'row' ? a.left - b.left : a.top - b.top; });
      var total = 0, count = 0;
      for (var j = 0; j < sorted.length - 1; j++) {
        var d = dir === 'row' ? sorted[j + 1].left - sorted[j].right : sorted[j + 1].top - sorted[j].bottom;
        if (d > 0) { total += d; count++; }
      }
      gap = count ? Math.round((total / count) / 4) * 4 : 0;
      var tol = 4;
      var near = function (arr) { return Math.max.apply(null, arr) - Math.min.apply(null, arr) <= tol; };
      if (dir === 'row') {
        if (near(rects.map(function (r) { return r.top; }))) align = 'flex-start';
        else if (near(rects.map(function (r) { return r.top + r.height / 2; }))) align = 'center';
        else if (near(rects.map(function (r) { return r.bottom; }))) align = 'flex-end';
        else align = 'flex-start';
      } else {
        if (near(rects.map(function (r) { return r.left; }))) align = 'flex-start';
        else if (near(rects.map(function (r) { return r.left + r.width / 2; }))) align = 'center';
        else if (near(rects.map(function (r) { return r.right; }))) align = 'flex-end';
        else align = 'stretch';
      }
    }
    endTextEdit();
    beginEdit();
    S.wrapSeq++;
    var id = 'w' + S.wrapSeq;
    var wrapper = document.createElement('div');
    wrapper.setAttribute('data-pp-wrap', id);
    var rec = {
      id: id,
      el: wrapper,
      selector: '[data-pp-wrap="' + id + '"]',
      initial: { direction: dir, gap: gap + 'px', align: align },
      children: nodes.map(function (n) {
        return {
          el: n,
          selector: safe(function () { return core.buildSelector(n); }, n.tagName.toLowerCase()),
          html: describe(n).html,
          origParent: n.parentNode,
          origNext: n.nextSibling,
        };
      }),
    };
    nodes[0].parentNode.insertBefore(wrapper, nodes[0]);
    nodes.forEach(function (n) { wrapper.appendChild(n); });
    S.wraps.push(rec);
    S.noFan = true;
    try {
      setValue1(wrapper, 'display', 'flex');
      setValue1(wrapper, 'flex-direction', dir);
      setValue1(wrapper, 'gap', gap + 'px');
      setValue1(wrapper, 'align-items', align);
    } finally { S.noFan = false; }
    afterChange();
    select(wrapper);
    safe(function () { core.showToast('Wrapped ' + nodes.length + (nodes.length === 1 ? ' element' : ' elements') + ' in auto layout'); });
    return true;
  }

  function unwrapSelected(target) {
    var node = target || S.sel;
    var w = wrapFor(node);
    if (!w) return false;
    endTextEdit();
    beginEdit();
    var it = itemFor(w.el);
    if (it) { revertItem(it); dropItem(it); }
    revertWrap(w);
    var idx = S.wraps.indexOf(w);
    if (idx !== -1) S.wraps.splice(idx, 1);
    var kids = w.children.map(function (c) { return c.el; }).filter(function (n) { return n && n.isConnected; });
    afterChange();
    if (kids.length) {
      select(kids[0]);
      if (kids.length > 1) setMulti(kids.slice(1));
    } else deselect();
    safe(function () { core.showToast('Auto layout wrapper removed'); });
    return true;
  }

  btnWrap.addEventListener('click', function (e) {
    e.stopPropagation();
    if (S.sel && !S.multi.length && wrapFor(S.sel)) unwrapSelected(S.sel);
    else wrapSelected();
  });

  // Cmd/Ctrl+Alt+G: wrap selection in auto layout (or unwrap if wrapper selected).
  document.addEventListener('keydown', function (e) {
    if (!S.sel || !S.on || TE || !core.isActive() || core.inputFocused()) return;
    if (!(e.metaKey || e.ctrlKey) || !e.altKey || e.shiftKey || e.code !== 'KeyG') return;
    e.preventDefault();
    e.stopPropagation();
    if (!S.multi.length && wrapFor(S.sel)) unwrapSelected(S.sel);
    else wrapSelected();
  }, true);

  function discardAll() {
    if (!S.items.some(function (it) { return changedCount(it); }) && !S.wraps.length) return false;
    endTextEdit(true);
    beginEdit();
    revertAll();
    S.items = [];
    S.wraps = [];
    afterChange(true);
    if (S.sel) renderPanel();
    var mod = /Mac|iPhone|iPad/.test(navigator.platform) ? '\u2318' : 'Ctrl+';
    safe(function () { core.showToast('Design changes discarded. ' + mod + 'Z to undo'); });
    return true;
  }

  /* ── remove element ────────────────────────────────────── */
  // Hidden with display:none while previewing; exported as a request to
  // delete it from the markup. Undo (Cmd/Ctrl+Z) or Reset brings it back.
  function removeSelected() {
    var node = S.sel;
    if (!node || /^(HTML|BODY|HEAD)$/.test(node.tagName)) return false;
    var list = allSel().filter(function (n) { return n.isConnected && !/^(HTML|BODY|HEAD)$/.test(n.tagName); });
    var parent = list.length === 1 ? safe(function () { return core.selectParent(node); }, null) : null;
    beginEdit();
    S.noFan = true;
    list.forEach(function (n) {
      var it = ensureItem(n);
      it.removed = true;
      setValue1(n, 'display', 'none');
      if (!it.props.display) { it.props.display = { from: 'block', to: 'none' }; applyProp(n, 'display', 'none'); }
    });
    S.noFan = false;
    afterChange();
    if (parent && parent !== node) select(parent); else deselect();
    safe(function () { core.showToast((list.length > 1 ? list.length + ' elements removed. ' : 'Element removed. ') + MOD + 'Z to undo'); });
    return true;
  }

  /* ── multi-select ──────────────────────────────────────── */
  // Tag + class list, order-insensitive (Figma "Select matching layers"
  // matches layers of the same kind and styling; on the web that is tag + classes).
  function classesOf(n) {
    var c = n.getAttribute && n.getAttribute('class');
    return c ? c.trim().split(/\s+/).filter(function (x) { return x && !/^pp-/.test(x); }).sort() : [];
  }
  function sigOf(n) { return n.tagName.toLowerCase() + '|' + classesOf(n).join(' '); }
  function shortSig(n) {
    var cl = classesOf(n);
    return n.tagName.toLowerCase() + (cl.length ? '.' + cl.slice(0, 2).join('.') + (cl.length > 2 ? '\u2026' : '') : '');
  }

  function setMulti(list) {
    S.multi = list.filter(function (n) { return n && n !== S.sel && n.isConnected; });
    S.multi = S.multi.filter(function (n, i) { return S.multi.indexOf(n) === i; });
    renderPanel();
    updateGeometry();
  }

  // Select a list of elements at once (e.g. Enter = select direct children).
  function selectMany(list) {
    var clean = (list || []).filter(function (n) { return n && n.isConnected && !core.isSkippable(n); });
    clean = clean.filter(function (n, i) { return clean.indexOf(n) === i; });
    if (!clean.length) return false;
    select(clean[0]);
    if (clean.length > 1) setMulti(clean.slice(1));
    return true;
  }

  // Shift+click (or Cmd/Ctrl+Shift+click for deep): add or remove one element.
  function toggleSel(node) {
    if (!S.sel) { select(node); return; }
    if (TE) endTextEdit();
    if (node === S.sel) {
      if (!S.multi.length) { deselect(); return; }
      var next = S.multi[0], rest = S.multi.slice(1);
      select(next);
      setMulti(rest);
      return;
    }
    var i = S.multi.indexOf(node);
    if (i !== -1) { setMulti(S.multi.filter(function (n) { return n !== node; })); return; }
    // An ancestor and its descendant cannot both be selected (Figma).
    if (node.contains(S.sel) || S.sel.contains(node)) return;
    setMulti(S.multi.filter(function (n) { return !node.contains(n) && !n.contains(node); }).concat([node]));
  }

  // Every element on the page with the selection's tag + classes. With a
  // mixed selection, the union of each selected element's matches.
  function selectMatching() {
    if (!S.sel) return false;
    var sigs = {};
    allSel().forEach(function (n) { sigs[sigOf(n)] = true; });
    var found = [];
    Array.prototype.forEach.call(document.body.getElementsByTagName('*'), function (n) {
      if (!sigs[sigOf(n)] || core.isOurUI(n) || core.isSkippable(n)) return;
      if (n.closest && n.closest('#pinpoint-root')) return;
      var c = cs(n);
      if (c && c.display === 'none') return;
      found.push(n);
    });
    // Drop nested matches so a parent and child are never both selected.
    found = found.filter(function (n) { return !found.some(function (m) { return m !== n && m.contains(n); }); });
    if (found.indexOf(S.sel) === -1) found.unshift(S.sel);
    setMulti(found);
    safe(function () { core.showToast(found.length > 1 ? found.length + ' matching elements selected' : 'No other matching elements'); });
    return true;
  }
  btnMatch.addEventListener('click', function (e) { e.stopPropagation(); selectMatching(); });

  /* ── selection ─────────────────────────────────────────── */
  function pulseSelBox() {
    selBox.classList.remove('pp-tune-sel-in');
    void selBox.offsetWidth;
    selBox.classList.add('pp-tune-sel-in');
  }

  function select(node) {
    if (!node || !node.isConnected || core.isSkippable(node)) return;
    if (TE && TE.el !== node) endTextEdit();
    if (document.activeElement && panel.contains(document.activeElement)) document.activeElement.blur();
    var same = node === S.sel;
    S.sel = node;
    S.multi = S.multi.filter(function (n) { return n !== node; });
    if (!same) {
      S.multi = [];
      S.linked = {};
      S.boxMode = null;
      SIDE.body.scrollTop = 0;
      // The chip names the layer only ('heading', 'Card'), not its text.
      selName = String(safe(function () { return core.getDisplayName(node); }, '') || '').replace(/\s*["\u201c].*$/, '') || node.tagName.toLowerCase();
      if (selObserver) { selObserver.disconnect(); selObserver.observe(node); }
    }
    renderPanel();
    updateGeometry();
    if (!same) pulseSelBox();
    core.hideOverlay();
    S.lastHover = null;
  }

  function deselect() {
    endTextEdit();
    if (selObserver) selObserver.disconnect();
    if (scrub) { scrub = null; document.documentElement.classList.remove('pp-tune-scrubbing'); }
    if (document.activeElement && panel.contains(document.activeElement)) document.activeElement.blur();
    S.sel = null;
    S.multi = [];
    S.fields = [];
    S.boxMode = null;
    body.innerHTML = '';
    setHead();
    selBox.classList.add('pp-hidden');
    boxLayer.classList.add('pp-hidden');
    boxLayer.innerHTML = '';
  }

  /* ── Figma-style layer hierarchy & depth navigation ────── */
  var SKIP_CHILD_TAGS = { SCRIPT: 1, STYLE: 1, LINK: 1, META: 1, NOSCRIPT: 1, TEMPLATE: 1 };
  var FRAME_TAGS = { SECTION: 1, ARTICLE: 1, MAIN: 1, HEADER: 1, FOOTER: 1, NAV: 1, ASIDE: 1, FORM: 1, UL: 1, OL: 1, DIALOG: 1, FIGURE: 1, FIELDSET: 1 };
  var LEAF_TAGS = { BUTTON: 1, A: 1, INPUT: 1, SELECT: 1, TEXTAREA: 1, LABEL: 1, SVG: 1, IMG: 1, VIDEO: 1, CANVAS: 1, IFRAME: 1, H1: 1, H2: 1, H3: 1, H4: 1, H5: 1, H6: 1, P: 1, SPAN: 1 };

  function isDeepMod(e) { return IS_MAC ? !!e.metaKey : !!e.ctrlKey; }

  function visibleChildren(node) {
    if (!node || !node.children || node.tagName === 'SVG') return [];
    var out = [];
    for (var i = 0; i < node.children.length; i++) {
      var c = node.children[i];
      if (core.isOurUI(c) || SKIP_CHILD_TAGS[c.tagName]) continue;
      var st = cs(c);
      if (st && st.display === 'none') continue;
      var r = c.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) out.push(c);
    }
    return out;
  }

  // A pure wrapper has no direct text, exactly 1 visible child, and an identical bounding box.
  function isPureWrapper(node) {
    if (!node || core.isSkippable(node) || core.isOurUI(node) || node.tagName === 'SVG' || LEAF_TAGS[node.tagName]) return false;
    if (textNodesOf(node).some(function (t) { return /\S/.test(t.nodeValue || ''); })) return false;
    var kids = visibleChildren(node);
    if (kids.length !== 1) return false;
    var pr = node.getBoundingClientRect();
    var cr = kids[0].getBoundingClientRect();
    return Math.abs(pr.left - cr.left) <= 2 && Math.abs(pr.top - cr.top) <= 2 &&
      Math.abs(pr.right - cr.right) <= 2 && Math.abs(pr.bottom - cr.bottom) <= 2;
  }

  function collapseDown(node) {
    var cur = node;
    var guard = 0;
    while (cur && guard++ < 16 && isPureWrapper(cur)) {
      var kids = visibleChildren(cur);
      if (kids.length !== 1) break;
      cur = kids[0];
    }
    return cur;
  }

  function meaningfulParent(node) {
    if (!node) return null;
    var p = node.parentElement;
    while (p && !core.isSkippable(p)) {
      if (!isPureWrapper(p)) {
        var r = p.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) return p;
      }
      p = p.parentElement;
    }
    return null;
  }

  function meaningfulChildren(node) {
    if (!node || node.tagName === 'SVG') return [];
    var kids = visibleChildren(node);
    var out = [];
    for (var i = 0; i < kids.length; i++) {
      var c = collapseDown(kids[i]);
      if (c && out.indexOf(c) === -1) out.push(c);
    }
    return out;
  }

  function meaningfulSiblings(node) {
    if (!node) return [];
    var p = meaningfulParent(node);
    if (p) return meaningfulChildren(p);
    if (!node.parentElement) return [node];
    return meaningfulChildren(node.parentElement);
  }

  // Direct child of container on the path to descendant (collapsing pure wrappers).
  function stepInto(container, descendant) {
    if (!container || !descendant || container === descendant || !container.contains(descendant)) return null;
    var cur = descendant;
    while (cur && cur.parentElement && cur.parentElement !== container) {
      cur = cur.parentElement;
    }
    if (!cur || cur.parentElement !== container) return null;
    return collapseDown(cur);
  }

  function isFrame(node) {
    if (!node || core.isSkippable(node)) return true;
    if (LEAF_TAGS[node.tagName]) return false;
    var kids = visibleChildren(node);
    if (kids.length === 0) return false;
    if (FRAME_TAGS[node.tagName]) return true;
    var c = cs(node);
    if (!c) return false;
    if (/flex|grid/.test(c.display) && kids.length >= 2) return true;
    if (kids.length >= 2) {
      var hasBg = c.backgroundColor && c.backgroundColor !== 'rgba(0, 0, 0, 0)' && c.backgroundColor !== 'transparent';
      var hasBorder = (parseFloat(c.borderTopWidth) || 0) > 0 || (parseFloat(c.borderLeftWidth) || 0) > 0;
      var hasPad = (parseFloat(c.paddingTop) || 0) > 0 || (parseFloat(c.paddingLeft) || 0) > 0;
      var hasShadow = c.boxShadow && c.boxShadow !== 'none';
      if (hasBg || hasBorder || hasPad || hasShadow) return true;
    }
    return false;
  }

  // Initial click (nothing selected): select the element whose parent is the
  // nearest ancestor frame, collapsing identical-box pure wrappers.
  function initialTarget(deep) {
    if (!deep) return null;
    var cur = deep;
    var guard = 0;
    while (cur && guard++ < 24) {
      var p = meaningfulParent(cur);
      if (!p || isFrame(p)) return collapseDown(cur);
      cur = p;
    }
    return collapseDown(deep);
  }

  // Context-depth target at (x, y). Deep mode (Cmd/Ctrl) returns deepest element directly.
  function resolveTarget(x, y, deepMode) {
    var deep = deepestAt(x, y);
    if (!deep) return null;
    if (deepMode) return deep;
    if (!S.sel || !S.sel.isConnected) return initialTarget(deep);
    if (deep === S.sel || S.sel.contains(deep)) return S.sel;
    if (deep.contains(S.sel)) return deep;
    // If deep shares a non-shell ancestor with S.sel, select the sibling at that context depth.
    var selParent = meaningfulParent(S.sel);
    var anc = selParent;
    var guard = 0;
    while (anc && !core.isSkippable(anc) && guard++ < 24) {
      if (anc.contains(deep)) {
        if (anc !== selParent && !core.isHoverHighlightable(anc)) break;
        var sib = stepInto(anc, deep);
        if (sib) return sib;
        break;
      }
      anc = meaningfulParent(anc);
    }
    return initialTarget(deep);
  }

  function stackAt(x, y) {
    var raw = safe(function () { return document.elementsFromPoint(x, y); }, []) || [];
    var out = [];
    for (var i = 0; i < raw.length; i++) {
      var n = raw[i];
      if (core.isOurUI(n) || core.isSkippable(n)) continue;
      if (n.ownerSVGElement) n = n.ownerSVGElement;
      if (out.indexOf(n) === -1) out.push(n);
    }
    return out;
  }

  function openLayerMenu(x, y) {
    var stack = stackAt(x, y);
    if (!stack.length) return;
    closeMenu();
    var m = el('div', 'pp-tune-menu pp-tune-layers');
    m.setAttribute('role', 'menu');
    m.setAttribute('aria-label', 'Select layer');
    m._layerMenu = true;
    var title = el('div', 'pp-tune-menu-title');
    title.textContent = 'Select layer';
    m.appendChild(title);

    stack.forEach(function (n) {
      // Depth = number of ancestors of n present in this stack (deepest = largest indent).
      var depth = 0;
      for (var j = 0; j < stack.length; j++) {
        if (stack[j] !== n && stack[j].contains(n)) depth++;
      }
      var isSel = n === S.sel || S.multi.indexOf(n) !== -1;
      var r = n.getBoundingClientRect();
      var b = el('button', 'pp-tune-menu-item' + (isSel ? ' pp-tune-menu-on' : ''));
      b.type = 'button';
      b.setAttribute('role', 'menuitemradio');
      b.setAttribute('aria-checked', isSel ? 'true' : 'false');
      // Flat, left-aligned list like Figma's "Select layer" (deepest first).
      b.innerHTML = '<span class="pp-tune-menu-check">' + (isSel ? IC.checkS : '') + '</span>' +
        '<span class="pp-tune-menu-label"></span>' +
        '<span class="pp-tune-menu-hint"></span>';
      b.children[1].textContent = crumbLabel(n);
      b.children[2].textContent = Math.round(r.width) + '\u00d7' + Math.round(r.height);
      b.addEventListener('pointerenter', function () {
        if (n.isConnected && !core.isSkippable(n)) core.hoverEl(n);
      });
      b.addEventListener('focus', function () {
        if (n.isConnected && !core.isSkippable(n)) core.hoverEl(n);
      });
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        closeMenu();
        if (e.shiftKey) toggleSel(n);
        else select(n);
      });
      m.appendChild(b);
    });

    m.addEventListener('pointerleave', function () { core.hideOverlay(); });
    m.addEventListener('keydown', function (e) {
      e.stopPropagation();
      var list = Array.prototype.slice.call(m.querySelectorAll('.pp-tune-menu-item'));
      var i = list.indexOf(document.activeElement);
      if (e.key === 'Escape') { e.preventDefault(); closeMenu(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); (list[i + 1] || list[0]).focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); (list[i - 1] || list[list.length - 1]).focus(); }
      else if (e.key === 'Tab') { e.preventDefault(); closeMenu(); }
    });
    ['keyup', 'keypress', 'click', 'contextmenu'].forEach(function (t) {
      m.addEventListener(t, function (e) { e.stopPropagation(); if (t === 'contextmenu') e.preventDefault(); });
    });
    root.appendChild(m);
    var w = m.offsetWidth, h = m.offsetHeight;
    var left = Math.max(8, Math.min(x, window.innerWidth - w - 8));
    var top = Math.max(8, Math.min(y, window.innerHeight - h - 8));
    m.style.left = Math.round(left) + 'px';
    m.style.top = Math.round(top) + 'px';
    menuEl = m;
    document.addEventListener('pointerdown', menuOutside, true);
    var first = m.querySelector('.pp-tune-menu-on') || m.querySelector('.pp-tune-menu-item');
    if (first) safe(function () { first.focus({ preventScroll: true }); });
  }

  /* ── mode ──────────────────────────────────────────────── */
  var btn = core.bar.querySelector('.pp-btn-tune');

  function updateHoverAt(x, y, deepMode) {
    if (!S.on || scrub || TE || menuEl || x < 0 || y < 0) return;
    var node = resolveTarget(x, y, deepMode);
    // No hover outline on the selection itself (it has its own frame).
    if (!node || node === S.sel || S.multi.indexOf(node) !== -1 || !core.isHoverHighlightable(node)) {
      if (S.lastHover) { S.lastHover = null; core.hideOverlay(); }
      return;
    }
    if (node !== S.lastHover) {
      S.lastHover = node;
      core.hoverEl(node);
    }
  }

  function onMove(e) {
    if (!S.on || scrub) return;
    if (core.isOurUI(e.target) || TE || menuEl) {
      if (S.lastHover && !menuEl) { S.lastHover = null; core.hideOverlay(); }
      return;
    }
    S.mouseX = e.clientX;
    S.mouseY = e.clientY;
    S.deepKey = isDeepMod(e);
    updateHoverAt(S.mouseX, S.mouseY, S.deepKey);
  }

  // Holding Cmd (Mac) or Ctrl (non-Mac) switches hover preview to deep-select immediately.
  function onModKey(e) {
    if (!S.on || scrub || TE || menuEl) return;
    var want = IS_MAC ? (e.key === 'Meta') : (e.key === 'Control');
    if (!want) return;
    var next = e.type === 'keydown';
    if (next === S.deepKey) return;
    S.deepKey = next;
    updateHoverAt(S.mouseX, S.mouseY, S.deepKey);
  }

  function onWinBlur() {
    if (S.deepKey) S.deepKey = false;
  }

  // Page presses are swallowed only while Tune is on so the page's own
  // buttons, links, and menus don't react to a targeting click.
  function onPress(e) {
    if (!S.on || core.isOurUI(e.target)) return;
    e.stopPropagation();
    if (e.type === 'mousedown') e.preventDefault();
    if (e.type === 'dblclick' && e.button === 0) {
      e.preventDefault();
      var deep = deepestAt(e.clientX, e.clientY);
      if (!deep) return;
      // Double-click on a selected element drills one level deeper toward cursor.
      if (S.sel && S.sel.contains(deep) && deep !== S.sel) {
        var child = stepInto(S.sel, deep);
        if (child && child !== S.sel) { select(child); return; }
      }
      // Already on the deepest element / text leaf: start inline text editing.
      var target = S.sel && (S.sel === deep || !S.sel.contains(deep)) ? S.sel : deep;
      startTextEdit(textTarget(target, caretAt(e.clientX, e.clientY)), e.clientX, e.clientY, false);
    }
  }

  function onClick(e) {
    if (!S.on || core.isOurUI(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    if (menuEl) { closeMenu(); return; }
    var deepMod = isDeepMod(e);
    var node = resolveTarget(e.clientX, e.clientY, deepMod);
    if (!node || core.isSkippable(node)) { if (S.sel && !TE) deselect(); return; }
    if (e.shiftKey) toggleSel(node);
    else select(node);
  }

  function onContextMenu(e) {
    if (!S.on || core.isOurUI(e.target) || TE) return;
    e.preventDefault();
    e.stopPropagation();
    openLayerMenu(e.clientX, e.clientY);
  }

  // Deepest non-UI, non-skippable element under (x, y).
  function deepestAt(x, y) {
    var stack = safe(function () { return document.elementsFromPoint(x, y); }, []) || [];
    for (var i = 0; i < stack.length; i++) {
      var n = stack[i];
      if (core.isOurUI(n) || core.isSkippable(n)) continue;
      // SVG internals: inspect the <svg> box, not a <path>.
      if (n.ownerSVGElement) n = n.ownerSVGElement;
      return n;
    }
    return null;
  }

  // Enter in Design mode: select all direct children (multi-select); if leaf text, edit in place.
  function navEnter() {
    if (!S.on || !S.sel || TE) return false;
    var kids = meaningfulChildren(S.sel);
    if (kids.length > 0) return selectMany(kids);
    var k = panelTextNode(S.sel);
    if (k === null) return false;
    var t = k >= 0 ? textNodesOf(S.sel)[k] : null;
    return !!startTextEdit({ el: S.sel, node: k, text: t, offset: -1 }, 0, 0, true);
  }

  // Shift+Enter or \: select parent (for multi-select, select unique parents).
  function navParent() {
    if (!S.sel) return false;
    var parents = [];
    allSel().forEach(function (n) {
      var p = meaningfulParent(n);
      if (p && parents.indexOf(p) === -1) parents.push(p);
    });
    parents = parents.filter(function (p) { return !parents.some(function (q) { return q !== p && q.contains(p); }); });
    if (!parents.length) return false;
    return selectMany(parents);
  }

  // Tab / Shift+Tab: next / previous sibling within the same parent context.
  function navSibling(dir) {
    if (!S.sel) return false;
    var sibs = meaningfulSiblings(S.sel);
    if (sibs.length <= 1) return true;
    var idx = sibs.indexOf(S.sel);
    if (idx === -1) idx = 0;
    var next = sibs[(idx + dir + sibs.length) % sibs.length];
    if (next) select(next);
    return true;
  }

  // Cmd/Ctrl+Alt+A: select matching (Figma's shortcut). Page focus only.
  document.addEventListener('keydown', function (e) {
    if (!S.sel || !S.on || TE || !core.isActive() || core.inputFocused()) return;
    if (!(e.metaKey || e.ctrlKey) || !e.altKey || e.shiftKey || e.code !== 'KeyA') return;
    e.preventDefault();
    e.stopPropagation();
    selectMatching();
  }, true);

  // Figma-style keyboard hierarchy navigation in Design mode:
  // Enter = select children (or edit text leaf), Shift+Enter / \ = select parent,
  // Tab / Shift+Tab = next / prev sibling, Alt+Up/Down = parent / first child.
  document.addEventListener('keydown', function (e) {
    if (!S.on || !S.sel || TE || menuEl || !core.isActive() || core.inputFocused()) return;
    var handled = false;
    if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.altKey) {
      handled = e.shiftKey ? navParent() : navEnter();
      // Always prevent default page activation when Enter is pressed on a selection.
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if ((e.key === '\\' || e.code === 'Backslash') && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
      navParent();
      handled = true;
    } else if (e.key === 'Tab' && !e.metaKey && !e.ctrlKey && !e.altKey) {
      navSibling(e.shiftKey ? -1 : 1);
      handled = true;
    } else if (e.altKey && !e.metaKey && !e.ctrlKey && e.key === 'ArrowUp') {
      navParent();
      handled = true;
    } else if (e.altKey && !e.metaKey && !e.ctrlKey && e.key === 'ArrowDown') {
      var kids = meaningfulChildren(S.sel);
      if (kids.length) select(kids[0]);
      handled = true;
    }
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);

  var PRESS = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'dblclick', 'auxclick'];

  function listen(on) {
    var act = on ? 'addEventListener' : 'removeEventListener';
    document[act]('mousemove', onMove, true);
    document[act]('click', onClick, true);
    document[act]('contextmenu', onContextMenu, true);
    document[act]('keydown', onModKey, true);
    document[act]('keyup', onModKey, true);
    window[act]('blur', onWinBlur);
    PRESS.forEach(function (t) { document[act](t, onPress, true); });
  }

  function start() {
    if (S.on || !core.isActive()) return;
    S.on = true;
    core.stopCommenting();
    core.stopPen();
    safe(core.hidePopover);
    safe(core.hideTargetHighlight);
    core.hideOverlay();
    tokens = null;
    loadFontList();
    setHead();
    if (btn) { btn.classList.add('pp-active-btn'); btn.setAttribute('aria-pressed', 'true'); }
    document.documentElement.classList.add('pp-tuning');
    root.classList.add('pp-tune-on');
    listen(true);
    setTimeout(function () { safe(scanTokens); }, 0);
  }

  function stop() {
    if (!S.on && !S.sel) return;
    S.on = false;
    S.deepKey = false;
    S.mouseX = -1;
    S.mouseY = -1;
    closeMenu();
    listen(false);
    deselect();
    S.lastHover = null;
    core.hideOverlay();
    if (btn) { btn.classList.remove('pp-active-btn'); btn.setAttribute('aria-pressed', 'false'); }
    document.documentElement.classList.remove('pp-tuning');
    root.classList.remove('pp-tune-on');
    setHead();
  }

  if (btn) {
    btn.setAttribute('aria-pressed', 'false');
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      if (S.on) { stop(); }
      else { start(); safe(core.expandSide); }
    });
  }
  setHead();

  /* ── hooks called by content.js ────────────────────────── */
  core.register({
    onToolStart: function () { if (S.on) stop(); },
    activate: function () { applyAll(); syncWatch(); },
    deactivate: function () {
      stop();
      // A closed toolbar leaves the page as it was; previews return on open.
      revertAll();
      S.items.forEach(function (it) { if (it.el && !it.el.isConnected) it.el = null; });
      syncWatch();
    },
    key: function (e, k) {
      if (S.sel && (e.key === 'Delete' || e.key === 'Backspace') && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
        return removeSelected();
      }
      if (k === 't' && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (S.on) { stop(); }
        else { start(); safe(core.expandSide); }
        return true;
      }
      return undefined;
    },
    escape: function () {
      if (menuEl) { closeMenu(); return true; }
      if (S.sel) { deselect(); return true; }
      return undefined;
    },
    enterKey: function (e) {
      if (!S.on || !S.sel || TE || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return undefined;
      return navEnter() || undefined;
    },
    isEditingText: function () { return TE ? true : undefined; },
    undoKey: function (redo) {
      if (!S.on && !S.sel) return undefined;
      // Consumed while Tune is open, so it never removes a pen drawing.
      undoStep(redo);
      return true;
    },
    wantsKeyNav: function () { return S.on || undefined; },
    navSelect: function (node) { if (S.on) select(node); },
    count: function () {
      var wrapEls = S.wraps.map(function (w) { return w.el; });
      var n = S.items.filter(function (it) { return changedCount(it) && wrapEls.indexOf(it.el) === -1; }).length + S.wraps.length;
      return n || undefined;
    },
    exportLines: exportLines,
    serialize: serialize,
    snapshot: function () { return (S.items.length || S.wraps.length) ? snapshot() : undefined; },
    restoreSnapshot: function (snap) {
      if (!snap || (!Array.isArray(snap) && !Array.isArray(snap.items))) return;
      beginEdit();
      loadSnapshot(snap);
      afterChange(true);
    },
    clear: function () {
      endTextEdit(true);
      revertAll();
      S.items = [];
      S.wraps = [];
      S.undo = [];
      S.redo = [];
      if (S.sel) updateFields();
      updateGeometry();
      syncWatch();
    },
    restoreData: function (data) {
      endTextEdit(true);
      revertAll();
      S.wraps = sanitizeWraps(data);
      S.items = sanitize(data);
      S.undo = [];
      S.redo = [];
      if (core.isActive()) applyAll();
      if (S.sel) updateFields();
      syncWatch();
    },
    resetPage: function () {
      // Route change: the old page's previews go; storage for it stays.
      clearTimeout(persistTimer);
      endTextEdit(true);
      revertAll();
      S.items = [];
      S.wraps = [];
      S.undo = [];
      S.redo = [];
      deselect();
      tokens = null;
      syncWatch();
    },
    refresh: function () {
      if (S.sel && !S.sel.isConnected) deselect();
      if (S.sel) updateGeometry();
    },
  });
})();
