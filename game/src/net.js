// Online play: a WebSocket connection to the Boomtown server (/ws) with automatic reconnect.
// Each browser tab has its own client id (sessionStorage), so a reload rejoins the same seat.
import { fromHost } from './validate.js';

const ID_KEY = 'boomtown.clientId';
export function clientId() {
  let id = null;
  try { id = sessionStorage.getItem(ID_KEY); } catch { /* storage blocked */ }
  if (!id || !/^[a-f0-9]{32}$/.test(id)) {
    id = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
    try { sessionStorage.setItem(ID_KEY, id); } catch { /* ignore */ }
  }
  return id;
}

export class Net {
  /** handlers: { room(msg), state(msg), error(msg), closed(), kicked() } */
  constructor(handlers) {
    this.handlers = handlers;
    this.id = clientId();
    this.queue = [];
    this.ws = null;
    this.rejoin = null; // { code, name } to send again after a reconnect
    this.stopped = false;
    this.retry = 0;
    this.open();
  }
  get url() { return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`; }
  open() {
    const ws = new WebSocket(this.url);
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      if (this.rejoin) ws.send(JSON.stringify({ t: 'join', clientId: this.id, ...this.rejoin }));
      for (const m of this.queue.splice(0)) ws.send(JSON.stringify(m));
    };
    ws.onmessage = (e) => {
      let m;
      try { m = fromHost(JSON.parse(e.data)); } catch { return; }
      if (!m) return;
      if (m.t === 'room') this.rejoin = { code: m.code, name: '' };
      if (m.t === 'left' || m.t === 'kicked') this.rejoin = null;
      this.handlers[m.t]?.(m);
    };
    ws.onclose = () => {
      if (this.stopped) return;
      this.handlers.closed?.();
      const delay = Math.min(8000, 500 * 2 ** this.retry++);
      setTimeout(() => { if (!this.stopped) this.open(); }, delay);
    };
  }
  send(m) {
    const msg = { clientId: this.id, ...m };
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
    else this.queue.push(msg);
  }
  stop() { this.stopped = true; this.rejoin = null; try { this.ws?.close(); } catch { /* ignore */ } }
}
