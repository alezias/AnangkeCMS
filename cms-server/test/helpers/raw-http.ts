// HTTP helpers for the tests of the proxy and the host router: servers on free loopback ports, and a raw
// request, so a test can send header lines and targets that an HTTP client would not build.
import {
  createServer,
  type RequestListener,
  type Server,
  type ServerOptions,
} from 'node:http';
import net, { type AddressInfo } from 'node:net';

export function listenOn(server: Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve((server.address() as AddressInfo).port);
    });
  });
}

export function serve(
  listener: RequestListener,
  options: ServerOptions = {},
): Server {
  return createServer(options, listener);
}

export function closeHard(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.closeAllConnections();
    server.close(() => resolve());
  });
}

/** Sends `lines` as the head of a request and `body` after it, and resolves with all the server sent. */
export function rawRequest(
  port: number,
  lines: readonly string[],
  body = '',
): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1');
    let received = '';
    socket.setEncoding('latin1');
    socket.on('data', (chunk) => {
      received += chunk;
    });
    socket.on('error', reject);
    socket.on('close', () => resolve(received));
    socket.write(`${lines.join('\r\n')}\r\n\r\n${body}`, 'latin1');
  });
}

/** The status code of a raw answer. */
export function statusOf(answer: string): number {
  return Number(answer.split(' ', 2)[1]);
}
