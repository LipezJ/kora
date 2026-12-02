import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { nanoid } from 'nanoid';
import type { KoraMcpToolExecutor } from '../mcp/tool-handlers';
import { buildAgentSystemPrompt, type AgentPromptMode } from '../prompts/modes';
import type { ProjectWsHub } from '../ws/hub';

export type AgentTurnMode = AgentPromptMode;

export interface AgentTurnRequest {
  projectId: string;
  turnId: string;
  undoGroupId: string;
  mode: AgentTurnMode;
  prompt: string;
  attachmentIds?: string[];
}

export interface AgentTurnResponse {
  turnId: string;
  undoGroupId: string;
  reply: string;
  totalChanges: number;
}

export interface AgentAdapter {
  runTurn(req: AgentTurnRequest): Promise<AgentTurnResponse>;
}

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const MCP_ENTRY = resolve(THIS_DIR, '../mcp/stdio-server.ts');

/**
 * Official local `codex app-server` adapter (JSON-RPC over stdio).
 * Spawns the unmodified Codex CLI binary with `kora-mcp` configured as its MCP server
 * and passes the layered system prompt (`buildAgentSystemPrompt`) for the active mode.
 */
export class CodexAppServerAdapter implements AgentAdapter {
  private readonly codexBin: string;
  private readonly dataDir: string;

  constructor(
    private readonly ws: ProjectWsHub,
    opts: { dataDir: string; codexBin?: string },
  ) {
    this.dataDir = opts.dataDir;
    this.codexBin = opts.codexBin ?? process.env.CODEX_BIN ?? 'codex';
  }

  async runTurn(req: AgentTurnRequest): Promise<AgentTurnResponse> {
    const systemPrompt = buildAgentSystemPrompt(req.mode);
    const child = spawn(this.codexBin, ['app-server'], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        ...process.env,
        KORA_DATA_DIR: this.dataDir,
        KORA_PROJECT_ID: req.projectId,
        KORA_TURN_ID: req.turnId,
        KORA_UNDO_GROUP: req.undoGroupId,
      },
    });

    return new Promise<AgentTurnResponse>((resolvePromise, rejectPromise) => {
      let reply = '';
      let settled = false;
      let nextId = 1;
      const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        child.kill();
        rejectPromise(err);
      };

      const sendRpc = (method: string, params: unknown): Promise<unknown> => {
        const id = nextId++;
        return new Promise((res, rej) => {
          pending.set(id, { resolve: res, reject: rej });
          child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
        });
      };

      child.on('error', (err) => {
        fail(
          new Error(
            `No se pudo iniciar "${this.codexBin} app-server". Verifica que Codex CLI esté instalado en PATH (${err.message}).`,
          ),
        );
      });

      const rl = createInterface({ input: child.stdout });
      rl.on('line', (line) => {
        if (!line.trim()) return;
        let msg: {
          id?: number;
          method?: string;
          params?: Record<string, unknown>;
          result?: unknown;
          error?: { message?: string };
        };
        try {
          msg = JSON.parse(line) as typeof msg;
        } catch {
          return;
        }

        if (typeof msg.id === 'number' && pending.has(msg.id)) {
          const waiter = pending.get(msg.id)!;
          pending.delete(msg.id);
          if (msg.error) waiter.reject(new Error(msg.error.message || 'Codex RPC error'));
          else waiter.resolve(msg.result);
          return;
        }

        if (msg.method === 'item/agentMessage/delta' || msg.method === 'turn/delta') {
          const delta = String(msg.params?.delta ?? msg.params?.text ?? '');
          if (delta) {
            reply += delta;
            this.ws.emit(req.projectId, {
              event: 'agent:turn_delta',
              payload: { turnId: req.turnId, textDelta: delta },
            });
          }
        } else if (msg.method === 'turn/completed') {
          if (!settled) {
            settled = true;
            this.ws.emit(req.projectId, {
              event: 'agent:turn_done',
              payload: { turnId: req.turnId, undoGroupId: req.undoGroupId, totalChanges: 0 },
            });
            child.kill();
            resolvePromise({
              turnId: req.turnId,
              undoGroupId: req.undoGroupId,
              reply: reply.trim(),
              totalChanges: 0,
            });
          }
        }
      });

      void (async () => {
        try {
          await sendRpc('initialize', {
            clientInfo: { name: 'kora-server', version: '0.1.0' },
          });
          const threadRes = (await sendRpc('thread/start', {
            instructions: systemPrompt,
            mcpServers: {
              kora: {
                command: process.execPath,
                args: ['--import', 'tsx', MCP_ENTRY],
                env: {
                  KORA_DATA_DIR: this.dataDir,
                  KORA_PROJECT_ID: req.projectId,
                  KORA_TURN_ID: req.turnId,
                  KORA_UNDO_GROUP: req.undoGroupId,
                },
              },
            },
          })) as { thread?: { id?: string }; threadId?: string };

          const threadId = threadRes.thread?.id ?? threadRes.threadId;
          await sendRpc('turn/start', {
            threadId,
            input: [{ type: 'text', text: req.prompt }],
          });
        } catch (err) {
          fail(err instanceof Error ? err : new Error(String(err)));
        }
      })();
    });
  }
}

