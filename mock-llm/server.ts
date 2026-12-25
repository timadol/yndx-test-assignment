import { createServer, type IncomingMessage } from 'node:http';
import { randomUUID } from 'node:crypto';

type InputMessage =
  | { role: 'user'; content: string }
  | { role: 'system' | 'developer' | 'tool'; content: string }
  | { role: 'assistant'; content?: unknown };

interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

class RequestError extends Error {
  constructor(
    readonly param: string | null,
    message: string,
    readonly status: number,
    readonly code: string | null
  ) {
    super(message);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

const port = Number(process.env.PORT || 3002);
const model = { id: 'chatbot-mock', object: 'model', created: Math.floor(Date.now() / 1000), owned_by: 'chatbot' };

const films = [
  { id: 'paterson', title: 'Патерсон', year: 2016, genre: 'Драма',
    plot: 'Водитель автобуса пишет стихи между рейсами. За неделю из его жизни мы видим, как из случайных разговоров и привычных улиц рождается поэзия.' },
  { id: 'budapest', title: 'Отель „Гранд Будапешт“', year: 2014, genre: 'Комедия',
    plot: 'Консьерж Густав и его юный напарник Зеро оказываются в центре спора за наследство. Их ждут погоня, побег и поиски пропавшей картины.' },
  { id: 'arrival', title: 'Прибытие', year: 2016, genre: 'Фантастика',
    plot: 'Лингвист Луиза Бэнкс пытается расшифровать язык пришельцев. Чем лучше она его понимает, тем сильнее меняется её восприятие времени.' },
  { id: 'moon', title: 'Луна 2112', year: 2009, genre: 'Фантастика',
    plot: 'Сэм заканчивает трёхлетнюю вахту на лунной станции. После аварии он встречает человека, которого там быть не должно.' },
  { id: 'gattaca', title: 'Гаттака', year: 1997, genre: 'Фантастика',
    plot: 'В мире, где будущее определяют гены, Винсент мечтает полететь в космос и ради этого берёт чужую личность.' }
];

const recommendations = [
  [
    'Попробуйте «Пикник на обочине» братьев Стругацких. Что, если инопланетяне побывали на Земле и даже не заметили нас?',
    'Советую «Книжную лавку» Пенелопы Фицджеральд. Жительница маленького города открывает магазин и неожиданно наживает врагов.',
    'В «Невидимых городах» Итало Кальвино Марко Поло рассказывает о городах, которых нет на карте. Можно читать по одной истории перед сном.',
  ],
  [
    'Посмотрите «Патерсон» Джима Джармуша. Водитель автобуса каждый день ездит по одному маршруту и сочиняет стихи. Тихое кино для неспешного вечера.',
    'Как насчёт «Отеля „Гранд Будапешт“» Уэса Андерсона? В центре истории — пропавшая картина, консьерж и его юный напарник.',
    'Советую «Прибытие» Дени Вильнёва. Лингвист пытается понять язык пришельцев, и постепенно меняется её собственное ощущение времени.',
  ],
  [
    'Для вечерней прогулки включите альбом Moon Safari группы Air. Начните с La femme d’argent — там отличный бас.',
    'Попробуйте альбом Kind of Blue Майлза Дэвиса. В первой композиции So What вслушайтесь, как духовые отвечают контрабасу.',
    'Хочется ритма? Включите трек Time (You and I) группы Khruangbin, а потом и весь альбом Mordechai.',
  ],
];

const books = [
  { id: 'picnic', title: 'Пикник на обочине', author: 'Братья Стругацкие' },
  { id: 'bookshop', title: 'Книжная лавка', author: 'Пенелопа Фицджеральд' },
  { id: 'cities', title: 'Невидимые города', author: 'Итало Кальвино' }
];
const bookRequest = /книг|книж|читать|роман/iu;
const movieRequest = /фильм|кино|смотр|сериал|фантастик/iu;

function pickMovies(prompt: string) {
  const options = /фантастик|космос/iu.test(prompt)
    ? films.filter(film => film.genre === 'Фантастика') : films;
  return options.slice(0, 3).map(({ plot, ...item }) => item);
}

function reply(content: string, turn: number) {
  const topic = [bookRequest, movieRequest, /музык|слуш|песн|трек|альбом/iu]
    .findIndex(pattern => pattern.test(content));
  const choices = recommendations[topic < 0 ? turn % 3 : topic];
  return choices[(topic < 0 ? Math.floor(turn / 3) : turn) % choices.length];
}

function fail(param: string | null, message: string, status = 400, code: string | null = null): never {
  throw new RequestError(param, message, status, code);
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') {
    fail(null, 'Ожидается application/json.', 415);
  }
  let body = '';
  req.setEncoding('utf8');
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 1024 * 1024) fail(null, 'Слишком большой запрос.', 413);
  }
  try {
    return JSON.parse(body);
  } catch {
    fail(null, 'Некорректный JSON.');
  }
}

