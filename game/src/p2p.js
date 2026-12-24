// Peer-to-peer online play with PeerJS (WebRTC). The host's browser tab owns the room: it runs the same
// Lobby/Room code as the Node server (rooms.js), including the rules engine and bots. Other players connect
// straight to the host over a WebRTC data channel. PeerJS's public signalling service only introduces the
// browsers to each other; the room code is the host's peer id. Both classes match Net's interface:
//   new HostNet(handlers) / new JoinNet(handlers, code); .send(msg); .stop(); handlers[msg.t](msg)
// Extra handlers: failed({msg}) when the room can't be opened or reached, hostLeft() when the host closes it.
import { Lobby, randomCode } from './rooms.js';
import { clientId } from './net.js';
import { fromHost } from './validate.js';
import { RELAYS, PEER_SERVER } from './net-config.js';

/** True when a relay is configured, so "Hide my IP address" can be offered. */
export const canHideIp = RELAYS.length > 0;

const PREFIX = 'boomtown-v1-'; // keeps our ids apart from other apps on the shared signalling server
const MAX_FROM_PLAYER = 16 * 1024; // players only send short intents
const MAX_FROM_HOST = 512 * 1024; // full game state (a long 8-player game is about 45 KB)
const MAX_LINKS = 12; // connections the host accepts at once (8 seats plus a few reconnecting)
const JOIN_WITHIN_MS = 20000; // a connection must take a seat within this time
const BURST = 40; // messages a player may send in a burst
const REFILL_PER_SEC = 15;
// Both sides ping every few seconds: a closed or crashed tab can take WebRTC a long time to notice on its own.
const PING_MS = 3000;
const SILENT_MS = 12000;
const PING = JSON.stringify({ t: 'ping' });
// ICE servers: a public STUN server to find each browser's route, plus any relays from net-config.js.
// (PeerJS's own default relays, eu-0/us-0.turn.peerjs.com, no longer exist, so they are not used.)
// "Hide my IP" (relayOnly) allows relay routes only, so other players see the relay's address, never yours.
function peerOptions(relayOnly) {
  const hide = relayOnly && canHideIp;
  return {
    debug: 0,
    ...(PEER_SERVER || {}),
    config: {
      iceServers: hide ? RELAYS : [{ urls: 'stun:stun.l.google.com:19302' }, ...RELAYS],
      ...(hide ? { iceTransportPolicy: 'relay' } : {}),
    },
  };
}

let loading = null;
function loadPeer() {
  if (globalThis.Peer) return Promise.resolve(globalThis.Peer);
  loading ??= new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = new URL('./vendor/peerjs.min.js', import.meta.url).href;
    s.onload = () => (globalThis.Peer ? ok(globalThis.Peer) : no(new Error('PeerJS missing')));
    s.onerror = () => { loading = null; no(new Error('PeerJS failed to load')); };
    document.head.append(s);
  });
  return loading;
}

const parse = (d, max) => {
  if (typeof d !== 'string' || d.length > max) return null;
  try { const m = JSON.parse(d); return m && typeof m === 'object' ? m : null; } catch { return null; }
};
const NET_TROUBLE = new Set(['network', 'server-error', 'socket-error', 'socket-closed', 'browser-incompatible', 'ssl-unavailable']);
const troubleText = (e) => (e.type === 'browser-incompatible'
  ? 'This browser does not support peer-to-peer play.'
  : 'Could not reach the matchmaking service. Check your internet connection.');

/** The host: owns the room in this tab and accepts players' connections. */
export class HostNet {
  /** options.relayOnly: hide this browser's IP address from the players (see RELAYS) */
  constructor(handlers, { relayOnly = true } = {}) {
    this.handlers = handlers;
    this.relayOnly = relayOnly;
    this.id = clientId();
    this.isHost = true;
    this.queue = [];
    this.links = new Map(); // open DataConnection -> { last: time of last message, drop() }
    this.local = null; // loopback connection of the host's own screen into the lobby
    this.stopped = false;
    this.onHide = () => this.stop(); // tab closing: tell players right away
    addEventListener('pagehide', this.onHide);
    this.pinger = setInterval(() => {
      for (const [dc, link] of this.links) {
        link.tokens = Math.min(BURST, link.tokens + REFILL_PER_SEC * (PING_MS / 1000));
        if (Date.now() - link.last > SILENT_MS || (!link.joined && Date.now() - link.opened > JOIN_WITHIN_MS)) { link.drop(); continue; }
        try { dc.send(PING); } catch { /* closing */ }
      }
    }, PING_MS);
    this.start(0);
  }

