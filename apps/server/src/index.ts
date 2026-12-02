import { resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { WebSocketServer } from 'ws';
import { createApp } from './app';

const PORT = Number(process.env.PORT ?? 3001);
const HOST = process.env.HOST ?? '0.0.0.0';
const DATA_DIR = resolve(process.env.KORA_DATA_DIR ?? resolve(process.cwd(), '../../data'));

const { app, ws } = await createApp({ dataDir: DATA_DIR });

const server = serve({ fetch: app.fetch, port: PORT, hostname: HOST }, (info) => {
  console.log(`[kora-server] listening on http://${info.address}:${info.port} (data: ${DATA_DIR})`);
});

const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
  if (url.pathname !== '/ws') {
    socket.destroy();
    return;
  }
  const projectId = url.searchParams.get('projectId');
  if (!projectId) {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (client) => {
    ws.join(projectId, client);
  });
});
