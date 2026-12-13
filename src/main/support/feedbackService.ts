import https from 'node:https';
import { Readable } from 'node:stream';
import type { FeedbackPayload } from '../../shared/types';
import {
  prepareSupportRequest,
  SUPPORT_FORWARDING_ENABLED,
  type SupportVersions,
  safeSupportFeedbackResult,
  supportFailure,
  utf8ByteLength,
  type SupportFeedbackResult
} from '../../shared/supportFeedback';

export const EXAMEN_QA_SUPPORT_ENDPOINT = 'https://bugpocket.app/api/support/feedback';

type SupportFetchResponse = {
  ok: boolean;
  status: number;
  json?: () => Promise<unknown>;
  text?: () => Promise<string>;
  body?: ReadableStream<Uint8Array> | null;
};
type SupportRequest = {
  method: 'POST';
  headers: Record<string, string>;
  redirect: 'error';
  body: string;
  signal: AbortSignal;
};
export type SupportFetch = (url: string, init: SupportRequest, onBodySent: () => void) => Promise<SupportFetchResponse>;

// Native fetch does not expose the write boundary. Use a fresh TLS connection
// for this single POST, with no redirects or automatic retries.
const postSupportReport: SupportFetch = (url, init, onBodySent) => new Promise((resolve, reject) => {
  const request = https.request(url, {
    agent: false,
    method: init.method,
    headers: { ...init.headers, 'Content-Length': Buffer.byteLength(init.body) },
    signal: init.signal
  }, response => {
    const status = response.statusCode ?? 0;
    if (status === 429) {
      response.destroy();
      resolve({ ok: false, status });
      return;
    }
    resolve({ ok: status === 200, status, body: Readable.toWeb(response) as ReadableStream<Uint8Array> });
  });
  request.once('error', reject);
  request.once('finish', onBodySent);
  request.once('socket', socket => {
    socket.once('secureConnect', () => {
      if (!request.destroyed && !init.signal.aborted) request.end(init.body);
    });
  });
});

const MAX_SUPPORT_REPLY_BYTES = 1024;

async function readSupportReply(response: SupportFetchResponse, signal: AbortSignal): Promise<unknown> {
  let text: string;
  if (response.body) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let size = 0;
    let reachedEnd = false;
    const parts: string[] = [];
    const cancelRead = (): void => { void reader.cancel().catch(() => {}); };
    signal.addEventListener('abort', cancelRead, { once: true });
    if (signal.aborted) cancelRead();
    try {
      while (true) {
        const part = await reader.read();
        if (part.done) { reachedEnd = true; break; }
        if (!part.value) throw new Error('Invalid response stream.');
        size += part.value.byteLength;
        if (size > MAX_SUPPORT_REPLY_BYTES) {
          cancelRead();
          return null;
        }
        parts.push(decoder.decode(part.value, { stream: true }));
      }
      text = parts.join('') + decoder.decode();
    } finally {
      signal.removeEventListener('abort', cancelRead);
      if (!reachedEnd) cancelRead();
      reader.releaseLock();
    }
  } else {
    // Synthetic response fixtures can supply text without a native stream.
    // This bounds JSON parsing, not the fixture's own string allocation.
    if (!response.text) return null;
    text = await response.text();
    if (text.length > MAX_SUPPORT_REPLY_BYTES || utf8ByteLength(text) > MAX_SUPPORT_REPLY_BYTES) return null;
  }
  try { return JSON.parse(text) as unknown; } catch { return null; }
}

export async function sendFeedbackToExamenQa(
  payload: FeedbackPayload,
  versions: SupportVersions,
  transport: SupportFetch = postSupportReport,
  options: { timeoutMs?: number; online?: boolean } = {}
): Promise<SupportFeedbackResult> {
  const prepared = prepareSupportRequest(payload, versions);
  if (!prepared.success) return prepared.result;
  if (!SUPPORT_FORWARDING_ENABLED) return supportFailure('unavailable');
  if (options.online === false) return supportFailure('network');
  let mayHaveArrived = false;
  const markSent = (): void => { mayHaveArrived = true; };
  const deliveryFailure = () => mayHaveArrived ? supportFailure('delivery_unknown') : supportFailure('network');
  const controller = new AbortController();
  const timeoutMs = typeof options.timeoutMs === 'number' && Number.isFinite(options.timeoutMs)
    ? Math.min(20_000, Math.max(1, options.timeoutMs)) : 20_000;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<SupportFeedbackResult>((resolve) => {
    timeout = setTimeout(() => {
      controller.abort();
      resolve(deliveryFailure());
    }, timeoutMs);
  });
  try {
    const attempt = async (): Promise<SupportFeedbackResult> => {
      const response = await transport(EXAMEN_QA_SUPPORT_ENDPOINT, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        redirect: 'error',
        body: prepared.body,
        signal: controller.signal
      }, markSent);
      markSent(); // A response also proves the request reached a server.
      // Regional WAF rejection can have platform-formatted non-JSON content.
      if (response.status === 429) return supportFailure('rate_limited');
      const body = await readSupportReply(response, controller.signal);
      const result = safeSupportFeedbackResult(body);
      if (response.status === 200 && result.success) return result;
      if (response.status >= 200 && response.status < 300) return supportFailure('delivery_unknown', 'unknown');
      if (!result.success) return result;
      return supportFailure('delivery_unknown', 'unknown');
    };
    return await Promise.race([attempt(), deadline]);
  } catch {
    return deliveryFailure();
  } finally {
    clearTimeout(timeout);
  }
}
