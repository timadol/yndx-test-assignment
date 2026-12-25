import { copyFile, readFile, writeFile } from 'node:fs/promises';

const output = new URL('./chat/public/', import.meta.url);
const html = await readFile(new URL('../chat/public/index.html', import.meta.url), 'utf8');
const url = new URL(process.env.ASSISTANT_URL || 'http://localhost:3001');
if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Invalid ASSISTANT_URL');
await copyFile(new URL(import.meta.resolve('@assistant/sdk')), new URL('assistant.js', output));
await writeFile(new URL('index.html', output), html.replaceAll('{{widgetOrigin}}', url.origin));
