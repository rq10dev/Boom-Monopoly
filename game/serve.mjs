// Boomtown server (no dependencies): static files + online rooms over WebSocket at /ws.
// Usage: node serve.mjs [port] [--lan]   (--lan lets other devices on your network open the game and join rooms)
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { acceptWebSocket } from './server/ws.mjs';
import { Lobby } from './server/rooms.mjs';

const root = resolve(fileURLToPath(new URL('.', import.meta.url)));
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };
// the same security headers as vercel.json / _headers (Content-Security-Policy, no framing, no sniffing, ...)
const SECURITY = JSON.parse(readFileSync(new URL('./security-headers.json', import.meta.url), 'utf8'));
const MAX_SOCKETS = 1000; // WebSocket connections in total
const MAX_PER_IP = 16; // and from one address
// only the browser game is served; server code, tests and package files stay private
const PUBLIC = ['index.html', 'style.css', 'src', 'themes'];

export function startServer({ port = 5173, host = '127.0.0.1' } = {}) {
  const lobby = new Lobby();
  const perIp = new Map();
  let sockets = 0;
  const server = createServer(async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD', ...SECURITY }).end(); return; }
    let path;
    try { path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); } catch { res.writeHead(400, SECURITY).end('Bad request'); return; }
    if (path.includes('\0')) { res.writeHead(400, SECURITY).end('Bad request'); return; }
    if (path.endsWith('/')) path += 'index.html';
    const file = normalize(join(root, path));
    const rel = file.slice(root.length + 1);
    if (!file.startsWith(root + sep) || !PUBLIC.some((p) => rel === p || rel.startsWith(p + sep))) { res.writeHead(404, SECURITY).end('Not found'); return; }
    try {
      const body = await readFile(file);
      res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store', ...SECURITY });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain', ...SECURITY }).end('Not found');
    }
  });
  server.on('upgrade', (req, socket) => {
    let path = '';
    try { path = new URL(req.url, 'http://localhost').pathname; } catch { /* malformed */ }
    // browsers always send Origin: only pages served by this server may open game connections
    const origin = req.headers.origin;
    let sameSite = true;
    if (origin) { try { sameSite = new URL(origin).host === req.headers.host; } catch { sameSite = false; } }
    const ip = socket.remoteAddress || '?';
    if (path !== '/ws' || !sameSite || sockets >= MAX_SOCKETS || (perIp.get(ip) || 0) >= MAX_PER_IP) {
      socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      return;
    }
    const conn = acceptWebSocket(req, socket);
    if (!conn) return;
    sockets += 1;
    perIp.set(ip, (perIp.get(ip) || 0) + 1);
    socket.once('close', () => {
      sockets -= 1;
      const n = (perIp.get(ip) || 1) - 1;
      if (n > 0) perIp.set(ip, n); else perIp.delete(ip);
    });
    lobby.connect(conn);
  });
  server.on('close', () => lobby.close());
  return new Promise((ok) => server.listen(port, host, () => ok(server)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const port = Number(args.find((a) => /^\d+$/.test(a)) || process.env.PORT || 5173);
  const host = args.includes('--lan') ? '0.0.0.0' : process.env.HOST || '127.0.0.1';
  startServer({ port, host }).then(() => {
    console.log(`Boomtown running at http://${host === '0.0.0.0' ? 'localhost' : host}:${port}/`);
    if (host === '0.0.0.0') console.log('Online rooms are reachable from other devices on your network (use this computer\'s IP address).');
  });
}