/**
 * Deterministic in-process agent adapter for tests and offline dry-runs.
 * Calls the exact same `KoraMcpToolExecutor` (19 tools) that `codex app-server` uses over MCP.
 */
export class InProcessMcpAgentAdapter implements AgentAdapter {
  constructor(
    private readonly executor: KoraMcpToolExecutor,
    private readonly ws: ProjectWsHub,
  ) {}

  async runTurn(req: AgentTurnRequest): Promise<AgentTurnResponse> {
    const ctx = {
      projectId: req.projectId,
      turnId: req.turnId,
      undoGroupId: req.undoGroupId,
    };
    let totalChanges = 0;
    let reply = '';

    if (req.mode === 'script_generate') {
      const proj = await this.executor.execute('get_project_context', {}, ctx);
      const data = proj.data as {
        brief?: { attachments?: Array<{ id: string; kind: string; role: string }> };
      };
      const deliveredIds = (data?.brief?.attachments ?? [])
        .filter((a) => a.kind === 'video')
        .map((a) => a.id);

      await this.executor.execute(
        'set_script_scenes',
        {
          reason: 'Generado desde tu brief',
          scenes: [
            {
              id: nanoid(6),
              title: 'Hook',
              targetDurationSec: 3,
              requiresRecording: true,
              spokenText: 'Hice esto en 10 minutos. Sin cámara.',
              recordingHint: 'Plano medio con aire arriba de tu cabeza para texto detrás.',
              layout: 'text_behind',
              cutoutEnabled: true,
              captionsEnabled: true,
              hook: { text: 'SIN CÁMARA', layer: 'behind', styleId: 'bold' },
            },
            {
              id: nanoid(6),
              title: 'Showcase',
              targetDurationSec: 9,
              requiresRecording: false,
              spokenText: '',
              recordingHint: 'Usamos tus clips entregados tal cual.',
              layout: 'fullscreen',
              cutoutEnabled: false,
              captionsEnabled: false,
              deliveredClipIds: deliveredIds.slice(0, 1),
            },
            {
              id: nanoid(6),
              title: 'Review',
              targetDurationSec: 10,
              requiresRecording: true,
              spokenText: 'Lo que más me sorprendió fue el movimiento de cámara.',
              recordingHint: 'Talking head natural; irá recortado sobre el clip.',
              layout: 'presenter_cutout',
              cutoutEnabled: true,
              captionsEnabled: true,
              deliveredClipIds: deliveredIds.slice(0, 1),
            },
          ],
        },
        ctx,
      );
      totalChanges += 1;
      reply = 'Guión generado con 3 escenas listas.';
    } else if (req.mode === 'copilot_chat') {
      const lower = req.prompt.toLowerCase();
      if (lower.includes('hook') || lower.includes('detrás') || lower.includes('detras')) {
        const r = await this.executor.execute(
          'place_graphic_or_hook',
          { text: 'SIN CÁMARA', layer: 'behind', styleId: 'bold' },
          ctx,
        );
        if (r.ok) totalChanges += 1;
      }
      if (lower.includes('silencio')) {
        const r = await this.executor.execute('remove_silences', { thresholdSec: 0.5 }, ctx);
        if (r.ok) totalChanges += 1;
      }
      reply = `Aplicados ${totalChanges} cambio(s) sobre el proyecto.`;
    } else if (req.mode === 'hook_variants') {
      await this.executor.execute(
        'propose_hook_variants',
        {
          variants: ['SIN CÁMARA', 'EN 10 MINUTOS', 'NO CREERÁS ESTO'],
        },
        ctx,
      );
      reply = '3 variantes propuestas.';
    } else if (req.mode === 'hook_from_reference') {
      await this.executor.execute(
        'save_hook_to_library',
        {
          name: 'Hook desde referencia',
          style: 'Editorial',
          label: 'MIRA ESTO',
          innerHtml: '<h1 class="kora-hook">MIRA ESTO</h1>',
          timelineBody: 'tl.from(".kora-hook",{y:24,opacity:0,duration:0.4},0);',
        },
        ctx,
      );
      totalChanges += 1;
      reply = 'Hook creado y guardado en tu librería.';
    } else if (req.mode === 'script_adjust') {
      reply = 'Ajuste de guión registrado.';
    }

    if (req.projectId) {
      this.ws.emit(req.projectId, {
        event: 'agent:turn_delta',
        payload: { turnId: req.turnId, textDelta: reply },
      });
      this.ws.emit(req.projectId, {
        event: 'agent:turn_done',
        payload: { turnId: req.turnId, undoGroupId: req.undoGroupId, totalChanges },
      });
    }

    return { turnId: req.turnId, undoGroupId: req.undoGroupId, reply, totalChanges };
  }
}
