// Renders /probe in a render worker of the running preview, as the editor does, and prints what the page found.
import { request } from 'node:http';
const ask = (host, path, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const sent = request({ host: '127.0.0.1', port: 4400, path, method, headers: { host, ...headers } }, (res) => {
    let text = '';
    res.setEncoding('utf8').on('data', (c) => { text += c; }).on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: text }));
  });
  sent.on('error', reject);
  sent.end(body);
});
for (let i = 0; i < 60 && (await ask('127.0.0.1:4400', '/readyz').catch(() => ({}))).status !== 200; i += 1) await new Promise((r) => setTimeout(r, 1000));
const preview = 'preview.localhost:4400';
const url = new URL(JSON.parse((await ask('cms.localhost:4400', '/api/preview-url?path=%2F')).body).url);
const opened = await ask(preview, url.pathname + url.search);
const cookie = String(opened.headers['set-cookie']).split(';', 1)[0];
const page = await ask(preview, `/__preview/render?path=${encodeURIComponent('/probe')}`, {
  method: 'POST',
  headers: { cookie, origin: `http://${preview}`, 'content-type': 'application/json', 'x-preview-frame': 'a'.repeat(32) },
  body: JSON.stringify({ documents: {}, media: {} }),
});
const text = page.body.replaceAll('&quot;', '"').replaceAll('\\"', '"');
console.log(page.status, /PROBE (\{.*?\}) END/.exec(text)?.[1] ?? page.body.slice(0, 500));
