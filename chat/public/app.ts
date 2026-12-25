import { createAssistant, type Assistant, type AssistantState } from '@assistant/sdk';
import type { ChatMessage, ClientCall } from '../dialogue.js';
import { configureModel } from './settings.js';
import { clientTools } from './tools.js';

interface Chat { id: string; title: string; messages: ChatMessage[] }
type Turn = { chat: Chat } | { toolCall: ClientCall & { id: string } };
const $ = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const model = configureModel();
const input = $<HTMLTextAreaElement>('textarea');
const dialog = $<HTMLDialogElement>('dialog');
const send = $<HTMLButtonElement>('#composer button');
let user: string | null = null;
let current: Chat | null = null;
let timer: number | undefined;
let chats: Chat[] = [];
let busy = false;
let register = false;
let pending = false;

let robot: Assistant | undefined;
let reaction: AssistantState = 'welcome';

createAssistant({
  container: '#assistant',
  url: $('#assistant').dataset.url,
  onAction({ type, label }) {
    if (busy) return;
    if (type === 'select') {
      if (current?.id) submitMessage(label, true);
      return;
    }
    input.value = label;
    input.dispatchEvent(new Event('input'));
    input.focus();
  }
}).then(assistant => {
  robot = assistant;
  restoreAssistant();
  assistant.setState(reaction);
  if ($<HTMLDetailsElement>('#tools').open) refreshTools();
}).catch(error => console.warn('Чат работает без ассистента', error));

function restoreAssistant() {
  const last = current?.messages.at(-1);
  robot?.restore(last?.clientState ?? (last && 'view' in last ? last.view : null));
}

function availableTools() {
  return clientTools(robot?.getTools() ?? []);
}

function react(state: AssistantState) {
  window.clearTimeout(timer);
  reaction = state;
  robot?.setState(state);
  if (state === 'happy') timer = window.setTimeout(() => react('idle'), 1600);
}

async function api<T = void>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch('/api/' + path, {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  const result = await response.json();
  if (response.status === 401 && user) {
    model.reset();
    user = null;
    chats = [];
    select(null);
    showAuth(false);
  }
  if (!response.ok) throw new Error(result.error);
  return result;
}

function resize() {
  input.style.height = 'auto';
  input.style.height = input.scrollHeight + 'px';
  send.disabled = busy || !input.value.trim();
}

function draw() {
  $('#name').textContent = user || 'Гость';
  $('#account').textContent = user ? 'Выйти' : 'Войти';
  $('#login').hidden = !!user;
  $<HTMLDetailsElement>('#tools').hidden = !user;
  $('#remove').hidden = !current?.id;
  $('#title').textContent = current?.title || 'Новый чат';
  $('nav').replaceChildren();
  if (!chats.length) {
    const tip = document.createElement('p');
    tip.textContent = user ? 'Здесь появятся ваши чаты' : 'Войдите, чтобы сохранять переписку';
    $('nav').append(tip);
  }
  for (const chat of chats) {
    const button = document.createElement('button');
    button.textContent = button.title = chat.title;
    button.classList.toggle('active', chat.id === current?.id);
    button.onclick = () => { if (!busy) select(chat); };
    $('nav').append(button);
  }
  $('main').classList.toggle('empty', !current?.messages.length);
  const article = document.createElement('article');
  for (const message of current?.messages || []) {
    const bubble = document.createElement('div');
    bubble.className = message.role;
    bubble.textContent = message.content;
    if (message.source) {
      const { model, host, mock } = message.source;
      const source = document.createElement('small');
      source.textContent = (mock ? 'Демо · ' : '') + model + ' · ' + host;
      bubble.append(source);
    }
    article.append(bubble);
  }
  $('section').replaceChildren(article);
  $('section').scrollTop = $('section').scrollHeight;
}

function select(chat: Chat | null) {
  current = chat;
  input.value = '';
  resize();
  $('#error').textContent = '';
  restoreAssistant();
  react(current?.messages.length ? 'idle' : 'welcome');
  draw();
  if (matchMedia('(max-width:760px)').matches) document.body.classList.remove('collapsed');
}

async function run(action: () => Promise<void>) {
  if (busy) return;
  busy = input.disabled = $<HTMLButtonElement>('#model').disabled = true;
  resize();
  $('#error').textContent = '';
  try {
    await action();
  } catch (error) {
    $('#error').textContent = error instanceof Error ? error.message : 'Ошибка запроса';
    react('idle');
  } finally {
    busy = input.disabled = $<HTMLButtonElement>('#model').disabled = false;
    resize();
  }
}

function showAuth(create: boolean) {
  register = create;
  $('#auth [role=alert]').textContent = '';
  $('h2').textContent = create ? 'Регистрация' : 'Вход в чатбот';
  $<HTMLButtonElement>('#auth button').textContent = create ? 'Создать аккаунт' : 'Войти';
  $('#switch').textContent = create ? 'Уже есть аккаунт? Войти' : 'Создать аккаунт';
  $<HTMLInputElement>('#auth input[type=password]').autocomplete = create ? 'new-password' : 'current-password';
  dialog.showModal();
  $('#auth input').focus();
}

$('#close').onclick = () => dialog.close();
dialog.onclose = () => {
  pending = false;
  $<HTMLFormElement>('#auth').reset();
};
$('#switch').onclick = () => showAuth(!register);
$('#login').onclick = () => showAuth(false);
$('#account').onclick = () => {
  if (!user) return showAuth(false);
  run(async () => {
    await api('logout', 'POST');
    model.reset();
    user = null;
    chats = [];
    select(null);
  });
};

$<HTMLFormElement>('#auth').onsubmit = async event => {
  event.preventDefault();
  const [username, password] = document.querySelectorAll<HTMLInputElement>('#auth input');
  $<HTMLButtonElement>('#auth button').disabled = true;
  try {
    const result = await api<{ user: string }>(register ? 'register' : 'login', 'POST', {
      username: username.value, password: password.value
    });
    user = result.user;
    model.restore(user);
    chats = (await api<{ chats: Chat[] }>('chats')).chats;
    const submit = pending;
    dialog.close();
    document.body.classList.remove('collapsed');
    if (!input.value) select(chats[0]);
    else draw();
    if (submit) $<HTMLFormElement>('#composer').requestSubmit();
  } catch (error) {
    $('#auth [role=alert]').textContent = error instanceof Error ? error.message : 'Ошибка запроса';
  } finally {
    $<HTMLButtonElement>('#auth button').disabled = false;
  }
};

$('#toggle').onclick = () => document.body.classList.toggle('collapsed');
$('#veil').onclick = () => document.body.classList.remove('collapsed');
$('#new').onclick = () => {
  if (busy) return;
  select(null);
  input.focus();
};
$('#remove').onclick = () => {
  if (busy || !current || !confirm('Удалить этот чат и все сообщения в нём?')) return;
  const id = current.id;
  run(async () => {
    await api('chats/' + id, 'DELETE');
    chats = chats.filter(chat => chat.id !== id);
    select(chats[0]);
  });
};

input.oninput = () => {
  resize();
  react(input.value ? 'watching' : current?.messages.length ? 'idle' : 'welcome');
};
input.onkeydown = event => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    $<HTMLFormElement>('#composer').requestSubmit();
  }
};
$<HTMLFormElement>('#composer').onsubmit = event => {
  event.preventDefault();
  const content = input.value.trim();
  if (!content || busy) return;
  if (!user) {
    pending = true;
    return showAuth(true);
  }
  submitMessage(content);
};

