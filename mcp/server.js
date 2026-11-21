#!/usr/bin/env node
// Agimut MCP bridge: MCP over stdio for the coding agent, plus a loopback HTTP
// endpoint the Agimut extension's service worker POSTs feedback to.
// stdout belongs to the MCP protocol, so all diagnostics go to stderr.

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  SubscribeRequestSchema,
  UnsubscribeRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';

const VERSION = '0.1.0';
const PORT_START = Number(process.env.AGIMUT_PORT) || 4719;
const PORT_SPAN = 10; // must match PORT_SPAN in ../background.js
const HOST = '127.0.0.1';
const TOKEN = process.env.AGIMUT_TOKEN || '';
const EXTENSION_ID = process.env.AGIMUT_EXTENSION_ID || '';
const DEV = process.env.AGIMUT_DEV === '1';
const PERSIST = process.env.AGIMUT_PERSIST === '1';
const MAX_BODY = 1024 * 1024;
const MAX_QUEUE = 50;
const PERSIST_LAST = 10;
const LATEST_URI = 'agimut://feedback/latest';
const INSTRUCTION =
  'Apply the design changes described below to this project\'s source code. ' +
  'Use the selectors, element paths and quoted text to find the right components; ' +
  'edit the source files (not the live DOM) and leave unrelated code alone.';

const log = (...a) => console.error('[agimut-mcp]', ...a);

// ---------- feedback queue ----------

const queue = []; // newest last
let nextId = 1;
let waiters = []; // resolvers for agimut_wait_for_feedback
const subscriptions = new Set();
const persistFile = path.join(os.tmpdir(), 'agimut-mcp', 'recent.json');

function persist() {
  if (!PERSIST) return;
  try {
    fs.mkdirSync(path.dirname(persistFile), { recursive: true, mode: 0o700 });
    fs.writeFileSync(persistFile, JSON.stringify(queue.slice(-PERSIST_LAST), null, 2), { mode: 0o600 });
  } catch (e) {
    log('persist failed:', e.message);
  }
}

function addFeedback(p) {
  const item = {
    id: nextId++,
    markdown: p.markdown,
    url: p.url || '',
    title: p.title || '',
    count: Number.isFinite(p.count) ? p.count : null,
    createdAt: Number.isFinite(p.createdAt) ? p.createdAt : Date.now(),
    receivedAt: Date.now(),
    read: false,
  };
  queue.push(item);
  if (queue.length > MAX_QUEUE) queue.splice(0, queue.length - MAX_QUEUE);
  persist();
  return item;
}

const unread = () => queue.filter((f) => !f.read);
const latestUnread = () => unread().at(-1);

function formatFeedback(f) {
  const n = f.count == null ? '' : ` (${f.count} annotation${f.count === 1 ? '' : 's'})`;
  return [
    `# Agimut design feedback #${f.id}${n}`,
    `Page: ${f.title ? `"${f.title}" ` : ''}${f.url || '(unknown URL)'}`,
    `Sent: ${new Date(f.createdAt).toISOString()}`,
    '',
    INSTRUCTION,
    '',
    f.markdown.trim(),
  ].join('\n');
}

function summary(f) {
  return `#${f.id} ${f.read ? 'read  ' : 'UNREAD'} ${new Date(f.receivedAt).toISOString()} ` +
    `${f.count ?? '?'} note(s)  ${f.title || '(untitled)'}  ${f.url}`;
}

function take(f) {
  f.read = true;
  const rest = unread().length;
  const tail = rest ? `\n\n(${rest} more unread feedback item(s); call agimut_get_feedback again.)` : '';
  return text(formatFeedback(f) + tail);
}

const text = (t) => ({ content: [{ type: 'text', text: t }] });

// ---------- MCP server ----------

const mcp = new McpServer(
  { name: 'agimut', version: VERSION },
  {
    capabilities: { logging: {}, resources: { subscribe: true, listChanged: true } },
    instructions:
      'Agimut delivers design-review feedback from the user\'s browser. When the user says they sent ' +
      'feedback (or asks you to wait for it), call agimut_get_feedback or agimut_wait_for_feedback and ' +
      'apply the described changes to the source code.',
  },
);

let session = { attached: false, agent: '', attachedAt: 0 };

mcp.server.oninitialized = () => {
  const v = mcp.server.getClientVersion();
  session = { attached: true, agent: v?.name || 'MCP client', attachedAt: Date.now() };
  log(`session attached: ${session.agent}`);
};

mcp.registerTool(
  'agimut_get_feedback',
  {
    title: 'Get Agimut feedback',
    description:
      'Return the most recent unread design feedback the user sent from the Agimut browser extension ' +
      '("Send to agent"), and mark it read. The text includes the page URL/title and markdown annotations ' +
      '(CSS selectors, element paths, comments, style diffs). Apply the described changes to the source code. ' +
      'Pass `id` to fetch a specific item (read or not). Returns a short notice when nothing is unread.',
    inputSchema: { id: z.number().int().positive().optional().describe('Specific feedback id from agimut_list_feedback') },
    annotations: { readOnlyHint: false, openWorldHint: false },
  },
  async ({ id }) => {
    const f = id ? queue.find((x) => x.id === id) : latestUnread();
    if (!f) return text(id ? `No feedback with id ${id}.` : 'No unread Agimut feedback. Ask the user to press "Send to agent" in Agimut, or call agimut_wait_for_feedback.');
    return take(f);
  },
);

