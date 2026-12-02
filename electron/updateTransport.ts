import { randomUUID } from 'node:crypto';
import type { UpdateRequestInit } from './updatePolicy';

const REQUEST_MARKER = 'X-LumiRead-Update-Request';

interface TrackedRequest {
  requestId?: number;
  redirect?: { status: number; location: string };
}

type FetchImpl = (
  url: string,
  init?: UpdateRequestInit & { bypassCustomProtocolHandlers?: boolean },
) => Promise<Response>;

/** Electron 43 cancels a manual redirect before net.fetch can expose its response. */
export function createUpdateTransport(netFetch: FetchImpl) {
  const markers = new Map<string, TrackedRequest>();
  const requests = new Map<number, TrackedRequest>();
  return {
    async fetch(url: string, init?: UpdateRequestInit): Promise<Response> {
      const marker = randomUUID();
      const tracked: TrackedRequest = {};
      markers.set(marker, tracked);
      const headers = new Headers(init?.headers);
      headers.set(REQUEST_MARKER, marker);
      try {
        return await netFetch(url, { ...init, headers, bypassCustomProtocolHandlers: true });
      } catch (error) {
        if (init?.signal?.aborted || !tracked.redirect) throw error;
        const { status, location } = tracked.redirect;
        return new Response(null, { status, headers: { location } });
      } finally {
        markers.delete(marker);
        if (tracked.requestId !== undefined) requests.delete(tracked.requestId);
      }
    },
    beforeSendHeaders(id: number, headers: Record<string, string>): boolean {
      const key = Object.keys(headers).find(
        name => name.toLowerCase() === REQUEST_MARKER.toLowerCase(),
      );
      if (!key) return false;
      const tracked = markers.get(headers[key]);
      delete headers[key];
      if (!tracked) return true;
      if (tracked.requestId !== undefined) requests.delete(tracked.requestId);
      tracked.requestId = id;
      requests.set(id, tracked);
      return true;
    },
    headersReceived(id: number, status: number, headers?: Record<string, string[]>): void {
      const tracked = requests.get(id);
      if (!tracked || !headers || ![301, 302, 303, 307, 308].includes(status)) return;
      const key = Object.keys(headers).find(name => name.toLowerCase() === 'location');
      if (key && headers[key].length === 1)
        tracked.redirect = { status, location: headers[key][0] };
    },
  };
}
