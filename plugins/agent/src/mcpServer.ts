import { AGENT_TOOLS, executeTool, type AgentTool } from './tools';

/**
 * Minimal Model Context Protocol server core (stdio transport).
 *
 * Implements the subset of MCP an agent client needs — `initialize`,
 * `tools/list`, `tools/call`, `ping` — as a pure message-in/message-out
 * session so the protocol behaviour is unit-testable without spawning a
 * process. Messages are newline-delimited JSON-RPC 2.0, which is exactly what
 * the MCP stdio transport frames.
 */

export const MCP_PROTOCOL_VERSION = '2024-11-05';

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export interface McpSessionOptions {
  serverName?: string;
  serverVersion?: string;
  tools?: AgentTool[];
}

interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string };
}

function toToolDescriptor(tool: AgentTool) {
  return {
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema
  };
}

export function createMcpSession(options: McpSessionOptions = {}) {
  const tools = options.tools ?? AGENT_TOOLS;
  const serverInfo = {
    name: options.serverName ?? 'vidlyrics',
    version: options.serverVersion ?? '1.0.0'
  };

  async function handleRequest(request: JsonRpcRequest): Promise<JsonRpcResponse | null> {
    const id = request.id ?? null;
    const method = request.method ?? '';

    // Notifications (no id) never get a response.
    if (request.id === undefined && method.startsWith('notifications/')) return null;

    switch (method) {
      case 'initialize': {
        const requested = request.params?.protocolVersion;
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: typeof requested === 'string' ? requested : MCP_PROTOCOL_VERSION,
            capabilities: { tools: {} },
            serverInfo
          }
        };
      }
      case 'ping':
        return { jsonrpc: '2.0', id, result: {} };
      case 'tools/list':
        return { jsonrpc: '2.0', id, result: { tools: tools.map(toToolDescriptor) } };
      case 'tools/call': {
        const params = request.params ?? {};
        const name = typeof params.name === 'string' ? params.name : '';
        const args = (params.arguments ?? {}) as Record<string, unknown>;
        try {
          const text = await executeTool(tools, name, args);
          return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }], isError: false } };
        } catch (error) {
          // Tool execution failures are reported inside the result so agents
          // can read the reason and retry with corrected arguments.
          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }],
              isError: true
            }
          };
        }
      }
      default:
        if (request.id === undefined) return null;
        return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } };
    }
  }

  /**
   * Handle one inbound transport line (or a JSON array of messages, which the
   * JSON-RPC batching rules allow) and return the response lines to write.
   */
  async function receive(raw: string): Promise<string[]> {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return [JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })];
    }
    const messages = Array.isArray(parsed) ? parsed : [parsed];
    const responses: string[] = [];
    for (const message of messages) {
      if (!message || typeof message !== 'object') {
        responses.push(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } }));
        continue;
      }
      const response = await handleRequest(message as JsonRpcRequest);
      if (response) responses.push(JSON.stringify(response));
    }
    return responses;
  }

  return { receive, tools, serverInfo };
}

export type McpSession = ReturnType<typeof createMcpSession>;
