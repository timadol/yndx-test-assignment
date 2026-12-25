export type AssistantState = 'welcome' | 'idle' | 'watching' | 'thinking' | 'happy';
type Capability = { name: string; version: number };
export type ToolDefinition = Capability & {
  description: string;
  inputSchema: Record<string, unknown>;
};
export type AssistantAction =
  | { type: 'prompt'; label: string }
  | { type: 'select'; viewId: string; id: string; label: string };
export type AssistantView = Capability & {
  id: string;
  input: Record<string, unknown>;
  actions: { id: string; label: string }[];
};

export type ToolCall = Capability & {
  type: 'assistant:v1:tool.call';
  requestId: number;
  input: unknown;
};

function valid(tool: Capability) {
  return typeof tool?.name === 'string' && /^[\w-]{1,64}$/.test(tool.name) &&
    Number.isSafeInteger(tool.version) && tool.version > 0;
}

function isView(value: unknown): value is AssistantView {
  if (!value || typeof value !== 'object') return false;
  const view = value as AssistantView;
  return typeof view.id === 'string' && Array.isArray(view.actions) &&
    view.actions.every(a => typeof a?.id === 'string' && typeof a.label === 'string') &&
    !!view.input && typeof view.input === 'object';
}

export interface AssistantOptions {
  container: string | HTMLElement;
  url?: string;
  onAction?: (action: AssistantAction) => void;
}

export interface AssistantTool extends ToolDefinition {
  execute(input: unknown): Promise<{ result: Record<string, unknown>; state: AssistantView }>;
}

export interface Assistant {
  getTools(): AssistantTool[];
  setState(state: AssistantState): void;
  restore(state: unknown): void;
  destroy(): void;
}

export async function createAssistant(options: AssistantOptions): Promise<Assistant> {
  const host = typeof options.container === 'string'
    ? document.querySelector<HTMLElement>(options.container) : options.container;
  if (!host) throw new Error('Assistant container not found');
  const url = new URL(options.url ?? 'http://localhost:3001');
  const frame = host instanceof HTMLIFrameElement ? host : document.createElement('iframe');
  frame.title ||= '3D-ассистент';
  frame.referrerPolicy = 'no-referrer';
  if (host !== frame) frame.style.cssText = 'display:block;width:100%;border:0';
  frame.style.height = '0px';
  let state: AssistantState = 'idle';
  let view: AssistantView | null = null;
  let tools: ToolDefinition[] = [];
  let nextId = 0;
  const pending = new Map<number, (result?: unknown) => void>();
  const supports = (value: AssistantView) => !value.name ||
    tools.some(tool => tool.name === value.name && tool.version === (value.version ?? 1));
  let ready = false;
  let destroyed = false;
  let connected: () => void;

  function cancelCalls() {
    for (const finish of pending.values()) finish();
  }

  async function execute(tool: ToolDefinition, input: unknown): Promise<AssistantView> {
    const target = frame.contentWindow;
    if (!target || !ready || !tools.includes(tool)) throw new Error('Tool is no longer available');
    const { name, version } = tool;
    const requestId = ++nextId;
    const call: ToolCall = { type: 'assistant:v1:tool.call', requestId, name, version, input };
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => finish(), 3000);
      function finish(result?: unknown) {
        window.clearTimeout(timer);
        pending.delete(requestId);
        if (!isView(result) || result.name !== name || result.version !== version) {
          reject(new Error('Assistant tool failed: ' + name));
          return;
        }
        view = result;
        if (state === 'welcome') state = 'idle';
        resolve(result);
      }
      pending.set(requestId, finish);
      try {
        target.postMessage(call, url.origin);
      } catch {
        finish();
      }
    });
  }

  function update() {
    if (!ready) return;
    frame.contentWindow?.postMessage({
      type: 'assistant:v1:update',
      state: state === 'welcome' ? 'idle' : state, welcome: state === 'welcome',
      view: view && supports(view) ? view : null
    }, url.origin);
  }
  function init() {
    ready = false;
    cancelCalls();
    frame.style.height = '0px';
    tools = [];
    frame.contentWindow?.postMessage({ type: 'assistant:v1:init', toolCalls: true }, url.origin);
  }
  function receive({ source, origin, data }: MessageEvent) {
    if (source !== frame.contentWindow || origin !== url.origin || !data) return;
    if (data.type === 'assistant:v1:ready') {
      cancelCalls();
      ready = true;
      tools = data.toolCalls === true && Array.isArray(data.definitions)
        ? data.definitions.filter((tool: ToolDefinition) => valid(tool) &&
          typeof tool.description === 'string' && tool.inputSchema?.type === 'object')
        : [];
      update();
      connected();
    }
    if (!ready) return;
    if (data.type === 'assistant:v1:tool.result') {
      pending.get(data.requestId)?.(data.view);
      return;
    }
    if (data.type === 'assistant:v1:resize' && Number.isFinite(data.height)) {
      frame.style.height = Math.min(960, Math.max(1, Math.ceil(data.height))) + 'px';
    }
    if (data.type === 'assistant:v1:prompt' && state === 'welcome' && !view && typeof data.text === 'string') {
      options.onAction?.({ type: 'prompt', label: data.text.slice(0, 4000) });
    }
    if (data.type === 'assistant:v1:action' && view && view.id === data.viewId && supports(view)) {
      const action = view.actions.find(a => a.id === data.id);
      if (action) options.onAction?.({ type: 'select', viewId: view.id, id: action.id, label: action.label });
    }
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    ready = false;
    cancelCalls();
    tools = [];
    window.removeEventListener('message', receive);
    frame.removeEventListener('load', init);
    if (frame === host) {
      frame.removeAttribute('src');
      frame.style.height = '0px';
    } else {
      frame.remove();
    }
  }

  await new Promise<void>((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      destroy();
      reject(new Error('Assistant did not respond'));
    }, 5000);
    connected = () => {
      window.clearTimeout(timeout);
      resolve();
    };
    window.addEventListener('message', receive);
    frame.addEventListener('load', init);
    frame.src = url.href;
    if (host !== frame) host.append(frame);
  });

  return {
    getTools() {
      return tools.map(tool => ({
        ...tool,
        async execute(input: unknown) {
          const state = await execute(tool, input);
          return { result: state.input, state };
        }
      }));
    },
    setState(value) {
      if (value === 'welcome') view = null;
      state = value;
      update();
    },
    restore(value) {
      cancelCalls();
      view = isView(value) ? value : null;
      if (view && state === 'welcome') state = 'idle';
      update();
    },
    destroy
  };
}