function validateMessages(messages: unknown): asserts messages is InputMessage[] {
  if (!Array.isArray(messages) || !messages.length) fail('messages', 'Нужен массив сообщений.');
  const pending = new Set<unknown>();
  for (const message of messages) {
    const { role, content, tool_calls, tool_call_id } = message ?? {};
    if (role === 'tool') {
      if (!pending.delete(tool_call_id)) fail('messages', 'Неизвестный tool_call_id.');
    } else if (pending.size) {
      fail('messages', 'Отсутствуют результаты вызова инструментов.');
    }
    if (role === 'assistant' && Array.isArray(tool_calls) && tool_calls.length) {
      for (const call of tool_calls) {
        if (!call?.id || call.type !== 'function' || !call.function?.name ||
            typeof call.function.arguments !== 'string' || pending.has(call.id)) {
          fail('messages', 'Некорректный вызов инструмента.');
        }
        pending.add(call.id);
      }
    } else if (!['system', 'developer', 'user', 'assistant', 'tool'].includes(role) || typeof content !== 'string') {
      fail('messages', 'Ожидаются текстовые сообщения с корректной ролью.');
    }
  }
  if (pending.size) fail('messages', 'Отсутствуют результаты вызова инструментов.');
}

function toolReply(content: string) {
  let result: unknown;
  try {
    result = JSON.parse(content);
  } catch {
    return content;
  }
  if (!isRecord(result)) return content;
  if (Array.isArray(result.books) && result.books.length) {
    return 'Что почитать\n' + result.books.map(b => '• «' + b.title + '» — ' + b.author).join('\n');
  }
  if (Array.isArray(result.movies) && result.movies.length) {
    return 'Подборка на вечер\n' + result.movies.map(m => '• ' + m?.title + ' (' + m?.year + ')').join('\n');
  }
  return result.error ? null : content;
}

function complete(body: unknown) {
  if (!isRecord(body) || !body.model) fail('model', 'Укажите модель.');
  if (body.model !== model.id) fail('model', 'Модель не найдена.', 404, 'model_not_found');
  if (body.stream) fail('stream', 'Демо поддерживает только stream=false.');
  const { messages, tools = [], tool_choice: choice = 'auto' } = body;
  validateMessages(messages);
  if (!Array.isArray(tools) || tools.some(t => t?.type !== 'function' ||
      typeof t.function?.name !== 'string' || !/^[\w-]{1,64}$/.test(t.function.name))) {
    fail('tools', 'Ожидается массив определений функций.');
  }
  const names: string[] = tools.map(t => t.function.name);
  const last = messages[messages.length - 1];
  const requests = messages.filter(message => message.role === 'user');
  const prompt = requests.at(-1)?.content || '';
  const title = prompt.match(/^Выбираю «(.+)»(?: \(\d{4}\))?$/u)?.[1];
  const id = [...films, ...books].find(item => item.title === title)?.id ?? prompt.match(/\[id:\s*([\w-]{1,64})\]\s*$/)?.[1];
  const selected = id && films.find(film => film.id === id);
  let name: string | undefined;
  if (choice === 'auto' || choice === 'required') {
    if (last.role === 'user') {
      if (!id && bookRequest.test(prompt) && names.includes('show_book_gallery')) name = 'show_book_gallery';
      else if (!id && movieRequest.test(prompt) && names.includes('show_movie_gallery')) name = 'show_movie_gallery';
    }
    if (choice === 'required') {
      if (!names.length) fail('tool_choice', 'Не указаны инструменты.');
      name ??= names[0];
    }
  } else if (isRecord(choice) && choice.type === 'function' && isRecord(choice.function) &&
             typeof choice.function.name === 'string' && names.includes(choice.function.name)) {
    name = choice.function.name;
  } else if (choice !== 'none') {
    fail('tool_choice', 'Недоступный инструмент или режим.');
  }

  const message: { role: 'assistant'; content: string | null; tool_calls?: ToolCall[] } = {
    role: 'assistant', content: null
  };
  if (name) {
    const args = name === 'show_movie_gallery' ? { movies: pickMovies(prompt) }
      : name === 'show_book_gallery' ? { books } : {};
    message.tool_calls = [{
      id: 'call_' + randomUUID(), type: 'function', function: { name, arguments: JSON.stringify(args) }
    }];
  } else if (last.role === 'tool') {
    message.content = toolReply(last.content) ?? reply(prompt, 0);
  } else if (id) {
    const book = books.findIndex(item => item.id === id);
    const description = selected ? selected.plot : recommendations[0][book];
    message.content = description ? 'Отличный выбор! ' + description : 'У демо-модели нет описания этого варианта.';
  } else {
    message.content = reply(prompt, Math.max(0, requests.length - 1));
  }
  return {
    id: 'chatcmpl-' + randomUUID(), object: 'chat.completion', created: Math.floor(Date.now() / 1000),
    model: model.id, choices: [{ index: 0, message, finish_reason: name ? 'tool_calls' : 'stop', logprobs: null }]
  };
}

createServer(async (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  try {
    const path = req.url?.split('?')[0];
    if (path === '/v1/models' && req.method === 'GET') {
      return res.end(JSON.stringify({ object: 'list', data: [model] }));
    }
    if (path === '/v1/chat/completions' && req.method === 'POST') {
      return res.end(JSON.stringify(complete(await readBody(req))));
    }
    fail(null, 'Адрес не найден.', 404);
  } catch (error) {
    const problem = error instanceof RequestError ? error : null;
    res.statusCode = problem?.status ?? 500;
    res.end(JSON.stringify({ error: {
      message: problem?.message ?? 'Ошибка сервера.',
      type: problem ? 'invalid_request_error' : 'server_error',
      param: problem?.param ?? null, code: problem?.code ?? null
    } }));
  }
}).listen(port, process.env.HOST || 'localhost', () => console.log('Mock LLM: http://localhost:' + port + '/v1'));
