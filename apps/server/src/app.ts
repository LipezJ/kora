import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { ZodError } from 'zod';
import { GroqWhisperAsrProvider, type AsrProvider } from './providers/asr-groq';
import { createLibraryRoutes } from './routes/library';
import { createProjectRoutes } from './routes/projects';
import { LocalFsStore } from './storage/fs-store';
import { ProjectWsHub } from './ws/hub';

export interface CreateAppOptions {
  dataDir: string;
  asr?: AsrProvider;
  ws?: ProjectWsHub;
}

export interface KoraServerInstance {
  app: Hono;
  store: LocalFsStore;
  ws: ProjectWsHub;
}

export async function createApp(opts: CreateAppOptions): Promise<KoraServerInstance> {
  const store = new LocalFsStore(opts.dataDir);
  await store.init();
  const ws = opts.ws ?? new ProjectWsHub();
  const asr = opts.asr ?? new GroqWhisperAsrProvider();

  const app = new Hono();
  app.use('*', cors());

  app.onError((err, c) => {
    if (err instanceof ZodError) {
      return c.json({ error: 'Validation error', issues: err.issues }, 400);
    }
    console.error('[kora-server]', err);
    return c.json({ error: err.message || 'Internal server error' }, 500);
  });

  app.get('/api/health', (c) => c.json({ ok: true, service: 'kora-server' }));
  app.route('/', createProjectRoutes({ store, asr, ws }));
  app.route('/', createLibraryRoutes(store));

  return { app, store, ws };
}
