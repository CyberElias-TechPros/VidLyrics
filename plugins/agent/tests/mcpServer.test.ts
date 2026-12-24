import { describe, expect, it } from 'vitest';
import { createMcpSession, MCP_PROTOCOL_VERSION } from '../src/mcpServer';
import type { AgentTool } from '../src/tools';

const call = async (session: ReturnType<typeof createMcpSession>, message: unknown) => {
  const lines = await session.receive(JSON.stringify(message));
  return lines.map((line) => JSON.parse(line));
};

describe('MCP session', () => {
  it('answers initialize with server info and the negotiated protocol version', async () => {
    const session = createMcpSession({ serverVersion: '9.9.9' });
    const [response] = await call(session, {
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } }
    });
    expect(response.result.protocolVersion).toBe('2025-06-18');
    expect(response.result.serverInfo).toEqual({ name: 'vidlyrics', version: '9.9.9' });
    expect(response.result.capabilities.tools).toBeDefined();
  });

  it('falls back to the default protocol version when none is requested', async () => {
    const session = createMcpSession();
    const [response] = await call(session, { jsonrpc: '2.0', id: 2, method: 'initialize', params: {} });
    expect(response.result.protocolVersion).toBe(MCP_PROTOCOL_VERSION);
  });

  it('stays silent for notifications', async () => {
    const session = createMcpSession();
    const lines = await session.receive(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }));
    expect(lines).toEqual([]);
  });

  it('lists tools with JSON schemas', async () => {
    const session = createMcpSession();
    const [response] = await call(session, { jsonrpc: '2.0', id: 3, method: 'tools/list' });
    expect(response.result.tools.length).toBeGreaterThanOrEqual(10);
    const specTool = response.result.tools.find((tool: { name: string }) => tool.name === 'vidlyrics_parse_spec');
    expect(specTool.inputSchema.required).toContain('spec');
  });

  it('calls a tool and wraps the payload as text content', async () => {
    const session = createMcpSession();
    const [response] = await call(session, {
      jsonrpc: '2.0', id: 4, method: 'tools/call',
      params: { name: 'vidlyrics_list_templates', arguments: {} }
    });
    expect(response.result.isError).toBe(false);
    const payload = JSON.parse(response.result.content[0].text);
    expect(Array.isArray(payload)).toBe(true);
    expect(payload.some((item: { id: string }) => item.id === 'script-explainer')).toBe(true);
  });

  it('reports tool failures as isError results, not protocol errors', async () => {
    const session = createMcpSession();
    const [response] = await call(session, {
      jsonrpc: '2.0', id: 5, method: 'tools/call',
      params: { name: 'vidlyrics_get_template', arguments: { id: 'nope' } }
    });
    expect(response.error).toBeUndefined();
    expect(response.result.isError).toBe(true);
    expect(response.result.content[0].text).toContain('Unknown template');
  });

  it('rejects unknown methods with JSON-RPC -32601', async () => {
    const session = createMcpSession();
    const [response] = await call(session, { jsonrpc: '2.0', id: 6, method: 'resources/list' });
    expect(response.error.code).toBe(-32601);
  });

  it('answers ping', async () => {
    const session = createMcpSession();
    const [response] = await call(session, { jsonrpc: '2.0', id: 7, method: 'ping' });
    expect(response.result).toEqual({});
  });

  it('returns a parse error for malformed lines', async () => {
    const session = createMcpSession();
    const lines = await session.receive('{not json');
    expect(JSON.parse(lines[0]!).error.code).toBe(-32700);
  });

  it('ignores unknown notifications without a response', async () => {
    const session = createMcpSession();
    const lines = await session.receive(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled' }));
    expect(lines).toEqual([]);
  });

  it('supports custom tools for embedding', async () => {
    const custom: AgentTool = {
      name: 'echo',
      description: 'Echo the input',
      inputSchema: { type: 'object', properties: { value: { type: 'string' } } },
      handler: (args) => ({ payload: { echo: args.value } })
    };
    const session = createMcpSession({ tools: [custom] });
    const [response] = await call(session, {
      jsonrpc: '2.0', id: 8, method: 'tools/call',
      params: { name: 'echo', arguments: { value: 'hi' } }
    });
    expect(JSON.parse(response.result.content[0].text)).toEqual({ echo: 'hi' });
  });
});
