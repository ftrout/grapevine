// The stdio transport: newline-delimited JSON-RPC 2.0 in, one JSON message per line out.
// Kept apart from the entry file so tests can drive it with streams of their own.
import { createInterface } from 'node:readline';

/**
 * Read requests from `input`, answer on `output`, and report unexpected failures on `errorOutput`.
 * When `input` closes the client is gone: calls still in progress are cancelled, and `exit(0)` is
 * called once nothing is pending and everything written has left the process.
 */
export function serve({ input, output, errorOutput, handle, exit }) {
  const send = (message) => output.write(`${JSON.stringify(message)}\n`);

  let pending = 0;
  let closed = false;
  let exiting = false;
  const exitWhenIdle = () => {
    if (!closed || pending > 0 || exiting) return;
    exiting = true;
    // Exiting straight after a write can cut a long reply short when `output` is a pipe. The
    // callback of this empty write runs after everything queued before it has been flushed.
    output.write('', () => exit(0));
  };

  const lines = createInterface({ input, crlfDelay: Infinity });

  lines.on('line', async (line) => {
    if (!line.trim()) return;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      return;
    }
    pending += 1;
    try {
      const response = await handle(message);
      if (response) send(response);
    } catch (err) {
      errorOutput.write(`grapevine: ${err?.stack ?? err}\n`);
      if (message && typeof message === 'object' && 'id' in message) {
        send({ jsonrpc: '2.0', id: message.id, error: { code: -32603, message: 'Internal error' } });
      }
    } finally {
      pending -= 1;
      exitWhenIdle();
    }
  });

  lines.on('close', () => {
    closed = true;
    // Nobody is left to read an answer, so a search still running must not go on to record its
    // posts as shown. One turn of the event loop first: a request that arrived just before the
    // close and is answered without waiting (bad input, a missing key) still gets its reply.
    setImmediate(() => {
      handle.cancelAll?.();
      exitWhenIdle();
    });
  });
}
