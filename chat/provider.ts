import http from 'node:http';
import https from 'node:https';
import { lookup } from 'node:dns/promises';
import { isIP, type LookupFunction } from 'node:net';
import ipaddr from 'ipaddr.js';
import { z } from 'zod';

const local = process.env.NODE_ENV === 'production' ? [] :
  ['localhost', '127.0.0.1'].flatMap(host => [3002, 11434, 1234].map(port => 'http://' + host + ':' + port));
const trusted = new Set([...local, ...(process.env.LLM_ALLOWED_ORIGINS || '').split(',').map(s => s.trim())]);
const settings = z.object({
  url: z.string().trim().min(1).max(2048),
  model: z.string().trim().min(1).max(200),
  key: z.string().regex(/^[!-~]{0,4096}$/).optional(),
  tools: z.boolean().default(true)
});
const messageSchema = z.object({
  role: z.literal('assistant'),
  content: z.string().max(100000).nullish(),
  tool_calls: z.array(z.object({
    id: z.string().min(1).max(256),
    type: z.literal('function'),
    function: z.object({ name: z.string(), arguments: z.string().max(32000) })
  })).max(6).nullish()
});

type Provider = Omit<z.infer<typeof settings>, 'url'> & { url: URL; mock?: boolean };
export type CompletionMessage =
  | { role: 'system' | 'user' | 'assistant'; content: string }
  | z.infer<typeof messageSchema>
  | { role: 'tool'; tool_call_id: string; content: string };
type ToolDefinition = {
  type: 'function';
  function: { name: string; description?: string; parameters: Record<string, unknown> };
};

function problem(message: string, status = 502) {
  return Object.assign(new Error(message), { status });
}

export function provider(config: unknown): Provider {
  if (config == null) return {
    url: new URL(process.env.MOCK_URL || 'http://localhost:3002/v1/chat/completions'),
    model: 'chatbot-mock', tools: true, mock: true
  };
  const parsed = settings.safeParse(config);
  if (!parsed.success || !URL.canParse(parsed.data.url)) throw problem('Проверьте URL, модель и ключ.', 400);
  const url = new URL(parsed.data.url);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw problem('Введите адрес API без учётных данных, параметров и якоря.', 400);
  }
  if (!trusted.has(url.origin) && (url.protocol !== 'https:' || isIP(url.hostname.replace(/[\[\]]/g, '')))) {
    throw problem('Используйте публичный домен HTTPS или адрес из LLM_ALLOWED_ORIGINS.', 400);
  }
  url.pathname = url.pathname.replace(/\/+$/, '');
  if (url.pathname === '/' && url.origin !== 'https://api.deepseek.com') url.pathname = '/v1';
  if (!url.pathname.endsWith('/chat/completions')) url.pathname = url.pathname.replace(/\/$/, '') + '/chat/completions';
  return { ...parsed.data, url };
}

// Проверяем DNS в момент открытия сокета. Повторного разрешения имени и редиректов нет.
const publicLookup: LookupFunction = (host, options, done) => {
  lookup(host, { all: true }).then(records => {
    if (!records.length || records.some(({ address }) => ipaddr.process(address).range() !== 'unicast')) {
      return done(problem('Для внутреннего адреса укажите LLM_ALLOWED_ORIGINS на сервере.', 400), '');
    }
    if (options.all) done(null, records);
    else done(null, records[0].address, records[0].family);
  }).catch(error => done(error, ''));
};

function post(config: Provider, payload: object): Promise<string> {
  const { url, key, mock } = config;
  const client = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = client.request(url, {
      method: 'POST', agent: false, signal: AbortSignal.timeout(60000),
      lookup: mock || trusted.has(url.origin) ? undefined : publicLookup,
      headers: { 'Content-Type': 'application/json', ...(key && { Authorization: 'Bearer ' + key }) }
    }, res => {
      if (res.statusCode !== 200) {
        res.destroy();
        const hints: Record<number, string> = {
          401: 'Проверьте API-ключ.',
          402: 'Проверьте баланс у провайдера.',
          404: 'Проверьте URL API и имя модели.',
          429: 'Достигнут лимит запросов провайдера.'
        };
        const hint = hints[res.statusCode ?? 0] || 'Проверьте параметры модели и поддержку инструментов.';
        return reject(problem(url.host + ' · HTTP ' + res.statusCode + '. ' + hint));
      }
      let data = '';
      res.setEncoding('utf8');
      res.on('data', chunk => {
        data += chunk;
        if (data.length > 2000000) res.destroy(problem('Ответ LLM слишком большой.'));
      });
      res.on('error', reject);
      res.on('end', () => resolve(data));
    });
    req.on('error', reject);
    req.end(JSON.stringify(payload));
  });
}

export async function complete(config: Provider, messages: CompletionMessage[], tools: ToolDefinition[]) {
  try {
    const data = await post(config, {
      model: config.model, messages, stream: false,
      ...(tools.length && { tools, tool_choice: 'auto' }),
      // История чата содержит только текст, без промежуточных рассуждений модели.
      ...(tools.length && config.url.origin === 'https://api.deepseek.com' && { thinking: { type: 'disabled' } })
    });
    const parsed = z.object({
      model: z.string().nullish(),
      choices: z.array(z.object({ message: messageSchema })).min(1)
    }).safeParse(JSON.parse(data));
    if (!parsed.success) throw problem('Ответ не соответствует формату Chat Completions.');
    const model = parsed.data.model?.trim().slice(0, 200) || config.model;
    return { reply: parsed.data.choices[0].message, source: { model, host: config.url.host, mock: !!config.mock } };
  } catch (error) {
    if (error instanceof Error && 'status' in error) throw error;
    if (error instanceof Error && error.name === 'AbortError') throw problem('Модель не ответила за 60 секунд.', 504);
    throw problem('Не удалось получить ответ LLM. Проверьте URL и доступность сервера.');
  }
}
