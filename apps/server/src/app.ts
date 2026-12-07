import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { ZodError } from 'zod';
import { CodexAppServerAdapter, type AgentAdapter } from './agent/codex-adapter';
import { DocumentService } from './engine/document-service';
import { KoraMcpToolExecutor } from './mcp/tool-handlers';
import { GroqWhisperAsrProvider, type AsrProvider } from './providers/asr-groq';
import {
  CutoutService,
  FalRvmCutoutProvider,
  LocalCommandCutoutProvider,
  MacVisionCutoutProvider,
  type CutoutProvider,
} from './providers/cutout-provider';
import { createBrandRoutes } from './routes/brands';
import { createEditorRoutes } from './routes/editor';
import { createIdeaRoutes } from './routes/ideas';
import { createLibraryRoutes } from './routes/library';
import { createMediaJobsRoutes } from './routes/media-jobs';
import { createProjectRoutes } from './routes/projects';
import { LocalFsStore } from './storage/fs-store';
import { ProjectWsHub } from './ws/hub';

export interface CreateAppOptions {
  dataDir: string;
  asr?: AsrProvider;
  ws?: ProjectWsHub;
  agent?: AgentAdapter;
  cutoutProvider?: CutoutProvider;
}

export interface KoraServerInstance {
  app: Hono;
  store: LocalFsStore;
  docs: DocumentService;
  mcpExecutor: KoraMcpToolExecutor;
  ws: ProjectWsHub;
}

export async function createApp(opts: CreateAppOptions): Promise<KoraServerInstance> {
  const store = new LocalFsStore(opts.dataDir);
  await store.init();
  // Stock SFX so the agent always finds sounds to sync (best-effort, never fatal).
  try {
    const { ensureStockSounds } = await import('./library/stock-sounds');
    await ensureStockSounds(store);
  } catch (err) {
    console.warn('[kora-server] stock sounds skipped:', err instanceof Error ? err.message : err);
  }
  const ws = opts.ws ?? new ProjectWsHub();
  const asr = opts.asr ?? new GroqWhisperAsrProvider();
  const docs = new DocumentService(store, ws);
  const mcpExecutor = new KoraMcpToolExecutor(store, docs, ws);
  const agent = opts.agent ?? new CodexAppServerAdapter(ws, { dataDir: store.rootDir });
  const cutoutProvider =
    opts.cutoutProvider ??
    (process.env.KORA_LOCAL_RVM_CMD
      ? new LocalCommandCutoutProvider()
      : process.env.FAL_KEY
        ? new FalRvmCutoutProvider()
        : process.platform === 'darwin'
          ? new MacVisionCutoutProvider()
          : new FalRvmCutoutProvider());
  const cutout = new CutoutService(cutoutProvider);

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
  app.route('/', createBrandRoutes(store));
  app.route('/', createIdeaRoutes({ store, ws }));
  app.route('/', createProjectRoutes({ store, asr, ws, docs }));
  app.route('/', createEditorRoutes({ store, docs, mcpExecutor, agent, asr, ws }));
  app.route('/', createMediaJobsRoutes({ store, docs, cutout, ws }));
  app.route('/', createLibraryRoutes(store, agent));

  return { app, store, docs, mcpExecutor, ws };
}
