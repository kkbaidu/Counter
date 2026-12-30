// The "internet" between the till and the servers. Everything the browser loads goes through here,
// so cutting it is a real network failure: open sockets die and new ones are dropped.
import net from 'node:net';
import http from 'node:http';

export const PORTS = { app: [5190, 5180], api: [56061, 56060], sync: [58081, 58080] };

export async function startNetwork() {
  const sockets = new Set();
  const state = { down: false, loseReplies: 0, loseMomo: 0, lost: 0, uploads: 0 };
  const track = s => { sockets.add(s); s.on('close', () => sockets.delete(s)); s.on('error', () => s.destroy()); return s; };

  const pipe = target => net.createServer(client => {
    track(client);
    if (state.down) return client.destroy();
    const server = track(net.connect(target, '127.0.0.1'));
    client.pipe(server).pipe(client);
    client.on('close', () => server.destroy());
    server.on('close', () => client.destroy());
  });

  // The API goes through an HTTP proxy so a reply can be lost after the server has committed.
  const api = http.createServer((req, res) => {
    if (state.down) return req.socket.destroy();
    const upstream = http.request({ host: '127.0.0.1', port: PORTS.api[1], path: req.url, method: req.method, headers: req.headers, agent: false }, reply => {
      const isUpload = req.method === 'POST' && req.url === '/upload';
      if (isUpload) state.uploads++;
      if (isUpload && state.loseReplies > 0) { state.loseReplies--; state.lost++; reply.resume(); return req.socket.destroy(); }
      if (req.method === 'POST' && req.url === '/till/momo' && state.loseMomo > 0) { state.loseMomo--; state.lost++; reply.resume(); return req.socket.destroy(); }
      res.writeHead(reply.statusCode, reply.headers);
      reply.pipe(res);
    });
    upstream.on('error', () => req.socket.destroy());
    req.pipe(upstream);
  });
  api.on('connection', track);

  const servers = [[pipe(PORTS.app[1]), PORTS.app[0]], [api, PORTS.api[0]], [pipe(PORTS.sync[1]), PORTS.sync[0]]];
  await Promise.all(servers.map(([s, port]) => new Promise((ok, fail) => s.once('error', fail).listen(port, '127.0.0.1', ok))));

  return {
    state,
    cut() { state.down = true; for (const s of sockets) s.destroy(); },
    restore() { state.down = false; },
    async close() { this.cut(); await Promise.all(servers.map(([s]) => new Promise(ok => s.close(ok)))); },
  };
}
