// A fake git host for the credential tests: `git http-backend` behind Basic auth, on a loopback port. It runs as
// its own process, so that a test that runs git synchronously is still answered. A wrong sign-in is refused with
// an error that echoes what was sent, as a careless server might.
// Usage: node git-http-server.ts <repos folder> <token> [read-only]. The port is the first line of the output.
import { spawn } from 'node:child_process';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';

const [root, token, mode] = process.argv.slice(2);
const expected = `Basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`;

// The CGI variables `git http-backend` reads. REMOTE_USER is what lets it take a push.
function cgiEnv(request: IncomingMessage): NodeJS.ProcessEnv {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1');
  const header = (name: string): string => String(request.headers[name] ?? '');
  return {
    ...process.env,
    GIT_PROJECT_ROOT: root,
    GIT_HTTP_EXPORT_ALL: '1',
    PATH_INFO: url.pathname,
    QUERY_STRING: url.search.slice(1),
    REQUEST_METHOD: request.method,
    CONTENT_TYPE: header('content-type'),
    CONTENT_LENGTH: header('content-length'),
    HTTP_CONTENT_ENCODING: header('content-encoding'),
    GIT_PROTOCOL: header('git-protocol'),
    ...(mode === 'read-only' ? {} : { REMOTE_USER: 'cms' }),
  };
}

const server = createServer((request, response) => {
  const sent = request.headers.authorization;
  if (sent !== expected) {
    const decoded = Buffer.from(sent?.split(' ')[1] ?? '', 'base64').toString();
    response.writeHead(sent === undefined ? 401 : 403, {
      'content-type': 'text/plain',
      'www-authenticate': 'Basic realm="fake"',
    });
    response.end(`refused: ${sent} ${decoded}\n`);
    return;
  }
  const backend = spawn('git', ['http-backend'], { env: cgiEnv(request) });
  request.pipe(backend.stdin);
  const chunks: Buffer[] = [];
  backend.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
  backend.on('close', () => {
    const output = Buffer.concat(chunks);
    const end = output.indexOf('\r\n\r\n');
    let status = 200;
    const headers: Record<string, string> = {};
    for (const line of output.subarray(0, end).toString().split('\r\n')) {
      const [name = '', value = ''] = line.split(': ');
      if (name === 'Status') status = Number.parseInt(value, 10);
      else headers[name] = value;
    }
    response.writeHead(status, headers);
    response.end(output.subarray(end + 4));
  });
});

server.listen(0, '127.0.0.1', () => {
  console.log((server.address() as AddressInfo).port);
});
