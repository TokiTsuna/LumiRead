import type { Session } from 'electron';
import { createServer } from 'node:http';
import { connect, type Socket } from 'node:net';
import { createUpdateTransport } from '../updateTransport';
import type { PluginTransport } from './bridge';
import { PluginPolicyError } from './policyStore';
import type { PinnedDestination } from './ssrfGuard';

async function startTunnel(
  target: PinnedDestination,
  signal: AbortSignal,
  assertCurrent: () => void,
) {
  const port = Number(target.url.port || 443);
  const authority = `${target.url.hostname}:${port}`;
  const sockets = new Set<Socket>();
  const track = (socket: Socket) => {
    sockets.add(socket);
    socket.on('error', () => socket.destroy());
    socket.once('close', () => sockets.delete(socket));
  };
  const server = createServer((_request, response) => response.writeHead(403).end());
  server.on('connection', track);
  server.on('connect', (request, client, head) => {
    if (request.url?.toLowerCase() !== authority.toLowerCase() || head.length || signal.aborted) {
      client.destroy();
      return;
    }
    try {
      assertCurrent();
      // Numeric address from the checked DNS set. Chromium retains the URL's TLS SNI and Host.
      const upstream = connect({ host: target.addresses[0], port, autoSelectFamily: false });
      track(upstream);
      upstream.once('connect', () => {
        if (signal.aborted) {
          client.destroy();
          upstream.destroy();
          return;
        }
        client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        client.pipe(upstream).pipe(client);
      });
      upstream.once('close', () => client.destroy());
      client.once('close', () => upstream.destroy());
    } catch {
      client.destroy();
    }
  });
  const close = () => {
    server.close();
    for (const socket of sockets) socket.destroy();
    signal.removeEventListener('abort', close);
  };
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    signal.throwIfAborted();
    signal.addEventListener('abort', close, { once: true });
    const address = server.address();
    if (!address || typeof address === 'string') throw new PluginPolicyError('unavailable');
    return { endpoint: `127.0.0.1:${address.port}`, close };
  } catch (error) {
    close();
    throw error;
  }
}

export function createElectronPluginTransport(
  partition: Session,
  assertCurrent: () => void,
): PluginTransport {
  let activeUrl: string | undefined;
  let closeTunnel: (() => void) | undefined;
  let closed = false;
  const tracked = createUpdateTransport((url, init) => partition.fetch(url, init));
  partition.webRequest.onBeforeRequest((details, done) => {
    try {
      assertCurrent();
      done({ cancel: closed || details.url !== activeUrl || details.webContentsId !== undefined });
    } catch {
      done({ cancel: true });
    }
  });
  partition.webRequest.onBeforeSendHeaders((details, done) => {
    const changed = tracked.beforeSendHeaders(details.id, details.requestHeaders);
    done(changed ? { requestHeaders: details.requestHeaders } : {});
  });
  partition.webRequest.onHeadersReceived((details, done) => {
    tracked.headersReceived(details.id, details.statusCode, details.responseHeaders);
    done({});
  });

  return {
    async fetch(target, init): Promise<Response> {
      const signal = init.signal;
      if (!signal || closed) throw new PluginPolicyError('aborted');
      signal.throwIfAborted();
      activeUrl = undefined;
      closeTunnel?.();
      await partition.closeAllConnections();
      signal.throwIfAborted();
      const url = target.url.href;
      let route = 'DIRECT';
      if (target.url.protocol === 'https:') {
        const tunnel = await startTunnel(target, signal, assertCurrent);
        closeTunnel = tunnel.close;
        route = `PROXY ${tunnel.endpoint}`;
        await partition.setProxy({
          mode: 'fixed_servers',
          proxyRules: tunnel.endpoint,
          proxyBypassRules: '<-loopback>',
        });
      } else {
        // HTTP is confined to a user-approved numeric loopback Origin by the destination guard.
        if (
          target.url.protocol !== 'http:' ||
          target.addresses.length !== 1 ||
          target.url.hostname.replace(/^\[|\]$/g, '') !== target.addresses[0] ||
          !(target.addresses[0] === '::1' || target.addresses[0].startsWith('127.'))
        ) {
          throw new PluginPolicyError('blocked-destination');
        }
        await partition.setProxy({ mode: 'direct' });
      }
      if ((await partition.resolveProxy(url)) !== route)
        throw new PluginPolicyError('blocked-destination');
      assertCurrent();
      signal.throwIfAborted();
      activeUrl = url;
      return tracked.fetch(url, init);
    },
    async close(): Promise<void> {
      closed = true;
      activeUrl = undefined;
      closeTunnel?.();
      await partition.closeAllConnections();
    },
  };
}
