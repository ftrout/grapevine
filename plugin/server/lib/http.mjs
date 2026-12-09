// The HTTP client for the one request grapevine makes. It is `node:https` and not the built-in
// `fetch`, because fetch gives up on its own after 300 seconds without response headers, whatever
// timer the caller set. A search with a large budget is allowed longer than that. Here nothing
// ends the request except the caller's `signal`.
import https from 'node:https';

// A real answer is a few tens of kilobytes. The cap keeps a broken or hostile reply from filling
// memory: past it the request is dropped.
export const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;

/** Error code of the rejection when the body is larger than `maxBytes`. */
export const RESPONSE_TOO_LARGE = 'GRAPEVINE_RESPONSE_TOO_LARGE';

/**
 * POST (or any method) with a string body. Resolves to the part of a fetch Response that
 * `callResponses` uses: `ok`, `status` and `text()`. Aborting `signal` rejects with an error
 * named AbortError. A body over `maxBytes` rejects with code RESPONSE_TOO_LARGE. `request` is
 * replaceable so tests need no socket.
 */
export function httpsFetch(
  url,
  { method = 'GET', headers = {}, body, signal } = {},
  { request = https.request, maxBytes = MAX_RESPONSE_BYTES } = {},
) {
  return new Promise((resolve, reject) => {
    // A known length lets the body go out in one piece instead of chunked.
    const sent = typeof body === 'string' ? { ...headers, 'content-length': Buffer.byteLength(body) } : headers;
    let req;
    try {
      req = request(url, { method, headers: sent, signal }, (res) => {
        const chunks = [];
        let size = 0;
        res.on('data', (chunk) => {
          size += chunk.length;
          if (size > maxBytes) {
            const err = Object.assign(new Error(`The response was larger than ${maxBytes} bytes.`), { code: RESPONSE_TOO_LARGE });
            reject(err);
            req.destroy?.(err);
            return;
          }
          chunks.push(chunk);
        });
        res.on('error', reject);
        res.on('end', () => {
          if (size > maxBytes) return;
          const text = Buffer.concat(chunks).toString('utf8');
          const status = res.statusCode ?? 0;
          resolve({ ok: status >= 200 && status < 300, status, text: async () => text });
        });
      });
    } catch (err) {
      reject(err);
      return;
    }
    req.on('error', reject);
    req.end(body);
  });
}
