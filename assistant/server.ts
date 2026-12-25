import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';

const port = Number(process.env.PORT || 3001);
const parent = new URL(process.env.CHAT_ORIGIN || 'http://localhost:3000').origin;
const assets = new URL('../../assistant/public/', import.meta.url);
const scripts = new URL('./public/', import.meta.url);
const files = new Map([
  ['/', new URL('index.html', assets)],
  ['/demo', new URL('demo.html', assets)],
  ['/style.css', new URL('style.css', assets)],
  ['/demo.js', new URL('demo.js', scripts)],
  ['/sdk.js', new URL(import.meta.resolve('@assistant/sdk'))],
  ['/frame.js', new URL('frame.js', scripts)],
  ['/scene.js', new URL('scene.js', scripts)],
  ['/skills/registry.js', new URL('./skills/registry.js', import.meta.url)],
  ['/skills/gallery.js', new URL('./skills/gallery.js', import.meta.url)],
  ['/three.module.js', new URL('./three.module.js', import.meta.resolve('three'))]
]);

createServer(async (req, res) => {
  const path = req.url?.split('?')[0] ?? '';
  res.setHeader('Cache-Control', 'no-store');
  const file = files.get(path);
  if (!file) return res.writeHead(404).end();
  const html = file.pathname.endsWith('.html');
  const css = file.pathname.endsWith('.css');
  const type = html ? 'text/html' : css ? 'text/css' : 'text/javascript';
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Type', type + '; charset=utf-8');
  try {
    if (!html) return res.end(await readFile(file));
    const nonce = randomBytes(16).toString('base64');
    const ancestors = file === files.get('/') ? "'self' " + parent : "'none'";
    res.setHeader('Content-Security-Policy',
      `default-src 'self'; connect-src 'none'; script-src 'self' 'nonce-${nonce}'; style-src 'self' 'unsafe-inline'; frame-ancestors ${ancestors}; base-uri 'none'; object-src 'none'`);
    const page = await readFile(file, 'utf8');
    res.end(page.replace('{{nonce}}', nonce).replace('{{chatOrigin}}', parent));
  } catch {
    res.writeHead(500).end();
  }
}).listen(port, process.env.HOST || 'localhost', () => console.log('Assistant http://localhost:' + port));
