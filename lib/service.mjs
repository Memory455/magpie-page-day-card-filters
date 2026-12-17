import { readFile } from 'node:fs/promises';
import { get } from 'node:http';
import { setTimeout as wait } from 'node:timers/promises';
import { startServer } from './server.mjs';

// Probe a public asset instead of the document containing the API token.
// Only v0.1.2 needs the byte comparison, since it lacks the service header.
async function isDayCard(port) {
  const expected = await readFile(new URL('../page/rollup.js', import.meta.url));
  return new Promise(resolve => {
    const req = get({
      host: '127.0.0.1', port, path: '/rollup.js', agent: false,
      signal: AbortSignal.timeout(650),
    }, res => {
      const finish = match => { resolve(match); res.destroy(); };
      res.on('error', () => resolve(false));
      if (res.statusCode !== 200 || res.headers['x-content-type-options'] !== 'nosniff' ||
          !res.headers['content-type']?.startsWith('text/javascript')) return finish(false);
      const marker = res.headers['x-day-card-service'];
      if (marker) return finish(marker === 'magpie-page-day-card-filters');
      let offset = 0;
      res.on('data', chunk => {
        if (offset + chunk.length > expected.length || !expected.subarray(offset, offset + chunk.length).equals(chunk)) return finish(false);
        offset += chunk.length;
      });
      res.on('end', () => resolve(res.complete && offset === expected.length));
      res.on('close', () => resolve(false));
    });
    req.on('error', () => resolve(false));
  });
}

// Magpie can start a replacement host before the previous one finishes.
// Return from plugin initialization so Magpie can retire the old host.
// Only the waiting host retries binding. Never keep a short-lived CLI alive.
function takeOverWhenFree(port) {
  let stopped = false, timer, owner, pending, delay = 50;
  function schedule() {
    timer = setTimeout(() => { pending = claim(); }, delay);
    timer.unref?.();
  }
  async function claim() {
    try {
      owner = await startServer({ port });
      if (stopped) await owner.close();
    } catch (err) {
      if (stopped) return;
      if (err.code !== 'EADDRINUSE') {
        console.error('[day-card] Cannot take over port ' + port, err.message);
        return;
      }
      delay = Math.min(1000, delay * 2);
      schedule();
    }
  }
  schedule();
  return {
    port,
    async close() {
      stopped = true;
      clearTimeout(timer);
      await pending;
      await owner?.close();
    },
  };
}

export async function startPluginService(port) {
  // Magpie Web proxies to the configured port, so an arbitrary free port
  // would leave the page unreachable. A brief race can also end mid-probe.
  for (const delay of [0, 80, 200]) {
    if (delay) await wait(delay);
    try {
      return await startServer({ port });
    } catch (err) {
      if (err.code !== 'EADDRINUSE') throw err;
    }
    if (await isDayCard(port)) return takeOverWhenFree(port);
  }
  throw Object.assign(new Error(
    'Day Card Filters cannot use 127.0.0.1:' + port +
    '. Check the listener or set a different port in the plugin options.'
  ), { code: 'EADDRINUSE' });
}
