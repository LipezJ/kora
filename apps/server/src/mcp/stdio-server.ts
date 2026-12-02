import { resolve } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { KORA_MCP_TOOL_NAMES, type KoraMcpToolName } from '@kora/shared';
import { DocumentService } from '../engine/document-service';
import { LocalFsStore } from '../storage/fs-store';
import { ProjectWsHub } from '../ws/hub';
import { KoraMcpToolExecutor } from './tool-handlers';

/**
 * Standalone stdio MCP server (`kora-mcp`) spawned by `codex app-server`
 * (or any MCP-capable local CLI such as Claude Code).
 *
 * Env:
 *   KORA_DATA_DIR    - path to local data/ directory
 *   KORA_PROJECT_ID  - default active projectId
 *   KORA_TURN_ID     - optional turn id for change cards
 *   KORA_UNDO_GROUP  - optional undo group id for atomic turn rollback
 */
export async function startKoraMcpStdioServer(): Promise<void> {
  const dataDir = resolve(process.env.KORA_DATA_DIR ?? resolve(process.cwd(), '../../data'));
  const defaultProjectId = process.env.KORA_PROJECT_ID ?? '';
  const turnId = process.env.KORA_TURN_ID || undefined;
  const undoGroupId = process.env.KORA_UNDO_GROUP || undefined;

  const store = new LocalFsStore(dataDir);
  await store.init();
  const ws = new ProjectWsHub();
  const docs = new DocumentService(store, ws);
  const executor = new KoraMcpToolExecutor(store, docs, ws);

  const server = new McpServer({
    name: 'kora-mcp',
    version: '0.1.0',
  });

  for (const toolName of KORA_MCP_TOOL_NAMES) {
    server.tool(
      toolName,
      `Kora editor tool: ${toolName}`,
      {
        projectId: z.string().optional(),
        args: z.record(z.unknown()).optional(),
      },
      async (input) => {
        const pid = input.projectId || defaultProjectId;
        if (!pid) {
          return {
            content: [{ type: 'text', text: JSON.stringify({ ok: false, error: 'Missing projectId' }) }],
            isError: true,
          };
        }
        const result = await executor.execute(
          toolName as KoraMcpToolName,
          (input.args ?? {}) as Record<string, unknown>,
          { projectId: pid, turnId, undoGroupId },
        );
        return {
          content: [{ type: 'text', text: JSON.stringify(result) }],
          isError: !result.ok,
        };
      },
    );
  }

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

// Run when executed directly as a child process by `codex app-server`
const isDirectRun = process.argv[1]?.endsWith('stdio-server.ts') || process.argv[1]?.endsWith('stdio-server.js');
if (isDirectRun) {
  startKoraMcpStdioServer().catch((err) => {
    console.error('[kora-mcp] fatal:', err);
    process.exit(1);
  });
}
