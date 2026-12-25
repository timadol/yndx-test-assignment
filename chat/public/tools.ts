import type { ClientCall, ClientResult } from '../dialogue.js';

interface ClientTool {
  name: string;
  version: number;
  description: string;
  inputSchema: Record<string, unknown>;
  execute(input: unknown): Promise<ClientResult>;
}

export function clientTools(tools: ClientTool[]) {
  const definitions = tools.map(({ name, version, description, inputSchema }) =>
    ({ name, version, description, inputSchema }));

  return {
    definitions,
    async execute(call: ClientCall) {
      const tool = tools.find(t => t.name === call.name && t.version === call.version);
      const unavailable = { result: { error: 'Инструмент недоступен. Ответь текстом без повторного вызова.' } };
      if (!tool) return unavailable;
      try {
        return await tool.execute(call.input);
      } catch {
        return unavailable;
      }
    }
  };
}
