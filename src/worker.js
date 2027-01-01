import { DurableObject } from 'cloudflare:workers';

// في IPv6 يختلف العنوان بين الأجهزة، فنأخذ الجزء الذي يخص الشبكة فقط
function network(ip) {
  if (!ip.includes(':')) return ip;
  const [head, tail = ''] = ip.split('::');
  const a = head ? head.split(':') : [], b = tail ? tail.split(':') : [];
  return [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b].slice(0, 4).join(':');
}

export default {
  fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== '/ws' || request.headers.get('Upgrade') !== 'websocket')
      return new Response('Not found', { status: 404 });
    // من على الشبكة نفسها لهم العنوان العام نفسه، فيدخلون غرفة واحدة
    const room = network(request.headers.get('CF-Connecting-IP') || 'local');
    return env.ROOMS.get(env.ROOMS.idFromName(room)).fetch(request);
  }
};

// غرفة واحدة لكل شبكة، وتتسع لأربعة لاعبين
export class Room extends DurableObject {
  players = new Map();
  round = 0;
  seed = 1;

  fetch() {
    const [client, server] = Object.values(new WebSocketPair());
    server.accept();
    server.addEventListener('message', e => this.update(server, e.data));
    server.addEventListener('close', () => this.players.delete(server));
    return new Response(null, { status: 101, webSocket: client });
  }

  update(ws, data) {
    let me;
    try { me = JSON.parse(data); } catch { return; }
    const now = Date.now();
    for (const [other, p] of this.players)
      if (now - p.seen > 5000) { this.players.delete(other); other.close(1000, 'idle'); }
    const full = !this.players.has(ws) && this.players.size >= 4;
    if (!full) {
      this.players.set(ws, { ...me, seen: now });
      const all = [...this.players.values()];
      if (all.length > 1 && all.every(p => p.ready && p.round === this.round)) {
        this.round++;
        this.seed = 1 + Math.floor(Math.random() * 1e9);
      }
    }
    const peers = [...this.players].filter(([other]) => other !== ws).map(([, p]) => p);
    ws.send(JSON.stringify({ round: this.round, seed: this.seed, peers, full }));
  }
}
