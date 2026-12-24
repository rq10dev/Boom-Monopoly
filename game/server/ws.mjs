// Minimal WebSocket server side (RFC 6455) for text messages, no dependencies.
// Supports: handshake, masked client frames, fragmented messages, ping/pong, close.
import { createHash } from 'node:crypto';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_MESSAGE = 64 * 1024; // game messages are small; reject anything bigger
const MAX_FRAMES_PER_SEC = 100; // includes pings; more than this is a flood
const PING_MS = 30000; // keeps idle-but-alive connections active (browsers answer pings automatically)
const IDLE_MS = 75000; // a socket with no traffic at all for this long is closed

/**
 * Upgrade an HTTP request to a WebSocket. Returns a connection object:
 *   conn.send(obj)  - send JSON
 *   conn.close()
 *   conn.onmessage = (obj) => {}   conn.onclose = () => {}
 */
export function acceptWebSocket(req, socket) {
  const key = req.headers['sec-websocket-key'];
  if (!key || req.headers.upgrade?.toLowerCase() !== 'websocket') {
    socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
    return null;
  }
  const accept = createHash('sha1').update(key + GUID).digest('base64');
  socket.write([
    'HTTP/1.1 101 Switching Protocols',
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Accept: ${accept}`,
    '', '',
  ].join('\r\n'));
  socket.setNoDelay(true);
  socket.setTimeout(IDLE_MS, () => socket.destroy());
  let frames = 0;
  const pinger = setInterval(() => writeFrame(0x9, Buffer.alloc(0)), PING_MS);
  const counter = setInterval(() => { frames = 0; }, 1000);
  socket.once('close', () => { clearInterval(pinger); clearInterval(counter); });

  const conn = { open: true, onmessage: null, onclose: null };
  let buffer = Buffer.alloc(0);
  let fragments = [];

  const writeFrame = (opcode, payload) => {
    if (!conn.open && opcode !== 0x8) return;
    const len = payload.length;
    let header;
    if (len < 126) header = Buffer.from([0x80 | opcode, len]);
    else if (len < 65536) { header = Buffer.alloc(4); header[0] = 0x80 | opcode; header[1] = 126; header.writeUInt16BE(len, 2); }
    else { header = Buffer.alloc(10); header[0] = 0x80 | opcode; header[1] = 127; header.writeBigUInt64BE(BigInt(len), 2); }
    socket.write(Buffer.concat([header, payload]));
  };
  conn.send = (obj) => { if (conn.open) writeFrame(0x1, Buffer.from(JSON.stringify(obj))); };
  conn.close = (code = 1000) => {
    if (!conn.open) return;
    const p = Buffer.alloc(2); p.writeUInt16BE(code, 0);
    writeFrame(0x8, p);
    conn.open = false;
    socket.end();
    conn.onclose?.();
  };

  socket.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length >= 2) {
      const fin = (buffer[0] & 0x80) !== 0;
      const opcode = buffer[0] & 0x0f;
      const masked = (buffer[1] & 0x80) !== 0;
      let len = buffer[1] & 0x7f;
      let offset = 2;
      if (len === 126) { if (buffer.length < 4) return; len = buffer.readUInt16BE(2); offset = 4; }
      else if (len === 127) {
        if (buffer.length < 10) return;
        const big = buffer.readBigUInt64BE(2);
        if (big > BigInt(MAX_MESSAGE)) { conn.close(1009); return; }
        len = Number(big); offset = 10;
      }
      if (!masked) { conn.close(1002); return; } // clients must mask
      if (len > MAX_MESSAGE) { conn.close(1009); return; }
      if (buffer.length < offset + 4 + len) return;
      if (++frames > MAX_FRAMES_PER_SEC) { conn.close(1008); return; }
      const mask = buffer.subarray(offset, offset + 4);
      const data = Buffer.from(buffer.subarray(offset + 4, offset + 4 + len));
      for (let i = 0; i < data.length; i++) data[i] ^= mask[i & 3];
      buffer = buffer.subarray(offset + 4 + len);

      if (opcode === 0x8) { conn.close(); return; }
      if (opcode === 0x9) { if (data.length <= 125) writeFrame(0xA, data); continue; }
      if (opcode === 0xA) continue;
      if (opcode === 0x1 || opcode === 0x0) {
        fragments.push(data);
        if (fragments.reduce((n, f) => n + f.length, 0) > MAX_MESSAGE) { conn.close(1009); return; }
        if (!fin) continue;
        const text = Buffer.concat(fragments).toString('utf8');
        fragments = [];
        let msg;
        try { msg = JSON.parse(text); } catch { continue; } // ignore junk
        try { conn.onmessage?.(msg); } catch (err) { console.error('ws handler error', err); }
      } else {
        conn.close(1003); // binary not supported
        return;
      }
    }
  });
  const gone = () => { if (conn.open) { conn.open = false; conn.onclose?.(); } };
  socket.on('close', gone);
  socket.on('error', gone);
  return conn;
}
