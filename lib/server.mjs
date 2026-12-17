import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { usage } from './usage.mjs';
import { snapshots } from './snapshot.mjs';

const page = new URL('../page/', import.meta.url);
const failures = new Map([['timeout', 504], ['busy', 503], ['rate', 429], ['expired', 410]]);
const asset = /^\/(?:app|fonts|icons|backgrounds|view|filters|rollup|bridge|bg\/(?:alpine|sea|dunes|lake|thumbs))\.js$/;

function reply(res, code, value) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}

export async function startServer({ port = 3495, read } = {}) {
  const cache = snapshots(read);
  const token = randomBytes(32).toString('hex');
  const server = createServer(async (req, res) => {
    const host = '127.0.0.1:' + server.address().port;
    const origin = req.headers.origin;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (req.headers.host !== host || (origin && origin !== 'null' && origin !== 'http://' + host)) return reply(res, 403, {});
    const path = req.url.split('?')[0];
    if (path === '/api/usage') {
      // The sandboxed plugin frame has an opaque origin. Only the API
      // accepts CORS, never the document containing its per-start token.
      if (origin === 'null') res.setHeader('Access-Control-Allow-Origin', 'null');
      if (req.method === 'OPTIONS') {
        res.setHeader('Access-Control-Allow-Methods', 'POST');
        res.setHeader('Access-Control-Allow-Headers', 'content-type, x-day-card-token');
        return res.writeHead(204).end();
      }
      if (req.method !== 'POST') return reply(res, 405, {});
      if (req.headers['x-day-card-token'] !== token) return reply(res, 401, {});
      const abort = new AbortController();
      const timeout = setTimeout(() => abort.abort(), 45000);
      res.on('close', () => abort.abort());
      try {
        let body = '';
        req.setEncoding('utf8');
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 8192) return reply(res, 413, {});
        }
        const params = JSON.parse(body);
        const result = params.operation === 'snapshot' ? await cache.load(params, abort.signal)
          : params.operation === 'search' ? cache.find(params)
          : await usage(params, read, abort.signal);
        return reply(res, 200, result);
      } catch (err) {
        if (res.destroyed) return;
        const code = abort.signal.aborted ? 504 : failures.get(err.message) || 502;
        return reply(res, code, {});
      } finally {
        clearTimeout(timeout);
      }
    }
    if (!['GET', 'HEAD'].includes(req.method)) return reply(res, 405, {});
    try {
      if (path === '/') {
        const self = "'self' http://" + host;
        res.setHeader('Content-Security-Policy', "default-src 'none'; script-src " + self + '; connect-src ' + self +
          '; style-src ' + self + " 'unsafe-inline'; img-src data: blob:; font-src data:; base-uri 'none'; form-action 'none'");
        const html = await readFile(new URL('app.html', page), 'utf8');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(html.replace('__DAY_CARD_TOKEN__', token));
      }
      if (!asset.test(path) && path !== '/style.css') return reply(res, 404, {});
      const file = await readFile(new URL(path.slice(1), page));
      if (path === '/rollup.js') res.setHeader('X-Day-Card-Service', 'magpie-page-day-card-filters');
      res.writeHead(200, { 'Content-Type': (path.endsWith('.css') ? 'text/css' : 'text/javascript') + '; charset=utf-8' });
      res.end(file);
    } catch { reply(res, 500, {}); }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return { port: server.address().port, close: () => {
    cache.clear();
    return new Promise(resolve => server.close(resolve));
  } };
}
