import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { once } from 'node:events';
import { Readable } from 'node:stream';
import handler from '../netlify/functions/leads.mjs';

const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
]);
const port = Number(process.env.PORT || 8888);
const base = 'http://127.0.0.1:' + port;

export const server = createServer(async (incoming, outgoing) => {
  try {
    const url = new URL(incoming.url, base);
    if (url.pathname === '/api/leads') {
      const hasBody = !['GET', 'HEAD'].includes(incoming.method);
      const response = await handler(new Request(url, {
        method: incoming.method, headers: incoming.headers,
        ...(hasBody && { body: Readable.toWeb(incoming), duplex: 'half' }),
      }));
      outgoing.writeHead(response.status, Object.fromEntries(response.headers));
      outgoing.end(Buffer.from(await response.arrayBuffer()));
      return;
    }

    const asset = assets.get(url.pathname);
    if (!asset || !['GET', 'HEAD'].includes(incoming.method)) {
      outgoing.writeHead(404).end('Not found');
      return;
    }
    const [file, contentType] = asset;
    const stream = createReadStream(new URL('../public/' + file, import.meta.url));
    await once(stream, 'open');
    outgoing.writeHead(200, { 'Content-Type': contentType });
    if (incoming.method === 'HEAD') {
      stream.destroy();
      outgoing.end();
    } else {
      stream.pipe(outgoing);
    }
  } catch {
    if (!outgoing.headersSent) outgoing.writeHead(500);
    outgoing.end();
  }
}).listen(port, '127.0.0.1', () => console.log('LeadRelay running at ' + base));
