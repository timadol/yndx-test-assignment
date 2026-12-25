import type { AssistantState, AssistantView, ToolCall } from '@assistant/sdk';
import { definitions, registry } from '../skills/registry.js';

const gallery = document.querySelector<HTMLElement>('#gallery')!;

const chatOrigin = document.querySelector<HTMLMetaElement>('meta[name="chat-origin"]')!.content;
const canvas = document.querySelector('canvas')!;
const face = document.querySelector<HTMLElement>('#face')!;
const welcome = document.querySelector<HTMLElement>('#welcome')!;
const status = document.querySelector<HTMLElement>('#status')!;
const expressions = { idle: '•‿•', watching: '◕‿◕', thinking: '· · ·', happy: '^‿^' };
const captions = { idle: '', watching: 'Читаю…', thinking: 'Думаю…', happy: 'Готово!' };
type RobotState = Exclude<AssistantState, 'welcome'>;
let host: string | undefined;
let state: RobotState = 'idle';
let render: ((state: RobotState) => void) | undefined;

function send(message: object) {
  if (host) parent.postMessage(message, host);
}

function resize() {
  const height = Math.ceil(document.body.getBoundingClientRect().height);
  send({ type: 'assistant:v1:resize', height });
}
new ResizeObserver(resize).observe(document.body);

for (const button of document.querySelectorAll<HTMLButtonElement>('.ideas button')) {
  button.onclick = () => send({ type: 'assistant:v1:prompt', text: button.innerText.replace(/\s+/g, ' ').trim() });
}

// Совместимость с сохранёнными витринами до введения версий.
function resolveView(view: AssistantView | null) {
  if (!view) return null;
  const legacy = view as AssistantView & { uri?: string; result?: { structuredContent?: { movies?: unknown } } };
  if (legacy.uri === 'ui://assistant/movies.html') {
    const movies = legacy.input?.movies ?? legacy.result?.structuredContent?.movies;
    if (!Array.isArray(movies)) return null;
    view = { ...view, name: 'show_movie_gallery', version: 1, input: { movies } };
  }
  return registry.get(view.name)?.version === (view.version ?? 1) ? view : null;
}

function display(view: AssistantView | null, showWelcome: boolean) {
  const standalone = host === location.origin && !view && !showWelcome;
  render?.(state);
  document.body.classList.toggle('standalone', standalone);
  document.body.classList.toggle('welcome', showWelcome && !view);
  welcome.hidden = !showWelcome || !!view;
  status.hidden = standalone || showWelcome || !!view || !captions[state];
  status.textContent = captions[state];
  gallery.inert = state === 'thinking' && host !== location.origin;
  if (view) {
    registry.get(view.name)!.render(view, id => send({ type: 'assistant:v1:action', viewId: view.id, id }));
  } else if (!gallery.hidden) {
    gallery.hidden = true;
    gallery.replaceChildren();
    delete gallery.dataset.view;
  }
}

function execute({ requestId, name, version, input }: ToolCall) {
  const skill = registry.get(name);
  try {
    if (!skill || skill.version !== version) throw new Error('Unsupported tool');
    const view = { id: crypto.randomUUID(), name, version, ...skill.prepare(input) };
    display(view, false);
    send({ type: 'assistant:v1:tool.result', requestId, view });
  } catch {
    send({ type: 'assistant:v1:tool.result', requestId, error: 'Invalid tool call' });
  }
}

type HostMessage =
  | { type: 'assistant:v1:init'; toolCalls?: boolean }
  | ToolCall
  | { type: 'assistant:v1:update'; state: RobotState; welcome: boolean; view: AssistantView | null };

window.addEventListener('message', ({ source, origin, data }: MessageEvent<HostMessage>) => {
  if (source !== parent || (origin !== chatOrigin && origin !== location.origin)) return;
  if (data?.type === 'assistant:v1:init') {
    host = origin;
    const available = data.toolCalls === true ? definitions : [];
    send({ type: 'assistant:v1:ready', toolCalls: true, tools: available.map(t => t.name), definitions: available });
    resize();
    return;
  }
  if (origin !== host) return;
  if (data?.type === 'assistant:v1:tool.call') return execute(data);
  if (data?.type !== 'assistant:v1:update' || !Object.hasOwn(expressions, data.state)) return;
  state = data.state;
  display(resolveView(data.view), data.welcome);
});

try {
  const { createRobot } = await import('./scene.js');
  render = createRobot(canvas);
} catch (error) {
  console.warn('Режим без 3D', error);
  canvas.hidden = true;
  face.hidden = false;
  render = value => { face.textContent = expressions[value]; };
}
render(state);
