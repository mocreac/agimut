// Agimut background service worker: bridges "Send to agent" to the local
// agimut-mcp server (mcp/server.js) on 127.0.0.1.
//
// Messages (chrome.runtime.sendMessage):
//   {type:'agimut:status'} -> {connected, agent?, port?}
//   {type:'agimut:send', payload:{markdown,url,title,count,createdAt}}
//     -> {ok, delivered, error?, agent?}
//
// State is only an in-memory cache, so a service-worker restart just re-probes.

var PORT_START = 4719;
var PORT_SPAN = 10; // must match PORT_SPAN in mcp/server.js
var PROBE_TIMEOUT_MS = 800;
var SEND_TIMEOUT_MS = 5000;
var CACHE_MS = 3000;

var cache = { at: 0, value: null, pending: null };

function getToken() {
  return new Promise(function (resolve) {
    try {
      chrome.storage.local.get('agimutBridgeToken', function (d) {
        resolve((d && d.agimutBridgeToken) || '');
      });
    } catch (e) {
      resolve('');
    }
  });
}

function post(port, path, body, timeoutMs, token) {
  var headers = { 'Content-Type': 'application/json' };
  if (token) headers['X-Agimut-Token'] = token;
  return fetch('http://127.0.0.1:' + port + path, {
    method: 'POST',
    headers: headers,
    body: JSON.stringify(body || {}),
    signal: AbortSignal.timeout(timeoutMs),
    cache: 'no-store',
  }).then(function (res) {
    return res.json().catch(function () { return {}; }).then(function (json) {
      json.httpStatus = res.status;
      return json;
    });
  });
}

// Probe every port in parallel; returns the best server (one with an attached
// agent, most recently attached first) or the first reachable one.
function discover(force) {
  var now = Date.now();
  if (!force && cache.value && now - cache.at < CACHE_MS) return Promise.resolve(cache.value);
  if (cache.pending) return cache.pending;

  cache.pending = getToken().then(function (token) {
    var probes = [];
    for (var i = 0; i < PORT_SPAN; i++) {
      probes.push(
        post(PORT_START + i, '/agimut/status', {}, PROBE_TIMEOUT_MS, token).catch(function () { return null; })
      );
    }
    return Promise.all(probes).then(function (results) {
      var servers = results.filter(function (r) { return r && r.app === 'agimut-mcp'; });
      var live = servers.filter(function (r) { return r.ok && r.connected; })
        .sort(function (a, b) { return (b.attachedAt || 0) - (a.attachedAt || 0); });
      var best = live[0] || servers.find(function (r) { return r.ok; }) || servers[0] || null;
      var value = {
        connected: !!(best && best.ok && best.connected),
        agent: best && best.connected ? best.agent : undefined,
        port: best ? best.port : undefined,
        error: !best ? 'no_server' : (best.httpStatus === 401 ? 'unauthorized' : undefined),
        token: token,
      };
      cache = { at: Date.now(), value: value, pending: null };
      return value;
    });
  }).catch(function () {
    cache.pending = null;
    return { connected: false, error: 'no_server' };
  });
  return cache.pending;
}

function publicStatus(s) {
  var out = { connected: s.connected };
  if (s.agent) out.agent = s.agent;
  if (s.port) out.port = s.port;
  return out;
}

function validPayload(p) {
  return p && typeof p.markdown === 'string' && p.markdown.trim().length > 0;
}