function submitMessage(content: string, keepDraft = false) {
  if (!model.ready()) return;
  const provider = model.current;
  const draft = input.value;
  run(async () => {
    let previous = current;
    current = {
      id: previous?.id || '', title: previous?.title || content,
      messages: [...(previous?.messages || []), { role: 'user', content }]
    };
    input.value = '';
    resize();
    draw();
    robot?.restore(null);
    react('thinking');
    try {
      if (!previous) {
        previous = (await api<{ chat: Chat }>('chats', 'POST')).chat;
        chats.unshift(previous);
      }
      const path = 'chats/' + previous.id;
      const tools = availableTools();
      const [initial] = await Promise.all([
        api<Turn>(path + '/messages', 'POST', {
          content, provider, clientTools: tools.definitions, after: previous.messages.length
        }),
        new Promise(resolve => setTimeout(resolve, provider ? 0 : 1400))
      ]);
      let turn = initial;
      while ('toolCall' in turn) {
        const { toolCall } = turn;
        const response = await tools.execute(toolCall);
        turn = await api<Turn>(path + '/tool-results', 'POST', { id: toolCall.id, ...response });
      }
      const { chat } = turn;
      current = chat;
      chats = [chat, ...chats.filter(item => item.id !== chat.id)];
      if (keepDraft) input.value = draft;
      react('happy');
    } catch (error) {
      current = user ? previous : null;
      restoreAssistant();
      input.value = draft;
      throw error;
    } finally {
      draw();
    }
  }).then(() => input.focus());
}

async function refreshTools() {
  const output = $('#tools div');
  output.textContent = 'Подключение…';
  try {
    const { tools } = await api<{ tools: string[] }>('tools', 'POST', { clientTools: availableTools().definitions });
    output.textContent = tools.join('\n') || 'Текстовый режим';
  } catch {
    output.textContent = 'Нет связи';
  }
}
$<HTMLDetailsElement>('#tools').ontoggle = () => {
  if ($<HTMLDetailsElement>('#tools').open) refreshTools();
};

run(async () => {
  user = (await api<{ user: string | null }>('me')).user;
  model.restore(user);
  if (user) {
    chats = (await api<{ chats: Chat[] }>('chats')).chats;
  }
  select(chats[0]);
});
