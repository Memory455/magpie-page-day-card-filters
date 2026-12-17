// Loopback tests run separately from the offline unit tests.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { setTimeout as wait } from 'node:timers/promises';
import { startServer } from '../lib/server.mjs';
import { startPluginService } from '../lib/service.mjs';

async function fixture(handle) {
  const server = createServer(handle);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    port: server.address().port,
    close: () => new Promise(resolve => server.close(resolve)),
  };
}

async function token(port) {
  const response = await fetch('http://127.0.0.1:' + port + '/', {
    headers: { Connection: 'close' }, signal: AbortSignal.timeout(500),
  });
  assert.equal(response.status, 200);
  const match = /name="day-card-token" content="([a-f0-9]{64})"/.exec(await response.text());
  assert.ok(match);
  return match[1];
}

const owner = await startServer({ port: 0 });
const original = await token(owner.port);
const cancelled = await startPluginService(owner.port);
await cancelled.close();
assert.equal(await token(owner.port), original, 'cancelling a pending handoff leaves the current service alone');
const standby = await startPluginService(owner.port);
try {
  await wait(180);
  assert.equal(await token(owner.port), original, 'the existing service keeps its session');
  await owner.close();
  let current;
  for (let tries = 0; tries < 60 && !current; tries++) {
    await wait(25);
    current = await token(owner.port).catch(() => null);
  }
  assert.ok(current && current !== original, 'the replacement takes over on the same port');
} finally {
  await standby.close();
}

// During an upgrade, v0.1.2 has the real asset but no service header.
const asset = await readFile(new URL('../page/rollup.js', import.meta.url));
const headers = { 'Content-Type': 'text/javascript; charset=utf-8', 'X-Content-Type-Options': 'nosniff' };
const probes = [];
const legacy = await fixture((req, res) => {
  probes.push([req.method, req.url]);
  res.writeHead(200, headers).end(asset);
});
try {
  const transient = await startPluginService(legacy.port);
  await transient.close();
  assert.deepEqual(probes, [['GET', '/rollup.js']]);
} finally {
  await legacy.close();
}
await wait(140);
const after = await startServer({ port: legacy.port });
await after.close();

const other = await fixture((req, res) => res.writeHead(200, headers).end('unrelated service'));
try {
  await assert.rejects(startPluginService(other.port), err =>
    err.code === 'EADDRINUSE' && err.message.includes('127.0.0.1:' + other.port));
} finally {
  await other.close();
}

// The previous owner may finish while we are probing the port.
const retiring = await fixture((req, res) => {
  res.writeHead(503).end();
  void retiring.close();
});
const replacement = await startPluginService(retiring.port);
assert.ok(await token(retiring.port));
await replacement.close();
console.log('PASS overlapping hosts, same-port takeover, v0.1.2 upgrade, cancellation, unrelated listener and restart race');
