import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';

const allowed = new Set(process.env.MCP_TOOLS?.split(',').map(s => s.trim()).filter(Boolean));
const timeout = { timeout: 5000 };

function permitted(tool: Tool) {
  const hints = tool.annotations;
  const ui = tool._meta?.ui;
  if (ui && typeof ui === 'object' && 'visibility' in ui &&
      (!Array.isArray(ui.visibility) || !ui.visibility.includes('model'))) return false;
  return /^[\w-]{1,64}$/.test(tool.name) && hints?.readOnlyHint && hints.openWorldHint === false &&
    (!allowed.size || allowed.has(tool.name));
}

export async function connectTools() {
  if (!process.env.MCP_URL) return null;
  const client = new Client({ name: 'chatbot', version: '1.0.0' });
  try {
    const transport = new StreamableHTTPClientTransport(new URL(process.env.MCP_URL), {
      fetch: (url, init) => fetch(url, {
        ...init, redirect: 'error',
        signal: AbortSignal.any([AbortSignal.timeout(4000), ...(init?.signal ? [init.signal] : [])])
      })
    });
    await client.connect(transport, timeout);
    const tools: Tool[] = [];
    let cursor: string | undefined;
    do {
      const page = await client.listTools({ cursor }, timeout);
      tools.push(...page.tools.filter(permitted));
      cursor = page.nextCursor;
    } while (cursor);
    return {
      definitions: tools.map(({ name, description, inputSchema }) => ({
        type: 'function' as const, function: { name, description, parameters: inputSchema }
      })),
      async call(name: string, input: unknown) {
        if (!tools.some(t => t.name === name)) throw new Error('Инструмент недоступен');
        if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Некорректные аргументы');
        const result = await client.callTool({ name, arguments: { ...input } }, undefined, timeout);
        if (result.isError) throw new Error('Инструмент не вернул результат');
        return JSON.stringify(result.structuredContent ?? result.content);
      },
      close: () => client.close()
    };
  } catch {
    await client.close();
    return null;
  }
}
