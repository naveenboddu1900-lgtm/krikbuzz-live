const { WebSocketServer, WebSocket } = require("ws");

function parseSequence(value) {
  if (value === null || value === undefined || value === "") return 0;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}

class WsHub {
  constructor(server, store, bus) {
    this.store = store;
    this.bus = bus;
    this.wss = new WebSocketServer({ noServer: true, perMessageDeflate: false });
    this.matchClients = new Map();
    this.clientState = new WeakMap();

    this.handleUpgrade = this.handleUpgrade.bind(this);
    server.on("upgrade", this.handleUpgrade);

    this.bus.on("event", (envelope) => {
      this.fanOut(envelope.matchId, envelope.payload);
    });

    // Heartbeat cleans up dead sockets so broadcast latency stays low.
    this.heartbeat = setInterval(() => {
      for (const clients of this.matchClients.values()) {
        for (const ws of clients) {
          const meta = this.clientState.get(ws);
          if (!meta) continue;
          if (!meta.alive) {
            clients.delete(ws);
            ws.terminate();
            continue;
          }
          meta.alive = false;
          try {
            ws.ping();
          } catch {
            clients.delete(ws);
          }
        }
      }
    }, 25_000);
    if (typeof this.heartbeat.unref === "function") this.heartbeat.unref();

    this.wss.on("connection", (ws, request, url) => this.onConnection(ws, url));
  }

  handleUpgrade(request, socket, head) {
    let url;
    try {
      url = new URL(request.url, "http://localhost");
    } catch {
      socket.destroy();
      return;
    }
    if (url.pathname !== "/ws") {
      socket.destroy();
      return;
    }
    this.wss.handleUpgrade(request, socket, head, (ws) => {
      this.wss.emit("connection", ws, request, url);
    });
  }

  onConnection(ws, url) {
    const matchId = url.searchParams.get("matchId") || "demo";
    const match = this.store.getMatch(matchId);
    if (!match) {
      ws.close(1008, "Match not found");
      return;
    }

    const since = parseSequence(url.searchParams.get("since"));
    const meta = {
      alive: true,
      replaying: true,
      lastSentSeq: since,
      queue: []
    };
    this.clientState.set(ws, meta);

    if (!this.matchClients.has(matchId)) {
      this.matchClients.set(matchId, new Set());
    }
    const clients = this.matchClients.get(matchId);
    clients.add(ws);

    ws.on("pong", () => {
      meta.alive = true;
    });
    ws.on("close", () => clients.delete(ws));
    ws.on("error", () => clients.delete(ws));

    // Step 1: replay every missed ball strictly in ascending seq order.
    const missed = match.balls
      .filter((ball) => ball.seq > since)
      .sort((a, b) => a.seq - b.seq);

    for (const ball of missed) {
      if (ws.readyState !== WebSocket.OPEN) break;
      ws.send(JSON.stringify(ball));
      meta.lastSentSeq = Math.max(meta.lastSentSeq, ball.seq);
    }

    // Step 2: drain any live events that raced during replay without duplicates.
    meta.replaying = false;
    while (meta.queue.length > 0 && ws.readyState === WebSocket.OPEN) {
      const event = meta.queue.shift();
      this.deliverToSocket(ws, meta, event.payload, event.raw);
    }
  }

  deliverToSocket(ws, meta, payload, raw) {
    if (ws.readyState !== WebSocket.OPEN) return;
    if (meta.replaying) {
      meta.queue.push({ payload, raw });
      return;
    }
    if (payload.type === "ball") {
      if (payload.seq <= meta.lastSentSeq) return; // Dedupe / guarantee increasing seq
      meta.lastSentSeq = payload.seq;
    }
    ws.send(raw);
  }

  fanOut(matchId, payload) {
    const clients = this.matchClients.get(matchId);
    if (!clients || clients.size === 0) return;
    const raw = JSON.stringify(payload);
    for (const ws of clients) {
      const meta = this.clientState.get(ws);
      if (!meta) continue;
      this.deliverToSocket(ws, meta, payload, raw);
    }
  }

  connectedCount(matchId) {
    if (matchId) return this.matchClients.get(matchId)?.size || 0;
    let total = 0;
    for (const clients of this.matchClients.values()) total += clients.size;
    return total;
  }

  close() {
    clearInterval(this.heartbeat);
    for (const clients of this.matchClients.values()) {
      for (const ws of clients) {
        try {
          ws.close(1001, "Server shutting down");
        } catch {
          // Ignore close error
        }
      }
      clients.clear();
    }
    this.wss.close();
  }
}

module.exports = { WsHub, parseSequence };
