import { resolve } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { KORA_MCP_TOOL_NAMES } from '@kora/shared';
import { DocumentService } from '../engine/document-service';
import { LocalFsStore } from '../storage/fs-store';
import { ProjectWsHub } from '../ws/hub';
import { KORA_MCP_TOOL_CATALOG } from './tool-catalog';
import { KoraMcpToolExecutor } from './tool-handlers';

/**
 * Standalone stdio MCP server (`kora-mcp`) spawned by `codex app-server`
 * (or any MCP-capable local CLI such as Claude Code).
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
    const def = KORA_MCP_TOOL_CATALOG[toolName];
    server.tool(def.name, def.description, def.inputShape, async (rawInput) => {
      const input = rawInput as Record<string, unknown>;
      const pid = (typeof input.projectId === 'string' && input.projectId) || defaultProjectId;
      const needsProject = toolName !== 'search_library' && toolName !== 'save_hook_to_library';
      if (needsProject && !pid) {
        return {
          content: [{ type: 'text', text: JSON.stringify({ ok: false, error: 'Missing projectId' }) }],
          isError: true,
        };
      }
      const result = await executor.execute(toolName, input, {
        projectId: pid,
        turnId,
        undoGroupId,
      });
      const content: Array<
        | { type: 'text'; text: string }
        | { type: 'image'; data: string; mimeType: string }
      > = [{ type: 'text', text: JSON.stringify({ ...result, image: undefined }) }];
      if (result.image) {
        content.push({ type: 'image', data: result.image.data, mimeType: result.image.mimeType });
      }
      return {
        content,
        isError: !result.ok,
      };
    });
  }

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

const isDirectRun =
  process.argv[1]?.endsWith('stdio-server.ts') || process.argv[1]?.endsWith('stdio-server.js');
if (isDirectRun) {
  startKoraMcpStdioServer().catch((err) => {
    console.error('[kora-mcp] fatal:', err);
    process.exit(1);
  });
}
