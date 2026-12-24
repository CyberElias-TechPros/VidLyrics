import { createInterface } from 'node:readline';
import { createMcpSession } from './mcpServer';
import { AGENT_TOOLS } from './tools';

/**
 * MCP stdio transport.
 *
 * Speaks newline-delimited JSON-RPC 2.0 on stdin/stdout exactly as the MCP
 * stdio transport requires. Diagnostics go to stderr only — stdout carries
 * protocol messages and must stay clean.
 */
export async function runStdioServer(): Promise<void> {
  const session = createMcpSession({ tools: AGENT_TOOLS });
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });

  process.stderr.write(
    `vidlyrics MCP server ready (${session.tools.length} tools). ` +
    'Configure your agent to run: node plugins/agent/dist/mcp.mjs\n'
  );

  for await (const line of rl) {
    try {
      const responses = await session.receive(line);
      for (const response of responses) process.stdout.write(`${response}\n`);
    } catch (error) {
      process.stderr.write(`error: ${error instanceof Error ? error.message : String(error)}\n`);
    }
  }
}
