(function () {
  'use strict';

  var core = window.__pinpointCore;
  if (!core || !core.root || !core.bar) return;

  var NS = 'http://www.w3.org/2000/svg';
  var GRID = 4;
  var MAJOR = 16;
  var MAX_ELS = 1500;
  var BLOCK_MAX_H = 64;
  var SKIP_TAGS = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEMPLATE: 1, HEAD: 1, LINK: 1, META: 1, TITLE: 1, BR: 1, WBR: 1 };
  var REPLACED_TAGS = { IMG: 1, SVG: 1, VIDEO: 1, CANVAS: 1, IFRAME: 1, INPUT: 1, TEXTAREA: 1, SELECT: 1, PICTURE: 1, OBJECT: 1, EMBED: 1 };

  var btnXray = core.bar.querySelector('.pp-btn-xray');
  if (!btnXray) return;

  var on = false;
  var dragging = false;
  var pinned = false;
  var startPt = null;
  var currentRect = null;
  var rafId = 0;

  // Floating cursor hint ("Drag to X-ray")
  var hint = document.createElement('div');
  hint.className = 'pp-xray-hint';
  hint.textContent = 'Drag to X-ray';
  core.root.appendChild(hint);

  // Full-viewport SVG portal overlay
  var svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'pp-xray-svg');
  svg.setAttribute('aria-hidden', 'true');
  core.root.appendChild(svg);

  function snap(n) { return Math.round(n / GRID) * GRID; }
  function rInt(n) { return Math.round(n); }
  function overlaps(a, b) { return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top; }
  function intersect(a, b) {
    var l = Math.max(a.left, b.left), t = Math.max(a.top, b.top);
    var r = Math.min(a.right, b.right), bt = Math.min(a.bottom, b.bottom);
    return (r > l && bt > t) ? { left: l, top: t, right: r, bottom: bt, width: r - l, height: bt - t } : null;
  }

  function svgEl(parent, tag, attrs) {
    var el = document.createElementNS(NS, tag);
    if (attrs) {
      for (var k in attrs) el.setAttribute(k, String(attrs[k]));
    }
    if (parent) parent.appendChild(el);
    return el;
  }

  function clearPortal() {
    pinned = false;
    currentRect = null;
    svg.classList.remove('pp-xray-open');
    while (svg.firstChild) svg.removeChild(svg.firstChild);
  }

  function moveHint(x, y) {
    if (!on || dragging || pinned) {
      hint.classList.remove('pp-xray-hint-on');
      return;
    }
    hint.style.transform = 'translate3d(' + Math.round(x + 14) + 'px,' + Math.round(y + 14) + 'px,0)';
    hint.classList.add('pp-xray-hint-on');
  }

  function hideHint() {
    hint.classList.remove('pp-xray-hint-on');
  }

  function startXray() {
    if (on) return;
    core.stopCommenting();
    core.stopPen();
    if (typeof core.notifyToolStart === 'function') core.notifyToolStart('xray');
    on = true;
    btnXray.classList.add('pp-active-btn');
    document.documentElement.classList.add('pp-xraying');
  }

  function stopXray() {
    if (!on && !pinned && !dragging) return;
    on = false;
    dragging = false;
    startPt = null;
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    btnXray.classList.remove('pp-active-btn');
    document.documentElement.classList.remove('pp-xraying');
    hideHint();
    clearPortal();
  }

  /* ── DOM inspection & SVG rendering ────────────────────── */

  function hasVisualBox(cs) {
    var bg = cs.backgroundColor;
    var hasBg = bg && bg !== 'transparent' && bg !== 'rgba(0, 0, 0, 0)';
    var hasBorder =
      (parseFloat(cs.borderTopWidth) > 0 && cs.borderTopStyle !== 'none') ||
      (parseFloat(cs.borderRightWidth) > 0 && cs.borderRightStyle !== 'none') ||
      (parseFloat(cs.borderBottomWidth) > 0 && cs.borderBottomStyle !== 'none') ||
      (parseFloat(cs.borderLeftWidth) > 0 && cs.borderLeftStyle !== 'none');
    var hasShadow = cs.boxShadow && cs.boxShadow !== 'none';
    return hasBg || hasBorder || hasShadow;
  }

  function collectNodes(frame) {
    var elements = [];
    var textBars = [];
    var rootEl = core.root;
    var stack = [document.body];
    var count = 0;

    while (stack.length && count < MAX_ELS) {
      var el = stack.pop();
      if (!el || el === rootEl || el.nodeType !== 1) continue;
      if (SKIP_TAGS[el.tagName]) continue;
      if (core.isOurUI && core.isOurUI(el)) continue;

      var r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      if (!overlaps(r, frame)) continue;

      var cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) continue;

      count++;
      elements.push({ el: el, rect: r, cs: cs });

      // Measure direct text nodes as skeleton bars
      var fs = parseFloat(cs.fontSize) || 14;
      var barH = Math.max(4, Math.round(fs * 0.58));
      for (var c = el.firstChild; c; c = c.nextSibling) {
        if (c.nodeType === 3 && c.nodeValue && c.nodeValue.trim()) {
          try {
            var range = document.createRange();
            range.selectNodeContents(c);
            var rects = range.getClientRects();
            for (var ri = 0; ri < rects.length; ri++) {
              var tr = rects[ri];
              if (tr.width < 2 || tr.height < 2) continue;
              if (!overlaps(tr, frame)) continue;
              var cy = tr.top + (tr.height - barH) / 2;
              textBars.push({ x: tr.left, y: cy, w: tr.width, h: barH });
            }
          } catch (e) { /* ignore range errors */ }
        }
      }

      if (!REPLACED_TAGS[el.tagName]) {
        for (var i = el.children.length - 1; i >= 0; i--) {
          stack.push(el.children[i]);
        }
      }
    }

    return { elements: elements, textBars: textBars };
  }

  function renderPortal(frame) {
    while (svg.firstChild) svg.removeChild(svg.firstChild);

    var L = rInt(frame.left), T = rInt(frame.top);
    var R = rInt(frame.right), B = rInt(frame.bottom);
    var W = R - L, H = B - T;
    if (W < 4 || H < 4) return;

    var isLight = core.theme && core.theme() === 'light';
    var veilFill = isLight ? 'rgba(248, 248, 250, 0.80)' : 'rgba(10, 10, 12, 0.76)';
    var skelBase = isLight ? 'rgba(24, 24, 28, 0.14)' : 'rgba(255, 255, 255, 0.14)';
    var skelHi   = isLight ? 'rgba(24, 24, 28, 0.24)' : 'rgba(255, 255, 255, 0.26)';

    // Defs: clipPath, 4px/16px grid pattern, 45deg hatch pattern, skeleton shimmer
    var defs = svgEl(svg, 'defs');

    var clip = svgEl(defs, 'clipPath', { id: 'pp-xray-clip' });
    svgEl(clip, 'rect', { x: L, y: T, width: W, height: H });

    var gridPat = svgEl(defs, 'pattern', {
      id: 'pp-xray-grid',
      x: L, y: T, width: MAJOR, height: MAJOR,
      patternUnits: 'userSpaceOnUse'
    });
    // Minor 4px lines
    for (var g = GRID; g < MAJOR; g += GRID) {
      svgEl(gridPat, 'line', { x1: g + 0.5, y1: 0, x2: g + 0.5, y2: MAJOR, class: 'pp-xray-grid-minor' });
      svgEl(gridPat, 'line', { x1: 0, y1: g + 0.5, x2: MAJOR, y2: g + 0.5, class: 'pp-xray-grid-minor' });
    }
    // Major 16px lines
    svgEl(gridPat, 'line', { x1: 0.5, y1: 0, x2: 0.5, y2: MAJOR, class: 'pp-xray-grid-major' });
    svgEl(gridPat, 'line', { x1: 0, y1: 0.5, x2: MAJOR, y2: 0.5, class: 'pp-xray-grid-major' });

    var hatchPat = svgEl(defs, 'pattern', {
      id: 'pp-xray-hatch',
      width: 6, height: 6,
      patternUnits: 'userSpaceOnUse',
      patternTransform: 'rotate(45)'
    });
    svgEl(hatchPat, 'line', { x1: 0.5, y1: 0, x2: 0.5, y2: 6, class: 'pp-xray-hatch-line' });

    var grad = svgEl(defs, 'linearGradient', { id: 'pp-xray-skel', x1: '0%', y1: '0%', x2: '100%', y2: '0%' });
    svgEl(grad, 'stop', { offset: '0%', 'stop-color': skelBase });
    svgEl(grad, 'stop', { offset: '50%', 'stop-color': skelHi });
    svgEl(grad, 'stop', { offset: '100%', 'stop-color': skelBase });

    // Clipped portal content
    var portal = svgEl(svg, 'g', { 'clip-path': 'url(#pp-xray-clip)' });

    // 1. Veil + 4px/16px grid
    svgEl(portal, 'rect', { x: L, y: T, width: W, height: H, fill: veilFill });
    svgEl(portal, 'rect', { x: L, y: T, width: W, height: H, fill: 'url(#pp-xray-grid)' });

    var skelLayer = svgEl(portal, 'g');
    var hatchLayer = svgEl(portal, 'g');
    var boxLayer = svgEl(portal, 'g');
    var labelLayer = svgEl(svg, 'g'); // Labels sit above clip so edge pills don't clip abruptly

    var placedPills = [];
    function canPlace(x, y, w, h) {
      var box = { left: x - w / 2 - 2, top: y - h / 2 - 2, right: x + w / 2 + 2, bottom: y + h / 2 + 2 };
      for (var i = 0; i < placedPills.length; i++) {
        if (overlaps(box, placedPills[i])) return false;
      }
      placedPills.push(box);
      return true;
    }

    function drawPill(cx, cy, text, soft, force) {
      var pw = Math.max(18, Math.round(text.length * 6.5 + 8));
      var ph = 16;
      if (!force && !canPlace(cx, cy, pw, ph)) return false;
      var g = svgEl(labelLayer, 'g', { class: 'pp-xray-pill' + (soft ? ' pp-xray-pill-soft' : '') });
      svgEl(g, 'rect', { x: rInt(cx - pw / 2), y: rInt(cy - ph / 2), width: pw, height: ph, rx: 4 });
      var t = svgEl(g, 'text', { x: rInt(cx), y: rInt(cy) });
      t.textContent = text;
      return true;
    }

    function drawHatchBand(x, y, w, h, label) {
      if (w < 2 || h < 2) return;
      var clipped = intersect({ left: x, top: y, right: x + w, bottom: y + h }, frame);
      if (!clipped || clipped.width < 2 || clipped.height < 2) return;
      svgEl(hatchLayer, 'rect', { x: rInt(clipped.left), y: rInt(clipped.top), width: rInt(clipped.width), height: rInt(clipped.height), class: 'pp-xray-hatch-bg' });
      svgEl(hatchLayer, 'rect', { x: rInt(clipped.left), y: rInt(clipped.top), width: rInt(clipped.width), height: rInt(clipped.height), fill: 'url(#pp-xray-hatch)' });
      if (label && clipped.width >= 10 && clipped.height >= 10) {
        drawPill(clipped.left + clipped.width / 2, clipped.top + clipped.height / 2, String(label), false, false);
      }
    }

    // 2. Scan live DOM inside frame
    var data = collectNodes(frame);
    var els = data.elements;

    // 3. Draw skeleton blocks for controls/icons/replaced elements & text bars
    for (var i = 0; i < els.length; i++) {
      var item = els[i];
      var r = item.rect;
      var cs = item.cs;
      var tag = item.el.tagName;
      var isReplaced = !!REPLACED_TAGS[tag];
      var isCompactBox = r.height <= BLOCK_MAX_H && hasVisualBox(cs) && item.el.children.length <= 2;

      if (isReplaced || isCompactBox) {
        var rad = Math.min(parseFloat(cs.borderTopLeftRadius) || 0, r.width / 2, r.height / 2);
        svgEl(skelLayer, 'rect', {
          x: rInt(r.left), y: rInt(r.top),
          width: Math.max(2, rInt(r.width)), height: Math.max(2, rInt(r.height)),
          rx: Math.round(rad),
          fill: 'url(#pp-xray-skel)'
        });
      }
    }

    for (var ti = 0; ti < data.textBars.length; ti++) {
      var tb = data.textBars[ti];
      svgEl(skelLayer, 'rect', {
        x: rInt(tb.x), y: rInt(tb.y),
        width: Math.max(4, rInt(tb.w)), height: tb.h,
        rx: 2,
        fill: 'url(#pp-xray-skel)'
      });
    }

    // 4. Draw padding bands, content boxes, gaps, sizes, and radii
    var padSeen = {};
    var gapSeen = {};

    for (var ei = 0; ei < els.length; ei++) {
      var it = els[ei];
      var el = it.el;
      var er = it.rect;
      var ecs = it.cs;

      if (el === document.body || el === document.documentElement) continue;

      var pt = Math.round(parseFloat(ecs.paddingTop) || 0);
      var pr = Math.round(parseFloat(ecs.paddingRight) || 0);
      var pb = Math.round(parseFloat(ecs.paddingBottom) || 0);
      var pl = Math.round(parseFloat(ecs.paddingLeft) || 0);
      var hasBox = hasVisualBox(ecs);

      // Padding bands + dashed content box
      if ((pt >= 2 || pr >= 2 || pb >= 2 || pl >= 2) && (hasBox || el.children.length > 0)) {
        var cx = er.left + pl, cy = er.top + pt;
        var cw = er.width - pl - pr, ch = er.height - pt - pb;
        if (cw > 2 && ch > 2) {
          svgEl(boxLayer, 'rect', {
            x: rInt(cx) + 0.5, y: rInt(cy) + 0.5,
            width: Math.max(1, rInt(cw) - 1), height: Math.max(1, rInt(ch) - 1),
            class: 'pp-xray-content-box'
          });
        }
        var pk;
        if (pt >= 2) {
          pk = 'pt:' + rInt(er.left) + ':' + rInt(er.top) + ':' + pt;
          if (!padSeen[pk]) { padSeen[pk] = 1; drawHatchBand(er.left, er.top, er.width, pt, pt); }
        }
        if (pb >= 2) {
          pk = 'pb:' + rInt(er.left) + ':' + rInt(er.bottom - pb) + ':' + pb;
          if (!padSeen[pk]) { padSeen[pk] = 1; drawHatchBand(er.left, er.bottom - pb, er.width, pb, pb); }
        }
        if (pl >= 2) {
          pk = 'pl:' + rInt(er.left) + ':' + rInt(er.top + pt) + ':' + pl;
          if (!padSeen[pk]) { padSeen[pk] = 1; drawHatchBand(er.left, er.top + pt, pl, Math.max(0, er.height - pt - pb), pl); }
        }
        if (pr >= 2) {
          pk = 'pr:' + rInt(er.right - pr) + ':' + rInt(er.top + pt) + ':' + pr;
          if (!padSeen[pk]) { padSeen[pk] = 1; drawHatchBand(er.right - pr, er.top + pt, pr, Math.max(0, er.height - pt - pb), pr); }
        }
      }

      // Gaps between visible children (flex, grid, or stacked blocks)
      if (el.children.length >= 2 && el.children.length <= 40) {
        var kids = [];
        for (var ki = 0; ki < el.children.length; ki++) {
          var kEl = el.children[ki];
          if (SKIP_TAGS[kEl.tagName]) continue;
          var kr = kEl.getBoundingClientRect();
          if (kr.width < 1 || kr.height < 1 || !overlaps(kr, frame)) continue;
          kids.push(kr);
        }
        for (var a = 0; a < kids.length - 1; a++) {
          var k1 = kids[a], k2 = kids[a + 1];
          // Horizontal gap (same row)
          var overlapY = Math.min(k1.bottom, k2.bottom) - Math.max(k1.top, k2.top);
          var dx = Math.round(k2.left - k1.right);
          if (overlapY > 4 && dx >= 2 && dx <= 160) {
            var gy = Math.max(k1.top, k2.top);
            var gk = 'gx:' + rInt(k1.right) + ':' + rInt(gy) + ':' + dx;
            if (!gapSeen[gk]) {
              gapSeen[gk] = 1;
              drawHatchBand(k1.right, gy, dx, overlapY, dx);
            }
          }
          // Vertical gap (same column)
          var overlapX = Math.min(k1.right, k2.right) - Math.max(k1.left, k2.left);
          var dy = Math.round(k2.top - k1.bottom);
          if (overlapX > 4 && dy >= 2 && dy <= 160) {
            var gx = Math.max(k1.left, k2.left);
            var gk2 = 'gy:' + rInt(gx) + ':' + rInt(k1.bottom) + ':' + dy;
            if (!gapSeen[gk2]) {
              gapSeen[gk2] = 1;
              drawHatchBand(gx, k1.bottom, overlapX, dy, dy);
            }
          }
        }
      }

      // Element outline, W × H badge, and border-radius badge for distinct elements inside frame
      var insideEnough = er.left >= frame.left - 8 && er.right <= frame.right + 8 &&
                         er.top >= frame.top - 8 && er.bottom <= frame.bottom + 8;
      if (insideEnough && (hasBox || REPLACED_TAGS[el.tagName]) && er.width >= 16 && er.height >= 16) {
        svgEl(boxLayer, 'rect', {
          x: rInt(er.left) + 0.5, y: rInt(er.top) + 0.5,
          width: Math.max(1, rInt(er.width) - 1), height: Math.max(1, rInt(er.height) - 1),
          class: 'pp-xray-el-box'
        });

        var wPx = Math.round(er.width), hPx = Math.round(er.height);
        drawPill(er.left + er.width / 2, er.bottom + 10, wPx + ' × ' + hPx, true, false);

        var br = Math.round(parseFloat(ecs.borderTopLeftRadius) || 0);
        if (br >= 2 && er.width >= 28 && er.height >= 24) {
          drawPill(er.left + 16, er.top - 9, 'R ' + br, true, false);
        }
      }
    }

    // 5. Outer frame border + corner dots + frame W × H badge
    svgEl(svg, 'rect', { x: L + 0.5, y: T + 0.5, width: Math.max(1, W - 1), height: Math.max(1, H - 1), class: 'pp-xray-frame' });
    var corners = [[L, T], [R, T], [R, B], [L, B]];
    for (var ci = 0; ci < corners.length; ci++) {
      svgEl(svg, 'circle', { cx: corners[ci][0], cy: corners[ci][1], r: 2.5, class: 'pp-xray-dot' });
    }
    drawPill(L + W / 2, Math.min(window.innerHeight - 12, B + 14), W + ' × ' + H, false, true);

    svg.classList.add('pp-xray-open');
  }

  function scheduleRender(frame) {
    currentRect = frame;
    if (rafId) return;
    rafId = requestAnimationFrame(function () {
      rafId = 0;
      if (currentRect) renderPortal(currentRect);
    });
  }

  /* ── pointer & keyboard events ─────────────────────────── */

  btnXray.addEventListener('click', function (e) {
    e.stopPropagation();
    on ? stopXray() : startXray();
  });

  document.addEventListener('pointerdown', function (e) {
    if (!on || e.button !== 0) return;
    if (core.isOurUI && core.isOurUI(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    clearPortal();
    hideHint();
    dragging = true;
    startPt = { x: snap(e.clientX), y: snap(e.clientY) };
  }, true);

  document.addEventListener('pointermove', function (e) {
    if (!on) return;
    if (!dragging || !startPt) {
      if (core.isOurUI && core.isOurUI(e.target)) hideHint();
      else moveHint(e.clientX, e.clientY);
      return;
    }
    var ex = snap(e.clientX), ey = snap(e.clientY);
    var rect = {
      left: Math.min(startPt.x, ex),
      top: Math.min(startPt.y, ey),
      right: Math.max(startPt.x, ex),
      bottom: Math.max(startPt.y, ey),
    };
    if (rect.right - rect.left >= 8 && rect.bottom - rect.top >= 8) {
      scheduleRender(rect);
    }
  }, true);

  document.addEventListener('pointerup', function (e) {
    if (!on || !dragging) return;
    e.preventDefault();
    e.stopPropagation();
    dragging = false;
    var ex = snap(e.clientX), ey = snap(e.clientY);
    var rect = startPt ? {
      left: Math.min(startPt.x, ex),
      top: Math.min(startPt.y, ey),
      right: Math.max(startPt.x, ex),
      bottom: Math.max(startPt.y, ey),
    } : null;
    startPt = null;
    if (rect && rect.right - rect.left >= 8 && rect.bottom - rect.top >= 8) {
      pinned = true;
      renderPortal(rect);
    } else {
      clearPortal();
    }
  }, true);

  // Prevent accidental link clicks while X-raying
  document.addEventListener('click', function (e) {
    if (!on) return;
    if (core.isOurUI && core.isOurUI(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
  }, true);

  document.addEventListener('keydown', function (e) {
    if (!core.isActive()) return;
    if (core.inputFocused && core.inputFocused()) return;

    if (e.key === 'Escape' && (on || pinned)) {
      e.preventDefault();
      e.stopPropagation();
      if (pinned) clearPortal();
      else stopXray();
      return;
    }

    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    var k = e.key.toLowerCase();
    if (k === 'g') {
      e.preventDefault();
      e.stopPropagation();
      on ? stopXray() : startXray();
    } else if (k === 'v' && on) {
      stopXray();
    }
  }, true);

  window.addEventListener('scroll', function () {
    if (pinned) clearPortal();
  }, { passive: true, capture: true });

  window.addEventListener('resize', function () {
    if (pinned) clearPortal();
  }, { passive: true });

  core.register({
    onToolStart: function (name) {
      if (name !== 'xray' && on) stopXray();
    },
    onDeactivate: function () {
      stopXray();
    },
  });
})();
