import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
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
  draftJobId?: string;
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
 * Absolute path to the tsx CLI runner. A bare `--import tsx` only resolves
 * when the child CWD happens to contain node_modules/tsx — codex spawns MCP
 * servers from its own workspace, so resolution must not depend on CWD.
 */
function resolveTsxCli(): string {
  try {
    const require = createRequire(import.meta.url);
    const cli = resolve(dirname(require.resolve('tsx/package.json')), 'dist/cli.mjs');
    if (existsSync(cli)) return cli;
  } catch {
    /* fall through */
  }
  throw new Error(
    'No se encontró el runner tsx del servidor (devDependency "tsx" de @kora/server).',
  );
}

/** Hard ceiling per agent turn so a stuck child can never hang a request forever. */
const TURN_TIMEOUT_MS = 12 * 60 * 1000;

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
    // The kora MCP server is registered via spawn-time `-c` config overrides:
    // per-thread `mcpServers` params are silently ignored by app-server, so a
    // relative/bare tsx runner here would never boot (and the turn would hang
    // waiting for tools that never appear).
    const tsxCli = resolveTsxCli();
    const tomlStr = (v: string): string => `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
    // Pin the flagship model explicitly: app-server would otherwise inherit
    // whatever the account default is, which can silently change under us.
    const codexModel = process.env.KORA_CODEX_MODEL ?? 'gpt-6.2-sol';
    const child = spawn(
      this.codexBin,
      [
        'app-server',
        '-c',
        `model=${tomlStr(codexModel)}`,
        '-c',
        `mcp_servers.kora.command=${tomlStr(process.execPath)}`,
        '-c',
        `mcp_servers.kora.args=[${tomlStr(tsxCli)}, ${tomlStr(MCP_ENTRY)}]`,
        '-c',
        `mcp_servers.kora.env={KORA_DATA_DIR=${tomlStr(this.dataDir)}, KORA_PROJECT_ID=${tomlStr(req.projectId)}, KORA_TURN_ID=${tomlStr(req.turnId)}, KORA_UNDO_GROUP=${tomlStr(req.undoGroupId)}, KORA_DRAFT_JOB_ID=${tomlStr(req.draftJobId ?? '')}}`,
        '-c',
        'mcp_servers.kora.startup_timeout_sec=30',
      ],
      {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env },
      },
    );

    return new Promise<AgentTurnResponse>((resolvePromise, rejectPromise) => {
      let reply = '';
      let finalReply: string | undefined;
      let lastProtocolError = '';
      let settled = false;
      let nextId = 1;
      let stderrTail = '';
      const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(deadline);
        child.kill();
        rejectPromise(err);
      };

      const deadline = setTimeout(() => {
        fail(
          new Error(
            `El turno del agente superó ${Math.round(TURN_TIMEOUT_MS / 60000)} min sin completarse (proyecto ${req.projectId}, modo ${req.mode}).`,
          ),
        );
      }, TURN_TIMEOUT_MS);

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

      child.stderr?.on('data', (chunk: Buffer) => {
        stderrTail = `${stderrTail}${String(chunk)}`.slice(-600);
      });

      // Si codex muere antes de completar el turno (binario roto, MCP caído),
      // falla rápido con su stderr en vez de colgarse para siempre.
      child.on('exit', (code, signal) => {
        if (!settled) {
          fail(
            new Error(
              `Codex terminó antes de completar el turno (exit ${code ?? signal ?? '?'}). ${stderrTail.trim() || 'Sin más detalle en stderr.'}`,
            ),
          );
        }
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

        // Headless turn: nobody can answer approval prompts, so auto-accept
        // kora MCP tool elicitations. Without this the turn stalls forever on
        // `waitingOnApproval` (verified against codex 0.173.0: the sandbox
        // `tools.mcp__kora__*` bridge emits `mcpServer/elicitation/request`
        // per tool call, answered here with `{action:'accept'}`).
        if (
          typeof msg.id === 'number' &&
          typeof msg.method === 'string' &&
          (msg.method === 'mcpServer/elicitation/request' ||
            msg.method.endsWith('/requestApproval'))
        ) {
          child.stdin.write(`${JSON.stringify({ id: msg.id, result: { action: 'accept', content: {} } })}\n`);
          return;
        }

        if (msg.method === 'error' || msg.method === 'turn/failed') {
          const errObj = (msg.params?.error ?? msg.params) as Record<string, unknown> | undefined;
          const errMsg = String(
            errObj?.message ??
              (typeof msg.params?.error === 'string' ? msg.params.error : '') ??
              msg.params?.message ??
              '',
          ).trim();
          if (errMsg) lastProtocolError = errMsg;
          if (msg.method === 'turn/failed') {
            fail(new Error(errMsg || 'El turno del agente falló en Codex CLI.'));
            return;
          }
        }

        if (msg.method === 'item/completed') {
          const item = msg.params?.item as Record<string, unknown> | undefined;
          if (
            item?.type === 'agentMessage' &&
            item.phase !== 'commentary' &&
            typeof item.text === 'string' &&
            item.text.trim()
          ) {
            finalReply = item.text;
          }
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
            const turnObj = (msg.params?.turn ?? msg.params) as Record<string, unknown> | undefined;
            const turnStatus = String(turnObj?.status ?? '').toLowerCase();
            const rawErr = (turnObj?.error ?? msg.params?.error) as
              | string
              | { message?: string; additionalDetails?: string }
              | undefined;
            const turnErrMsg =
              typeof rawErr === 'string'
                ? rawErr.trim()
                : String(rawErr?.message ?? rawErr?.additionalDetails ?? '').trim();
            const effectiveErr = turnErrMsg || lastProtocolError;
            const stderrQuota = /usage limit|rate limit|quota|429/i.test(stderrTail)
              ? stderrTail.trim()
              : '';

            const structuredTurn = req.mode === 'reference_analyst' || req.mode === 'scene_artist' || req.mode === 'visual_qa';
            const response = (structuredTurn ? finalReply ?? reply : reply).trim();
            if (
              turnStatus === 'failed' ||
              turnStatus === 'error' ||
              effectiveErr ||
              !response
            ) {
              const detail =
                effectiveErr ||
                stderrQuota ||
                (turnStatus
                  ? `Codex cerró el turno con estado "${turnStatus}".`
                  : 'Codex terminó el turno sin respuesta. Puede ser límite de uso o un error de protocolo; inténtalo de nuevo.');
              const isQuota = /usage limit|rate limit|quota|429/i.test(detail);
              fail(
                new Error(
                  isQuota
                    ? `Límite de uso de Codex alcanzado: ${detail}`
                    : `Error de Codex en ${req.mode}: ${detail}`,
                ),
              );
              return;
            }

            settled = true;
            clearTimeout(deadline);
            this.ws.emit(req.projectId, {
              event: 'agent:turn_done',
              payload: { turnId: req.turnId, undoGroupId: req.undoGroupId, totalChanges: 0 },
            });
            child.kill();
            resolvePromise({
              turnId: req.turnId,
              undoGroupId: req.undoGroupId,
              reply: response,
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
          // NOTE: no per-thread `mcpServers` here — app-server silently ignores
          // that param; the kora server is registered via spawn-time `-c` flags.
          const threadRes = (await sendRpc('thread/start', {
            instructions: systemPrompt,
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
    } else if (req.mode === 'draft_edit') {
      const r = await this.executor.execute('assemble_draft_from_scenes', { fresh: true, removeSilences: true }, ctx);
      if (r.ok) totalChanges += 1;
      reply = 'Borrador armado desde tus escenas.';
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