mcp.registerTool(
  'agimut_list_feedback',
  {
    title: 'List Agimut feedback',
    description:
      'List feedback items received from the Agimut extension in this session (newest first): id, read state, ' +
      'time, annotation count, page title and URL. Does not mark anything read.',
    inputSchema: {
      unread_only: z.boolean().optional().describe('Only list unread items (default false)'),
      limit: z.number().int().min(1).max(MAX_QUEUE).optional().describe('Max items (default 20)'),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async ({ unread_only = false, limit = 20 }) => {
    const items = (unread_only ? unread() : queue).slice(-limit).reverse();
    return text(items.length ? items.map(summary).join('\n') : 'No Agimut feedback received yet.');
  },
);

mcp.registerTool(
  'agimut_wait_for_feedback',
  {
    title: 'Wait for Agimut feedback',
    description:
      'Block until the user presses "Send to agent" in the Agimut extension, then return that feedback ' +
      '(marked read) exactly like agimut_get_feedback. If unread feedback is already waiting it returns ' +
      'immediately. On timeout it returns a notice; call it again to keep waiting. Use this when the user ' +
      'asks you to wait for / watch for their browser feedback.',
    inputSchema: {
      timeout_seconds: z.number().int().min(1).max(3600).optional()
        .describe('How long to wait (default 300). Some clients cap tool calls near 60s; progress pings are sent every 10s.'),
    },
    annotations: { readOnlyHint: false, openWorldHint: false },
  },
  async ({ timeout_seconds = 300 }, extra) => {
    const ready = latestUnread();
    if (ready) return take(ready);

    const token = extra?._meta?.progressToken;
    let ping, timer, resolveFn;
    const started = Date.now();
    const result = await new Promise((resolve) => {
      resolveFn = resolve;
      waiters.push(resolve);
      timer = setTimeout(() => resolve(null), timeout_seconds * 1000);
      extra?.signal?.addEventListener('abort', () => resolve(null));
      if (token !== undefined) {
        ping = setInterval(() => {
          extra.sendNotification({
            method: 'notifications/progress',
            params: { progressToken: token, progress: Math.round((Date.now() - started) / 1000), total: timeout_seconds, message: 'Waiting for Agimut feedback' },
          }).catch(() => {});
        }, 10000);
      }
    });
    clearTimeout(timer);
    clearInterval(ping);
    waiters = waiters.filter((w) => w !== resolveFn);
    if (!result) return text(`No Agimut feedback within ${timeout_seconds}s. Call agimut_wait_for_feedback again to keep waiting.`);
    return take(result);
  },
);

mcp.registerTool(
  'agimut_clear_feedback',
  {
    title: 'Clear Agimut feedback',
    description: 'Delete feedback from the in-memory queue: all items (default), only read ones, or a single id.',
    inputSchema: {
      id: z.number().int().positive().optional().describe('Delete only this item'),
      read_only: z.boolean().optional().describe('Delete only items already read'),
    },
    annotations: { destructiveHint: true, readOnlyHint: false, openWorldHint: false },
  },
  async ({ id, read_only = false }) => {
    const before = queue.length;
    const keep = queue.filter((f) => (id ? f.id !== id : read_only ? !f.read : false));
    queue.splice(0, queue.length, ...keep);
    persist();
    mcp.sendResourceListChanged();
    return text(`Removed ${before - queue.length} item(s); ${queue.length} left.`);
  },
);

mcp.registerResource(
  'latest-feedback',
  LATEST_URI,
  {
    title: 'Latest Agimut feedback',
    description: 'The newest feedback sent from the Agimut extension (does not mark it read). Subscribe for updates.',
    mimeType: 'text/markdown',
  },
  async (uri) => {
    const f = queue.at(-1);
    return { contents: [{ uri: uri.href, mimeType: 'text/markdown', text: f ? formatFeedback(f) : 'No Agimut feedback yet.' }] };
  },
);

mcp.registerResource(
  'feedback',
  new ResourceTemplate('agimut://feedback/{id}', {
    list: async () => ({
      resources: queue.slice().reverse().map((f) => ({
        uri: `agimut://feedback/${f.id}`,
        name: `Agimut feedback #${f.id}: ${f.title || f.url || 'untitled'}`,
        mimeType: 'text/markdown',
      })),
    }),
  }),
  { title: 'Agimut feedback item', description: 'A single feedback item by id.', mimeType: 'text/markdown' },
  async (uri, { id }) => {
    const f = queue.find((x) => String(x.id) === String(id));
    if (!f) throw new Error(`No feedback with id ${id}`);
    return { contents: [{ uri: uri.href, mimeType: 'text/markdown', text: formatFeedback(f) }] };
  },
);

mcp.server.setRequestHandler(SubscribeRequestSchema, async (req) => {
  subscriptions.add(req.params.uri);
  return {};
});
mcp.server.setRequestHandler(UnsubscribeRequestSchema, async (req) => {
  subscriptions.delete(req.params.uri);
  return {};
});

async function announce(f) {
  // Hand it straight to a waiting agimut_wait_for_feedback call, if any.
  const w = waiters;
  waiters = [];
  w.forEach((resolve) => resolve(f));
  if (!session.attached) return;
  try {
    mcp.sendResourceListChanged();
    if (subscriptions.has(LATEST_URI)) await mcp.server.sendResourceUpdated({ uri: LATEST_URI });
    await mcp.server.sendLoggingMessage({
      level: 'notice',
      logger: 'agimut',
      data: `New Agimut feedback #${f.id} for ${f.url}. Call agimut_get_feedback to read and apply it.`,
    });
  } catch (e) {
    log('notify failed:', e.message);
  }
}

// ---------- loopback HTTP endpoint for the extension ----------

let boundPort = 0;

function originAllowed(origin) {
  if (!origin) return DEV;
  const m = /^(chrome-extension|moz-extension):\/\/([a-z0-9-]+)$/i.exec(origin);
  if (!m) return false;
  return !EXTENSION_ID || m[2] === EXTENSION_ID;
}

function hostAllowed(host) {
  // Blocks DNS-rebinding: only literal loopback hosts on our port.
  return host === `${HOST}:${boundPort}` || host === `localhost:${boundPort}`;
}

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function statusBody() {
  return {
    app: 'agimut-mcp',
    version: VERSION,
    port: boundPort,
    connected: session.attached,
    agent: session.attached ? session.agent : undefined,
    attachedAt: session.attachedAt || undefined,
    unread: unread().length,
    tokenRequired: !!TOKEN,
  };
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        // Reply 413 right away; the rest is drained and dropped (requestTimeout bounds it).
        if (chunks.length) chunks.length = 0;
        reject(Object.assign(new Error('too_large'), { status: 413 }));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (size > MAX_BODY) return;
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch {
        reject(Object.assign(new Error('bad_json'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

const httpServer = http.createServer(async (req, res) => {
  try {
    if (!hostAllowed(req.headers.host)) return send(res, 403, { ok: false, error: 'bad_host' });
    if (!originAllowed(req.headers.origin)) return send(res, 403, { ok: false, error: 'forbidden_origin' });
    if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'method_not_allowed' });
    // Requiring JSON also rules out "simple" cross-site form posts.
    if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) {
      return send(res, 415, { ok: false, error: 'json_required' });
    }
    if (TOKEN && req.headers['x-agimut-token'] !== TOKEN) return send(res, 401, { ok: false, error: 'unauthorized' });

    const body = await readJson(req);
    if (req.url === '/agimut/status') return send(res, 200, { ok: true, ...statusBody() });
    if (req.url === '/agimut/feedback') {
      if (typeof body.markdown !== 'string' || !body.markdown.trim()) {
        return send(res, 400, { ok: false, delivered: false, error: 'bad_payload' });
      }
      const f = addFeedback({
        markdown: body.markdown,
        url: typeof body.url === 'string' ? body.url.slice(0, 2048) : '',
        title: typeof body.title === 'string' ? body.title.slice(0, 300) : '',
        count: Number(body.count),
        createdAt: Number(body.createdAt),
      });
      const delivered = session.attached;
      announce(f);
      log(`feedback #${f.id} received (${delivered ? 'delivered to ' + session.agent : 'queued, no agent'})`);
      return send(res, 200, { ok: true, delivered, id: f.id, agent: delivered ? session.agent : undefined });
    }
    return send(res, 404, { ok: false, error: 'not_found' });
  } catch (e) {
    if (!res.headersSent) send(res, e.status || 500, { ok: false, error: e.status ? e.message : 'server_error' });
  }
});
httpServer.requestTimeout = 10000;

function listen(port) {
  if (port >= PORT_START + PORT_SPAN) {
    log(`no free port in ${PORT_START}-${PORT_START + PORT_SPAN - 1}; extension bridge disabled (MCP tools still work)`);
    return;
  }
  httpServer.once('error', (e) => {
    if (e.code === 'EADDRINUSE') listen(port + 1);
    else log('http error:', e.message);
  });
  httpServer.listen(port, HOST, () => {
    boundPort = port;
    log(`listening on http://${HOST}:${port}${DEV ? ' (dev: Origin-less requests allowed)' : ''}`);
  });
}

// ---------- lifecycle ----------

function shutdown() {
  session.attached = false;
  httpServer.close();
  process.exit(0);
}

const transport = new StdioServerTransport();
mcp.server.onclose = shutdown;
process.stdin.on('end', shutdown);
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

listen(PORT_START);
await mcp.connect(transport);
