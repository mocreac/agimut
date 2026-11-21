// End-to-end: spawns server.js, drives it with the SDK's real stdio MCP client,
// and plays the extension by POSTing with a chrome-extension Origin.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import {
  LoggingMessageNotificationSchema,
  ResourceUpdatedNotificationSchema,
} from '@modelcontextprotocol/sdk/types.js';

const SERVER = fileURLToPath(new URL('../server.js', import.meta.url));
const EXT = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';
// High test port range so a real running bridge on 4719 is not disturbed.
const BASE_PORT = 47190 + Math.floor(Math.random() * 500);

function post(port, path, body, headers = {}) {
  const data = typeof body === 'string' ? body : JSON.stringify(body ?? {});
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, path, method: 'POST', headers: { 'Content-Type': 'application/json', Origin: EXT, ...headers } },
      (res) => {
        let s = '';
        res.on('data', (c) => (s += c));
        res.on('end', () => resolve({ status: res.statusCode, body: s ? JSON.parse(s) : null }));
      },
    );
    req.on('error', reject);
    req.end(data);
  });
}

function portFrom(stream) {
  return new Promise((resolve, reject) => {
    let buf = '';
    const t = setTimeout(() => reject(new Error('server did not report a port: ' + buf)), 5000);
    stream.on('data', (c) => {
      buf += c;
      const m = /listening on http:\/\/127\.0\.0\.1:(\d+)/.exec(buf);
      if (m) { clearTimeout(t); resolve(Number(m[1])); }
    });
  });
}

const payload = (n) => ({
  markdown: `## Annotation ${n}\n- \`.hero h1\`: make the title 48px`,
  url: 'http://localhost:3000/',
  title: 'Demo page',
  count: 1,
  createdAt: Date.now(),
});

test('no MCP session: status connected=false, feedback queued but not delivered (dev flag allows no Origin)', async () => {
  const child = spawn(process.execPath, [SERVER], {
    env: { ...process.env, AGIMUT_PORT: String(BASE_PORT), AGIMUT_DEV: '1' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  try {
    const port = await portFrom(child.stderr);
    const s = await post(port, '/agimut/status', {});
    assert.equal(s.status, 200);
    assert.equal(s.body.connected, false);
    assert.equal(s.body.app, 'agimut-mcp');

    const f = await post(port, '/agimut/feedback', payload(0));
    assert.deepEqual([f.body.ok, f.body.delivered], [true, false]);

    const curlLike = await post(port, '/agimut/status', {}, { Origin: '' });
    assert.equal(curlLike.status, 200, 'AGIMUT_DEV=1 should allow Origin-less requests');
  } finally {
    child.kill();
  }
});

test('with an MCP client: tools, delivery, wait, resources, notifications, security', async () => {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [SERVER],
    env: { ...process.env, AGIMUT_PORT: String(BASE_PORT + 20), AGIMUT_TOKEN: 's3cret' },
    stderr: 'pipe',
  });
  const portP = portFrom(transport.stderr);
  const client = new Client({ name: 'agimut-test-client', version: '1.0.0' });
  const logs = [];
  const updates = [];
  client.setNotificationHandler(LoggingMessageNotificationSchema, (n) => logs.push(n.params));
  client.setNotificationHandler(ResourceUpdatedNotificationSchema, (n) => updates.push(n.params.uri));
  await client.connect(transport);
  const port = await portP;
  const H = { 'X-Agimut-Token': 's3cret' };

  try {
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), [
      'agimut_clear_feedback', 'agimut_get_feedback', 'agimut_list_feedback', 'agimut_wait_for_feedback',
    ]);
    for (const t of tools) assert.equal(t.inputSchema.type, 'object');

    const st = await post(port, '/agimut/status', {}, H);
    assert.equal(st.body.connected, true);
    assert.equal(st.body.agent, 'agimut-test-client');
    assert.equal(st.body.port, port);

    // Security checks.
    assert.equal((await post(port, '/agimut/status', {})).status, 401, 'token required');
    assert.equal((await post(port, '/agimut/status', {}, { ...H, Origin: 'https://evil.example' })).status, 403);
    assert.equal((await post(port, '/agimut/status', {}, { ...H, Origin: '' })).status, 403, 'no Origin without dev flag');
    assert.equal((await post(port, '/agimut/status', {}, { ...H, Host: 'evil.example' })).status, 403, 'DNS rebinding');
    assert.equal((await post(port, '/agimut/status', 'x', { ...H, 'Content-Type': 'text/plain' })).status, 415);
    const big = { ...payload(9), markdown: 'x'.repeat(1024 * 1024 + 10) };
    assert.equal((await post(port, '/agimut/feedback', big, H)).status, 413);
    assert.equal((await post(port, '/agimut/feedback', { markdown: '' }, H)).body.error, 'bad_payload');

    let r = await client.callTool({ name: 'agimut_get_feedback', arguments: {} });
    assert.match(r.content[0].text, /No unread/);

    await client.subscribeResource({ uri: 'agimut://feedback/latest' });
    await client.setLoggingLevel('info');

    // Agent waits; extension sends.
    const waiting = client.callTool({ name: 'agimut_wait_for_feedback', arguments: { timeout_seconds: 10 } });
    await new Promise((res) => setTimeout(res, 200));
    const sent = await post(port, '/agimut/feedback', payload(1), H);
    assert.deepEqual([sent.status, sent.body.ok, sent.body.delivered], [200, true, true]);
    r = await waiting;
    const txt = r.content[0].text;
    assert.match(txt, /Annotation 1/);
    assert.match(txt, /http:\/\/localhost:3000\//);
    assert.match(txt, /Demo page/);
    assert.match(txt, /Apply the design changes/);

    await new Promise((res) => setTimeout(res, 200));
    assert.ok(updates.includes('agimut://feedback/latest'), 'resource-updated notification');
    assert.ok(logs.some((l) => /New Agimut feedback/.test(l.data)), 'logging notification');

    // Already read -> nothing unread; send another and get it.
    r = await client.callTool({ name: 'agimut_get_feedback', arguments: {} });
    assert.match(r.content[0].text, /No unread/);
    await post(port, '/agimut/feedback', payload(2), H);
    r = await client.callTool({ name: 'agimut_get_feedback', arguments: {} });
    assert.match(r.content[0].text, /Annotation 2/);

    r = await client.callTool({ name: 'agimut_list_feedback', arguments: {} });
    assert.match(r.content[0].text, /#2 read/);
    assert.match(r.content[0].text, /#1 read/);

    const res = await client.readResource({ uri: 'agimut://feedback/latest' });
    assert.match(res.contents[0].text, /Annotation 2/);
    const listed = await client.listResources();
    assert.ok(listed.resources.some((x) => x.uri === 'agimut://feedback/1'));
    const one = await client.readResource({ uri: 'agimut://feedback/1' });
    assert.match(one.contents[0].text, /Annotation 1/);

    r = await client.callTool({ name: 'agimut_wait_for_feedback', arguments: { timeout_seconds: 1 } });
    assert.match(r.content[0].text, /No Agimut feedback within 1s/);

    r = await client.callTool({ name: 'agimut_clear_feedback', arguments: {} });
    assert.match(r.content[0].text, /Removed 2 item/);
  } finally {
    await client.close();
  }

  // Closing the client ends the process, so the extension sees the bridge go away.
  await new Promise((res) => setTimeout(res, 300));
  await assert.rejects(post(port, '/agimut/status', {}, H));
});
