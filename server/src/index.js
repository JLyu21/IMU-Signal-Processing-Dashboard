import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocket, WebSocketServer } from 'ws';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3001);
const CLIENT_DIST = path.resolve(__dirname, '../../client/dist');

const app = express();
const clients = new Map();

app.get('/health', (_request, response) => {
  response.json({
    ok: true,
    uptimeSeconds: Math.round(process.uptime()),
    clients: getClientCounts()
  });
});

if (fs.existsSync(CLIENT_DIST)) {
  app.use(express.static(CLIENT_DIST));
  app.get('*', (_request, response) => {
    response.sendFile(path.join(CLIENT_DIST, 'index.html'));
  });
}

const server = createHttpServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (socket) => {
  const client = {
    role: 'unknown',
    connectedAt: Date.now()
  };
  clients.set(socket, client);
  send(socket, { type: 'server-status', clients: getClientCounts() });

  socket.on('message', (payload) => {
    let message;
    try {
      message = JSON.parse(payload.toString());
    } catch {
      send(socket, { type: 'error', message: 'Invalid JSON message' });
      return;
    }

    if (message.type === 'register') {
      client.role = message.role === 'phone' || message.role === 'dashboard' ? message.role : 'unknown';
      broadcastStatus();
      return;
    }

    if (message.type === 'sensor-sample' && client.role === 'phone') {
      broadcastToDashboards(message);
    }
  });

  socket.on('close', () => {
    clients.delete(socket);
    broadcastStatus();
  });
});

server.listen(PORT, '0.0.0.0', () => {
  const mode = server instanceof https.Server ? 'https' : 'http';
  console.log(`IMU dashboard server listening on ${mode}://localhost:${PORT}`);
  console.log(`WebSocket endpoint ready at ${mode === 'https' ? 'wss' : 'ws'}://localhost:${PORT}/ws`);
});

function createHttpServer(expressApp) {
  const keyPath = process.env.HTTPS_KEY;
  const certPath = process.env.HTTPS_CERT;

  if (keyPath && certPath) {
    return https.createServer(
      {
        key: fs.readFileSync(keyPath),
        cert: fs.readFileSync(certPath)
      },
      expressApp
    );
  }

  return http.createServer(expressApp);
}

function getClientCounts() {
  const counts = { phones: 0, dashboards: 0, unknown: 0 };
  for (const client of clients.values()) {
    if (client.role === 'phone') counts.phones += 1;
    else if (client.role === 'dashboard') counts.dashboards += 1;
    else counts.unknown += 1;
  }
  return counts;
}

function broadcastStatus() {
  const status = { type: 'server-status', clients: getClientCounts() };
  for (const socket of clients.keys()) {
    send(socket, status);
  }
}

function broadcastToDashboards(message) {
  // The backend acts as a relay so dashboards can connect after phones without pairing state.
  for (const [socket, client] of clients.entries()) {
    if (client.role === 'dashboard') {
      send(socket, message);
    }
  }
}

function send(socket, message) {
  if (socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(message));
  }
}