  async start(attempt) {
    let Peer;
    try { Peer = await loadPeer(); } catch { return this.fail('Could not load online play. Check your internet connection.'); }
    if (this.stopped) return;
    const code = randomCode();
    const peer = new Peer(PREFIX + code, peerOptions(this.relayOnly));
    this.peer = peer;
    peer.on('open', () => {
      if (this.stopped) return;
      this.code = code;
      this.lobby = new Lobby({ maxRooms: 1, newCode: () => code });
      // The host's own screen talks to the lobby through an in-memory connection. Messages go through the same
      // checks as on players' screens (names come from players), arrive as fresh copies, and are delivered async.
      const local = {
        send: (m) => { const copy = fromHost(m); if (copy) queueMicrotask(() => { if (!this.stopped) this.handlers[copy.t]?.(copy); }); },
        close() {}, onmessage: null, onclose: null,
      };
      this.lobby.connect(local);
      this.local = local;
      for (const m of this.queue.splice(0)) this.send(m);
    });
    peer.on('connection', (dc) => this.accept(dc));
    peer.on('disconnected', () => { if (!this.stopped) peer.reconnect(); }); // signalling only; players stay connected
    peer.on('error', (e) => {
      if (this.stopped) return;
      if (e.type === 'unavailable-id' && attempt < 5) { peer.destroy(); this.start(attempt + 1); return; }
      // once the room is open, signalling hiccups don't affect players who are already connected
      if (!this.local) this.fail(NET_TROUBLE.has(e.type) ? troubleText(e) : 'Could not open a room. Try again.');
    });
  }

  accept(dc) {
    // only plain-text JSON connections (other PeerJS formats would run a binary decoder on untrusted data),
    // and only a bounded number of them at a time
    if (this.stopped || !this.lobby || dc.serialization !== 'raw' || this.links.size >= MAX_LINKS) { dc.close(); return; }
    let conn = null;
    const gone = () => { this.links.delete(dc); if (conn) { const c = conn; conn = null; c.onclose?.(); } };
    const link = { last: Date.now(), opened: Date.now(), joined: false, tokens: BURST, drop: () => { gone(); try { dc.close(); } catch { /* ignore */ } } };
    this.links.set(dc, link); // counts toward the limit while it is still opening
    dc.on('open', () => {
      link.last = Date.now();
      conn = {
        send: (m) => {
          if (m.t === 'room') link.joined = true;
          try { if (dc.open) dc.send(JSON.stringify(m)); } catch { /* closing */ }
        },
        close: () => dc.close(),
        onmessage: null, onclose: null,
      };
      this.lobby.connect(conn, { canCreate: false });
    });
    dc.on('data', (d) => {
      link.last = Date.now();
      if (--link.tokens < 0) { link.drop(); return; } // flooding
      const m = parse(d, MAX_FROM_PLAYER);
      if (m && m.t !== 'ping' && conn) conn.onmessage?.(m);
    });
    dc.on('close', gone);
    dc.on('error', gone);
  }

  send(m) {
    if (!this.local) { this.queue.push(m); return; }
    this.local.onmessage?.({ ...m, clientId: this.id });
  }

  fail(msg) { if (this.stopped) return; this.stop(); this.handlers.failed?.({ msg }); }

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    clearInterval(this.pinger);
    removeEventListener('pagehide', this.onHide);
    for (const dc of this.links.keys()) { try { dc.send(JSON.stringify({ t: 'roomClosed' })); } catch { /* ignore */ } }
    this.local?.onclose?.();
    this.lobby?.close();
    const peer = this.peer;
    setTimeout(() => { try { peer?.destroy(); } catch { /* ignore */ } }, 300); // let the goodbye go out
  }
}

/** A player joining someone else's room by its code. Reconnects if the link drops (same seat via clientId). */
export class JoinNet {
  constructor(handlers, code, { relayOnly = true } = {}) {
    this.handlers = handlers;
    this.relayOnly = relayOnly;
    this.id = clientId();
    this.isHost = false;
    this.code = code;
    this.queue = [];
    this.rejoin = null;
    this.connected = false;
    this.everConnected = false;
    this.misses = 0;
    this.lastHeard = 0;
    this.stopped = false;
    this.onHide = () => { try { this.dc?.close(); } catch { /* ignore */ } }; // frees our seat's "online" mark quickly
    addEventListener('pagehide', this.onHide);
    this.pinger = setInterval(() => this.checkLink(), PING_MS);
    this.init();
  }

