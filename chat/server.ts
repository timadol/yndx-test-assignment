import { answer, resolveTools, type ChatMessage } from './dialogue.js';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

interface Chat {
  id: string;
  title: string;
  messages: ChatMessage[];
}
interface User {
  id: string;
  name: string;
  salt: string;
  hash: string;
  chats: Chat[];
}

const root = fileURLToPath(new URL('../../chat/', import.meta.url));
const build = fileURLToPath(new URL('.', import.meta.url));
const port = Number(process.env.PORT || 3000);
const dataDir = process.env.DATA_DIR || join(root, 'data');
mkdirSync(dataDir, { recursive: true, mode: 0o700 });
const file = join(dataDir, 'chats.json');
let users: User[] = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];

// Один процесс записывает снимок целиком, без await между чтением и заменой.
function save(user: User) {
  const next = users.filter(item => item.id !== user.id);
  next.push(user);
  writeFileSync(file + '.tmp', JSON.stringify(next), { mode: 0o600 });
  renameSync(file + '.tmp', file);
  users = next;
}

function fail(status: number, message: string): never {
  throw Object.assign(new Error(message), { status });
}

function json(res: ServerResponse, body: unknown) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') {
    fail(415, 'Ожидается JSON.');
  }
  let body = '';
  req.setEncoding('utf8');
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 32768) fail(413, 'Слишком большой запрос.');
  }
  try {
    const value = JSON.parse(body);
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch {
    fail(400, 'Некорректный JSON.');
  }
  fail(400, 'Ожидается объект JSON.');
}

const deriveKey = promisify<string, string, number, Buffer>(scrypt);
const sessions = new Map<string, { userId: string; expires: number }>();
const lifetime = 7 * 24 * 3600;
const attempts = new Map<string, number>();

setInterval(() => {
  for (const [token, session] of sessions) {
    if (session.expires <= Date.now()) sessions.delete(token);
  }
  attempts.clear();
}, 60_000).unref();

function cookie(token: string, seconds: number) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `sid=${token}; Path=/api; Max-Age=${seconds}; HttpOnly; SameSite=Strict${secure}`;
}

async function authenticate(req: IncomingMessage, res: ServerResponse, token: string, register: boolean) {
  const ip = req.socket.remoteAddress ?? '';
  const count = (attempts.get(ip) || 0) + 1;
  attempts.set(ip, count);
  if (count > 30) fail(429, 'Слишком много попыток. Повторите через минуту.');

  const { username, password } = await readBody(req);
  const name = typeof username === 'string' ? username.trim() : '';
  if (name.length < 2 || name.length > 32 || /\p{Cc}/u.test(name)) {
    fail(400, 'Имя должно содержать от 2 до 32 символов.');
  }
  if (typeof password !== 'string' || password.length < 6 || password.length > 128) {
    fail(400, 'Пароль должен содержать от 6 до 128 символов.');
  }

  const findUser = () => users.find(user => user.name.toLowerCase() === name.toLowerCase());
  let user = findUser();
  const salt = user?.salt ?? randomBytes(16).toString('hex');
  const key = await deriveKey(password, salt, 64);
  if (register) {
    if (findUser()) fail(409, 'Это имя уже занято.');
    user = { id: randomUUID(), name, salt, hash: key.toString('hex'), chats: [] };
    save(user);
  } else if (!user || !timingSafeEqual(key, Buffer.from(user.hash, 'hex'))) {
    fail(401, 'Неверное имя или пароль.');
  }

  sessions.delete(token);
  const next = randomBytes(32).toString('hex');
  sessions.set(next, { userId: user.id, expires: Date.now() + lifetime * 1000 });
  res.setHeader('Set-Cookie', cookie(next, lifetime));
  json(res, { user: user.name });
}

interface Turn {
  chat: Chat;
  token: string;
  message: ChatMessage;
  dialogue: ReturnType<typeof answer>;
}

// Один идентификатор на один ответ клиента. После тайм-аута освобождаем диалог и соединение MCP.
const waiting = new Map<string, Turn & { timer: NodeJS.Timeout }>();

function pause(turn: Turn) {
  const id = randomUUID();
  const timer = setTimeout(() => {
    waiting.delete(id);
    void turn.dialogue.return().catch(() => {});
  }, 30_000);
  waiting.set(id, { ...turn, timer });
  return id;
}

