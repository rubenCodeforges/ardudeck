import { timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocketServer, type WebSocket } from 'ws';

export interface PageSocketOptions {
  path: string;
  token: string;
  origins: string[];
  /** Development only: any port of this computer may open the link. */
  allowLocalPages: boolean;
  maxPayload: number;
  onListening: (port: number) => void;
  onFailed: (detail: string) => void;
  onPage: (page: WebSocket) => void;
  onMessage: (page: WebSocket, raw: Buffer, binary: boolean) => void;
  onGone: () => void;
}

export interface PageSocket {
  page: () => WebSocket | null;
  close: () => void;
}

/** A WebSocket on this computer for one page of the Trainer: it needs the right origin and the token from its address. */
export function openPageSocket(o: PageSocketOptions): PageSocket {
  let page: WebSocket | null = null;
  const token = Buffer.from(o.token);

  const tokenOk = (given: string | null): boolean => {
    if (!given) return false;
    const a = Buffer.from(given);
    return a.length === token.length && timingSafeEqual(a, token);
  };
  const originOk = (origin: string | undefined): boolean => {
    if (!origin) return false;
    if (o.origins.includes(origin)) return true;
    return o.allowLocalPages && /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin);
  };

  const http = createServer((_req, res) => {
    res.writeHead(404);
    res.end();
  });
  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: o.maxPayload });
  http.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://link');
    const refuse = (status: string): void => {
      socket.write(`HTTP/1.1 ${status}\r\n\r\n`);
      socket.destroy();
    };
    if (url.pathname !== o.path) return refuse('404 Not Found');
    if (!originOk(req.headers.origin)) return refuse('403 Forbidden');
    if (!tokenOk(url.searchParams.get('k'))) return refuse('401 Unauthorized');
    if (page) return refuse('409 Conflict');
    wss.handleUpgrade(req, socket, head, (ws) => {
      page = ws;
      o.onPage(ws);
      ws.on('message', (raw, binary) => o.onMessage(ws, raw as Buffer, binary));
      ws.on('error', () => ws.terminate());
      ws.on('close', () => {
        if (page !== ws) return;
        page = null;
        o.onGone();
      });
    });
  });
  http.on('error', (err) => o.onFailed(err.message));
  http.listen(0, '127.0.0.1', () => o.onListening((http.address() as AddressInfo).port));

  return {
    page: () => page,
    close: () => {
      page?.close(1000);
      http.close();
      http.closeAllConnections();
    },
  };
}
