// Agimut freeze, page (MAIN) world. Loaded at document_start so page timers
// and listeners are wrapped before the page registers them. The isolated
// content script toggles it with a 'agimut:freeze' CustomEvent (detail: bool).
// Agimut's own listeners live in the isolated world and are not affected.
(function () {
  'use strict';
  if (window.__agimutFreezeMain) return;
  window.__agimutFreezeMain = true;
  var frozen = false;
  var queue = [];
  var W = window;
  var oST = W.setTimeout, oSI = W.setInterval, oRAF = W.requestAnimationFrame;
  var ET = EventTarget.prototype, oAdd = ET.addEventListener, oRem = ET.removeEventListener;

  function inRoot(t) {
    var r = document.getElementById('pinpoint-root');
    return !!(r && t instanceof Node && r.contains(t));
  }
  var BLOCK = { pointerleave: 1, pointerout: 1, mouseleave: 1, mouseout: 1, blur: 1, focusout: 1, focusin: 1,
    scroll: 1, scrollend: 1, wheel: 1, visibilitychange: 1, resize: 1,
    pointerdown: 1, pointerup: 1, mousedown: 1, mouseup: 1, click: 1, touchstart: 1, touchend: 1, contextmenu: 1 };
  function blocked(e) {
    if (!frozen || inRoot(e.target)) return false;
    if (e.type === 'keydown' || e.type === 'keyup') return e.key === 'Escape';
    return !!BLOCK[e.type];
  }

  // Listener wrapping: page handlers for "close" events don't run while frozen.
  var wrapped = new WeakMap();
  function wrap(fn) {
    if (!fn || (typeof fn !== 'function' && typeof fn.handleEvent !== 'function')) return fn;
    var w = wrapped.get(fn);
    if (!w) {
      w = function (e) {
        if (e && blocked(e)) return;
        return typeof fn === 'function' ? fn.apply(this, arguments) : fn.handleEvent(e);
      };
      wrapped.set(fn, w);
    }
    return w;
  }
  ET.addEventListener = function (type, fn, opts) {
    return oAdd.call(this, type, (BLOCK[type] || type === 'keydown' || type === 'keyup') ? wrap(fn) : fn, opts);
  };
  ET.removeEventListener = function (type, fn, opts) {
    oRem.call(this, type, (fn && wrapped.get(fn)) || fn, opts);
  };

  // Timers: callbacks due while frozen are queued, then flushed on unfreeze.
  function defer(fn, args, self) {
    return function () {
      if (frozen) { queue.push(function () { fn.apply(self, args); }); return; }
      return fn.apply(self, args);
    };
  }
  W.setTimeout = function (fn, ms) {
    if (typeof fn !== 'function') return oST.apply(W, arguments);
    return oST.call(W, defer(fn, [].slice.call(arguments, 2), this), ms);
  };
  W.setInterval = function (fn, ms) {
    if (typeof fn !== 'function') return oSI.apply(W, arguments);
    var args = [].slice.call(arguments, 2), self = this;
    return oSI.call(W, function () { if (!frozen) fn.apply(self, args); }, ms); // skip ticks while frozen
  };
  if (oRAF) W.requestAnimationFrame = function (fn) {
    var self = this;
    return oRAF.call(W, function (t) {
      if (frozen) { queue.push(function () { fn.call(self, performance.now()); }); return; }
      fn.call(self, t);
    });
  };

  // Popover / dialog APIs: no hiding while frozen.
  var HP = HTMLElement.prototype;
  if (HP.hidePopover) {
    var oHide = HP.hidePopover, oTog = HP.togglePopover;
    HP.hidePopover = function () { if (frozen) return; return oHide.apply(this, arguments); };
    HP.togglePopover = function (force) {
      if (frozen && (force === false || (force === undefined && this.matches(':popover-open')))) return true;
      return oTog.apply(this, arguments);
    };
  }
  if (W.HTMLDialogElement) {
    var DP = HTMLDialogElement.prototype, oClose = DP.close;
    DP.close = function () { if (frozen) return; return oClose.apply(this, arguments); };
  }

  oAdd.call(document, 'agimut:freeze', function (e) {
    frozen = !!e.detail;
    if (frozen) return;
    var q = queue; queue = [];
    q.forEach(function (f) { try { f(); } catch (err) { oST.call(W, function () { throw err; }); } });
  });
})();