async function api(req: IncomingMessage, res: ServerResponse, path: string) {
  const method = req.method;
  if (method !== 'GET' && req.headers.origin &&
      !['http://', 'https://'].some(protocol => req.headers.origin === protocol + req.headers.host)) {
    fail(403, 'Запрос с другого сайта запрещён.');
  }
  const token = req.headers.cookie?.match(/(?:^|;\s*)sid=([a-f0-9]{64})(?:;|$)/)?.[1] ?? '';
  if (method === 'POST') {
    if (path === '/api/register' || path === '/api/login') {
      return authenticate(req, res, token, path === '/api/register');
    }
    if (path === '/api/logout') {
      sessions.delete(token);
      res.setHeader('Set-Cookie', cookie('', 0));
      return json(res, { user: null });
    }
  }

  const match = path.match(/^\/api\/chats\/([a-f0-9-]+)(\/messages|\/tool-results)?$/);
  const sending = method === 'POST' && match?.[2];
  const body = sending ? await readBody(req) : {};
  const session = sessions.get(token);
  const user = session && session.expires > Date.now()
    ? users.find(item => item.id === session.userId) : null;
  if (method === 'GET' && path === '/api/me') return json(res, { user: user?.name ?? null });
  if (!user) fail(401, 'Войдите в аккаунт.');

  if ((method === 'GET' || method === 'POST') && path === '/api/tools') {
    const capabilities = method === 'POST' ? (await readBody(req)).clientTools : [];
    const { mcp, tools } = await resolveTools(capabilities);
    try {
      return json(res, { tools: tools.map(t => t.function.name) });
    } finally {
      await mcp?.close();
    }
  }
  if (path === '/api/chats') {
    if (method === 'GET') return json(res, { chats: user.chats });
    if (method === 'POST') {
      const chat = { id: randomUUID(), title: 'Новый чат', messages: [] };
      save({ ...user, chats: [chat, ...user.chats] });
      return json(res, { chat });
    }
  }
  if (!match) fail(404, 'Адрес не найден.');
  const current = user.chats.find(chat => chat.id === match[1]);
  if (!current) fail(404, 'Чат не найден.');
  const rest = user.chats.filter(chat => chat !== current);
  if (method === 'DELETE' && !match[2]) {
    save({ ...user, chats: rest });
    return json(res, { ok: true });
  }
  if (!sending) fail(405, 'Метод не поддерживается.');
  let turn: Turn;
  let result;
  if (match[2] === '/tool-results') {
    if (typeof body.id !== 'string' || !('result' in body)) fail(400, 'Не указан результат вызова.');
    const pending = waiting.get(body.id);
    if (!pending || pending.token !== token || pending.chat !== current) {
      fail(409, 'Вызов инструмента уже неактуален.');
    }
    clearTimeout(pending.timer);
    waiting.delete(body.id);
    turn = pending;
    result = await turn.dialogue.next({ result: body.result, state: body.state });
  } else {
    const content = typeof body.content === 'string' ? body.content.trim() : '';
    if (!content || content.length > 4000) fail(400, 'Введите от 1 до 4000 символов.');
    if (body.after !== undefined && body.after !== current.messages.length) {
      fail(409, 'Диалог изменился. Обновите страницу.');
    }
    const message: ChatMessage = { role: 'user', content };
    turn = { chat: current, token, message, dialogue: answer(current.messages, message, body.provider, body.clientTools) };
    result = await turn.dialogue.next();
  }

  if (!users.includes(user) || sessions.get(token) !== session) {
    await turn.dialogue.return();
    fail(409, 'Данные изменились. Обновите страницу.');
  }
  if (!result.done) {
    res.statusCode = 202;
    return json(res, { toolCall: { id: pause(turn), ...result.value } });
  }
  if (!result.value) fail(502, 'Диалог прерван.');
  const { message } = turn;
  const chat = {
    id: current.id,
    title: current.messages.length ? current.title : [...message.content.replace(/\s+/g, ' ')].slice(0, 48).join(''),
    messages: [
      ...current.messages,
      message,
      result.value,
    ],
  };
  save({ ...user, chats: [chat, ...rest] });
  json(res, { chat });
}

const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Security-Policy', `frame-ancestors 'none'; base-uri 'none'; object-src 'none'`);
  try {
    const path = (req.url || '/').split('?')[0];
    if (path.startsWith('/api/')) return await api(req, res, path);
    if (req.method !== 'GET' && req.method !== 'HEAD') fail(405, 'Метод не поддерживается.');
    const asset = path === '/' ? '/index.html' : path;
    const type = types[extname(asset)];
    if (!type || !/^\/(?:[\w-]+\/)*[\w.-]+$/.test(asset)) fail(404, 'Файл не найден.');
    const base = extname(asset) === '.css' ? root : build;
    const data = await readFile(join(base, 'public', asset)).catch(error => {
      if (error.code === 'ENOENT') fail(404, 'Файл не найден.');
      throw error;
    });
    res.setHeader('Content-Type', type);
    res.end(data);
  } catch (error) {
    if (error instanceof Error && 'status' in error && typeof error.status === 'number') {
      res.statusCode = error.status;
      return json(res, { error: error.message });
    }
    console.error(error);
    res.statusCode = 500;
    json(res, { error: 'Ошибка сервера.' });
  }
}).listen(port, process.env.HOST || 'localhost', () => console.log(`Chat: http://localhost:${port}`));
