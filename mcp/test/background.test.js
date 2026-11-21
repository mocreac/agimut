// Runs ../../background.js in a VM with a fake `chrome` API and a fetch that
// adds the chrome-extension Origin header (as Chrome does), against the real server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const SERVER = fileURLToPath(new URL('../server.js', import.meta.url));
const BG = fileURLToPath(new URL('../../background.js', import.meta.url));
const BASE_PORT = 48200 + Math.floor(Math.random() * 500);

function loadBackground() {
  let listener;
  const chrome = {
    runtime: { id: 'testext', onMessage: { addListener: (fn) => (listener = fn) } },
    storage: { local: { get: (_k, cb) => cb({}) } },
  };
  const ctx = vm.createContext({
    chrome,
    AbortSignal,
    fetch: (url, opts) => fetch(url, { ...opts, headers: { ...opts.headers, Origin: 'chrome-extension://testext' } }),
  });
  vm.runInContext(fs.readFileSync(BG, 'utf8'), ctx);
  ctx.PORT_START = BASE_PORT;
  const ask = (msg) => new Promise((resolve) => {
    const ret = listener(msg, { id: 'testext' }, resolve);
    assert.equal(ret, true, 'listener must return true for async responses');
  });
  return { ask, ctx };
}

const payload = { markdown: '## Fix\n- `.btn`: rounder corners', url: 'http://localhost:5173/', title: 'App', count: 1, createdAt: Date.now() };

test('background.js: no server, then server + agent', async () => {
  const bg = loadBackground();
  assert.deepEqual({ ...(await bg.ask({ type: 'agimut:status', force: true })) }, { connected: false });
  const miss = await bg.ask({ type: 'agimut:send', payload });
  assert.deepEqual({ ...miss }, { ok: false, delivered: false, error: 'no_server' });
  assert.equal((await bg.ask({ type: 'agimut:send', payload: { markdown: ' ' } })).error, 'bad_payload');

  const transport = new StdioClientTransport({
    command: process.execPath, args: [SERVER],
    env: { ...process.env, AGIMUT_PORT: String(BASE_PORT + 3) }, stderr: 'pipe',
  });
  const client = new Client({ name: 'claude-code', version: '1.0.0' });
  await client.connect(transport);
  try {
    await new Promise((r) => setTimeout(r, 300));
    const st = await bg.ask({ type: 'agimut:status', force: true });
    assert.deepEqual({ ...st }, { connected: true, agent: 'claude-code', port: BASE_PORT + 3 });

    const sent = await bg.ask({ type: 'agimut:send', payload });
    assert.deepEqual({ ...sent }, { ok: true, delivered: true, agent: 'claude-code' });

    const r = await client.callTool({ name: 'agimut_get_feedback', arguments: {} });
    assert.match(r.content[0].text, /rounder corners/);
  } finally {
    await client.close();
  }

  // Cached port is now dead: send must re-probe and report no_server.
  await new Promise((r) => setTimeout(r, 300));
  const after = await bg.ask({ type: 'agimut:send', payload });
  assert.equal(after.error, 'no_server');
});
