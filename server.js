const http = require("http");
const fs = require("fs");
const path = require("path");
const { WebSocketServer } = require("ws");

const PORT = Number(process.env.PORT) || 3000;
const HISTORY = 50;          // messages remembered per room
const MAX_TEXT = 1000;       // max characters per message
const MIN_GAP_MS = 400;      // per-connection message rate limit

const indexPath = path.join(__dirname, "public", "index.html");

// Serve the client page.
const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, `http://${req.headers.host || "localhost"}`).pathname;
  if (req.method === "GET" && (pathname === "/" || pathname === "/index.html")) {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    fs.createReadStream(indexPath)
      .on("error", () => res.writeHead(500).end("Unable to load the chat client."))
      .pipe(res);
  } else {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("Not found");
  }
});

const wss = new WebSocketServer({ server, maxPayload: 8 * 1024 });
const rooms = new Map(); // room -> { clients: Set<ws>, history: [] }

const clean = (value, maxLength) => String(value || "")
  .replace(/[\u0000-\u001f\u007f]/g, "")
  .trim()
  .slice(0, maxLength);

function getRoom(name) {
  if (!rooms.has(name)) rooms.set(name, { clients: new Set(), history: [] });
  return rooms.get(name);
}

function send(ws, obj) {
  if (ws.readyState === 1) ws.send(JSON.stringify(obj));
}

function broadcast(room, obj) {
  const data = JSON.stringify(obj);
  for (const client of room.clients) {
    if (client.readyState === 1) client.send(data);
  }
}

function presence(room) {
  broadcast(room, { type: "presence", users: [...room.clients].map((client) => client.name) });
}

function leave(ws) {
  if (!ws.room) return;
  const roomName = ws.room;
  const room = rooms.get(roomName);
  ws.room = null;
  if (!room) return;

  room.clients.delete(ws);
  if (room.clients.size === 0 && room.history.length === 0) {
    rooms.delete(roomName);
  } else {
    broadcast(room, { type: "system", text: `${ws.name} left`, ts: Date.now() });
    presence(room);
  }
}

wss.on("connection", (ws) => {
  ws.lastSent = 0;
  ws.isAlive = true;
  ws.on("pong", () => { ws.isAlive = true; });

  ws.on("message", (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return send(ws, { type: "error", text: "Invalid message format." });
    }
    if (!msg || typeof msg !== "object" || Array.isArray(msg)) return;

    if (msg.type === "join") {
      const name = clean(msg.name, 24);
      const roomName = clean(msg.room, 32).toLowerCase() || "lobby";
      if (!name) return send(ws, { type: "error", text: "Choose a display name." });

      // Check before leaving the current room so a rejected join does not disconnect the user.
      const targetRoom = getRoom(roomName);
      if ([...targetRoom.clients].some((client) => client !== ws && client.name === name)) {
        if (targetRoom.clients.size === 0 && targetRoom.history.length === 0) rooms.delete(roomName);
        return send(ws, { type: "error", text: "That name is taken in this room." });
      }

      leave(ws);
      const room = getRoom(roomName);
      ws.name = name;
      ws.room = roomName;
      room.clients.add(ws);
      send(ws, { type: "joined", room: roomName, name, history: room.history });
      broadcast(room, { type: "system", text: `${name} joined`, ts: Date.now() });
      presence(room);
      return;
    }

    if (msg.type === "message" && ws.room) {
      const now = Date.now();
      if (now - ws.lastSent < MIN_GAP_MS) return send(ws, { type: "error", text: "Slow down." });
      const text = clean(msg.text, MAX_TEXT);
      if (!text) return;
      ws.lastSent = now;
      const room = rooms.get(ws.room);
      if (!room) return;
      const out = { type: "message", name: ws.name, text, ts: now };
      room.history.push(out);
      if (room.history.length > HISTORY) room.history.shift();
      broadcast(room, out);
      return;
    }

    if (msg.type === "typing" && ws.room) {
      const room = rooms.get(ws.room);
      if (!room) return;
      for (const client of room.clients) {
        if (client !== ws) send(client, { type: "typing", name: ws.name });
      }
    }
  });

  ws.on("close", () => leave(ws));
  ws.on("error", () => leave(ws));
});

// Drop dead connections.
const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}, 30_000);

server.on("close", () => clearInterval(heartbeat));
server.listen(PORT, () => console.log(`DaviChat running on http://localhost:${PORT}`));