  async init() {
    let Peer;
    try { Peer = await loadPeer(); } catch { return this.fail('Could not load online play. Check your internet connection.'); }
    if (this.stopped) return;
    const peer = new Peer(peerOptions(this.relayOnly));
    this.peer = peer;
    peer.on('open', () => this.dial());
    peer.on('disconnected', () => { if (!this.stopped) peer.reconnect(); });
    peer.on('error', (e) => {
      if (this.stopped) return;
      if (e.type === 'peer-unavailable') { this.missed(); return; }
      if (NET_TROUBLE.has(e.type) && !this.everConnected) this.fail(troubleText(e));
    });
  }

  dial() {
    if (this.stopped || !this.peer || this.peer.destroyed) return;
    const dc = this.peer.connect(PREFIX + this.code, { reliable: true, serialization: 'raw' });
    this.dc = dc;
    // an attempt that never opens (e.g. a strict network and no relay) is retried, then given up
    const timer = setTimeout(() => { if (this.dc === dc && !dc.open) { this.dc = null; dc.close(); this.missed(); } }, 15000);
    dc.on('open', () => {
      clearTimeout(timer);
      this.lastHeard = Date.now();
      this.connected = true;
      this.everConnected = true;
      this.misses = 0;
      if (this.rejoin) dc.send(JSON.stringify({ t: 'join', clientId: this.id, ...this.rejoin }));
      for (const m of this.queue.splice(0)) dc.send(JSON.stringify(m));
    });
    dc.on('data', (d) => {
      if (this.stopped || this.dc !== dc) return;
      this.lastHeard = Date.now();
      const raw = parse(d, MAX_FROM_HOST);
      if (!raw || raw.t === 'ping') return;
      if (raw.t === 'roomClosed') { this.stop(); this.handlers.hostLeft?.(); return; }
      const m = fromHost(raw); // the host's browser is not trusted: check everything before the UI sees it
      if (!m) return;
      if (m.t === 'room') this.rejoin = { code: m.code, name: '' };
      if (m.t === 'left' || m.t === 'kicked') this.rejoin = null;
      this.handlers[m.t]?.(m);
    });
    dc.on('close', () => {
      clearTimeout(timer);
      if (this.stopped || this.dc !== dc) return;
      const was = this.connected;
      this.connected = false;
      if (was) { this.handlers.closed?.(); setTimeout(() => this.dial(), 1000); }
    });
  }

  /** Ping the host; if it has gone quiet, drop the link and redial (which finds out whether it is still there). */
  checkLink() {
    const dc = this.dc;
    if (this.stopped || !this.connected || !dc) return;
    if (Date.now() - this.lastHeard > SILENT_MS) {
      this.dc = null;
      this.connected = false;
      try { dc.close(); } catch { /* ignore */ }
      this.handlers.closed?.();
      setTimeout(() => this.dial(), 500);
      return;
    }
    try { dc.send(PING); } catch { /* closing */ }
  }

  /** The host could not be reached; retry a few times (the host may be reconnecting) before giving up. */
  missed() {
    if (this.stopped) return;
    this.misses += 1;
    if (this.misses > (this.everConnected ? 3 : 1)) {
      this.fail(this.everConnected ? 'Lost the connection to the host. The game has ended.'
        : this.relayOnly && canHideIp ? 'Could not reach that room. Check the code, or turn off "Hide my IP address" and try again.'
          : 'No room with that code, or the host is offline.');
      return;
    }
    setTimeout(() => this.dial(), 1500 * this.misses);
  }

  send(m) {
    const msg = { clientId: this.id, ...m };
    if (this.connected && this.dc?.open) this.dc.send(JSON.stringify(msg));
    else this.queue.push(msg);
  }

  fail(msg) { if (this.stopped) return; this.stop(); this.handlers.failed?.({ msg }); }

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    this.rejoin = null;
    clearInterval(this.pinger);
    removeEventListener('pagehide', this.onHide);
    const peer = this.peer;
    setTimeout(() => { try { peer?.destroy(); } catch { /* ignore */ } }, 300);
  }
}