function sendFeedback(payload) {
  if (!validPayload(payload)) return Promise.resolve({ ok: false, delivered: false, error: 'bad_payload' });
  var body = {
    markdown: payload.markdown,
    url: String(payload.url || ''),
    title: String(payload.title || ''),
    count: Number(payload.count) || 0,
    createdAt: Number(payload.createdAt) || Date.now(),
  };

  function attempt(force) {
    return discover(force).then(function (s) {
      if (!s.port) return { ok: false, delivered: false, error: s.error || 'no_server' };
      return post(s.port, '/agimut/feedback', body, SEND_TIMEOUT_MS, s.token).then(function (r) {
        if (r.httpStatus === 200 && r.ok) {
          var res = { ok: true, delivered: !!r.delivered };
          if (r.agent) res.agent = r.agent;
          if (!r.delivered) res.error = 'no_agent';
          return res;
        }
        var map = { 401: 'unauthorized', 403: 'forbidden', 413: 'too_large', 400: 'bad_payload' };
        return { ok: false, delivered: false, error: map[r.httpStatus] || r.error || 'server_error' };
      });
    });
  }

  // A cached port can be stale (agent restarted on another port): retry once fresh.
  return attempt(false).catch(function () {
    cache.at = 0;
    return attempt(true);
  }).catch(function (e) {
    cache.at = 0;
    return { ok: false, delivered: false, error: e && e.name === 'TimeoutError' ? 'timeout' : 'network' };
  });
}

/* ── Google Fonts (design mode font picker) ─────────────── */
// The family list ships with the extension (google-fonts.json: [family,
// generic, wght spec]). Font files are fetched here (host permissions) and
// handed to the page as bytes, so a page CSP cannot block them.
var fontList = null;
var fontCache = {};

function getFontList() {
  if (!fontList) {
    fontList = fetch(chrome.runtime.getURL('google-fonts.json')).then(function (r) { return r.json(); });
  }
  return fontList;
}

function toBase64(buf) {
  var bytes = new Uint8Array(buf);
  var out = '';
  for (var i = 0; i < bytes.length; i += 0x8000) {
    out += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(out);
}

function loadGoogleFont(family, spec) {
  var key = family + '|' + spec;
  if (fontCache[key]) return fontCache[key];
  var url = 'https://fonts.googleapis.com/css2?family=' + encodeURIComponent(family).replace(/%20/g, '+') +
    (spec ? ':' + spec : '') + '&display=swap';
  fontCache[key] = fetch(url).then(function (r) {
    if (!r.ok) throw new Error('css ' + r.status);
    return r.text();
  }).then(function (css) {
    var faces = [];
    var re = /(?:\/\*\s*([\w-]+)\s*\*\/\s*)?@font-face\s*\{([^}]*)\}/g;
    var m;
    while ((m = re.exec(css))) {
      var body = m[2];
      var src = /url\(([^)]+)\)/.exec(body);
      if (!src) continue;
      faces.push({
        subset: m[1] || '',
        style: (/font-style:\s*([^;]+)/.exec(body) || [])[1] || 'normal',
        weight: (/font-weight:\s*([^;]+)/.exec(body) || [])[1] || '400',
        range: (/unicode-range:\s*([^;]+)/.exec(body) || [])[1] || '',
        url: src[1].replace(/["']/g, ''),
      });
    }
    var wanted = faces.filter(function (f) { return f.subset === 'latin' || f.subset === 'latin-ext'; });
    if (!wanted.length) wanted = faces.slice(0, 4);
    wanted = wanted.slice(0, 24);
    return Promise.all(wanted.map(function (f) {
      return fetch(f.url).then(function (r) { return r.arrayBuffer(); }).then(function (buf) {
        return { style: f.style.trim(), weight: f.weight.trim(), range: f.range.trim(), data: toBase64(buf) };
      });
    }));
  });
  fontCache[key].catch(function () { delete fontCache[key]; });
  return fontCache[key];
}

chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
  if (!msg || sender.id !== chrome.runtime.id) return false;

  if (msg.type === 'agimut:status') {
    discover(!!msg.force).then(function (s) { sendResponse(publicStatus(s)); });
    return true;
  }
  if (msg.type === 'agimut:send') {
    sendFeedback(msg.payload).then(sendResponse);
    return true;
  }
  if (msg.type === 'agimut:fonts') {
    getFontList().then(function (list) { sendResponse({ ok: true, list: list }); })
      .catch(function () { sendResponse({ ok: false }); });
    return true;
  }
  if (msg.type === 'agimut:font') {
    loadGoogleFont(String(msg.family || ''), String(msg.spec || ''))
      .then(function (faces) { sendResponse({ ok: true, faces: faces }); })
      .catch(function () { sendResponse({ ok: false }); });
    return true;
  }
  return false;
});
