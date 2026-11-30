/* Lokale testserver: serveert public/ en stuurt /api/* naar dezelfde logica als
   de Netlify Function, met een opslag in het geheugen die ETags nabootst. */
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createApi, parseInitialUsers } from '../netlify/lib/core.mjs';

let doc = null, etagN = 0;
export const memoryStorage = {
  async read() { return doc ? { state: JSON.parse(doc.json), etag: doc.etag } : null; },
  async write(state, etag) {
    await new Promise(r => setTimeout(r, Math.random() * 10));
    if (etag === null ? doc !== null : (!doc || doc.etag !== etag)) return false;
    doc = { json: JSON.stringify(state), etag: `"${++etagN}"` };
    return true;
  },
};

const handle = createApi({ storage: memoryStorage, initialUsers: () => parseInitialUsers(process.env.HUISBOEK_USERS) });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const root = path.resolve('public');

export function start(port) {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname.startsWith('/api/')) {
      const chunks = []; for await (const c of req) chunks.push(c);
      const r = await handle(new Request(url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) }), { ip: req.socket.remoteAddress });
      const cookies = r.headers.getSetCookie(); if (cookies.length) res.setHeader('Set-Cookie', cookies);
      res.writeHead(r.status, Object.fromEntries([...r.headers.entries()].filter(([k]) => k !== 'set-cookie')));
      return res.end(Buffer.from(await r.arrayBuffer()));
    }
    let p = path.join(root, url.pathname === '/' ? 'index.html' : url.pathname);
    if (!p.startsWith(root)) { res.writeHead(403); return res.end(); }
    try { const data = await readFile(p); res.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'application/octet-stream' }); res.end(data); }
    catch { res.writeHead(404); res.end('niet gevonden'); }
  }).listen(port);
}
if (process.argv[2]) start(+process.argv[2]);
