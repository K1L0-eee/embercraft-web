/**
 * EmberCraft 联机中转服务器（零依赖）
 *
 * 为什么手写 WebSocket 而不是用 ws 包：
 * 1. 项目红线是"零第三方依赖"，服务端也保持一致，发布时不需要 npm install；
 * 2. 只用到 Node 内置的 http / crypto / fs，任何 Node 20+ 都能直接跑。
 *
 * 用法：
 *   node tools/net/server.js              # 默认端口 8787
 *   PORT=8080 node tools/net/server.js    # 发布环境用平台注入的 PORT
 *
 * 协议（JSON 文本帧）：
 *   客户端 → 服务端
 *     { t: "join",  room: "房号", name: "昵称" }
 *     { t: "input", seq: 12, moveX: -1, moveY: 0, aim: 1.57, attack: true }
 *     { t: "state", seq: 12, data: {...} }        // 房主广播权威状态（可选）
 *     { t: "ping",  ts: 1234567890 }
 *     { t: "leave" }
 *   服务端 → 客户端
 *     { t: "welcome", id, room, slot }            // slot = 玩家序号
 *     { t: "peer",    event: "join"|"leave", slot }
 *     { t: "input",   from: slot, seq, moveX, moveY, aim, attack }
 *     { t: "state",   from: slot, seq, data }
 *     { t: "pong",    ts }
 *     { t: "error",   message }
 *
 * 这个服务只做"转发"，不做任何游戏逻辑：真正的模拟在两端各自跑确定性内核。
 */

"use strict";

const http = require("http");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || "0.0.0.0";
const ROOT = path.resolve(__dirname, "..", "..");
const MAX_PEERS_PER_ROOM = 4;

const rooms = new Map(); // roomId -> Set<Peer>
let nextPeerId = 1;

/* ---------------- 静态文件（方便本地一起测前端） ---------------- */

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
  ".md": "text/markdown; charset=utf-8"
};

function serveStatic(req, res) {
  let urlPath;
  try {
    urlPath = decodeURIComponent(new URL(req.url, "http://x").pathname);
  } catch (_err) {
    res.writeHead(400).end("bad url");
    return;
  }
  if (urlPath === "/") urlPath = "/index.html";
  if (urlPath === "/healthz") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, rooms: rooms.size }));
    return;
  }
  const filePath = path.join(ROOT, path.normalize(urlPath).replace(/^([/\\])+/, ""));
  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403).end("forbidden");
    return;
  }
  fs.readFile(filePath, (err, buf) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("not found");
      return;
    }
    res.writeHead(200, {
      "Content-Type": MIME[path.extname(filePath).toLowerCase()] || "application/octet-stream",
      "Cache-Control": "no-cache"
    });
    res.end(buf);
  });
}

/* ---------------- 极简 WebSocket ---------------- */

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

function acceptKey(key) {
  return crypto.createHash("sha1").update(key + WS_GUID).digest("base64");
}

/** 发送一个文本帧（服务端发出的帧不掩码） */
function sendFrame(socket, text) {
  const payload = Buffer.from(text, "utf8");
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.from([0x81, len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  try {
    socket.write(Buffer.concat([header, payload]));
  } catch (_err) {
    /* 连接已断，交给 close 处理 */
  }
}

function sendControl(socket, opcode, payload) {
  const header = Buffer.from([0x80 | opcode, payload ? payload.length : 0]);
  try {
    socket.write(payload ? Buffer.concat([header, payload]) : header);
  } catch (_err) {}
}

class Peer {
  constructor(socket, id) {
    this.socket = socket;
    this.id = id;
    this.room = null;
    this.slot = -1;
    this.name = "player";
    this.alive = true;
    this.buffer = Buffer.alloc(0);
    this.fragments = [];
  }

  send(obj) {
    if (!this.alive) return;
    sendFrame(this.socket, JSON.stringify(obj));
  }

  close() {
    if (!this.alive) return;
    this.alive = false;
    leaveRoom(this);
    try { this.socket.destroy(); } catch (_err) {}
  }
}

function broadcast(roomId, message, exceptPeer) {
  const set = rooms.get(roomId);
  if (!set) return;
  const text = JSON.stringify(message);
  for (const peer of set) {
    if (peer === exceptPeer || !peer.alive) continue;
    sendFrame(peer.socket, text);
  }
}

function joinRoom(peer, roomId, name) {
  const id = String(roomId || "").slice(0, 32).trim() || "lobby";
  leaveRoom(peer);
  let set = rooms.get(id);
  if (!set) {
    set = new Set();
    rooms.set(id, set);
  }
  if (set.size >= MAX_PEERS_PER_ROOM) {
    peer.send({ t: "error", message: "房间已满（最多 " + MAX_PEERS_PER_ROOM + " 人）" });
    return;
  }
  peer.room = id;
  peer.name = String(name || "player").slice(0, 16);
  set.add(peer);
  // 分配序号：最小的空闲 slot
  const used = new Set();
  for (const p of set) if (p !== peer && p.slot >= 0) used.add(p.slot);
  let slot = 0;
  while (used.has(slot)) slot += 1;
  peer.slot = slot;
  peer.send({ t: "welcome", id: peer.id, room: id, slot, peers: set.size });
  broadcast(id, { t: "peer", event: "join", slot, name: peer.name }, peer);
}

function leaveRoom(peer) {
  if (!peer.room) return;
  const set = rooms.get(peer.room);
  const roomId = peer.room;
  if (set) {
    set.delete(peer);
    if (set.size === 0) rooms.delete(roomId);
    else broadcast(roomId, { t: "peer", event: "leave", slot: peer.slot }, null);
  }
  peer.room = null;
  peer.slot = -1;
}

function handleMessage(peer, text) {
  let msg;
  try {
    msg = JSON.parse(text);
  } catch (_err) {
    return;
  }
  if (!msg || typeof msg.t !== "string") return;

  switch (msg.t) {
    case "join":
      joinRoom(peer, msg.room, msg.name);
      break;
    case "input":
      if (!peer.room) return;
      broadcast(peer.room, {
        t: "input",
        from: peer.slot,
        seq: msg.seq | 0,
        moveX: Number(msg.moveX) || 0,
        moveY: Number(msg.moveY) || 0,
        aim: Number(msg.aim) || 0,
        attack: Boolean(msg.attack)
      }, peer);
      break;
    case "state":
      if (!peer.room) return;
      broadcast(peer.room, { t: "state", from: peer.slot, seq: msg.seq | 0, data: msg.data }, peer);
      break;
    case "ping":
      peer.send({ t: "pong", ts: msg.ts });
      break;
    case "leave":
      leaveRoom(peer);
      break;
    default:
      break;
  }
}

function parseFrames(peer) {
  for (;;) {
    const buf = peer.buffer;
    if (buf.length < 2) return;
    const fin = (buf[0] & 0x80) !== 0;
    const opcode = buf[0] & 0x0f;
    const masked = (buf[1] & 0x80) !== 0;
    let len = buf[1] & 0x7f;
    let offset = 2;
    if (len === 126) {
      if (buf.length < 4) return;
      len = buf.readUInt16BE(2);
      offset = 4;
    } else if (len === 127) {
      if (buf.length < 10) return;
      len = Number(buf.readBigUInt64BE(2));
      offset = 10;
    }
    const maskLen = masked ? 4 : 0;
    if (buf.length < offset + maskLen + len) return;
    const mask = masked ? buf.slice(offset, offset + 4) : null;
    offset += maskLen;
    const payload = Buffer.from(buf.slice(offset, offset + len));
    if (mask) {
      for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
    }
    peer.buffer = buf.slice(offset + len);

    if (opcode === 0x8) { // close
      peer.close();
      return;
    }
    if (opcode === 0x9) { // ping
      sendControl(peer.socket, 0xa, payload);
      continue;
    }
    if (opcode === 0xa) continue; // pong
    if (opcode === 0x1 || opcode === 0x0) {
      peer.fragments.push(payload);
      if (!fin) continue;
      const text = Buffer.concat(peer.fragments).toString("utf8");
      peer.fragments = [];
      handleMessage(peer, text);
      continue;
    }
  }
}

const server = http.createServer((req, res) => {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405).end("method not allowed");
    return;
  }
  serveStatic(req, res);
});

server.on("upgrade", (req, socket) => {
  const key = req.headers["sec-websocket-key"];
  if (!key || String(req.headers.upgrade || "").toLowerCase() !== "websocket") {
    socket.destroy();
    return;
  }
  const headers = [
    "HTTP/1.1 101 Switching Protocols",
    "Upgrade: websocket",
    "Connection: Upgrade",
    "Sec-WebSocket-Accept: " + acceptKey(key)
  ];
  socket.write(headers.join("\r\n") + "\r\n\r\n");
  socket.setNoDelay(true);

  const peer = new Peer(socket, nextPeerId++);
  socket.on("data", (chunk) => {
    peer.buffer = Buffer.concat([peer.buffer, chunk]);
    if (peer.buffer.length > 1 << 20) {
      peer.close();
      return;
    }
    parseFrames(peer);
  });
  socket.on("close", () => peer.close());
  socket.on("error", () => peer.close());
});

server.listen(PORT, HOST, () => {
  console.log("[EMBERCRAFT-NET] listening on http://" + HOST + ":" + PORT);
  console.log("[EMBERCRAFT-NET] rooms max " + MAX_PEERS_PER_ROOM + " peers; static root " + ROOT);
});
